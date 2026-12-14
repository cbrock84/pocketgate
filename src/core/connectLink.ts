/**
 * Sign-in links that open Pocketgate ready to connect (1.3, D97, D104):
 *
 *   pocketgate://connect?gateway=<https address>[&name=<display name>]
 *
 * The link carries the gateway's address and a name, nothing else that is
 * used. It fills the Connect screen; the person still signs in or pastes the
 * key there, and nothing is sent until they press Continue. It is told apart
 * from the old pairing link (`url=`, refused from outside the app, D52) by its
 * parameter name: a link with `url` is a pairing link and goes down that path.
 *
 * Checked strictly: an explicit https:// address that `normalizeBaseUrl`
 * accepts as typed, no user name or password in it, length caps, a name with
 * no hidden characters, and no parameter that looks like it carries a sign-in.
 * A link with one is not used at all. Pure TS: no `URL`.
 */
import { canSaveGateway, GATEWAY_LIMIT_MESSAGE, type GatewayBook } from './gatewayBook';
import { revealHidden } from './hiddenText';
import { hasPairingParams } from './pairing';
import { normalizeBaseUrl } from './url';

type Params = Record<string, string | string[] | undefined>;

export const MAX_LINK_ADDRESS = 512;
/** The Connect screen's own limit for a name. */
export const MAX_LINK_NAME = 40;

export const LINK_SECRET_MESSAGE =
  'That link carried a sign-in, which Pocketgate never accepts in a link, so nothing was filled in. Ask for a link with only the gateway address, or scan the code your gateway shows.';
export const LINK_FILLED_MESSAGE =
  'Filled in from a link. Check this is your own gateway’s address before you continue: your messages, files and approvals will go to it.';

/**
 * Parameter names that carry a credential: the pairing code's short names and
 * anything that says key, token, secret, password, session, auth, cookie,
 * ticket, code, JWT, bearer or credential.
 */
const SECRET_NAME = /^(?:k|a|r|p|pv|u|pw|pwd|pass)$|key|token|secret|passw|session|auth|cookie|ticket|code|jwt|bearer|cred|signature/i;

export type ConnectLink =
  | { ok: true; baseUrl: string; name: string }
  | { ok: false; message: string };

/** True when route params are an address-only link (and not a pairing link). */
export function isConnectLink(params: Params): boolean {
  return params.gateway !== undefined && !hasPairingParams(params);
}

function one(v: string | string[] | undefined): string | null {
  if (v === undefined) return null;
  // The same parameter twice could mean two different things to two readers.
  if (Array.isArray(v)) return v.length === 1 ? (v[0] ?? null) : null;
  return v;
}

/** Read an address-only link from the Connect screen's route params. */
export function parseConnectLink(params: Params): ConnectLink {
  for (const key of Object.keys(params)) {
    if (key !== 'gateway' && key !== 'name' && SECRET_NAME.test(key)) return { ok: false, message: LINK_SECRET_MESSAGE };
  }
  const raw = one(params.gateway);
  if (raw === null || raw.trim() === '') return { ok: false, message: 'That link has no gateway address.' };
  if (raw.length > MAX_LINK_ADDRESS) return { ok: false, message: 'That link’s gateway address is too long.' };
  const address = raw.trim();
  if (!/^https:\/\//i.test(address)) {
    return { ok: false, message: 'That link’s gateway address is not an https:// address, so Pocketgate did not use it.' };
  }
  // A user name or password in the address is a sign-in too.
  const authority = address.slice('https://'.length).split(/[/?#]/)[0] ?? '';
  if (authority.includes('@')) return { ok: false, message: LINK_SECRET_MESSAGE };
  if (/[?#]/.test(address)) return { ok: false, message: 'That link’s gateway address has ? or # parts, so Pocketgate did not use it.' };
  if (revealHidden(address).hidden > 0) return { ok: false, message: 'That link’s gateway address has hidden characters, so Pocketgate did not use it.' };
  const check = normalizeBaseUrl(address);
  if (!check.ok) return check;
  const rawName = one(params.name);
  if (params.name !== undefined && rawName === null) return { ok: false, message: 'That link has more than one name.' };
  const name = (rawName ?? '').trim();
  if (name.length > MAX_LINK_NAME) return { ok: false, message: `That link’s name is longer than ${MAX_LINK_NAME} characters.` };
  if (revealHidden(name).hidden > 0 || /[\r\n\t]/.test(name)) {
    return { ok: false, message: 'That link’s name has hidden characters, so Pocketgate did not use the link.' };
  }
  return { ok: true, baseUrl: check.baseUrl, name };
}

export type ConnectPrefill =
  | { ok: true; address: string; name: string; message: string }
  | { ok: false; message: string };

/**
 * What the Connect screen fills in from a link, given the saved gateways. A
 * fifth gateway is refused before anything is filled. A saved address is
 * filled but keeps its saved name, as a pairing code does: a save with no id
 * replaces the entry at its address, so it never gives two entries one address.
 */
export function prefillFromLink(params: Params, book: GatewayBook): ConnectPrefill {
  const link = parseConnectLink(params);
  if (!link.ok) return link;
  if (!canSaveGateway(book, { baseUrl: link.baseUrl })) return { ok: false, message: GATEWAY_LIMIT_MESSAGE };
  const saved = book.gateways.find((g) => g.baseUrl === link.baseUrl);
  if (saved) {
    return {
      ok: true,
      address: link.baseUrl,
      name: saved.name,
      message: `${LINK_FILLED_MESSAGE} It is saved as “${saved.name}”; continuing signs it in again.`,
    };
  }
  return { ok: true, address: link.baseUrl, name: link.name, message: LINK_FILLED_MESSAGE };
}
