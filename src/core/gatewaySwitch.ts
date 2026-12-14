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
import { activeGateway, sameConnection, updateTokens, type GatewayBook, type SavedGateway } from './gatewayBook';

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

export class GatewaySwitch<O extends OpenGateway> {
  private book: GatewayBook;
  private current: O | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private loaded = false;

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
    let reopen: boolean;
    if (renewed !== null) {
      // New tokens for a gateway that is not open (signed out, demo, or another gateway): only the saved entry changes.
      if (prevId !== renewed.id) {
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
      const saved = activeGateway(next);
      if (prev && prev.target !== 'demo' && saved && saved !== prev.target) this.current = { ...prev, target: saved };
      this.hooks.publish(next, this.current);
      return;
    }
    // Another gateway (D102), or this one on new tokens: the old client's streams, socket and in-memory
    // transcripts close before the new one opens. A quick action meant for the old one is dropped, unless
    // this is the same gateway reopened on its saved tokens.
    if (prev) {
      attempt(() => prev.chats.dispose());
      attempt(() => prev.gateway.dispose?.());
    }
    this.current = null;
    if (renewed === null) attempt(() => this.hooks.clearPendingQuick());
    attempt(() => {
      this.current = this.hooks.open(next);
    });
    this.hooks.publish(next, this.current);
  }
}

interface Renewal {
  readonly id: string;
  readonly heldBy: ReadonlySet<string>;
}
