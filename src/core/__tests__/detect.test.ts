import { describe, expect, it } from 'vitest';

import { detectTransport } from '../detect';
import type { FetchLike } from '../hermesClient';

const respond =
  (status: number, body: string, seen: { headers: Record<string, string> }[] = []): FetchLike =>
  async (_url, init) => {
    seen.push({ headers: init.headers });
    return { ok: status < 400, status, text: async () => body, body: null };
  };

describe('detecting the server (D11)', () => {
  it('recognizes the dashboard by its /api/health answer', async () => {
    const r = await detectTransport(respond(200, JSON.stringify({ ok: true, version: '1', auth_required: true })), 'https://h');
    expect(r).toEqual({ ok: true, transport: 'dashboard', signIn: true });
  });

  it('asks for a sign-in only when the dashboard is gated (D13)', async () => {
    const r = await detectTransport(respond(200, JSON.stringify({ ok: true, version: '1', auth_required: false })), 'https://h');
    expect(r).toEqual({ ok: true, transport: 'dashboard', signIn: false });
  });

  it('falls back to the API server when /api/health is missing or is not the dashboard', async () => {
    expect(await detectTransport(respond(404, 'Not Found'), 'https://h')).toEqual({ ok: true, transport: 'api' });
    expect(await detectTransport(respond(200, '<html>'), 'https://h')).toEqual({ ok: true, transport: 'api' });
    expect(await detectTransport(respond(200, JSON.stringify({ ok: true })), 'https://h')).toEqual({ ok: true, transport: 'api' });
  });

  it('reports an unreachable address', async () => {
    const r = await detectTransport(async () => Promise.reject(new Error('net')), 'https://h');
    expect(r.ok).toBe(false);
  });

  it('sends no credential with the probe', async () => {
    const seen: { headers: Record<string, string> }[] = [];
    await detectTransport(respond(404, '', seen), 'https://h');
    expect(Object.keys(seen[0]!.headers).map((k) => k.toLowerCase())).not.toContain('authorization');
  });
});
