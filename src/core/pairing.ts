/**
 * Pairing links (D14): a QR code or link that fills in the connect form.
 *
 *   pocketgate://connect?v=1&url=<https>&a=<access token>&r=<refresh token>&pv=<provider>[&u=<username>][&n=<name>]
 *   pocketgate://connect?v=1&url=<https>&k=<session token or API key>[&n=<name>]
 *   pocketgate://connect?v=1&url=<https>&u=<username>&p=<password>[&n=<name>]   (last resort)
 *
 * `tools/pocketgate-pair.py` signs in on the server and prints the first form as
 * a QR code, so no password is typed or shown. Each code is one device's own
 * sign-in: Hermes ends a sign-in whose refresh token two devices rotate.
 * The password form exists for servers where that command cannot run; the app
 * signs in once with it and keeps only the resulting tokens.
 * Pure TS: parsed by hand, not with `URL`.
 */
import { normalizeBaseUrl } from './url';

export type Pairing =
  | { kind: 'tokens'; baseUrl: string; accessToken: string; refreshToken: string; provider: string; username: string; name: string }
  | { kind: 'signIn'; baseUrl: string; username: string; password: string; name: string }
  | { kind: 'key'; baseUrl: string; key: string; name: string };

export type PairingParse = { ok: true; pairing: Pairing } | { ok: false; message: string };

const PREFIX = /^pocketgate:\/\/connect\/?\?/i;

/** Parse the query of a pairing link, or the route params Expo Router hands the connect screen. */
export function parsePairing(input: string | Record<string, string | string[] | undefined>): PairingParse {
  const params = typeof input === 'string' ? queryOf(input) : flatten(input);
  if (params === null) return { ok: false, message: 'That QR code is not a Pocketgate sign-in code.' };
  const version = params.v ?? '1';
  if (version !== '1') return { ok: false, message: 'That code is from a newer Pocketgate. Update the app and scan it again.' };
  const url = params.url;
  if (url === undefined || url === '') return { ok: false, message: 'That code has no server address.' };
  const check = normalizeBaseUrl(url);
  if (!check.ok) return check;
  const name = (params.n ?? '').slice(0, 40);
  const key = params.k ?? '';
  const username = params.u ?? '';
  const password = params.p ?? '';
  const access = params.a ?? '';
  const refresh = params.r ?? '';
  if (access !== '' && refresh !== '') {
    return {
      ok: true,
      pairing: { kind: 'tokens', baseUrl: check.baseUrl, accessToken: access, refreshToken: refresh, provider: params.pv ?? '', username, name },
    };
  }
  if (username !== '' && password !== '') {
    return { ok: true, pairing: { kind: 'signIn', baseUrl: check.baseUrl, username, password, name } };
  }
  if (key !== '') return { ok: true, pairing: { kind: 'key', baseUrl: check.baseUrl, key, name } };
  return { ok: false, message: 'That code has an address but no sign-in.' };
}

/** True when route params look like a pairing link, so the connect screen knows to use them. */
export function hasPairingParams(params: Record<string, string | string[] | undefined>): boolean {
  return typeof params.url === 'string' && params.url !== '';
}

function queryOf(link: string): Record<string, string> | null {
  const trimmed = link.trim();
  if (!PREFIX.test(trimmed)) return null;
  const query = trimmed.replace(PREFIX, '').split('#')[0] ?? '';
  const out: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (part === '') continue;
    const eq = part.indexOf('=');
    const rawKey = eq === -1 ? part : part.slice(0, eq);
    const rawValue = eq === -1 ? '' : part.slice(eq + 1);
    const key = decode(rawKey);
    const value = decode(rawValue);
    if (key === null || value === null) return null;
    if (!(key in out)) out[key] = value;
  }
  return out;
}

function flatten(params: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    const first = Array.isArray(v) ? v[0] : v;
    if (typeof first === 'string') out[k] = first;
  }
  return out;
}

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}
