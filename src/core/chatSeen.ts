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
 *   chat itself (a reply streamed in while it was open), so closing a chat asks
 *   for a fresh listing (one that starts after it closed, `ListingQueue`) and
 *   that listing takes it as it ended up. If that listing fails or lists
 *   nothing, the chat keeps the newest row known while it was open, so nothing
 *   that arrived after it closed is taken as read.
 * - Chats on screen are saved with the marks, so a chat that was on screen when
 *   the app was killed is taken as it ended up by the first listing after launch.
 *   The cost: a reply from elsewhere that lands before that listing is taken as
 *   read too (D109).
 * - Done (D87) marks a chat read: tidying it away is dealing with it.
 * - An empty listing changes nothing (an odd reply from the gateway reads as an
 *   empty list). A chat that drops out of the listing keeps its mark, up to
 *   MAX_MARKS marks, the least recently listed or read going first.
 *
 * Marks live on the phone per gateway, next to Done and pins, and never go to
 * the gateway. They only ever hold chat ids and markers.
 */

import { activityMarker } from './chatMarks';
import type { SessionSummary } from './gateway';

/** How many marks a gateway keeps: the listing holds at most 100 chats, so a chat can leave it and come back read. */
export const MAX_MARKS = 300;

export interface SavedSeen {
  /** Chat id and marker, least recently listed or read first. */
  marks: [string, string][];
  /** Chats that were on screen, or closed and not yet listed, when this was saved. */
  reading: string[];
  /** Whether a listing with chats in it has been seen for this gateway; until then the next one is a first listing. */
  listed: boolean;
}

export interface SeenStore {
  /** What was saved, or null when nothing has been saved for this gateway yet. */
  load(): Promise<SavedSeen | null>;
  save(seen: SavedSeen): void;
}

/**
 * What a seen store holds, read back. Takes the current shape and the plain
 * `{ id: marker }` record the first 1.3 build saved; anything else is nothing saved.
 */
export function readSavedSeen(raw: unknown): SavedSeen | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v === 2 && Array.isArray(record.marks)) {
    const marks: [string, string][] = [];
    for (const pair of record.marks) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') marks.push([pair[0], pair[1]]);
    }
    const reading = Array.isArray(record.reading) ? record.reading.filter((id): id is string => typeof id === 'string') : [];
    // Records saved before `listed` existed: an earlier build saved an empty one on a launch that listed nothing.
    const listed = typeof record.listed === 'boolean' ? record.listed : marks.length > 0;
    return { marks, reading, listed };
  }
  const marks: [string, string][] = [];
  for (const [id, marker] of Object.entries(record)) if (typeof marker === 'string') marks.push([id, marker]);
  return { marks, reading: [], listed: marks.length > 0 };
}

/** The stored form of what `readSavedSeen` reads. */
export function writeSavedSeen(seen: SavedSeen): string {
  return JSON.stringify({ v: 2, marks: seen.marks, reading: seen.reading, listed: seen.listed });
}

/**
 * Unread on a gateway that is watched, not open (D123), read from its saved marks without listing it: a chat is
 * unread when its saved mark differs from the row, as `ChatSeen.isUnread` says on the gateway in use. Nothing is
 * unread on a gateway never listed on this phone (its first listing takes every chat as read), and a chat that
 * was on screen when the marks were saved is read (the next listing there takes it as it ended up).
 */
export function savedUnread(saved: SavedSeen | null): (s: SessionSummary) => boolean {
  if (!saved || !saved.listed) return () => false;
  const marks = new Map(saved.marks);
  const reading = new Set(saved.reading);
  return (s) => !reading.has(s.id) && marks.get(s.id) !== activityMarker(s);
}

/**
 * The saved marks with one chat taken as read as it is now, most recent last, at most `MAX_MARKS` (Done on a
 * watched gateway's row, D123: Done marks a chat read, D109). Null, nothing to write, on a gateway never listed
 * on this phone: its first listing takes every chat as read anyway. `saved` is left as it was.
 */
export function markReadIn(saved: SavedSeen | null, s: SessionSummary): SavedSeen | null {
  if (!saved || !saved.listed) return null;
  const marks = saved.marks.filter(([id]) => id !== s.id);
  marks.push([s.id, activityMarker(s)]);
  while (marks.length > MAX_MARKS) marks.shift();
  return { ...saved, marks };
}

/**
 * Demo mode keeps no read marks: its chats are made anew, dated now, on every launch, so saved marks would call
 * every chat unread from the second launch (D109). Unread works in memory there.
 */
export function seenStoreUnlessDemo(demo: boolean, make: () => SeenStore): SeenStore | undefined {
  return demo ? undefined : make();
}

/**
 * One gateway listing at a time (D109). A caller that only wants the list current shares the listing in flight;
 * a caller that needs a listing started after it asked (closing a chat, so the listing sees the reply that just
 * landed) gets one queued behind it, shared by everyone who asks for a fresh one meanwhile.
 */
export class ListingQueue {
  private running: Promise<boolean> | null = null;

  constructor(private readonly list: () => Promise<boolean>) {}

  run(fresh = false): Promise<boolean> {
    if (!this.running) return this.start();
    if (!fresh) return this.running;
    // Every fresh caller waits for the one in flight; the first to wake starts the next listing and the rest share
    // it, since a listing started after the one in flight ended is fresh enough.
    return this.running.then(
      () => this.running ?? this.start(),
      () => this.running ?? this.start(),
    );
  }

  private start(): Promise<boolean> {
    const run = this.list();
    this.running = run;
    const clear = () => {
      if (this.running === run) this.running = null;
    };
    run.then(clear, clear);
    return run;
  }
}

export class ChatSeen {
  private seen = new Map<string, string>();
  /** False until what was saved is known; until then nothing is called unread. */
  private ready: boolean;
  /** Whether this gateway has been listed on this phone before. */
  private listedBefore = false;
  /** A listing that arrived before what was saved; applied once it is known. */
  private waitingList: readonly SessionSummary[] | null = null;
  /** The newest row known for each chat, from the listings: a chat that leaves the listing keeps its last one. */
  private readonly latest = new Map<string, string>();
  /** Chats on screen now, counted per pane. */
  private readonly open = new Map<string, number>();
  /** Chats that closed (or were on screen at the last launch) since the last listing: the next one takes them as they ended up. */
  private readonly closed = new Set<string>();
  /**
   * Closed chats whose own close-listing is still running, counted per close. Every listing until then takes them
   * as read, and they keep waiting: a listing that started before the close can carry a row older than the chat.
   */
  private readonly asked = new Map<string, number>();
  /** Set by the chat store's dispose: nothing is saved, told or listed after it. */
  private disposed = false;
  /** What was last saved, so an unchanged listing writes nothing. */
  private lastSaved: string | null = null;
  /** Lists the gateway's chats again, starting after it is called. Set by the Chats list while it is mounted. */
  private lister: (() => Promise<unknown>) | null = null;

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

  private restore(saved: SavedSeen | null): void {
    if (saved) {
      this.listedBefore = saved.listed;
      // A mark made before what was saved arrived is newer, so it wins and stays most recent.
      const merged = new Map(saved.marks);
      for (const [id, marker] of this.seen) {
        merged.delete(id);
        merged.set(id, marker);
      }
      this.seen = merged;
      for (const id of saved.reading) this.closed.add(id);
      this.lastSaved = writeSavedSeen(saved);
    }
    this.ready = true;
    const list = this.waitingList;
    this.waitingList = null;
    if (list) this.noteList(list);
    else this.persist();
  }

  /** The Chats list registers how to list again, so closing a chat can take it as it ended up. */
  listWith(lister: () => Promise<unknown>): () => void {
    this.lister = lister;
    return () => {
      if (this.lister === lister) this.lister = null;
    };
  }

  /** The gateway's chat list, each time it is read in full (not a search). */
  noteList(list: readonly SessionSummary[]): void {
    // An empty listing says nothing about the chats this phone has seen: an odd 200 body reads as [].
    if (list.length === 0) return;
    for (const s of list) this.latest.set(s.id, activityMarker(s));
    if (!this.ready) {
      this.waitingList = list;
      return;
    }
    const next = new Map(this.seen);
    // The listing is newest first; the newest chat ends up most recent.
    for (const s of [...list].reverse()) {
      const read = !this.listedBefore || this.open.has(s.id) || this.closed.has(s.id);
      const marker = read ? activityMarker(s) : next.get(s.id);
      next.delete(s.id);
      if (marker !== undefined) next.set(s.id, marker);
    }
    for (const id of next.keys()) {
      if (next.size <= MAX_MARKS) break;
      next.delete(id);
    }
    this.listedBefore = true;
    for (const id of this.closed) if (!this.asked.has(id)) this.closed.delete(id);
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
      this.persist();
      this.listAfterClose(sessionId);
    };
  }

  /** The chat store is gone (Forget, a gateway switch): save, tell and list nothing from now on. */
  dispose(): void {
    this.disposed = true;
    this.lister = null;
  }

  /** Take a chat as read as it is now (Done does this). */
  markRead(s: SessionSummary): void {
    this.setMark(s.id, activityMarker(s));
    this.persist();
  }

  isUnread(s: SessionSummary): boolean {
    if (!this.ready) return false;
    if (this.open.has(s.id)) return false;
    return this.seen.get(s.id) !== activityMarker(s);
  }

  /**
   * Closing a chat lists again, so only what was on screen is taken as read.
   * When that listing ends the chat stops waiting: if it worked and had rows,
   * it has already taken the chat as it ended up; if it failed or listed
   * nothing, the chat keeps the newest row known while it was open rather than
   * waiting for a later listing, which would take as read a reply that arrived
   * after it closed.
   */
  private listAfterClose(sessionId: string): void {
    const lister = this.lister;
    if (!lister) return;
    this.asked.set(sessionId, (this.asked.get(sessionId) ?? 0) + 1);
    const done = () => {
      const left = (this.asked.get(sessionId) ?? 1) - 1;
      if (left > 0) {
        this.asked.set(sessionId, left);
        return;
      }
      this.asked.delete(sessionId);
      if (this.closed.delete(sessionId)) this.persist();
    };
    lister().then(done, done);
  }

  private takeLatest(sessionId: string): void {
    const marker = this.latest.get(sessionId);
    if (marker !== undefined) this.setMark(sessionId, marker);
    this.persist();
  }

  private setMark(id: string, marker: string): void {
    this.seen.delete(id);
    this.seen.set(id, marker);
    for (const old of this.seen.keys()) {
      if (this.seen.size <= MAX_MARKS) break;
      this.seen.delete(old);
    }
  }

  private persist(): void {
    if (this.disposed) return;
    if (this.ready && this.store) {
      const reading = [...new Set([...this.open.keys(), ...this.closed])];
      const payload: SavedSeen = { marks: [...this.seen], reading, listed: this.listedBefore };
      const text = writeSavedSeen(payload);
      if (text !== this.lastSaved) {
        this.lastSaved = text;
        this.store.save(payload);
      }
    }
    this.onChange();
  }
}
