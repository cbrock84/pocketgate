/**
 * Which Hermes profile each chat belongs to, for chats outside the profile the dashboard is scoped
 * to (1.4 Agents, D150).
 *
 * A Hermes 1.0 dashboard socket is host-scoped (`profile_scope: 'host'`,
 * hermes_cli/web_routers/chat_ws.py). In gateway mode a frame that names `profile` is routed to that
 * profile's connection, which holds its chats and their runtime ids; a frame without it goes to the
 * dashboard's own profile, where the other profile's chat does not exist
 * (gateway/session_controls.py `_sibling_for`). REST session routes take `?profile=` (and PATCH a
 * `profile` field) the same way (hermes_cli/web_routers/sessions.py). So once a chat is bound here,
 * every frame and session route for it names its profile. A chat with no binding is the home
 * profile's and is sent exactly as before.
 *
 * Bindings are kept per gateway on the phone (`gatewayDataKeys(id).agents`), at most
 * MAX_BOUND_CHATS, the oldest going first, so a chat opened from an alert or a task link after a
 * restart still names its profile. Until the saved bindings are read (`ready`), nothing that could
 * name a bound chat may go: the client waits for them before any frame or session route.
 */

/** The most chats kept bound per gateway; the oldest binding goes first. */
export const MAX_BOUND_CHATS = 300;

/** Saved bindings: [stored chat id, profile name], oldest first. */
export type SavedBindings = readonly (readonly [string, string])[];

/** Where a gateway's chat bindings are kept between launches. Plain storage: a chat id and a profile name, never a secret. */
export interface ChatProfileStore {
  load(): Promise<SavedBindings>;
  save(bindings: SavedBindings): void;
}

/** A stored record read back. Anything unreadable is nothing saved; a bad entry is left out. */
export function readSavedBindings(raw: unknown): SavedBindings {
  const o = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: [string, string][] = [];
  for (const entry of Array.isArray(o.chats) ? o.chats : []) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') continue;
    if (entry[0] === '' || entry[1] === '') continue;
    out.push([entry[0], entry[1]]);
  }
  return out.slice(-MAX_BOUND_CHATS);
}

export function writeSavedBindings(bindings: SavedBindings): string {
  return JSON.stringify({ v: 1, chats: bindings });
}

export class ChatProfiles {
  /** Stored id to profile, in insertion order (oldest first). */
  private bound = new Map<string, string>();
  /** Every runtime id a stored chat was resumed to, kept even when a later resume gives the chat a new one. */
  private readonly runtimes = new Map<string, string>();
  /** Changes made before the saved bindings were read, applied over them once they are. */
  private early: ((m: Map<string, string>) => void)[] | null = [];
  private disposed = false;
  /** Resolves once the saved bindings are read (or there are none to read). Never rejects. */
  readonly ready: Promise<void>;

  get isLoaded(): boolean {
    return this.early === null;
  }

  constructor(private readonly store?: ChatProfileStore) {
    if (!store) {
      this.early = null;
      this.ready = Promise.resolve();
      return;
    }
    this.ready = store.load().then(
      (loaded) => this.arrive(loaded),
      () => this.arrive([]),
    );
  }

  private arrive(loaded: SavedBindings): void {
    const early = this.early ?? [];
    this.early = null;
    if (this.disposed) return;
    const next = new Map<string, string>(loaded.map(([id, profile]) => [id, profile]));
    for (const change of early) change(next);
    this.bound = next;
    this.trim();
    if (early.length > 0) this.save();
  }

  private change(change: (m: Map<string, string>) => void): void {
    if (this.disposed) return;
    change(this.bound);
    this.trim();
    if (this.early) this.early.push(change);
    else this.save();
  }

  private trim(): void {
    while (this.bound.size > MAX_BOUND_CHATS) {
      const oldest = this.bound.keys().next().value as string;
      this.bound.delete(oldest);
      this.dropRuntimes(oldest);
    }
  }

  /** A chat no longer bound keeps no runtime ids: they would only grow, and name nothing. */
  private dropRuntimes(storedId: string): void {
    for (const [runtimeId, stored] of this.runtimes) if (stored === storedId) this.runtimes.delete(runtimeId);
  }

  private save(): void {
    if (!this.disposed) this.store?.save([...this.bound]);
  }

  /** Bind a stored chat to a profile; null (the home profile) removes the binding. The newest binding is kept longest. */
  bind(storedId: string, profile: string | null): void {
    if (!profile && this.isLoaded && !this.bound.has(storedId)) return;
    // Opened again, a binding becomes the newest, so a chat in use is never the one evicted.
    this.change((m) => {
      m.delete(storedId);
      if (profile) m.set(storedId, profile);
    });
  }

  /** A chat made from another one (a branch) lives in the same profile. */
  inherit(childId: string, parentId: string): void {
    this.bind(childId, this.profileOf(parentId));
  }

  /** The chat was deleted: its binding goes too. */
  forget(storedId: string): void {
    if (this.bound.has(storedId) || this.early) this.change((m) => void m.delete(storedId));
    this.dropRuntimes(storedId);
  }

  /** The profile a stored chat is bound to, or null for the home profile. */
  profileOf(storedId: string): string | null {
    return this.bound.get(storedId) ?? null;
  }

  /** Record, when a chat is resumed, the runtime id the gateway gave it; frames naming that id then name its profile. */
  noteRuntime(storedId: string, runtimeId: string): void {
    if (runtimeId !== storedId) this.runtimes.set(runtimeId, storedId);
  }

  /** The profile a socket frame's `session_id` belongs to: a bound stored id, or a runtime id one was resumed to. */
  profileForSession(sessionId: string): string | null {
    const direct = this.bound.get(sessionId);
    if (direct) return direct;
    const stored = this.runtimes.get(sessionId);
    return stored ? (this.bound.get(stored) ?? null) : null;
  }

  /** Socket params with `profile` added for a bound chat; a frame that already names one, or names no chat, is unchanged. */
  scope(params: Record<string, unknown>): Record<string, unknown> {
    if (this.bound.size === 0 || 'profile' in params || typeof params.session_id !== 'string') return params;
    const profile = this.profileForSession(params.session_id);
    return profile ? { ...params, profile } : params;
  }

  /** A REST session route with `profile` in its query for a bound chat. */
  path(storedId: string, path: string): string {
    const profile = this.profileOf(storedId);
    if (!profile) return path;
    return `${path}${path.includes('?') ? '&' : '?'}profile=${encodeURIComponent(profile)}`;
  }

  /** A REST body with `profile` added for a bound chat. */
  body<T extends Record<string, unknown>>(storedId: string, body: T): T & { profile?: string } {
    const profile = this.profileOf(storedId);
    return profile ? { ...body, profile } : body;
  }

  /** Forget gateway and a gateway switch: nothing is written after this, so a forgotten gateway's bindings stay gone. */
  dispose(): void {
    this.disposed = true;
  }
}
