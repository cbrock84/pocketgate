/**
 * Which Hermes server answers at an address (D11), asked of the server, never the person.
 *
 * Only the dashboard serves `GET /api/health`, and its answer carries
 * `auth_required`; the API server serves `/health` and `/v1/health` instead.
 * No credential is sent for this probe.
 */

import type { Transport } from './gatewayBook';
import { tailnetUnreachable } from './tailnet';
import type { FetchLike } from './hermesClient';

/**
 * `signIn`: a dashboard reachable from the network is gated and wants a username
 * and password (D13); one bound to loopback takes its session token.
 */
export type Detection = { ok: true; transport: Transport; signIn?: boolean } | { ok: false; message: string };

export async function detectTransport(fetch: FetchLike, baseUrl: string): Promise<Detection> {
  let res;
  try {
    res = await fetch(`${baseUrl}/api/health`, { method: 'GET', headers: { Accept: 'application/json' } });
  } catch {
    return {
      ok: false,
      message:
        tailnetUnreachable(baseUrl, false) ??
        `Could not reach ${baseUrl}. Check that Hermes is running and that this device can reach it (for example, over Tailscale).`,
    };
  }
  if (res.ok) {
    try {
      const body = JSON.parse(await res.text()) as Record<string, unknown>;
      if (body && body.ok === true && 'auth_required' in body) {
        return { ok: true, transport: 'dashboard', signIn: body.auth_required === true };
      }
    } catch {
      // Not the dashboard's JSON: treat as the API server.
    }
  }
  return { ok: true, transport: 'api' };
}
