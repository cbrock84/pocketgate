/**
 * Unread chats (1.3, D109).
 *
 * Hermes keeps no read state that its chat list reports, so "unread" is a mark
 * on this phone: for each chat, the activity marker (last activity and message
 * count, both in the chat list Hermes sends) as it stood when the person last
 * had the chat on screen. A chat whose marker has moved since is unread.
 *
 * - The first time a gateway is listed on this phone, every chat it lists is
 *   taken as read, so an update never opens on a wall of unread chats.
 * - A chat on screen is read. The chat list on screen can be older than the
 *   chat itself (a reply streamed in while it was open), so the first listing
 *   after a chat closes takes it as it ended up.
 * - Done (D87) marks a chat read: tidying it away is dealing with it.
 *
 * Marks live on the phone per gateway, next to Done and pins, and never go to
 * the gateway. They only ever hold chat ids and markers.
 */

import { activityMarker } from './chatMarks';
import type { SessionSummary } from './gateway';

export interface SeenStore {
  /** What was saved, or null when nothing has been saved for this gateway yet. */
  load(): Promise<Record<string, string> | null>;
  save(seen: Record<string, string>): void;
}

export class ChatSeen {
  private seen = new Map<string, string>();
  /** False until what was saved is known; until then nothing is called unread. */
  private ready: boolean;
  /** Whether this gateway has been listed on this phone before. */
  private listedBefore = false;
  /** A listing that arrived before what was saved; applied once it is known. */
  private waitingList: readonly SessionSummary[] | null = null;
  private readonly latest = new Map<string, string>();
  /** Chats on screen now, counted per pane. */
  private readonly open = new Map<string, number>();
  /** Chats that closed since the last listing: the next one takes them as they ended up. */
  private readonly closed = new Set<string>();

  constructor(
    private readonly onChange: () => void,
    private readonly store?: SeenStore,
  ) {
    this.ready = !store;
    store?.load().then(
      (saved) => this.restore(saved),
      () => this.restore(null),
    );
  }

  private restore(saved: Record<string, string> | null): void {
    if (saved && typeof saved === 'object') {
      this.listedBefore = true;
      for (const [id, marker] of Object.entries(saved)) if (typeof marker === 'string' && !this.seen.has(id)) this.seen.set(id, marker);
    }
    this.ready = true;
    const list = this.waitingList;
    this.waitingList = null;
    if (list) this.noteList(list);
    else this.onChange();
  }

  /** The gateway's chat list, each time it is read in full (not a search). */
  noteList(list: readonly SessionSummary[]): void {
    this.latest.clear();
    for (const s of list) this.latest.set(s.id, activityMarker(s));
    if (!this.ready) {
      this.waitingList = list;
      return;
    }
    const next = new Map<string, string>();
    for (const s of list) {
      const marker = activityMarker(s);
      const read = !this.listedBefore || this.open.has(s.id) || this.closed.has(s.id);
      const was = this.seen.get(s.id);
      if (read) next.set(s.id, marker);
      else if (was !== undefined) next.set(s.id, was);
    }
    this.listedBefore = true;
    this.closed.clear();
    this.seen = next;
    this.persist();
  }

  /** A chat came on screen; the returned function says it left. */
  opened(sessionId: string): () => void {
    this.open.set(sessionId, (this.open.get(sessionId) ?? 0) + 1);
    this.takeLatest(sessionId);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      const count = (this.open.get(sessionId) ?? 1) - 1;
      if (count > 0) {
        this.open.set(sessionId, count);
        return;
      }
      this.open.delete(sessionId);
      this.closed.add(sessionId);
      this.takeLatest(sessionId);
    };
  }

  /** Take a chat as read as it is now (Done does this). */
  markRead(s: SessionSummary): void {
    this.seen.set(s.id, activityMarker(s));
    this.persist();
  }

  isUnread(s: SessionSummary): boolean {
    if (!this.ready) return false;
    return this.seen.get(s.id) !== activityMarker(s);
  }

  private takeLatest(sessionId: string): void {
    const marker = this.latest.get(sessionId);
    if (marker === undefined || this.seen.get(sessionId) === marker) {
      this.onChange();
      return;
    }
    this.seen.set(sessionId, marker);
    this.persist();
  }

  private persist(): void {
    if (this.ready) this.store?.save(Object.fromEntries(this.seen));
    this.onChange();
  }
}
