/**
 * The watched gateways' marks on this phone, for their rows in the merged Chats list (1.3, D123): each gateway's
 * pins, Done marks and read marks, read from and written to the chat store held for it (`GatewaySwitch.hold`,
 * D121), never a second set. Opening that gateway promotes the very same store, so a pin or Done made on its row
 * while it was watched is on its list when it opens, and no later write there drops it.
 *
 * A gateway's rows wait for its marks (`chatsAcross` holds a gateway with none) until both its pins and Done marks
 * and its read marks are read, so a chat marked Done never shows for a moment; a read that never answers lets
 * them through after `MARKS_READ_TIMEOUT_MS`. Read marks are only read: a watched gateway is never listed for them
 * (`ChatSeen.isUnreadWatched`), so its first listing on this phone still takes every chat as read. Done also takes
 * the chat as read (`ChatStore.markDone`, D109).
 *
 * Pure TypeScript; `src/platform/watchedMarks.ts` gives it the held stores and redraws on each change.
 */

import type { ChatMarks } from './chatMarks';
import { MARKS_READ_TIMEOUT_MS, settleWithin } from './chatMarks';
import type { ChatSeen } from './chatSeen';
import type { PhoneMarks } from './chatsAcross';
import type { SessionSummary } from './gateway';

/** What a watched gateway's rows need of its held chat store (`ChatStore`). */
export interface HeldChats {
  readonly marks: ChatMarks;
  readonly seen: ChatSeen;
  togglePin(sessionId: string): boolean;
  markDone(s: SessionSummary): boolean;
  subscribe(listener: () => void): () => void;
}

interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface Entry {
  chats: HeldChats;
  /** Both its pins and Done marks and its read marks have been read (or could not be, or did not answer in time). */
  read: boolean;
  unsubscribe: () => void;
}

export class WatchedMarks {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly onChange: () => void,
    private readonly timers?: Timers,
  ) {}

  /**
   * Follow these gateways' held stores, by gateway id: a gateway no longer given is left, and one whose store is
   * not the one followed (its client was replaced) is followed afresh.
   */
  track(stores: ReadonlyMap<string, HeldChats>): void {
    let changed = false;
    for (const [id, e] of [...this.entries]) {
      if (stores.get(id) === e.chats) continue;
      e.unsubscribe();
      this.entries.delete(id);
      changed = true;
    }
    for (const [id, chats] of stores) {
      if (this.entries.has(id)) continue;
      const entry: Entry = { chats, read: false, unsubscribe: chats.subscribe(this.onChange) };
      this.entries.set(id, entry);
      changed = true;
      void settleWithin(Promise.all([chats.marks.loaded, chats.seen.loaded]), MARKS_READ_TIMEOUT_MS, this.timers).then(() => {
        entry.read = true;
        // Only for a store still followed: one left (or replaced) since has nothing on screen to redraw.
        if (this.entries.get(id) === entry) this.onChange();
      });
    }
    if (changed) this.onChange();
  }

  /** Its marks for its rows, or undefined until they are read: its rows wait until then. */
  get(gatewayId: string): PhoneMarks | undefined {
    const e = this.entries.get(gatewayId);
    if (!e || !e.read) return undefined;
    const { marks, seen } = e.chats;
    return { pinnedIds: marks.pinnedIds(), isDone: (s, waiting) => marks.isDone(s, waiting), isUnread: (s) => seen.isUnreadWatched(s) };
  }

  togglePin(gatewayId: string, sessionId: string): void {
    this.entries.get(gatewayId)?.chats.togglePin(sessionId);
  }

  /** Mark Done, and so read; false for a pinned chat, as on the gateway in use. */
  markDone(gatewayId: string, s: SessionSummary): boolean {
    return this.entries.get(gatewayId)?.chats.markDone(s) ?? false;
  }

  undoDone(gatewayId: string, sessionId: string): void {
    this.entries.get(gatewayId)?.chats.marks.undo(sessionId);
  }

  /** The Chats list is gone: no store's change reaches it from now on. */
  dispose(): void {
    for (const e of this.entries.values()) e.unsubscribe();
    this.entries.clear();
  }
}
