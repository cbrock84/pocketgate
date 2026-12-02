/**
 * Signing in to a Hermes dashboard that is reachable from the network (D13).
 *
 * A dashboard bound to loopback (behind `tailscale serve`) takes its deployment
 * session token. One bound to a public interface is "gated": it accepts only a
 * signed-in user's session. Hermes offers native apps an RFC 8252 flow that
 * ends on a loopback redirect, which a phone cannot host, so the app runs the
 * flow itself: it starts the authorize step with PKCE and a 127.0.0.1
 * redirect_uri that nothing ever opens, signs in with the person's username and
 * password, reads the one-time code out of the redirect target the server
 * returns, and redeems it for bearer tokens. The password is used once and never
 * stored; the refresh token is kept, and rotated on every refresh.
 *
 * Read from hermes_cli/dashboard_auth/routes.py at Hermes commit 254349e4.
 */

import { HermesError, type FetchLike, type FetchResponseLike } from './hermesClient';

export interface DashboardTokens {
  accessToken: string;
  refreshToken: string;
  /** The sign-in provider that issued them; refresh is sent to it. */
  provider: string;
}

export interface PkceTools {
  randomBytes(count: number): Uint8Array;
  sha256(data: Uint8Array): Promise<Uint8Array>;
}

/** The refresh token stopped working; the person must sign in again. */
export class SignInExpired extends HermesError {
  constructor() {
    super('Your dashboard sign-in has expired. Remove this gateway in Settings and add it again to sign in.', 401);
    this.name = 'SignInExpired';
  }
}

/** Never opened: the code is read from the redirect target the server returns. */
const REDIRECT_URI = 'http://127.0.0.1:7/pocketgate-callback';

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

export function base64url(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += alphabet[c & 63];
  }
  return out;
}

function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return Uint8Array.from(out);
}

/**
 * `name=value` pairs from Set-Cookie, for runtimes without a cookie jar (the
 * live test in Node). On a phone the system cookie store carries the cookie and
 * the response hides this header, which is also fine.
 */
export function cookiesFrom(res: FetchResponseLike): string | undefined {
  const raw = res.headers?.get('set-cookie');
  if (!raw) return undefined;
  // Several cookies arrive joined by ", "; an Expires date also holds ", " but is never followed by name=.
  const pairs = raw
    .split(/,(?=\s*[^;,=\s]+=)/)
    .map((c) => c.split(';')[0]?.trim())
    .filter((c): c is string => !!c && c.includes('='));
  return pairs.length > 0 ? pairs.join('; ') : undefined;
}

async function detailOf(res: FetchResponseLike): Promise<string | undefined> {
  try {
    const b = obj(JSON.parse(await res.text()));
    return str(b.detail) ?? str(b.error);
  } catch {
    return undefined;
  }
}

function tokensFrom(body: unknown): DashboardTokens {
  const b = obj(body);
  const accessToken = str(b.access_token);
  const refreshToken = str(b.refresh_token);
  if (!accessToken || !refreshToken) throw new HermesError('The dashboard signed you in but returned no tokens.');
  return { accessToken, refreshToken, provider: str(b.provider) ?? '' };
}

export interface SignInOptions {
  baseUrl: string;
  fetch: FetchLike;
  pkce: PkceTools;
  username: string;
  password: string;
}

/** Username and password in, bearer tokens out. The password goes only to `baseUrl`. */
export async function signIn(o: SignInOptions): Promise<DashboardTokens> {
  const base = o.baseUrl.replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) throw new HermesError('Pocketgate only connects over https:// (D4).');
  const reach = (e: unknown): never => {
    if (e instanceof HermesError) throw e;
    throw new HermesError(`Could not reach ${base}. Check that the dashboard is running and reachable from this device.`);
  };

  // 1. Which password provider to sign in with.
  const providersRes = await o.fetch(`${base}/api/auth/providers`, { method: 'GET', headers: { Accept: 'application/json' } }).catch(reach);
  if (!providersRes.ok) throw new HermesError(`The dashboard did not list its sign-in options (HTTP ${providersRes.status}).`, providersRes.status);
  let listed: Json[] = [];
  try {
    const b = obj(JSON.parse(await providersRes.text()));
    listed = Array.isArray(b.providers) ? (b.providers as unknown[]).map(obj) : [];
  } catch {
    // Not JSON: handled as an empty list below.
  }
  const provider = listed.find((p) => p.supports_password === true);
  const providerName = str(provider?.name);
  if (!providerName) {
    const names = listed.map((p) => str(p.display_name) ?? str(p.name)).filter(Boolean);
    throw new HermesError(
      names.length > 0
        ? `This dashboard signs in with ${names.join(', ')}. Pocketgate can sign in with a username and password only, for now.`
        : 'This dashboard offers no username and password sign-in.',
    );
  }

  // 2. Start the native flow. The server answers with a redirect to its login form and a cookie
  //    that ties the next step to this flow; the redirect itself is not needed.
  const verifier = base64url(o.pkce.randomBytes(32));
  const challenge = base64url(await o.pkce.sha256(utf8(verifier)));
  const state = base64url(o.pkce.randomBytes(16));
  const query = [
    `provider=${encodeURIComponent(providerName)}`,
    `code_challenge=${challenge}`,
    'code_challenge_method=S256',
    `redirect_uri=${encodeURIComponent(REDIRECT_URI)}`,
    `state=${state}`,
  ].join('&');
  const authorize = await o
    .fetch(`${base}/auth/native/authorize?${query}`, {
      method: 'GET',
      headers: { Accept: 'text/html' },
      redirect: 'manual',
      credentials: 'include',
    })
    .catch(reach);
  if (authorize.status >= 400) {
    throw new HermesError((await detailOf(authorize)) ?? `The dashboard refused to start sign-in (HTTP ${authorize.status}).`, authorize.status);
  }
  const cookie = cookiesFrom(authorize);

  // 3. Username and password. The answer names the redirect target, which carries the code.
  const loginHeaders: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (cookie) loginHeaders.Cookie = cookie;
  const login = await o
    .fetch(`${base}/auth/password-login`, {
      method: 'POST',
      headers: loginHeaders,
      body: JSON.stringify({ provider: providerName, username: o.username, password: o.password }),
      credentials: 'include',
    })
    .catch(reach);
  if (login.status === 401) throw new HermesError('The dashboard did not accept that username and password.', 401);
  if (login.status === 429) throw new HermesError('Too many sign-in attempts. Wait a minute, then try again.', 429);
  if (!login.ok) throw new HermesError((await detailOf(login)) ?? `Sign-in failed with HTTP ${login.status}.`, login.status);
  let next = '';
  try {
    next = str(obj(JSON.parse(await login.text())).next) ?? '';
  } catch {
    // Handled below.
  }
  const params = parseQuery(next);
  if (!next.startsWith(REDIRECT_URI) || !params.code) {
    throw new HermesError('The dashboard signed you in to its web page instead of the app. Update Hermes, then try again.');
  }
  if (params.state !== state) throw new HermesError('The dashboard answered a different sign-in. Try again.');

  // 4. Redeem the one-time code with the PKCE verifier.
  const token = await o
    .fetch(`${base}/auth/native/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code: params.code, code_verifier: verifier }),
    })
    .catch(reach);
  if (!token.ok) throw new HermesError((await detailOf(token)) ?? `Sign-in could not finish (HTTP ${token.status}).`, token.status);
  const tokens = tokensFrom(JSON.parse(await token.text()));
  return { ...tokens, provider: tokens.provider || providerName };
}

function parseQuery(url: string): Record<string, string> {
  const q = url.split('?')[1] ?? '';
  const out: Record<string, string> = {};
  for (const part of q.split('&')) {
    const [k, v] = part.split('=');
    if (k) out[decodeURIComponent(k)] = decodeURIComponent((v ?? '').replace(/\+/g, ' '));
  }
  return out;
}

/**
 * The tokens of one signed-in gateway. An expired access token is renewed with
 * the refresh token, once at a time; the rotated pair is handed to `onRenew` so
 * it can be saved.
 */
export class DashboardLogin {
  private current: DashboardTokens;
  private renewing: Promise<void> | null = null;

  constructor(
    private readonly o: { baseUrl: string; fetch: FetchLike; tokens: DashboardTokens; onRenew?: (tokens: DashboardTokens) => void },
  ) {
    this.current = o.tokens;
  }

  get accessToken(): string {
    return this.current.accessToken;
  }

  renew(): Promise<void> {
    if (!this.renewing) {
      this.renewing = this.refresh().finally(() => {
        this.renewing = null;
      });
    }
    return this.renewing;
  }

  private async refresh(): Promise<void> {
    const base = this.o.baseUrl.replace(/\/+$/, '');
    let res;
    try {
      res = await this.o.fetch(`${base}/auth/native/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refresh_token: this.current.refreshToken, provider: this.current.provider }),
      });
    } catch {
      throw new HermesError(`Could not reach ${base}. Check that the dashboard is running and reachable from this device.`);
    }
    if (res.status === 401 || res.status === 400) throw new SignInExpired();
    if (!res.ok) throw new HermesError((await detailOf(res)) ?? `Renewing the sign-in failed with HTTP ${res.status}.`, res.status);
    const next = tokensFrom(JSON.parse(await res.text()));
    this.current = { ...next, provider: next.provider || this.current.provider };
    this.o.onRenew?.(this.current);
  }
}

/**
 * Sign this device out on the server: Hermes revokes the refresh and access
 * tokens it finds in its session cookies, so they are sent as those cookies.
 * Best effort: a device that is offline still forgets its tokens locally.
 */
export async function revokeSession(o: { baseUrl: string; fetch: FetchLike; tokens: DashboardTokens }): Promise<boolean> {
  const base = o.baseUrl.replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) return false;
  const cookie = [`hermes_session_at=${o.tokens.accessToken}`, `hermes_session_rt=${o.tokens.refreshToken}`];
  if (o.tokens.provider) cookie.push(`hermes_session_provider=${o.tokens.provider}`);
  try {
    const res = await o.fetch(`${base}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie.join('; '), Accept: 'application/json' },
      redirect: 'manual',
    });
    // Hermes answers with a redirect to its login page once the tokens are revoked.
    return res.status < 400;
  } catch {
    return false;
  }
}
