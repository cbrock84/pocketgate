import { describe, expect, it } from 'vitest';

import { DashboardLogin, SignInExpired, base64url, cookiesFrom, revokeSession, signIn, type PkceTools } from '../dashboardAuth';
import { DashboardClient } from '../dashboardClient';
import type { FetchInitLike, FetchLike, FetchResponseLike } from '../hermesClient';

/** Deterministic stand-ins: the fake server checks the challenge with the same "hash". */
const fakeHash = (data: Uint8Array) => Uint8Array.from(data).reverse();
const pkce: PkceTools = {
  randomBytes: (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 255),
  sha256: async (data) => fakeHash(data),
};
const enc = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

function res(status: number, body: unknown, headers: Record<string, string> = {}): FetchResponseLike {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { ok: status >= 200 && status < 300, status, text: async () => text, body: null, headers: { get: (n) => lower[n.toLowerCase()] ?? null } };
}

interface Call {
  url: string;
  init: FetchInitLike;
}

/** A gated Hermes dashboard, as hermes_cli/dashboard_auth/routes.py behaves. */
function gatedDashboard(opts: { providers?: unknown[]; badState?: boolean; webLogin?: boolean } = {}) {
  const calls: Call[] = [];
  let pending: { challenge: string; redirect: string; state: string } | null = null;
  let issued = 0;
  const live = new Set<string>();
  const refresh = new Set<string>(['rt-0']);
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    const auth = init.headers.Authorization ?? '';
    switch (`${init.method} ${u.pathname}`) {
      case 'GET /api/auth/providers':
        return res(200, { providers: opts.providers ?? [{ name: 'basic', display_name: 'Password', supports_password: true }] });
      case 'GET /auth/native/authorize': {
        if (u.searchParams.get('code_challenge_method') !== 'S256') return res(400, { detail: 'S256 only' });
        pending = {
          challenge: u.searchParams.get('code_challenge') ?? '',
          redirect: u.searchParams.get('redirect_uri') ?? '',
          state: u.searchParams.get('state') ?? '',
        };
        return res(302, '', { Location: '/login', 'Set-Cookie': 'hermes_pkce=broker-1; Path=/; HttpOnly; Secure; Expires=Wed, 21 Oct 2026 07:28:00 GMT' });
      }
      case 'POST /auth/password-login': {
        const b = JSON.parse(init.body ?? '{}') as Record<string, string>;
        if (b.username !== 'chris' || b.password !== 'pw') return res(401, { detail: 'Invalid credentials' });
        if (opts.webLogin || init.headers.Cookie !== 'hermes_pkce=broker-1' || !pending) return res(200, { ok: true, next: '/' });
        const state = opts.badState ? 'other' : pending.state;
        return res(200, { ok: true, next: `${pending.redirect}?code=gw-code&state=${state}` });
      }
      case 'POST /auth/native/token': {
        const b = JSON.parse(init.body ?? '{}') as Record<string, string>;
        if (b.code !== 'gw-code' || !pending || base64url(fakeHash(enc(b.code_verifier ?? ''))) !== pending.challenge) {
          return res(400, { detail: 'Invalid or expired authorization code.' });
        }
        pending = null;
        live.add('at-0');
        return res(200, { access_token: 'at-0', refresh_token: 'rt-0', token_type: 'Bearer', provider: 'basic' });
      }
      case 'POST /auth/native/refresh': {
        const b = JSON.parse(init.body ?? '{}') as Record<string, string>;
        if (!refresh.has(b.refresh_token ?? '')) return res(401, { error: 'session_expired' });
        refresh.delete(b.refresh_token ?? '');
        issued += 1;
        live.clear();
        live.add(`at-${issued}`);
        refresh.add(`rt-${issued}`);
        return res(200, { access_token: `at-${issued}`, refresh_token: `rt-${issued}`, provider: 'basic' });
      }
      case 'POST /api/auth/ws-ticket':
        return live.has(auth.replace('Bearer ', '')) ? res(200, { ticket: 'tk-1', ttl_seconds: 30 }) : res(401, { detail: 'expired' });
      case 'GET /api/sessions':
        return live.has(auth.replace('Bearer ', '')) ? res(200, { sessions: [{ id: 's1', title: 'One' }] }) : res(401, { detail: 'expired' });
      default:
        return res(404, { detail: 'Not Found' });
    }
  };
  return { calls, fetch, expireAccess: () => live.clear(), revokeRefresh: () => refresh.clear() };
}

const base = 'https://dash.example';

describe('dashboard sign-in (D13)', () => {
  it('signs in with PKCE, carries the flow cookie, and returns the bearer pair', async () => {
    const d = gatedDashboard();
    const tokens = await signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'pw' });
    expect(tokens).toEqual({ accessToken: 'at-0', refreshToken: 'rt-0', provider: 'basic' });
    const authorize = d.calls.find((c) => c.url.includes('/auth/native/authorize'));
    expect(authorize?.init.redirect).toBe('manual');
    expect(authorize?.url).toContain(`redirect_uri=${encodeURIComponent('http://127.0.0.1:7/pocketgate-callback')}`);
    // The password goes to the dashboard once, and to nothing else.
    expect(d.calls.filter((c) => (c.init.body ?? '').includes('"pw"')).map((c) => c.url)).toEqual([`${base}/auth/password-login`]);
    expect(d.calls.every((c) => c.url.startsWith(base))).toBe(true);
  });

  it('explains a wrong password', async () => {
    const d = gatedDashboard();
    await expect(signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'nope' })).rejects.toThrow(/did not accept/);
  });

  it('refuses a sign-in answer for a different flow', async () => {
    const d = gatedDashboard({ badState: true });
    await expect(signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'pw' })).rejects.toThrow(/different sign-in/);
    expect(d.calls.some((c) => c.url.endsWith('/auth/native/token'))).toBe(false);
  });

  it('says so when the server signed in its web page instead of the app', async () => {
    const d = gatedDashboard({ webLogin: true });
    await expect(signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'pw' })).rejects.toThrow(/web page/);
  });

  it('names the sign-in options when none takes a password', async () => {
    const d = gatedDashboard({ providers: [{ name: 'google', display_name: 'Google', supports_password: false }] });
    await expect(signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'pw' })).rejects.toThrow(/signs in with Google/);
  });

  it('refuses plain http before sending anything', async () => {
    const d = gatedDashboard();
    await expect(signIn({ baseUrl: 'http://dash.example', fetch: d.fetch, pkce, username: 'chris', password: 'pw' })).rejects.toThrow(/https/);
    expect(d.calls).toHaveLength(0);
  });

  it('reads cookie pairs from a joined Set-Cookie header', () => {
    expect(cookiesFrom(res(302, '', { 'Set-Cookie': 'a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Path=/, b=2; HttpOnly' }))).toBe('a=1; b=2');
  });
});

describe('a signed-in dashboard client', () => {
  async function signedIn(d: ReturnType<typeof gatedDashboard>) {
    const tokens = await signIn({ baseUrl: base, fetch: d.fetch, pkce, username: 'chris', password: 'pw' });
    const renewed: string[] = [];
    const login = new DashboardLogin({ baseUrl: base, fetch: d.fetch, tokens, onRenew: (t) => renewed.push(t.refreshToken) });
    return { login, renewed };
  }

  it('renews an expired access token once, saves the rotated pair, and retries', async () => {
    const d = gatedDashboard();
    const { login, renewed } = await signedIn(d);
    d.expireAccess();
    const client = new DashboardClient({ baseUrl: base, login, fetch: d.fetch, openSocket: () => { throw new Error('no socket'); } });
    expect((await client.listSessions()).map((s) => s.id)).toEqual(['s1']);
    expect(renewed).toEqual(['rt-1']);
    expect(login.accessToken).toBe('at-1');
  });

  it('shares one refresh between requests that expire together', async () => {
    const d = gatedDashboard();
    const { login, renewed } = await signedIn(d);
    d.expireAccess();
    await Promise.all([login.renew(), login.renew()]);
    expect(renewed).toEqual(['rt-1']);
  });

  it('asks the person to sign in again once the refresh token is refused', async () => {
    const d = gatedDashboard();
    const { login } = await signedIn(d);
    d.expireAccess();
    d.revokeRefresh();
    const client = new DashboardClient({ baseUrl: base, login, fetch: d.fetch, openSocket: () => { throw new Error('no socket'); } });
    await expect(client.listSessions()).rejects.toBeInstanceOf(SignInExpired);
  });

  it('opens the socket with a single-use ticket, never the access token', async () => {
    const d = gatedDashboard();
    const { login } = await signedIn(d);
    const opened: string[] = [];
    const client = new DashboardClient({
      baseUrl: base,
      login,
      fetch: d.fetch,
      openSocket: (url) => {
        opened.push(url);
        throw new Error('stop here');
      },
    });
    await expect(client.createSession('x')).rejects.toThrow();
    expect(opened).toEqual(['wss://dash.example/api/ws?ticket=tk-1']);
    expect(opened[0]).not.toContain('at-0');
  });

  it('asks a closed client for no connection ticket (D102)', async () => {
    const d = gatedDashboard();
    const { login } = await signedIn(d);
    const client = new DashboardClient({ baseUrl: base, login, fetch: d.fetch, openSocket: () => { throw new Error('no socket'); } });
    client.dispose();
    await expect(client.createSession('x')).rejects.toThrow(/closed/);
    expect(d.calls.filter((c) => c.url.includes('/api/auth/ws-ticket'))).toHaveLength(0);
  });
});

describe('signing a device out', () => {
  it('sends both tokens as the session cookies Hermes revokes on /auth/logout', async () => {
    const calls: Call[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return res(302, '', { location: '/login' });
    };
    const ok = await revokeSession({ baseUrl: 'https://d.example/', fetch, tokens: { accessToken: 'AT', refreshToken: 'RT', provider: 'basic' } });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://d.example/auth/logout');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers.Cookie).toBe('hermes_session_at=AT; hermes_session_rt=RT; hermes_session_provider=basic');
  });

  it('reports failure without throwing when the server is unreachable or refuses', async () => {
    const down: FetchLike = async () => {
      throw new Error('offline');
    };
    const tokens = { accessToken: 'AT', refreshToken: 'RT', provider: '' };
    expect(await revokeSession({ baseUrl: 'https://d.example', fetch: down, tokens })).toBe(false);
    expect(await revokeSession({ baseUrl: 'https://d.example', fetch: async () => res(403, {}), tokens })).toBe(false);
    expect(await revokeSession({ baseUrl: 'http://d.example', fetch: async () => res(302, ''), tokens })).toBe(false);
  });
});
