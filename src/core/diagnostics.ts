/**
 * The connection check: the same steps a person would try by hand, in order,
 * each failure named with its likely cause and the fix.
 *
 * Reports from other Hermes clients put setup friction near the top of what
 * goes wrong (plain http, a proxy that drops the live connection, an expired
 * token), and "could not connect" tells nobody which one it is.
 */

import type { CheckStep } from './gateway';
import type { FetchLike, FetchResponseLike } from './hermesClient';
import { tailnetUnreachable } from './tailnet';

export interface DashboardCheck {
  baseUrl: string;
  fetch: FetchLike;
  bearer(): string;
  /** Renew an expired sign-in once before calling it failed. */
  renew?: () => Promise<void>;
  /** Open (or reuse) the live connection and prove it answers. */
  openLive(): Promise<void>;
  timeoutMs?: number;
}

const LABELS: Record<CheckStep['id'], string> = {
  address: 'Address uses https',
  reach: 'Gateway answers',
  hermes: 'It is a Hermes dashboard',
  signin: 'Sign-in accepted',
  live: 'Live connection',
};

const STEP_ORDER: readonly CheckStep['id'][] = ['address', 'reach', 'hermes', 'signin', 'live'];

function hostOf(baseUrl: string): string {
  return baseUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0] ?? baseUrl;
}

/** Why a typed address is not usable, or null when it is. */
export function addressProblem(address: string): string | null {
  const value = address.trim();
  if (/^http:\/\//i.test(value)) {
    return 'This address starts with http://, which sends your sign-in unencrypted, so Pocketgate will not use it. Put the gateway behind https, for example with "tailscale serve", then use the https:// address.';
  }
  if (!/^https:\/\//i.test(value)) return 'The address must start with https://.';
  return null;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e as Error);
      },
    );
  });
}

function finish(done: CheckStep[]): CheckStep[] {
  const seen = new Set(done.map((s) => s.id));
  return [...done, ...STEP_ORDER.filter((id) => !seen.has(id)).map((id) => ({ id, label: LABELS[id], status: 'skipped' as const }))];
}

function ok(id: CheckStep['id']): CheckStep {
  return { id, label: LABELS[id], status: 'ok' };
}

function failed(id: CheckStep['id'], detail: string): CheckStep {
  return { id, label: LABELS[id], status: 'failed', detail };
}

function looksLikeHtml(text: string): boolean {
  return /^\s*</.test(text);
}

/** Run the check against a dashboard. Never throws: every outcome is a step. */
export async function checkDashboard(check: DashboardCheck): Promise<CheckStep[]> {
  const steps: CheckStep[] = [];
  const timeoutMs = check.timeoutMs ?? 10000;
  const host = hostOf(check.baseUrl);

  const problem = addressProblem(check.baseUrl);
  if (problem) return finish([failed('address', problem)]);
  steps.push(ok('address'));

  const get = (path: string, auth: boolean) =>
    withTimeout(
      check.fetch(`${check.baseUrl}${path}`, {
        method: 'GET',
        headers: auth ? { Authorization: `Bearer ${check.bearer()}`, Accept: 'application/json' } : { Accept: 'application/json' },
      }),
      timeoutMs,
    );

  let health: FetchResponseLike;
  try {
    health = await get('/api/health', true);
  } catch (e) {
    const slow = (e as Error).message === 'timeout';
    return finish([
      ...steps,
      failed(
        'reach',
        tailnetUnreachable(check.baseUrl, slow) ??
          (slow
          ? `${host} did not answer in ${Math.round(timeoutMs / 1000)} seconds. Check that the gateway is up, and that this device is on the network or VPN that can reach it (Tailscale switched on, for a tailnet address).`
          : `Could not reach ${host}. Causes, most likely first: this device is off the network or VPN that reaches the gateway, the gateway or its proxy is down, the address is misspelled, or its certificate is not trusted by this device.`),
      ),
    ]);
  }
  steps.push(ok('reach'));

  const healthText = await health.text().catch(() => '');
  if (health.status === 404 || health.status === 502 || health.status === 503 || health.status === 504) {
    return finish([
      ...steps,
      failed(
        'hermes',
        health.status === 404
          ? `${host} answered, but has no Hermes dashboard at this address (HTTP 404). Check the port and path, and that the reverse proxy forwards /api/ to the dashboard.`
          : `A proxy at ${host} answered, but the dashboard behind it did not (HTTP ${health.status}). Check that Hermes is running on the gateway.`,
      ),
    ]);
  }
  if (health.ok && looksLikeHtml(healthText)) {
    return finish([
      ...steps,
      failed('hermes', `${host} answered with a web page, not the dashboard API. A login wall or captive portal may sit in front of it, or the proxy does not forward /api/.`),
    ]);
  }
  steps.push(ok('hermes'));

  let sessions: FetchResponseLike;
  try {
    sessions = await get('/api/sessions?limit=1', true);
    if (sessions.status === 401 && check.renew) {
      await check.renew();
      sessions = await get('/api/sessions?limit=1', true);
    }
  } catch {
    return finish([...steps, failed('signin', 'The gateway stopped answering while checking the sign-in. Try again.')]);
  }
  if (sessions.status === 401) {
    return finish([
      ...steps,
      failed('signin', 'The gateway refused this sign-in (HTTP 401). The token expired or was changed on the gateway. Sign in again: Settings, Add a gateway, then scan a new pairing code.'),
    ]);
  }
  if (sessions.status === 403) {
    return finish([
      ...steps,
      failed('signin', 'The gateway accepted the sign-in but blocked the request (HTTP 403). A reverse proxy allowlist is the usual cause: it must allow /api/sessions and /api/ws.'),
    ]);
  }
  if (!sessions.ok) {
    return finish([...steps, failed('signin', `Listing chats failed with HTTP ${sessions.status}. The dashboard log on the gateway has the reason.`)]);
  }
  steps.push(ok('signin'));

  try {
    await check.openLive();
  } catch (e) {
    const message = (e as Error).message;
    const refused = /refused/i.test(message);
    const gatewayDown = (e as Error).name === 'GatewayUnavailable';
    return finish([
      ...steps,
      failed(
        'live',
        gatewayDown
          ? message.replace(' Pocketgate keeps retrying.', '')
          : refused
          ? `${message} Sign in again from Settings.`
          : 'Pages load, but the live connection (WebSocket at /api/ws) does not open. A reverse proxy must pass the Upgrade and Connection headers for /api/ws, and must not time out idle connections under a minute. Chats will not stream until it does.',
      ),
    ]);
  }
  steps.push(ok('live'));
  return steps;
}

/** One sentence for the screen: the first failure, or that all is well. */
export function summarize(steps: readonly CheckStep[]): string {
  const bad = steps.find((s) => s.status === 'failed');
  return bad ? (bad.detail ?? `${bad.label} failed.`) : 'Everything checks out.';
}
