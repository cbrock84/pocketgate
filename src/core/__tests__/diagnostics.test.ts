import { describe, expect, it } from 'vitest';

import { addressProblem, checkDashboard, summarize, type DashboardCheck } from '../diagnostics';
import type { FetchLike } from '../hermesClient';

type Reply = { status: number; body?: string } | 'throw' | 'hang';

function check(replies: Record<string, Reply | Reply[]>, over: Partial<DashboardCheck> = {}): DashboardCheck {
  const fetch: FetchLike = async (url) => {
    const path = url.replace(/^https:\/\/[^/]+/, '').split('?')[0]!;
    const entry = replies[path] ?? { status: 200, body: '{}' };
    const reply = Array.isArray(entry) ? (entry.length > 1 ? entry.shift()! : entry[0]!) : entry;
    if (reply === 'throw') throw new Error('Network request failed');
    if (reply === 'hang') return new Promise(() => undefined);
    return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, text: async () => reply.body ?? '{}', body: null };
  };
  return { baseUrl: 'https://box.example.com', fetch, bearer: () => 'tok', openLive: async () => undefined, timeoutMs: 20, ...over };
}

const statuses = (steps: { id: string; status: string }[]) => Object.fromEntries(steps.map((s) => [s.id, s.status]));

describe('connection check', () => {
  it('passes every step on a healthy dashboard', async () => {
    const steps = await checkDashboard(check({}));
    expect(steps.map((s) => s.status)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(summarize(steps)).toBe('Everything checks out.');
  });

  it('names plain http as the cause before trying anything', async () => {
    const steps = await checkDashboard(check({}, { baseUrl: 'http://box.example.com' }));
    expect(statuses(steps)).toEqual({ address: 'failed', reach: 'skipped', hermes: 'skipped', signin: 'skipped', live: 'skipped' });
    expect(summarize(steps)).toMatch(/http:\/\//);
    expect(addressProblem('https://ok.example.com')).toBeNull();
  });

  it('tells an unreachable server from a slow one', async () => {
    const down = await checkDashboard(check({ '/api/health': 'throw' }));
    expect(statuses(down).reach).toBe('failed');
    expect(summarize(down)).toMatch(/Could not reach box\.example\.com/);
    const slow = await checkDashboard(check({ '/api/health': 'hang' }));
    expect(summarize(slow)).toMatch(/did not answer/);
  });

  it('names the tailnet causes for a Tailscale address', async () => {
    const tsName = await checkDashboard(check({ '/api/health': 'throw' }, { baseUrl: 'https://box.tail1.ts.net' }));
    expect(summarize(tsName)).toMatch(/Tailscale app on this device/);
    const tsIp = await checkDashboard(check({ '/api/health': 'throw' }, { baseUrl: 'https://100.100.1.2' }));
    expect(summarize(tsIp)).toMatch(/\.ts\.net name/);
  });

  it('says when something other than a Hermes dashboard answers', async () => {
    expect(summarize(await checkDashboard(check({ '/api/health': { status: 404 } })))).toMatch(/no Hermes dashboard/);
    expect(summarize(await checkDashboard(check({ '/api/health': { status: 502 } })))).toMatch(/Hermes is running/);
    expect(summarize(await checkDashboard(check({ '/api/health': { status: 200, body: '<html>Sign in</html>' } })))).toMatch(/web page/);
  });

  it('tells an expired sign-in from a proxy that blocks the request', async () => {
    const expired = await checkDashboard(check({ '/api/sessions': { status: 401 } }));
    expect(statuses(expired)).toMatchObject({ hermes: 'ok', signin: 'failed', live: 'skipped' });
    expect(summarize(expired)).toMatch(/Sign in again/);
    expect(summarize(await checkDashboard(check({ '/api/sessions': { status: 403 } })))).toMatch(/allowlist/);
  });

  it('renews an expired sign-in once before calling it failed', async () => {
    let renewed = 0;
    const steps = await checkDashboard(
      check({ '/api/sessions': [{ status: 401 }, { status: 200 }] }, { renew: async () => void (renewed += 1) }),
    );
    expect(renewed).toBe(1);
    expect(statuses(steps).signin).toBe('ok');
  });

  it('names the proxy when pages load but the live connection does not', async () => {
    const steps = await checkDashboard(
      check({}, { openLive: async () => Promise.reject(new Error('The connection to the dashboard closed.')) }),
    );
    expect(statuses(steps)).toMatchObject({ signin: 'ok', live: 'failed' });
    expect(summarize(steps)).toMatch(/Upgrade/);
  });
});
