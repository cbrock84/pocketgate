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
}

export interface GatewayBook {
  gateways: SavedGateway[];
  /** The gateway in use; `null` with `demo` false means signed out. */
  activeId: string | null;
  demo: boolean;
}

export const emptyBook: GatewayBook = { gateways: [], activeId: null, demo: false };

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

/** Save a gateway and switch to it. The same address replaces its old entry, keeping its id. */
export function saveGateway(book: GatewayBook, input: Omit<SavedGateway, 'id'> & { id?: string }): GatewayBook {
  const existing = book.gateways.find((g) => g.id === input.id || g.baseUrl === input.baseUrl);
  const name = input.name.trim() || existing?.name || hostOf(input.baseUrl);
  const alertId = input.alertId ?? existing?.alertId;
  const entry: SavedGateway = { ...input, id: existing?.id ?? input.id ?? newGatewayId(), name, ...(alertId ? { alertId } : {}) };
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

export function renameGateway(book: GatewayBook, id: string, name: string): GatewayBook {
  const trimmed = name.trim();
  if (trimmed === '') return book;
  return { ...book, gateways: book.gateways.map((g) => (g.id === id ? { ...g, name: trimmed } : g)) };
}

/** Forget a gateway and its secret. Forgetting the one in use signs out of it, not into another. */
export function forgetGateway(book: GatewayBook, id: string): GatewayBook {
  const gateways = book.gateways.filter((g) => g.id !== id);
  return { gateways, activeId: book.activeId === id ? null : book.activeId, demo: book.demo };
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
      });
    }
  }
  const activeId = typeof o.activeId === 'string' && gateways.some((g) => g.id === o.activeId) ? o.activeId : null;
  return { gateways, activeId, demo: o.demo === true };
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
