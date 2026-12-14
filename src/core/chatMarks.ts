/**
 * Done and muted chats (D87).
 *
 * Done lives on the phone: it only tidies the Chats list. A chat stays Done
 * while nothing new happens in it; any new message (or a run, which adds one)
 * changes its activity marker and brings it back, and a chat waiting on the
 * person is never hidden as Done.
 *
 * Mutes live on the host, where the alerts are sent (D59). The app sends a
 * length, the host works out the end on its own clock and never keeps a mute
 * longer than a day. A muted chat still shows under Needs you and still counts
 * in the badge; only the alerts are held, and the host sends one when the mute
 * ends if the chat is still waiting.
 *
 * Pins live on the phone too (1.2.x). A pinned chat stays at the top of the
 * Chats list in the order it was pinned, newest pin first, whatever happens in
 * it; while it waits on the person it shows once, under Needs you, and goes
 * back to its pinned place after. Done is not offered on a pinned chat. A pin
 * is only a mark: pinning and unpinning never touch the chat on the gateway.
 */

import type { SessionSummary } from './gateway';
import type { HostAlertsSource, HostMute } from './hostAlerts';

export interface MarksStore {
  load(): Promise<Record<string, string>>;
  save(done: Record<string, string>): void;
  /** Pinned chat ids, newest pin first. */
  loadPins?(): Promise<string[]>;
  savePins?(pins: readonly string[]): void;
}

/** What "nothing new happened" is measured against: when the chat last moved, and how long it is. */
export function activityMarker(s: Pick<SessionSummary, 'lastActive' | 'messageCount'>): string {
  return `${s.lastActive ?? ''}:${s.messageCount ?? ''}`;
}

/**
 * How long a read of the saved marks may take before it counts as read with no marks. A read that never answers
 * (storage stuck) would otherwise hold the rows that wait on it (a watched gateway's, `chatsAcross`) forever.
 */
export const MARKS_READ_TIMEOUT_MS = 2000;

interface SettleTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Settles when `read` does (answered or failed: it never rejects), or after `ms`, whichever comes first; the
 * timer is cleared once it is not needed. What `read` answers later is left to its own handlers.
 */
export function settleWithin(read: Promise<unknown>, ms: number, timers: SettleTimers = globalThis as unknown as SettleTimers): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = timers.setTimeout(resolve, ms);
    const done = () => {
      timers.clearTimeout(timer);
      resolve();
    };
    read.then(done, done);
  });
}

export const MAX_MUTE_SECONDS = 24 * 3600;

export type MuteChoice = '1h' | '8h' | 'morning';

export const MUTE_CHOICES: { id: MuteChoice; label: string }[] = [
  { id: '1h', label: 'For 1 hour' },
  { id: '8h', label: 'For 8 hours' },
  { id: 'morning', label: 'Until tomorrow morning' },
];

/** Seconds a choice mutes for, from `now`. "Tomorrow morning" is the next 8 AM at least an hour away. */
export function muteSeconds(choice: MuteChoice, now: Date): number {
  if (choice === '1h') return 3600;
  if (choice === '8h') return 8 * 3600;
  const end = new Date(now);
  end.setHours(8, 0, 0, 0);
  while (end.getTime() - now.getTime() < 3600 * 1000) end.setDate(end.getDate() + 1);
  return Math.min(MAX_MUTE_SECONDS, Math.round((end.getTime() - now.getTime()) / 1000));
}

export class ChatMarks {
  private done = new Map<string, string>();
  /** Pinned chat ids, newest pin first. */
  private pins: string[] = [];
  private mutes = new Map<string, number>();
  /** Whether the host's plugin can mute (null until asked). */
  private muteSupported: boolean | null = null;

  constructor(
    private readonly onChange: () => void,
    private readonly store?: MarksStore,
  ) {
    const done = store?.load().then(
      (saved) => {
        let changed = false;
        for (const [id, marker] of Object.entries(saved)) {
          if (!this.done.has(id) && typeof marker === 'string') {
            this.done.set(id, marker);
            changed = true;
          }
        }
        if (changed) this.onChange();
      },
      () => undefined,
    );
    const pins = store?.loadPins?.().then(
      (saved) => {
        // A pin made before the saved ones arrived stays on top.
        const restored = saved.filter((id) => typeof id === 'string' && !this.pins.includes(id));
        if (restored.length === 0) return;
        this.pins = [...this.pins, ...restored];
        this.onChange();
      },
      () => undefined,
    );
    // A read that never answers counts as read with no marks after `MARKS_READ_TIMEOUT_MS`; if it answers later,
    // its marks are merged as above (and `onChange` says so), never lost.
    this.loaded = settleWithin(Promise.all([done, pins]), MARKS_READ_TIMEOUT_MS);
  }

  /**
   * Settles once the saved Done marks and pins are read (or could not be, or did not answer within
   * `MARKS_READ_TIMEOUT_MS`: then there are none until they do). Never rejects.
   */
  readonly loaded: Promise<void>;

  isPinned = (sessionId: string): boolean => this.pins.includes(sessionId);

  /** Pinned chat ids, newest pin first. */
  pinnedIds(): readonly string[] {
    return this.pins;
  }

  /**
   * The pinned chats the gateway listed, in pin order, leaving out any that
   * wait on the person: those show under Needs you instead, once.
   */
  pinned<T extends { id: string }>(sessions: readonly T[], waiting: (sessionId: string) => boolean): T[] {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const out: T[] = [];
    for (const id of this.pins) {
      const s = byId.get(id);
      if (s && !waiting(id)) out.push(s);
    }
    return out;
  }

  /** Pin to the top. A Done chat stops being Done: the two never apply at once. */
  pin(sessionId: string): void {
    this.pins = [sessionId, ...this.pins.filter((id) => id !== sessionId)];
    if (this.done.delete(sessionId)) this.store?.save(Object.fromEntries(this.done));
    this.persistPins();
  }

  /** Only takes the pin off. The chat itself, on the phone and on the gateway, is left as it was. */
  unpin(sessionId: string): void {
    if (!this.pins.includes(sessionId)) return;
    this.pins = this.pins.filter((id) => id !== sessionId);
    this.persistPins();
  }

  /** Done, unless something happened since it was marked, it waits on the person, or it is pinned. */
  isDone(s: SessionSummary, waiting: boolean): boolean {
    return !waiting && !this.isPinned(s.id) && this.done.get(s.id) === activityMarker(s);
  }

  /** Mark Done. Refused (false) for a pinned chat, which stays where it was pinned. */
  markDone(s: SessionSummary): boolean {
    if (this.isPinned(s.id)) return false;
    this.done.set(s.id, activityMarker(s));
    this.persist();
    return true;
  }

  undo(sessionId: string): void {
    if (this.done.delete(sessionId)) this.persist();
  }

  /** Drop marks for chats the gateway no longer lists, and stale ones that would never match again. */
  prune(sessions: readonly SessionSummary[]): void {
    const live = new Map(sessions.map((s) => [s.id, activityMarker(s)]));
    let changed = false;
    for (const [id, marker] of this.done) {
      if (live.get(id) !== marker) {
        this.done.delete(id);
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  get canMute(): boolean | null {
    return this.muteSupported;
  }

  /** When this chat's alerts come back, or null when it is not muted. */
  mutedUntil(sessionId: string, now: Date = new Date()): Date | null {
    const until = this.mutes.get(sessionId);
    return until !== undefined && until > now.getTime() ? new Date(until) : null;
  }

  isMuted = (sessionId: string): boolean => this.mutedUntil(sessionId) !== null;

  setMutes(mutes: readonly HostMute[]): void {
    const next = new Map(mutes.map((m) => [m.sessionId, m.until.getTime()]));
    const same = next.size === this.mutes.size && [...next].every(([id, t]) => this.mutes.get(id) === t);
    this.mutes = next;
    if (!same) this.onChange();
  }

  /** Read the host's mutes. A host without the plugin, or with an older one, simply has none. */
  async refreshMutes(source: HostAlertsSource | undefined): Promise<void> {
    if (!source) {
      this.muteSupported = false;
      return;
    }
    try {
      const caps = await source.capabilities();
      this.muteSupported = !!caps?.features.includes('mute');
      if (!this.muteSupported) {
        this.setMutes([]);
        return;
      }
      this.setMutes((await source.get()).mutes);
    } catch {
      // Unreachable for now: keep what was last read.
    }
  }

  /** Mute on the host. Throws a sentence to show when the host cannot be reached: there is no phone-only mute. */
  async mute(source: HostAlertsSource | undefined, sessionId: string, seconds: number): Promise<void> {
    if (!source) throw new Error('Set up phone alerts on your gateway to use mute.');
    let mutes: readonly HostMute[];
    try {
      mutes = (await source.update({ mute: { session_id: sessionId, seconds: Math.min(seconds, MAX_MUTE_SECONDS) } })).mutes;
    } catch (e) {
      throw new Error(refusal(e) ? `Your gateway refused the mute: ${refusal(e)}` : 'Couldn’t reach your gateway. Not muted.');
    }
    this.setMutes(mutes);
    if (!mutes.some((m) => m.sessionId === sessionId)) throw new Error('Your gateway didn’t keep the mute. Not muted.');
  }

  async unmute(source: HostAlertsSource | undefined, sessionId: string): Promise<void> {
    if (!source) return;
    try {
      this.setMutes((await source.update({ unmute: sessionId })).mutes);
    } catch (e) {
      throw new Error(refusal(e) ? `Your gateway refused: ${refusal(e)}` : 'Couldn’t reach your gateway. Still muted.');
    }
  }

  private persist(): void {
    this.store?.save(Object.fromEntries(this.done));
    this.onChange();
  }

  private persistPins(): void {
    this.store?.savePins?.(this.pins);
    this.onChange();
  }
}

/** The gateway's own words when it answered with a refusal (a 4xx), not a dropped connection. */
function refusal(e: unknown): string | null {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && e instanceof Error && e.message ? e.message : null;
}

/** "Muted until 8:00 PM", or "Muted until tomorrow, 8:00 AM" when it ends on another day. */
export function mutedLabel(until: Date, now: Date = new Date()): string {
  const time = until.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return until.toDateString() === now.toDateString() ? `Muted until ${time}` : `Muted until tomorrow, ${time}`;
}
