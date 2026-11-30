/**
 * Which Hermes server answers at an address (D11), asked of the server, never the person.
 *
 * Only the dashboard serves `GET /api/health`, and its answer carries
 * `auth_required`; the API server serves `/health` and `/v1/health` instead.
 * No credential is sent for this probe.
 */

import type { Transport } from './gatewayBook';
import type { FetchLike } from './hermesClient';

export type Detection = { ok: true; transport: Transport } | { ok: false; message: string };

export async function detectTransport(fetch: FetchLike, baseUrl: string): Promise<Detection> {
  let res;
  try {
    res = await fetch(`${baseUrl}/api/health`, { method: 'GET', headers: { Accept: 'application/json' } });
  } catch {
    return {
      ok: false,
      message: `Could not reach ${baseUrl}. Check that Hermes is running and that this phone can reach it (for example, over Tailscale).`,
    };
  }
  if (res.ok) {
    try {
      const body = JSON.parse(await res.text()) as Record<string, unknown>;
      if (body && body.ok === true && 'auth_required' in body) return { ok: true, transport: 'dashboard' };
    } catch {
      // Not the dashboard's JSON: treat as the API server.
    }
  }
  return { ok: true, transport: 'api' };
}
