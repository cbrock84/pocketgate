/**
 * Changes to the saved gateways, one at a time, and what a change of gateway
 * closes (D102).
 *
 * Pure TypeScript: the provider in `src/platform/GatewayProvider.tsx` supplies
 * the storage, the cookie jar, the quick-action handoff and the way a gateway
 * is opened. Every change is a function of the book as it stands when its turn
 * comes, never of the book when it was asked for, so a token rotation, a
 * forget and a quick second tap cannot undo one another, and what is in memory
 * is always what was last written.
 */

import type { DashboardTokens } from './dashboardAuth';
import { activeGateway, MAX_GATEWAYS, sameConnection, updateTokens, type GatewayBook, type SavedGateway } from './gatewayBook';

/** One open gateway: what it is connected to, and the two things that close with it. */
export interface OpenGateway {
  readonly target: SavedGateway | 'demo';
  readonly gateway: { dispose?(): void };
  readonly chats: { dispose(): void };
  /**
   * The refresh tokens this client has held, as the very set it passes to
   * `renew`. A renewal is from the open client only when it passes this set,
   * so a closed client's late renewal is never mistaken for the open one's.
   */
  readonly held?: ReadonlySet<string>;
}

export interface SwitchHooks<O extends OpenGateway> {
  /** Write the book (the keychain). A rejection leaves the book and the open gateway as they were. */
  save(book: GatewayBook): Promise<void>;
  /** Empty the cookie jar after a saved change (D45). */
  clearCookies(): void;
  /** Drop a Home Screen quick action meant for the gateway being closed. */
  clearPendingQuick(): void;
  /** Open the gateway a book has in use, or null when signed out. */
  open(book: GatewayBook): O | null;
  /** The book and the open gateway changed; `open` is a new object only when the gateway changed. */
  publish(book: GatewayBook, open: O | null): void;
}

/**
 * A change that was written. `error` is what went wrong after the write
 * (closing the old gateway, or opening the new one), or null. The change is
 * saved either way: a caller reports the error, but does not undo or skip
 * what follows a save.
 */
export interface CommitResult {
  readonly book: GatewayBook;
  readonly error: unknown;
}

/** A change to the book, applied to the book as it is when its turn comes. Throw to refuse it. */
export type BookChange = (book: GatewayBook) => GatewayBook;

/**
 * Why a change is refused before the saved gateways have been read: the
 * keychain would not open (an iPhone not yet unlocked since it restarted).
 * Writing then would replace every saved gateway with what is in memory.
 */
export const BOOK_NOT_LOADED_MESSAGE = 'Unlock this device to load your gateways.';

/** Why `hold` refuses a fifth connected gateway (D121). Not shown: the watch (D122) never asks for more than the cap. */
export const HOLD_LIMIT_MESSAGE = `Pocketgate keeps up to ${MAX_GATEWAYS} gateways connected at once. Close one to connect another.`;

/** The book as it would be with gateway `id` open: what `open` is given to open a client for a gateway that is not in use. */
function bookOpenOn(book: GatewayBook, id: string): GatewayBook {
  return { ...book, activeId: id, demo: false };
}

export class GatewaySwitch<O extends OpenGateway> {
  private book: GatewayBook;
  private current: O | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private loaded = false;
  /** Clients kept for gateways that are not open (D121), by gateway id. Never holds the open gateway's. */
  private readonly kept = new Map<string, O>();
  /** Gateways asked to stay connected (`hold`), open or not, until `release` or until they are forgotten. */
  private readonly holds = new Set<string>();
  /** Holds that end when their gateway opens (`hold(id, { untilOpened: true })`, the watch, D122). */
  private readonly untilOpened = new Set<string>();

  constructor(
    private readonly hooks: SwitchHooks<O>,
    initial: GatewayBook,
  ) {
    this.book = initial;
  }

  /** The book as last written. */
  get saved(): GatewayBook {
    return this.book;
  }

  get open(): O | null {
    return this.current;
  }

  /**
   * Clients held for gateways that are not open (D121), by gateway id. A held
   * client is the one client for its gateway: opening that gateway promotes it.
   */
  get held(): ReadonlyMap<string, O> {
    return this.kept;
  }

  /** Whether the saved book has been read. Until it has, every change is refused. */
  get isLoaded(): boolean {
    return this.loaded;
  }

  /**
   * The book read at launch: open its gateway without writing anything. Call
   * it only with a book that was read; a failed read calls nothing, so the
   * switch keeps refusing changes until a later read succeeds.
   *
   * A book that was read but whose gateway will not open (an entry the client
   * refuses, such as an http address or an empty token) still counts as read:
   * it is published signed out with every saved gateway kept, so the person
   * can pick another or fix this one. Returns that error, or null.
   */
  load(book: GatewayBook): unknown {
    this.book = book;
    this.loaded = true;
    this.dropHeld();
    let error: unknown = null;
    try {
      this.current = this.hooks.open(book);
    } catch (e) {
      this.current = null;
      error = e;
    }
    this.hooks.publish(this.book, this.current);
    return error;
  }

  /**
   * Queue a change. Rejects (the change threw, the save failed, or the book has
   * not been read yet) with nothing written. Otherwise resolves to the book
   * written and any error after the write; see CommitResult. A change that
   * returns the book unchanged writes nothing.
   */
  commit(change: BookChange): Promise<CommitResult> {
    return this.enqueue(change, null);
  }

  /**
   * A signed-in gateway rotated its tokens (D13). The open client already uses
   * them, so its streams stay; the pair is written in turn with every other
   * change, so a change already queued cannot write the old pair back.
   *
   * `heldBy` is every refresh token the renewing client has held, the new
   * one included. When the saved entry holds none of them (the person signed
   * in again, or the gateway was forgotten), the pair belongs to a client that
   * has been replaced and is not written over the newer sign-in. A set rather
   * than the last token, so a rotation whose write failed does not make the
   * next one look foreign.
   *
   * A renewal from a client that has since been closed (A, then B, then A
   * again, while A's first client was mid-refresh) is still written, but the
   * client open now holds the old pair, so it is closed and opened again on
   * the saved one rather than kept to fail its next refresh.
   */
  renew(id: string, tokens: DashboardTokens, heldBy: ReadonlySet<string>): Promise<CommitResult> {
    return this.enqueue(
      (book) => {
        const entry = book.gateways.find((g) => g.id === id);
        if (!entry?.login || !heldBy.has(entry.login.refreshToken)) return book;
        return updateTokens(book, id, tokens);
      },
      { id, heldBy },
    );
  }

  /**
   * Keep a client connected for a saved gateway alongside the open one (D121),
   * in turn with every change. For the open gateway, its client is kept when
   * another opens; for one that is not open, a client is opened now and kept.
   * Either way, opening that gateway later promotes the kept client: there is
   * never a second client for one gateway, so two never refresh the same token.
   * Writes nothing. Resolves to the client, or null when no such gateway is
   * saved; rejects before the book is read, past `MAX_GATEWAYS` connected, or
   * when the client will not open (nothing is kept then).
   *
   * Signed out or in the demo nothing is held (D122): a gateway is only ever
   * kept beside one in use. `untilOpened` (the watch) holds a gateway only
   * while it is not open: the hold ends when it opens, so once it is left again
   * its client closes, streams and all, rather than being kept with them; for
   * the gateway already open it holds nothing and resolves to null.
   */
  hold(id: string, options: { untilOpened?: boolean } = {}): Promise<O | null> {
    return this.inTurn(() => {
      if (!this.loaded) throw new Error(BOOK_NOT_LOADED_MESSAGE);
      if (!this.book.gateways.some((g) => g.id === id)) return null;
      if (activeGateway(this.book) === null) return null;
      const open = this.current;
      if (open && open.target !== 'demo' && open.target.id === id) {
        if (options.untilOpened) return null;
        this.holds.add(id);
        return open;
      }
      const kept = this.kept.get(id);
      if (kept) return kept;
      const connected = this.kept.size + (open && open.target !== 'demo' ? 1 : 0);
      if (connected >= MAX_GATEWAYS) throw new Error(HOLD_LIMIT_MESSAGE);
      const client = this.hooks.open(bookOpenOn(this.book, id));
      if (!client) return null;
      this.holds.add(id);
      if (options.untilOpened) this.untilOpened.add(id);
      this.kept.set(id, client);
      return client;
    });
  }

  /** Stop keeping a gateway connected (D121): a held client closes; the open gateway's closes when another opens, as before. */
  release(id: string): Promise<void> {
    return this.inTurn(() => {
      this.holds.delete(id);
      this.untilOpened.delete(id);
      const kept = this.kept.get(id);
      this.kept.delete(id);
      if (kept) closeQuietly(kept);
    });
  }

  /** Run `step` in turn with the queued changes. */
  private inTurn<T>(step: () => T): Promise<T> {
    const run = this.queue.then(step);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private enqueue(change: BookChange, renewed: Renewal | null): Promise<CommitResult> {
    const run = this.queue.then(async (): Promise<CommitResult> => {
      if (!this.loaded) throw new Error(BOOK_NOT_LOADED_MESSAGE);
      const prev = this.book;
      const next = change(prev);
      if (next === prev) return { book: prev, error: null };
      await this.hooks.save(next);
      // Saved: from here memory and what is published follow the saved book, even if closing the old
      // gateway or opening the new one throws. The first such error comes back beside the saved book
      // once every step has run; it does not reject, because the change was made.
      this.book = next;
      const failures: unknown[] = [];
      const attempt = (step: () => void) => {
        try {
          step();
        } catch (e) {
          failures.push(e);
        }
      };
      // Whatever a sign-in or the last gateway left in the cookie jar goes with the change (D45).
      if (renewed === null) attempt(() => this.hooks.clearCookies());
      this.apply(next, renewed, attempt);
      return { book: next, error: failures.length > 0 ? failures[0] : null };
    });
    // A failed change must not stop the ones queued behind it.
    this.queue = run.catch(() => undefined);
    return run;
  }

  private apply(next: GatewayBook, renewed: Renewal | null, attempt: (step: () => void) => void): void {
    const prev = this.current;
    const prevId = prev && prev.target !== 'demo' ? prev.target.id : null;
    const nextId = activeGateway(next)?.id ?? null;
    let reopen: boolean;
    if (renewed !== null) {
      // New tokens for a gateway that is not open (signed out, demo, or another gateway): only the saved entry,
      // and a client held for it, change.
      if (prevId !== renewed.id) {
        this.refreshHeld(next, renewed, null);
        this.hooks.publish(next, this.current);
        return;
      }
      // From the open client: it already holds them. From a closed one: the open client holds the old pair.
      reopen = prev?.held !== renewed.heldBy;
    } else {
      // Same gateway and connection: a rename or an alert id only changes the saved entry.
      reopen = !sameConnection(prev ? prev.target : null, next);
    }
    if (!reopen) {
      this.refreshHeld(next, renewed, null);
      const saved = activeGateway(next);
      if (prev && prev.target !== 'demo' && saved && saved !== prev.target) this.current = { ...prev, target: saved };
      this.hooks.publish(next, this.current);
      return;
    }
    // Another gateway (D102), or this one on new tokens: the old client's streams, socket and in-memory
    // transcripts close before the new one opens, unless it is held (D121) and another gateway is opening: then
    // it is kept, and checked against the saved book with the other held clients. A quick action meant for the
    // old one is dropped, unless this is the same gateway reopened on its saved tokens.
    // Signed out or into the demo, nothing is kept (D122): every held client closes with the open one.
    if (nextId === null && renewed === null) this.dropHeld();
    // A hold until opened ends as its gateway opens, so the client is never kept once it has been in use.
    if (nextId !== null && this.untilOpened.has(nextId)) {
      this.untilOpened.delete(nextId);
      this.holds.delete(nextId);
    }
    if (prev) {
      if (prevId !== null && prevId !== nextId && this.holds.has(prevId)) this.kept.set(prevId, prev);
      else {
        attempt(() => prev.chats.dispose());
        attempt(() => prev.gateway.dispose?.());
      }
    }
    this.current = null;
    this.refreshHeld(next, renewed, nextId);
    if (renewed === null) attempt(() => this.hooks.clearPendingQuick());
    // A client already held for the gateway opening is the one client for it: promoted, never opened again.
    const promoted = nextId !== null ? this.kept.get(nextId) : undefined;
    if (promoted && promoted.target !== 'demo') {
      this.kept.delete(nextId!);
      this.current = promoted;
    } else {
      attempt(() => {
        this.current = this.hooks.open(next);
      });
    }
    this.hooks.publish(next, this.current);
  }

  /**
   * Bring the held clients in line with the saved book (D121). A forgotten
   * gateway's client closes and its hold ends. A client whose connection
   * changed (a new address, key, kind or proxy sign-in, or tokens renewed by
   * another client, which retire the ones it holds) closes and is opened again
   * on the saved entry, except for `opening`, which the caller opens. Anything
   * else (a rename, an alert id, tokens it renewed itself) keeps the client and
   * gives it the saved entry.
   */
  private refreshHeld(next: GatewayBook, renewed: Renewal | null, opening: string | null): void {
    for (const [id, client] of [...this.kept]) {
      const view = bookOpenOn(next, id);
      const saved = activeGateway(view);
      if (!saved) {
        this.kept.delete(id);
        this.holds.delete(id);
        this.untilOpened.delete(id);
        closeQuietly(client);
        continue;
      }
      const renewedItself = renewed !== null && renewed.id === id && renewed.heldBy === client.held;
      if (renewedItself || sameConnection(client.target, view)) {
        if (saved !== client.target) this.kept.set(id, { ...client, target: saved });
        continue;
      }
      this.kept.delete(id);
      closeQuietly(client);
      if (id === opening) continue;
      // A held client that will not reopen is not the open gateway's problem (D122): its hold ends,
      // quietly, and the watch finds it gone.
      try {
        const reopened = this.hooks.open(view);
        if (reopened) this.kept.set(id, reopened);
        else this.endHold(id);
      } catch {
        this.endHold(id);
      }
    }
  }

  private endHold(id: string): void {
    this.holds.delete(id);
    this.untilOpened.delete(id);
  }

  /** Close every held client and end every hold. */
  private dropHeld(): void {
    for (const client of this.kept.values()) closeQuietly(client);
    this.kept.clear();
    this.holds.clear();
    this.untilOpened.clear();
  }
}

/** Close a client, ignoring a failure to: nothing waits on it. */
function closeQuietly(client: OpenGateway): void {
  try {
    client.chats.dispose();
  } catch {
    // Closing a client that is going away anyway.
  }
  try {
    client.gateway.dispose?.();
  } catch {
    // As above.
  }
}

interface Renewal {
  readonly id: string;
  readonly heldBy: ReadonlySet<string>;
}
