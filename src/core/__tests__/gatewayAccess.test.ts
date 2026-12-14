import { describe, expect, it } from 'vitest';

import { revokeSession } from '../dashboardAuth';
import { DashboardClient } from '../dashboardClient';
import {
  accessFromForm,
  accessHeaders,
  attachesTo,
  checkAccess,
  formFromAccess,
  headerNameProblem,
  headerValueProblem,
  MAX_PROXY_HEADERS,
  parseAccess,
  sameAccess,
  socketHeaders,
  withAccess,
  type GatewayAccess,
} from '../gatewayAccess';
import type { FetchInitLike, FetchLike } from '../hermesClient';
import { FakeServer, tick } from './fakeDashboard';

const BASE = 'https://dash.example.com';
const access: GatewayAccess = {
  cloudflare: { clientId: 'abc123.access', clientSecret: 'cf-secret-value' },
  headers: [{ name: 'X-Proxy-Key', value: 'proxy-secret' }],
};

function recorder() {
  const calls: { url: string; init: FetchInitLike }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => '{}', body: null };
  };
  return { calls, fetch };
}

describe('header names and values (D103)', () => {
  it('refuses names Pocketgate or the HTTP stack owns, in any case', () => {
    for (const name of ['Authorization', 'cookie', 'HOST', 'Content-Length', 'Proxy-Authorization', 'Sec-WebSocket-Key', 'Last-Event-ID', 'Idempotency-Key', 'Transfer-Encoding', 'Origin']) {
      expect(headerNameProblem(name), name).toMatch(/never sends/);
    }
    expect(headerNameProblem('cf-access-client-secret')).toMatch(/own fields/);
  });

  it('refuses names with spaces, separators, line breaks or hidden characters', () => {
    expect(headerNameProblem('X Proxy')).toMatch(/letters, digits/);
    expect(headerNameProblem('X-A:b')).toMatch(/letters, digits/);
    expect(headerNameProblem('X-A\r\nInjected')).toMatch(/hidden or line-break/);
    expect(headerNameProblem('X-​Key')).toMatch(/hidden/);
    expect(headerNameProblem('')).toMatch(/Enter/);
    expect(headerNameProblem('X'.repeat(65))).toMatch(/64/);
    expect(headerNameProblem('X-Proxy-Key')).toBeNull();
  });

  it('refuses values with CR, LF, hidden or non-ASCII characters', () => {
    expect(headerValueProblem('a\r\nSet-Cookie: x')).toMatch(/line break/);
    expect(headerValueProblem('a\nb')).toMatch(/line break/);
    expect(headerValueProblem('to‮ken')).toMatch(/hidden/);
    expect(headerValueProblem('a b')).toMatch(/hidden/);
    expect(headerValueProblem('tab\there')).toMatch(/cannot carry/);
    expect(headerValueProblem('café')).toMatch(/cannot carry/);
    expect(headerValueProblem('   ')).toMatch(/Enter/);
    expect(headerValueProblem('Bearer abc.def-123_=')).toBeNull();
  });

  it('caps the number of headers and refuses the same name twice', () => {
    const many = Array.from({ length: MAX_PROXY_HEADERS + 1 }, (_, i) => ({ name: `X-H${i}`, value: 'v' }));
    expect(checkAccess({ headers: many })).toMatchObject({ ok: false });
    expect(checkAccess({ headers: [{ name: 'X-A', value: '1' }, { name: 'x-a', value: '2' }] })).toMatchObject({ ok: false, message: expect.stringMatching(/twice/) });
    expect(checkAccess(access)).toEqual({ ok: true });
  });
});

describe('only this gateway gets the headers (D103)', () => {
  it('matches the same scheme, host and port, under the gateway path', () => {
    expect(attachesTo(`${BASE}/api/sessions`, BASE)).toBe(true);
    expect(attachesTo('wss://dash.example.com/api/ws?ticket=t', BASE)).toBe(true);
    expect(attachesTo('https://DASH.example.com/x', BASE)).toBe(true);
    expect(attachesTo('https://dash.example.com.evil.net/x', BASE)).toBe(false);
    expect(attachesTo('https://evil.net/https://dash.example.com/', BASE)).toBe(false);
    expect(attachesTo('https://dash.example.com:8443/x', BASE)).toBe(false);
    expect(attachesTo('http://dash.example.com/x', BASE)).toBe(false);
    expect(attachesTo('https://dash.example.com@evil.net/x', BASE)).toBe(false);
    expect(attachesTo('https://ntfy.sh/pg-topic', BASE)).toBe(false);
    expect(attachesTo('https://api.pushover.net/1/messages.json', BASE)).toBe(false);
    // A gateway under a path does not lend its headers to a sibling path on the same host.
    expect(attachesTo('https://h.example.com/hermes/api', 'https://h.example.com/hermes')).toBe(true);
    expect(attachesTo('https://h.example.com/hermes-other/api', 'https://h.example.com/hermes')).toBe(false);
  });

  it('adds the headers to gateway requests only', async () => {
    const r = recorder();
    const fetch = withAccess(r.fetch, BASE, access);
    await fetch(`${BASE}/api/status`, { method: 'GET', headers: { Authorization: 'Bearer gw' } });
    await fetch('https://ntfy.sh/topic', { method: 'POST', headers: {} });
    await fetch('https://other-gateway.example.com/api/status', { method: 'GET', headers: { Authorization: 'Bearer other' } });
    expect(r.calls[0]!.init.headers).toEqual({
      'X-Proxy-Key': 'proxy-secret',
      'CF-Access-Client-Id': 'abc123.access',
      'CF-Access-Client-Secret': 'cf-secret-value',
      Authorization: 'Bearer gw',
    });
    expect(r.calls[1]!.init.headers).toEqual({});
    expect(r.calls[2]!.init.headers).toEqual({ Authorization: 'Bearer other' });
  });

  it('gives the websocket the headers only for this gateway', () => {
    expect(socketHeaders('wss://dash.example.com/api/ws?ticket=t', BASE, access)).toMatchObject({ 'CF-Access-Client-Secret': 'cf-secret-value' });
    expect(socketHeaders('wss://elsewhere.example.com/api/ws', BASE, access)).toBeNull();
    expect(socketHeaders('wss://dash.example.com/api/ws', BASE, undefined)).toBeNull();
  });

  it('sends nothing extra when there is no access entry, or a broken one', async () => {
    const r = recorder();
    expect(withAccess(r.fetch, BASE, undefined)).toBe(r.fetch);
    expect(accessHeaders({ headers: [{ name: 'Cookie', value: 'x' }] })).toEqual({});
  });

  it('carries them on a dashboard’s REST calls and the ticket it opens the websocket with', async () => {
    const r = recorder();
    const server = new FakeServer();
    const opened: string[] = [];
    const dashboard = new DashboardClient({
      baseUrl: `${BASE}/`,
      token: 'tok',
      fetch: withAccess(r.fetch, BASE, access),
      openSocket: (url) => {
        opened.push(url);
        return server.open(url);
      },
      retryDelaysMs: [0],
      timers: { readyMs: 200, callMs: 200 },
    });
    await dashboard.listSessions().catch(() => undefined);
    await tick();
    expect(r.calls.length).toBeGreaterThan(0);
    for (const c of r.calls) {
      expect(c.url.startsWith(BASE)).toBe(true);
      expect(c.init.headers['CF-Access-Client-Secret']).toBe('cf-secret-value');
      expect(c.init.headers['X-Proxy-Key']).toBe('proxy-secret');
    }
    dashboard.dispose();
  });

  it('carries them when a forgotten gateway’s session is ended', async () => {
    const r = recorder();
    await revokeSession({ baseUrl: BASE, fetch: withAccess(r.fetch, BASE, access), tokens: { accessToken: 'a', refreshToken: 'r', provider: 'basic' } });
    expect(r.calls.length).toBe(1);
    expect(r.calls[0]!.init.headers['CF-Access-Client-Id']).toBe('abc123.access');
  });
});

describe('the access form (D103)', () => {
  it('never shows saved values, and an empty field keeps what was saved', () => {
    const form = formFromAccess(access);
    expect(form.cloudflare).toEqual({ on: true, clientId: '', clientSecret: '' });
    expect(form.headers).toEqual([{ name: 'X-Proxy-Key', value: '', saved: 0 }]);
    expect(JSON.stringify(form)).not.toContain('secret');
    expect(accessFromForm(access, form)).toEqual({ ok: true, access });
  });

  it('replaces a value that is typed, and drops the token when switched off', () => {
    const form = formFromAccess(access);
    const next = { cloudflare: { ...form.cloudflare, on: false }, headers: [{ ...form.headers[0]!, value: 'new' }] };
    expect(accessFromForm(access, next)).toEqual({ ok: true, access: { headers: [{ name: 'X-Proxy-Key', value: 'new' }] } });
  });

  it('asks for a value that was never saved, and refuses a bad row', () => {
    const fresh = formFromAccess(undefined);
    expect(accessFromForm(undefined, { ...fresh, headers: [{ name: 'X-Key', value: '' }] })).toMatchObject({ ok: false, message: expect.stringMatching(/Enter/) });
    expect(accessFromForm(undefined, { ...fresh, headers: [{ name: 'Authorization', value: 'Bearer x' }] })).toMatchObject({ ok: false });
    // A row saved for another address has no saved value to keep.
    expect(accessFromForm(undefined, formFromAccess(access))).toMatchObject({ ok: false });
  });

  it('saves nothing for an empty form', () => {
    expect(accessFromForm(access, { cloudflare: { on: false, clientId: '', clientSecret: '' }, headers: [] })).toEqual({ ok: true, access: undefined });
  });
});

describe('reading what was stored (D103)', () => {
  it('keeps valid entries and leaves out anything that would not pass the checks', () => {
    expect(parseAccess(access)).toEqual(access);
    expect(parseAccess({ headers: [{ name: 'Cookie', value: 'x' }, { name: 'X-Ok', value: 'y' }] })).toEqual({ headers: [{ name: 'X-Ok', value: 'y' }] });
    expect(parseAccess({ cloudflare: { clientId: 'a\nb', clientSecret: 's' } })).toBeUndefined();
    expect(parseAccess('nope')).toBeUndefined();
    expect(parseAccess({})).toBeUndefined();
  });

  it('compares entries field for field', () => {
    expect(sameAccess(undefined, {})).toBe(true);
    expect(sameAccess(access, JSON.parse(JSON.stringify(access)))).toBe(true);
    expect(sameAccess(access, { ...access, headers: [{ name: 'X-Proxy-Key', value: 'other' }] })).toBe(false);
  });
});
