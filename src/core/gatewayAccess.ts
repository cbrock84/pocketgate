/**
 * Extra sign-in for an access proxy in front of one gateway (1.3, D98, D103):
 * a Cloudflare Access service token and up to MAX_PROXY_HEADERS custom
 * headers. Saved with the gateway in the keychain book, and sent only on
 * requests to that gateway's own address (`attachesTo`): REST, streams, the
 * websocket upgrade, file reads, sign-in and sign-out. Never to another
 * gateway or any other host.
 *
 * Pure TypeScript: header names and values are checked by hand.
 */
import { revealHidden } from './hiddenText';
import type { FetchLike } from './hermesClient';

export interface ProxyHeader {
  name: string;
  value: string;
}

export interface GatewayAccess {
  /** A Cloudflare Access service token, sent as CF-Access-Client-Id and CF-Access-Client-Secret. */
  cloudflare?: { clientId: string; clientSecret: string };
  /** Headers an auth proxy in front of the gateway asks for. */
  headers?: ProxyHeader[];
}

/** The most custom headers one gateway keeps. */
export const MAX_PROXY_HEADERS = 4;
export const MAX_HEADER_NAME = 64;
export const MAX_HEADER_VALUE = 2048;

export const CF_CLIENT_ID = 'CF-Access-Client-Id';
export const CF_CLIENT_SECRET = 'CF-Access-Client-Secret';

/**
 * Names Pocketgate sets itself, that the HTTP stack owns, or that would carry a
 * credential somewhere the person did not mean it to go. Compared lower-cased.
 */
const RESERVED = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'cookie2',
  'set-cookie',
  'host',
  'content-length',
  'content-type',
  'content-encoding',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'expect',
  'accept',
  'accept-encoding',
  'accept-charset',
  'origin',
  'referer',
  'user-agent',
  'date',
  'via',
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'last-event-id',
  'idempotency-key',
  'cache-control',
  'pragma',
  'range',
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  // The Cloudflare token has fields of its own, so it is never split across two places.
  CF_CLIENT_ID.toLowerCase(),
  CF_CLIENT_SECRET.toLowerCase(),
]);
/** Whole families: browser-only, websocket handshake, proxy hop headers, HTTP/2 pseudo-headers. */
const RESERVED_PREFIX = /^(?:sec-|proxy-|:)/;
/** RFC 9110 token characters. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Visible ASCII and the plain space, nothing else: no CR, LF, tab, controls or non-ASCII. */
const VALUE = /^[\x20-\x7e]*$/;

export type AccessCheck = { ok: true } | { ok: false; message: string };

/** Why a header name cannot be used, or null. */
export function headerNameProblem(raw: string): string | null {
  const name = raw.trim();
  if (name === '') return 'Enter a header name.';
  if (/[\r\n]/.test(raw) || revealHidden(raw).hidden > 0) return 'That header name has hidden or line-break characters.';
  if (name.length > MAX_HEADER_NAME) return `Header names can be up to ${MAX_HEADER_NAME} characters.`;
  if (!TOKEN.test(name)) return 'Header names can use letters, digits and - only, with no spaces.';
  const lower = name.toLowerCase();
  if (lower === CF_CLIENT_ID.toLowerCase() || lower === CF_CLIENT_SECRET.toLowerCase()) {
    return 'Put a Cloudflare Access token in its own fields above.';
  }
  if (RESERVED.has(lower) || RESERVED_PREFIX.test(lower)) return `Pocketgate never sends a custom ${name} header.`;
  return null;
}

/** Why a header value cannot be used, or null. */
export function headerValueProblem(raw: string, what = 'header value'): string | null {
  if (raw.trim() === '') return `Enter the ${what}.`;
  if (/[\r\n]/.test(raw)) return `That ${what} has a line break.`;
  if (revealHidden(raw).hidden > 0) return `That ${what} has hidden characters.`;
  if (!VALUE.test(raw)) return `That ${what} has characters a header cannot carry. Use plain letters, digits and symbols.`;
  if (raw.length > MAX_HEADER_VALUE) return `That ${what} is longer than ${MAX_HEADER_VALUE} characters.`;
  return null;
}

/** Whether a whole access entry can be saved and sent. */
export function checkAccess(access: GatewayAccess | undefined): AccessCheck {
  if (!access) return { ok: true };
  const cf = access.cloudflare;
  if (cf) {
    const problem = headerValueProblem(cf.clientId, 'client ID') ?? headerValueProblem(cf.clientSecret, 'client secret');
    if (problem) return { ok: false, message: problem };
  }
  const headers = access.headers ?? [];
  if (headers.length > MAX_PROXY_HEADERS) return { ok: false, message: `Pocketgate keeps up to ${MAX_PROXY_HEADERS} headers for each gateway.` };
  const seen = new Set<string>();
  for (const h of headers) {
    const problem = headerNameProblem(h.name) ?? headerValueProblem(h.value);
    if (problem) return { ok: false, message: problem };
    const lower = h.name.trim().toLowerCase();
    if (seen.has(lower)) return { ok: false, message: `${h.name.trim()} is listed twice.` };
    seen.add(lower);
  }
  return { ok: true };
}

/** An access entry with nothing in it is no entry, so a book without one writes back unchanged. */
export function isEmptyAccess(access: GatewayAccess | undefined): boolean {
  return !access || (!access.cloudflare && (access.headers ?? []).length === 0);
}

/** The headers this gateway's proxy asks for. Empty when there are none. */
export function accessHeaders(access: GatewayAccess | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!access || !checkAccess(access).ok) return out;
  for (const h of access.headers ?? []) out[h.name.trim()] = h.value;
  if (access.cloudflare) {
    out[CF_CLIENT_ID] = access.cloudflare.clientId;
    out[CF_CLIENT_SECRET] = access.cloudflare.clientSecret;
  }
  return out;
}

/** Same access entry, field for field. A change reopens the gateway so the new headers are used. */
export function sameAccess(a: GatewayAccess | undefined, b: GatewayAccess | undefined): boolean {
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}

function normalized(a: GatewayAccess | undefined): GatewayAccess | null {
  if (isEmptyAccess(a)) return null;
  return {
    ...(a!.cloudflare ? { cloudflare: { clientId: a!.cloudflare.clientId, clientSecret: a!.cloudflare.clientSecret } } : {}),
    ...((a!.headers ?? []).length > 0 ? { headers: a!.headers!.map((h) => ({ name: h.name, value: h.value })) } : {}),
  };
}

/**
 * Whether a request URL is on this gateway: the same scheme, host and port,
 * and under its path. `wss://` is matched as `https://`. Parsed by hand; a URL
 * with userinfo, a backslash or anything odd in the authority never matches.
 * Nor does a path that a server or proxy could resolve outside the gateway's
 * path: a `.` or `..` segment (also with `;` parameters), a percent-encoded
 * dot, slash or backslash (any case), a backslash, or an empty segment (`//`)
 * before the last one.
 */
export function attachesTo(url: string, baseUrl: string): boolean {
  const target = url.replace(/^wss:\/\//i, 'https://');
  if (!/^https:\/\//i.test(target) || !/^https:\/\//i.test(baseUrl)) return false;
  const base = baseUrl.replace(/\/+$/, '');
  const authority = (u: string) => u.slice('https://'.length).split(/[/?#]/)[0] ?? '';
  const a = authority(target);
  if (a === '' || /[@\\\s]/.test(a)) return false;
  if (a.toLowerCase() !== authority(base).toLowerCase()) return false;
  const path = (u: string) => u.slice('https://'.length + authority(u).length);
  const basePath = path(base);
  const rest = path(target);
  // URL parsers drop tab/CR/LF before resolving (`/gw/.\n./a` becomes `/a`), so refuse anything outside
  // printable ASCII anywhere in the rest of the address.
  if (/[^\x21-\x7e]/.test(rest)) return false;
  if (!plainPath(rest.split(/[?#]/)[0] ?? '')) return false;
  if (basePath === '') return true;
  return rest === basePath || rest.startsWith(`${basePath}/`) || rest.startsWith(`${basePath}?`);
}

/** A path with nothing a server could resolve to somewhere else: see `attachesTo`. */
function plainPath(p: string): boolean {
  if (p.includes('\\') || /%(?:2e|2f|5c|25)/i.test(p)) return false;
  const segments = p.split('/').slice(1);
  return segments.every((seg, i) => {
    // `..;x` is `..` to servers that take `;` parameters off a segment.
    const name = seg.split(';')[0];
    return name !== '.' && name !== '..' && (seg !== '' || i === segments.length - 1);
  });
}

/**
 * A fetch that adds this gateway's proxy headers to requests on its own
 * address and leaves every other request alone. A header Pocketgate sets
 * itself wins over a proxy header of the same name, in any letter case. Today
 * every name Pocketgate sets is also reserved, so the two cannot meet; this
 * keeps it so if Pocketgate ever sets a new one.
 */
export function withAccess(fetch: FetchLike, baseUrl: string, access: GatewayAccess | undefined): FetchLike {
  const extra = accessHeaders(access);
  if (Object.keys(extra).length === 0) return fetch;
  return (url, init) => fetch(url, attachesTo(url, baseUrl) ? { ...init, headers: mergeHeaders(extra, init.headers) } : init);
}

/** `own` over `extra`, names compared without regard to case, so no name is sent twice. */
export function mergeHeaders(extra: Record<string, string>, own: Record<string, string> | undefined): Record<string, string> {
  const ownNames = new Set(Object.keys(own ?? {}).map((n) => n.toLowerCase()));
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(extra)) if (!ownNames.has(name.toLowerCase())) out[name] = value;
  return { ...out, ...own };
}

/**
 * Whether the websocket upgrade on this platform may carry proxy headers
 * (D103). A proxy header must never reach a host the gateway's upgrade is
 * redirected to:
 * - iOS: React Native's RCTWebSocketModule uses SocketRocket 0.7.1, which
 *   fails any handshake answer without a matching Sec-WebSocket-Accept, so a
 *   3xx is an error and is never followed.
 * - Android: WebSocketModule uses OkHttp, which follows redirects and keeps
 *   custom headers on them. Only when the app's own native guard reports it
 *   has turned that off for websockets (`redirectsRefused`) are headers sent.
 * - Anything else (web, tests): never.
 */
export interface SocketPlatform {
  os: string;
  /** Android only: the native guard that stops websocket redirects is installed. */
  redirectsRefused: boolean;
}

export function socketMayCarryHeaders(platform: SocketPlatform): boolean {
  if (platform.os === 'ios') return true;
  if (platform.os === 'android') return platform.redirectsRefused;
  return false;
}

/** The headers to open a websocket with, or null when there are none for this URL on this platform. */
export function socketHeaders(url: string, baseUrl: string, access: GatewayAccess | undefined, platform: SocketPlatform): Record<string, string> | null {
  const extra = accessHeaders(access);
  if (Object.keys(extra).length === 0 || !attachesTo(url, baseUrl) || !socketMayCarryHeaders(platform)) return null;
  return extra;
}

/** Read an access entry from the stored book. Anything that would not pass `checkAccess` is left out. */
export function parseAccess(raw: unknown): GatewayAccess | undefined {
  const o = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return undefined;
  const out: GatewayAccess = {};
  const cf = o.cloudflare !== null && typeof o.cloudflare === 'object' ? (o.cloudflare as Record<string, unknown>) : null;
  if (cf && typeof cf.clientId === 'string' && typeof cf.clientSecret === 'string') {
    const candidate = { clientId: cf.clientId, clientSecret: cf.clientSecret };
    if (checkAccess({ cloudflare: candidate }).ok) out.cloudflare = candidate;
  }
  if (Array.isArray(o.headers)) {
    const headers: ProxyHeader[] = [];
    for (const h of o.headers as unknown[]) {
      const r = h !== null && typeof h === 'object' ? (h as Record<string, unknown>) : null;
      if (!r || typeof r.name !== 'string' || typeof r.value !== 'string') continue;
      const candidate = [...headers, { name: r.name, value: r.value }];
      if (candidate.length <= MAX_PROXY_HEADERS && checkAccess({ headers: candidate }).ok) headers.push({ name: r.name, value: r.value });
    }
    if (headers.length > 0) out.headers = headers;
  }
  return isEmptyAccess(out) ? undefined : out;
}

/**
 * The access form in Settings and on the Connect screen. Saved values are
 * never shown again (only their names): a value left empty on a row that was
 * saved keeps what was saved.
 */
export interface AccessForm {
  cloudflare: { on: boolean; clientId: string; clientSecret: string };
  headers: { name: string; value: string; /** Index of the saved header this row came from. */ saved?: number }[];
}

export function formFromAccess(access: GatewayAccess | undefined): AccessForm {
  return {
    cloudflare: { on: !!access?.cloudflare, clientId: '', clientSecret: '' },
    headers: (access?.headers ?? []).map((h, i) => ({ name: h.name, value: '', saved: i })),
  };
}

export type AccessFormResult = { ok: true; access: GatewayAccess | undefined } | { ok: false; message: string };

/** The access entry a form saves, checked, with empty fields keeping saved values. */
export function accessFromForm(saved: GatewayAccess | undefined, form: AccessForm): AccessFormResult {
  const out: GatewayAccess = {};
  if (form.cloudflare.on) {
    const clientId = form.cloudflare.clientId.trim() || saved?.cloudflare?.clientId || '';
    const clientSecret = form.cloudflare.clientSecret.trim() || saved?.cloudflare?.clientSecret || '';
    out.cloudflare = { clientId, clientSecret };
  }
  const headers: ProxyHeader[] = [];
  for (const row of form.headers) {
    if (row.name.trim() === '' && row.value === '' && row.saved === undefined) continue;
    const kept = row.saved !== undefined ? saved?.headers?.[row.saved]?.value : undefined;
    headers.push({ name: row.name.trim(), value: row.value !== '' ? row.value : (kept ?? '') });
  }
  if (headers.length > 0) out.headers = headers;
  const check = checkAccess(out);
  if (!check.ok) return check;
  return { ok: true, access: isEmptyAccess(out) ? undefined : out };
}

/**
 * The Connect screen's access form, and which saved gateway it was started
 * from (its address, or null for none). The form follows the address being
 * connected: until the person changes it, it is the saved entry's at that
 * address, so connecting a saved address again keeps its proxy sign-in.
 */
export interface AccessDraft {
  form: AccessForm;
  touched: boolean;
  from: string | null;
}

export const emptyDraft: AccessDraft = { form: formFromAccess(undefined), touched: false, from: null };

/**
 * The draft for the saved gateway at the address being connected (or none).
 * A form the person changed is kept while the address still means the same
 * saved entry; anything else starts again from that entry, so one gateway's
 * saved rows are never read against another's values. An unchanged form is
 * always read afresh from the saved entry.
 */
export function draftAt(draft: AccessDraft, saved: { baseUrl: string; access?: GatewayAccess } | undefined): AccessDraft {
  const from = saved?.baseUrl ?? null;
  if (draft.touched && draft.from === from) return draft;
  return { form: formFromAccess(saved?.access), touched: false, from };
}

/** The draft after the person edits the form shown for `saved`. */
export function editDraft(form: AccessForm, saved: { baseUrl: string } | undefined): AccessDraft {
  return { form, touched: true, from: saved?.baseUrl ?? null };
}

/**
 * The proxy sign-in to connect with: the saved entry's when the form was not
 * changed, else what the form says, with empty fields keeping saved values.
 * A form changed to nothing clears what was saved (an explicit empty entry).
 */
export function accessFromDraft(draft: AccessDraft, saved: { baseUrl: string; access?: GatewayAccess } | undefined): AccessFormResult {
  const d = draftAt(draft, saved);
  if (!d.touched) return { ok: true, access: saved?.access };
  const result = accessFromForm(saved?.access, d.form);
  return result.ok ? { ok: true, access: result.access ?? {} } : result;
}
