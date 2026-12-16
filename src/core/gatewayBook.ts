import { isEmptyAccess, parseAccess, sameAccess, type GatewayAccess } from './gatewayAccess';
import { nameKey } from './gatewayNames';

export { nameKey } from './gatewayNames';

/**
 * The saved gateways (D10) and which one is in use.
 *
 * Pure data and rules; `src/platform/profileStore.ts` keeps the book in the
 * device keychain. Each entry holds its own secret, so switching gateways
 * never asks for a key again, and forgetting one removes its key with it.
 */

export type Transport = 'dashboard' | 'api';

export interface SavedGateway {
  id: string;
  /** What the person calls it ("Home", "VPS"). Defaults to the host name. */
  name: string;
  baseUrl: string;
  /** Dashboard session token or API server key. Sent only to `baseUrl`. */
  secret: string;
  /** Detected at connect (D11), never asked. */
  transport: Transport;
  /**
   * A gated dashboard's sign-in (D13). `secret` then holds the current access
   * token; the refresh token renews it. The password is never stored.
   */
  login?: { refreshToken: string; provider: string; username: string };
  /** The random id this host's Pocketgate plugin puts in its alert links (D59). Not a secret. */
  alertId?: string;
  /**
   * Proxy sign-in in front of this gateway (D98, D103): a Cloudflare Access
   * service token and custom headers. Sent only to `baseUrl`. Absent when
   * there is none, so a book saved by 1.2 writes back unchanged.
   */
  access?: GatewayAccess;
}

export interface GatewayBook {
  gateways: SavedGateway[];
  /** The gateway in use; `null` with `demo` false means signed out. */
  activeId: string | null;
  demo: boolean;
}

export const emptyBook: GatewayBook = { gateways: [], activeId: null, demo: false };

/** The most gateways one device keeps (1.3, D102). */
export const MAX_GATEWAYS = 4;

/** Shown when a fifth gateway is added. */
export const GATEWAY_LIMIT_MESSAGE = `Pocketgate keeps up to ${MAX_GATEWAYS} gateways. Remove one in Settings to add another.`;

/** The saved entry a save would replace: the same id, or else the same address. */
function entryFor(book: GatewayBook, input: { id?: string; baseUrl?: string }): SavedGateway | undefined {
  return book.gateways.find((g) => g.id === input.id) ?? (input.baseUrl === undefined ? undefined : book.gateways.find((g) => g.baseUrl === input.baseUrl));
}

/**
 * Whether a save fits under the cap. Replacing a saved entry always fits, so a
 * book that already holds more than the cap (saved before it existed) keeps
 * every entry and can still sign in again or change an address.
 */
export function canSaveGateway(book: GatewayBook, input: { id?: string; baseUrl: string }): boolean {
  return entryFor(book, input) !== undefined || book.gateways.length < MAX_GATEWAYS;
}

/**
 * Another saved gateway already at this address, when a save would leave two
 * entries with one address: an edit of X given Y's address, or Y's code
 * scanned on X's edit screen. A save with no id, or with the id of the entry
 * that has the address, replaces that entry and is never a clash.
 */
export function addressTakenBy(book: GatewayBook, input: { id?: string; baseUrl: string }): SavedGateway | undefined {
  const target = entryFor(book, input);
  return book.gateways.find((g) => g.baseUrl === input.baseUrl && g.id !== target?.id);
}

/** Shown when a save would give a second gateway an address already saved. */
export function addressTakenMessage(existing: SavedGateway): string {
  return `${existing.name} already uses this address. Edit ${existing.name} instead, or remove it in Settings first.`;
}

/**
 * Another saved gateway whose name looks the same as `name` (D113): equal
 * after NFKC, case folding, hidden characters and spacing, and with Cyrillic
 * and Greek look-alikes read as the Latin letters they pass for (`nameKey`).
 * An approval names the gateway it runs on, so two gateways must never share
 * a name that looks the same. The entry being saved or renamed (the same id,
 * or for a save the same address) is never a clash with itself, and keeping
 * that entry's own name, in any case, is never a new clash: a book saved
 * before names were unique may hold two entries called "Home", and signing
 * one in again under its own name must not spend a pairing code for nothing.
 * An empty name is the gateway's address, which is never refused here: the
 * address rule already decides that one.
 */
export function nameTakenBy(book: GatewayBook, input: { id?: string; baseUrl?: string; name: string }): SavedGateway | undefined {
  if (input.name.trim() === '') return undefined;
  const target = entryFor(book, input);
  const key = nameKey(input.name);
  if (target !== undefined && nameKey(target.name) === key) return undefined;
  return book.gateways.find((g) => g.id !== target?.id && nameKey(g.name) === key);
}

/**
 * The name a pairing code's suggested name is saved under (D113): the
 * suggestion, or an empty name when it looks like another saved gateway's,
 * which saves the gateway under its address (or, for a code scanned on a saved
 * gateway's edit screen, keeps that entry's name). Nobody typed the
 * suggestion, so it is never a reason to refuse a code; a name the person
 * typed is still refused (`nameTakenBy`).
 */
export function pairingName(book: GatewayBook, input: { id?: string; baseUrl: string; name: string }): string {
  return nameTakenBy(book, input) ? '' : input.name.trim();
}

/** Shown when a save or rename would give a gateway a name another one already has, or one that looks the same. */
export function nameTakenMessage(existing: SavedGateway): string {
  return `Another gateway is already called ${existing.name}, or a name that looks the same. Choose a different name so you can tell them apart.`;
}

/** A save or rename refused because the name looks like another gateway's; the message says so calmly. */
export class NameTakenError extends Error {
  constructor(readonly existing: SavedGateway) {
    super(nameTakenMessage(existing));
    this.name = 'NameTakenError';
  }
}

/** Whether "Add a gateway" can lead anywhere. */
export function bookIsFull(book: GatewayBook): boolean {
  return book.gateways.length >= MAX_GATEWAYS;
}

export function hostOf(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//i, '').split('/')[0] ?? baseUrl;
}

export function newGatewayId(): string {
  return `gw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function activeGateway(book: GatewayBook): SavedGateway | null {
  if (book.demo) return null;
  return book.gateways.find((g) => g.id === book.activeId) ?? null;
}

/**
 * Save a gateway and switch to it. The same address replaces its old entry,
 * keeping its id. A new entry past the cap, an edit that would give a second
 * entry an address already saved, or a name that looks like another saved
 * gateway's, changes nothing (check `canSaveGateway`, `addressTakenBy` and
 * `nameTakenBy` first to say why).
 */
export function saveGateway(book: GatewayBook, input: Omit<SavedGateway, 'id'> & { id?: string }): GatewayBook {
  if (!canSaveGateway(book, input) || addressTakenBy(book, input) || nameTakenBy(book, input)) return book;
  const existing = entryFor(book, input);
  const name = input.name.trim() || existing?.name || hostOf(input.baseUrl);
  const alertId = input.alertId ?? existing?.alertId;
  // Proxy headers stay with the address they were saved for: a new address starts without them (D103).
  // An empty entry given clears them.
  const { access: given, ...rest } = input;
  const access = given !== undefined ? given : existing?.baseUrl === input.baseUrl ? existing.access : undefined;
  const entry: SavedGateway = {
    ...rest,
    id: existing?.id ?? input.id ?? newGatewayId(),
    name,
    ...(alertId ? { alertId } : {}),
    ...(isEmptyAccess(access) ? {} : { access }),
  };
  const gateways = existing
    ? book.gateways.map((g) => (g.id === existing.id ? entry : g))
    : [...book.gateways, entry];
  return { gateways, activeId: entry.id, demo: false };
}

export function switchGateway(book: GatewayBook, id: string): GatewayBook {
  if (!book.gateways.some((g) => g.id === id)) return book;
  return { ...book, activeId: id, demo: false };
}

const ALERT_ID = /^[a-f0-9]{16}$/;

/** Remember which alert id a host's plugin uses, so a tapped alert finds its gateway (D59). */
export function setAlertId(book: GatewayBook, id: string, alertId: string): GatewayBook {
  if (!ALERT_ID.test(alertId)) return book;
  return { ...book, gateways: book.gateways.map((g) => (g.id === id ? { ...g, alertId } : g)) };
}

/** Set or clear a saved gateway's proxy sign-in (D103). An empty entry clears it. */
export function setAccess(book: GatewayBook, id: string, access: GatewayAccess | undefined): GatewayBook {
  return {
    ...book,
    gateways: book.gateways.map((g) => {
      if (g.id !== id) return g;
      const { access: _dropped, ...rest } = g;
      void _dropped;
      return isEmptyAccess(access) ? rest : { ...rest, access };
    }),
  };
}

/** Rename a saved gateway. A blank name, or one that looks like another gateway's (`nameTakenBy`), changes nothing. */
export function renameGateway(book: GatewayBook, id: string, name: string): GatewayBook {
  const trimmed = name.trim();
  if (trimmed === '' || nameTakenBy(book, { id, name: trimmed })) return book;
  return { ...book, gateways: book.gateways.map((g) => (g.id === id ? { ...g, name: trimmed } : g)) };
}

/**
 * Forget a gateway and its secret. Forgetting the one in use opens the first
 * gateway still saved, or none when it was the last (D102).
 */
export function forgetGateway(book: GatewayBook, id: string): GatewayBook {
  const gateways = book.gateways.filter((g) => g.id !== id);
  const activeId = book.activeId === id ? (gateways[0]?.id ?? null) : book.activeId;
  return { gateways, activeId, demo: book.demo };
}

/**
 * What the app is connected to: `'demo'`, a gateway id, or null when signed
 * out. Screens that hold one gateway's chats start over when this changes.
 */
export function gatewayScope(book: GatewayBook): string | null {
  if (book.demo) return 'demo';
  return activeGateway(book)?.id ?? null;
}

/**
 * What the screens holding one gateway's open chat are keyed on: the gateway
 * id and its address, `'demo'`, or null. A new address on the same entry is
 * most often the same gateway moved, but it may be another one, so an open
 * chat, a selection or a handed-over chat id from the old address is never
 * carried to the new one. Stored data (drafts, Done marks, pins) stays filed
 * under the id alone (`gatewayDataKeys`), so an address edit keeps it (D102).
 */
export function chatScope(book: GatewayBook): string | null {
  if (book.demo) return 'demo';
  const g = activeGateway(book);
  return g ? `${g.id} ${g.baseUrl}` : null;
}

/** Whether a `chatScope` belongs to the saved gateway with this id, at any address it has had. */
export function isScopeOf(scope: string | null, id: string): boolean {
  return scope !== null && scope.startsWith(`${id} `);
}

/**
 * The chat id a route hands to the Chats list, if it belongs to the scope in
 * use. Route params outlive a gateway switch, so an id without its scope, or
 * from another scope, is dropped rather than opened on the wrong gateway.
 */
export function handedOverChat(params: { open?: string; scope?: string }, scope: string | null): string | null {
  if (!params.open || scope === null || params.scope !== scope) return null;
  return params.open;
}

/**
 * Whether `next` keeps the connection `current` has open, so its streams can
 * stay. A rename or a new alert id keeps it; another gateway, demo mode, or a
 * new address, key, kind or proxy sign-in closes it.
 */
export function sameConnection(current: SavedGateway | 'demo' | null, next: GatewayBook): boolean {
  if (current === null) return false;
  if (current === 'demo') return next.demo;
  const g = activeGateway(next);
  return !!g && g.id === current.id && g.secret === current.secret && g.baseUrl === current.baseUrl && g.transport === current.transport && sameAccess(g.access, current.access);
}

/**
 * The plain-storage keys that hold one gateway's chats-side data on the
 * phone: unsent drafts (D22), Done marks (D87), pins (1.2.x), read marks
 * for Unread (1.3, D109), the starting instruction with each new chat's
 * copy of it (1.4, D148), and which agent each of its chats belongs to (1.4, D150). Each name carries the gateway id, so two gateways
 * never read each other's, and forgetting a gateway removes them all. The
 * names are the ones earlier builds wrote; changing one would orphan what is
 * saved. New keys are added, never renamed.
 */
export function gatewayDataKeys(gatewayId: string): { drafts: string; done: string; pins: string; seen: string; start: string; agents: string } {
  return {
    drafts: `pocketgate.drafts.${gatewayId}`,
    done: `pocketgate.done.${gatewayId}`,
    pins: `pocketgate.pins.${gatewayId}`,
    seen: `pocketgate.seen.${gatewayId}`,
    start: `pocketgate.start.${gatewayId}`,
    agents: `pocketgate.agents.${gatewayId}`,
  };
}

export function enterDemo(book: GatewayBook): GatewayBook {
  return { ...book, demo: true };
}

export function leave(book: GatewayBook): GatewayBook {
  return { ...book, activeId: null, demo: false };
}

function isTransport(v: unknown): v is Transport {
  return v === 'dashboard' || v === 'api';
}

/**
 * Read a stored book. Also reads the single profile that builds before D10
 * stored (`{mode, baseUrl, apiKey}`), which was always the API server.
 */
export function parseBook(raw: string | null): GatewayBook {
  if (!raw) return emptyBook;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return emptyBook;
  }
  const o = (value ?? {}) as Record<string, unknown>;
  if (o.mode === 'demo') return { ...emptyBook, demo: true };
  if (o.mode === 'hermes' && typeof o.baseUrl === 'string' && typeof o.apiKey === 'string') {
    return saveGateway(emptyBook, { name: '', baseUrl: o.baseUrl, secret: o.apiKey, transport: 'api' });
  }
  if (!Array.isArray(o.gateways)) return emptyBook;
  const gateways: SavedGateway[] = [];
  for (const g of o.gateways as Record<string, unknown>[]) {
    if (
      g &&
      typeof g.id === 'string' &&
      typeof g.baseUrl === 'string' &&
      typeof g.secret === 'string' &&
      isTransport(g.transport)
    ) {
      gateways.push({
        id: g.id,
        name: typeof g.name === 'string' && g.name.trim() ? g.name : hostOf(g.baseUrl),
        baseUrl: g.baseUrl,
        secret: g.secret,
        transport: g.transport,
        ...loginOf(g.login),
        ...(typeof g.alertId === 'string' && ALERT_ID.test(g.alertId) ? { alertId: g.alertId } : {}),
        ...accessOf(g.access),
      });
    }
  }
  const activeId = typeof o.activeId === 'string' && gateways.some((g) => g.id === o.activeId) ? o.activeId : null;
  return { gateways, activeId, demo: o.demo === true };
}

function accessOf(raw: unknown): Pick<SavedGateway, 'access'> {
  const access = parseAccess(raw);
  return access ? { access } : {};
}

function loginOf(raw: unknown): Pick<SavedGateway, 'login'> {
  const l = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!l || typeof l.refreshToken !== 'string' || l.refreshToken === '') return {};
  return {
    login: {
      refreshToken: l.refreshToken,
      provider: typeof l.provider === 'string' ? l.provider : '',
      username: typeof l.username === 'string' ? l.username : '',
    },
  };
}

/** Save a rotated token pair without touching anything else (D13). */
export function updateTokens(
  book: GatewayBook,
  id: string,
  tokens: { accessToken: string; refreshToken: string; provider: string },
): GatewayBook {
  return {
    ...book,
    gateways: book.gateways.map((g) =>
      g.id === id && g.login
        ? { ...g, secret: tokens.accessToken, login: { ...g.login, refreshToken: tokens.refreshToken, provider: tokens.provider } }
        : g,
    ),
  };
}
