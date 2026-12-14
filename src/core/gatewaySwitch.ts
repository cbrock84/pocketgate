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

/** A change to the book, applied to the book as it is when its turn comes. Throw to refuse it. */
export type BookChange = (book: GatewayBook) => GatewayBook;

export class GatewaySwitch<O extends OpenGateway> {
  private book: GatewayBook;
  private current: O | null = null;
  private queue: Promise<unknown> = Promise.resolve();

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

  /** The book read at launch: open its gateway without writing anything. */
  load(book: GatewayBook): void {
    this.book = book;
    this.current = this.hooks.open(book);
    this.hooks.publish(this.book, this.current);
  }

  /**
   * Queue a change. Resolves to the book written, or rejects (the change threw,
   * or the save failed) with nothing changed. A change that returns the book
   * unchanged writes nothing.
   */
  commit(change: BookChange): Promise<GatewayBook> {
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
   */
  renew(id: string, tokens: DashboardTokens, heldBy: ReadonlySet<string>): Promise<GatewayBook> {
    return this.enqueue((book) => {
      const entry = book.gateways.find((g) => g.id === id);
      if (!entry?.login || !heldBy.has(entry.login.refreshToken)) return book;
      return updateTokens(book, id, tokens);
    }, id);
  }

  private enqueue(change: BookChange, renewed: string | null): Promise<GatewayBook> {
    const run = this.queue.then(async () => {
      const prev = this.book;
      const next = change(prev);
      if (next === prev) return prev;
      await this.hooks.save(next);
      this.book = next;
      if (renewed === null) {
        // Whatever a sign-in or the last gateway left in the cookie jar goes with the change (D45).
        this.hooks.clearCookies();
      }
      this.apply(next, renewed);
      return next;
    });
    // A failed change must not stop the ones queued behind it.
    this.queue = run.catch(() => undefined);
    return run;
  }

  private apply(next: GatewayBook, renewed: string | null): void {
    const prev = this.current;
    // New tokens for the gateway in use: the open client already holds them.
    const keptByRenewal = prev !== null && prev.target !== 'demo' && prev.target.id === renewed && activeGateway(next)?.id === renewed;
    if (keptByRenewal || sameConnection(prev ? prev.target : null, next)) {
      // Same gateway and connection: a rename, an alert id or new tokens only change the saved entry.
      const saved = activeGateway(next);
      if (prev && prev.target !== 'demo' && saved && saved !== prev.target) this.current = { ...prev, target: saved };
      this.hooks.publish(next, this.current);
      return;
    }
    // Another gateway (D102): the old one's streams, socket and in-memory transcripts close
    // before the new one opens, and a quick action meant for the old one is dropped.
    if (prev) {
      prev.chats.dispose();
      prev.gateway.dispose?.();
    }
    this.hooks.clearPendingQuick();
    this.current = this.hooks.open(next);
    this.hooks.publish(next, this.current);
  }
}
