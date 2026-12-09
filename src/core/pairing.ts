/**
 * Pairing codes (D14, D52): a QR code that fills in the connect form.
 *
 *   PGATE1:scan-inside-pocketgate?v=1&url=<https>&a=<access token>&r=<refresh token>&pv=<provider>[&u=<username>][&n=<name>]
 *   PGATE1:scan-inside-pocketgate?v=1&url=<https>&k=<session token or API key>[&n=<name>]
 *   PGATE1:scan-inside-pocketgate?v=1&url=<https>&u=<username>&p=<password>[&n=<name>]   (last resort)
 *
 * The code is deliberately not a link (D52). A `pocketgate://` link scanned
 * with the phone's own camera is handed to whichever installed app claims that
 * scheme, sign-in and all; plain text is handed to nobody. The words after the
 * colon are what a camera app previews, so they say where to scan instead.
 * Codes are read only inside the app: by its scanner or pasted. The older
 * `pocketgate://connect?` text is still read there, so a server with an old
 * copy of the script keeps working, but a link opened from outside the app is
 * refused (`outsideLinkNotice`).
 *
 * `tools/pocketgate-pair.py` signs in on the server and prints the first form as
 * a QR code, so no password is typed or shown. Each code is one device's own
 * sign-in: Hermes ends a sign-in whose refresh token two devices rotate.
 * The password form exists for servers where that command cannot run; the app
 * signs in once with it and keeps only the resulting tokens.
 * Pure TS: parsed by hand, not with `URL`.
 */
import type { GatewayBook } from './gatewayBook';
import { normalizeBaseUrl } from './url';

export type Pairing =
  | { kind: 'tokens'; baseUrl: string; accessToken: string; refreshToken: string; provider: string; username: string; name: string }
  | { kind: 'signIn'; baseUrl: string; username: string; password: string; name: string }
  | { kind: 'key'; baseUrl: string; key: string; name: string };

export type PairingParse = { ok: true; pairing: Pairing } | { ok: false; message: string };

const PREFIX = /^(?:PGATE1:[a-z-]*|pocketgate:\/\/connect\/?)\?/i;

/** Parse the query of a pairing link, or the route params Expo Router hands the connect screen. */
export function parsePairing(input: string | Record<string, string | string[] | undefined>): PairingParse {
  const params = typeof input === 'string' ? queryOf(input) : flatten(input);
  if (params === null) return { ok: false, message: notPairingMessage(typeof input === 'string' ? input : '') };
  const version = params.v ?? '1';
  if (version !== '1') return { ok: false, message: 'That code is from a newer Pocketgate. Update the app and scan it again.' };
  const url = params.url;
  if (url === undefined || url === '') return { ok: false, message: 'That code has no gateway address.' };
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

export const OUTSIDE_LINK_MESSAGE =
  'Pocketgate does not open sign-in links from other apps. Tap Scan QR code and scan the code here, or paste it.';

/**
 * What to tell the person when the connect screen was opened by a link from
 * another app that carries a sign-in, or null when it was not (D52). The
 * sign-in in such a link is never used.
 */
export function outsideLinkNotice(params: Record<string, string | string[] | undefined>): string | null {
  return hasPairingParams(params) ? OUTSIDE_LINK_MESSAGE : null;
}

/** True when route params look like a pairing link. */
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

/** Why a string is not a usable code, in the words that point to the fix. */
function notPairingMessage(text: string): string {
  const trimmed = text.trim();
  if (PREFIX.test(trimmed)) {
    return 'That Pocketgate code did not read cleanly.';
  }
  if (/^https?:\/\//i.test(trimmed)) return 'That QR code is a web address, not a Pocketgate sign-in code.';
  return 'That QR code is not a Pocketgate sign-in code.';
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

/**
 * What the confirm step shows before a scanned code or opened link is used
 * (security pass, D31). Nothing is sent to the code's server until the person
 * confirms: a link from a web page or message could otherwise point the app at
 * a server someone else runs, and every later prompt and file would go there.
 */
export interface PairingReview {
  /** Host and port, as the app will contact it. The largest thing on the sheet. */
  host: string;
  path: string;
  /** The `n=` label, which whoever made the code chose. Shown as a suggestion only. */
  suggestedName: string;
  /** Name of the saved gateway whose sign-in this replaces, or null for a new server. */
  replaces: string | null;
  signIn: string;
}

export function reviewPairing(p: Pairing, book: GatewayBook): PairingReview {
  const rest = p.baseUrl.replace(/^https:\/\//i, '');
  const slash = rest.indexOf('/');
  const host = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? '' : rest.slice(slash);
  const existing = book.gateways.find((g) => g.baseUrl === p.baseUrl);
  const who = p.kind === 'key' ? '' : p.username;
  const signIn =
    p.kind === 'tokens'
      ? who
        ? `Signed-in session for ${who}`
        : 'Signed-in session'
      : p.kind === 'signIn'
        ? `Username and password for ${who}`
        : 'Key';
  return { host, path, suggestedName: p.name, replaces: existing?.name ?? null, signIn };
}
