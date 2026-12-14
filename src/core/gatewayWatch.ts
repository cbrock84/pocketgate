/**
 * Watch (1.3, D122; the owner's card D119 is pending, this is its recommended
 * option A): one gateway is in use; up to three other saved gateways are
 * watched while the app is in front. A watched gateway gives its chat list and
 * whether anything waits on the person, and nothing else: never an attached
 * stream, never an approval shown in place. A tap on one of its rows switches
 * to it by the usual path, then opens the chat, where the approval appears as
 * it does today, from the store now open (`approvalHost`, D111).
 *
 * Pure TypeScript. The provider (`src/platform/GatewayProvider.tsx`) holds one
 * client per watched gateway with `GatewaySwitch.hold` (one client per gateway
 * id, D121: never a second) and gives it to a `GatewayWatcher`.
 */

import { SignInExpired } from './dashboardAuth';
import type { LiveSession, SessionSummary } from './gateway';
import { activeGateway, chatScope, MAX_GATEWAYS, switchGateway, type GatewayBook } from './gatewayBook';
import { HermesError } from './hermesClient';
import { hostMarks, mergeWaiting, type GatewayState, type GatewayWaiting, type WaitingItem, type WaitingRow } from './multiGateway';

/** One check a minute: slower than the open gateway's 25 s (D81), since nothing is shown in place. */
export const WATCH_EVERY_MS = 60_000;

/** Checks that fail in a row before a gateway is left alone until the app next comes to the front. */
export const WATCH_MAX_FAILURES = 3;

/** What a watcher asks of a client, and all it may ask: the list, the live list, and to rest the socket. */
export interface WatchClient {
  listSessions(): Promise<SessionSummary[]>;
  liveSessions?(): Promise<LiveSession[]>;
  rest?(): void;
}

export interface WatchTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Where a watched gateway stands. `checking` until its first answer;
 * `signedOut` when its sign-in expired or its key was refused (the watch stops,
 * and no sign-in screen is shown for it); `unreachable` when a check failed.
 */
export type WatchState = 'checking' | 'ready' | 'signedOut' | 'unreachable';

/** A chat on a watched gateway waiting on the person: which chat, that it waits, and its title. Nothing of an approval. */
export interface WatchedWaiting extends WaitingItem {
  kind: 'waiting';
  title: string | null;
  lastActive: number | null;
}

export interface WatchReport {
  state: WatchState;
  /** Chats waiting on the person, or null when this gateway cannot say (Basic has no live list). */
  waiting: readonly WatchedWaiting[] | null;
  /** The watch has stopped: signed out, or unreachable `WATCH_MAX_FAILURES` times in a row. */
  stopped: boolean;
}

/** Whether a failed check means the gateway no longer accepts this app's sign-in or key. */
export function signedOutBy(e: unknown): boolean {
  if (e instanceof SignInExpired) return true;
  return e instanceof HermesError && (e.status === 401 || e.status === 403);
}

/** The wait after the `failures`th failure in a row: twice the last, from one minute. */
function backoff(everyMs: number, failures: number): number {
  return everyMs * 2 ** failures;
}

/**
 * Checks one watched gateway: at once on `start`, then every `everyMs` while
 * the app is in front, one check at a time. Lists first (plain requests), then
 * asks the live list where the client has one (a dashboard's socket), then
 * rests the client so the socket does not stay open between checks. A check
 * that fails backs off, and after `maxFailures` in a row the watch stops.
 * `stop` (the gateway opened, was forgotten, or the app left the front) ends
 * it at once: nothing more is reported, and a check still out does not rest a
 * client that may now be the open one.
 */
export class GatewayWatcher {
  private state: WatchReport = { state: 'checking', waiting: null, stopped: false };
  private timer: unknown = null;
  private cancelled = false;
  private failures = 0;
  private readonly everyMs: number;
  private readonly maxFailures: number;

  constructor(
    private readonly o: {
      client: WatchClient;
      timers: WatchTimers;
      /** True while the app is in front. A timer that fires otherwise checks nothing and sets no other. */
      isActive(): boolean;
      onReport(report: WatchReport): void;
      everyMs?: number;
      maxFailures?: number;
    },
  ) {
    this.everyMs = o.everyMs ?? WATCH_EVERY_MS;
    this.maxFailures = o.maxFailures ?? WATCH_MAX_FAILURES;
  }

  get report(): WatchReport {
    return this.state;
  }

  start(): void {
    if (this.cancelled) return;
    this.o.onReport(this.state);
    void this.check();
  }

  stop(): void {
    this.cancelled = true;
    if (this.timer !== null) this.o.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private publish(next: WatchReport): void {
    this.state = next;
    this.o.onReport(next);
  }

  private schedule(ms: number): void {
    this.timer = this.o.timers.setTimeout(() => {
      this.timer = null;
      if (this.cancelled || !this.o.isActive()) return;
      void this.check();
    }, ms);
  }

  private async check(): Promise<void> {
    const { client } = this.o;
    try {
      const sessions = await client.listSessions();
      if (this.cancelled) return;
      let waiting: WatchedWaiting[] | null = null;
      if (client.liveSessions) {
        const live = await client.liveSessions();
        if (this.cancelled) return;
        const byId = new Map(sessions.map((s) => [s.id, s]));
        waiting = live
          .filter((l) => l.waiting)
          .map((l) => {
            const s = byId.get(l.sessionId);
            return { sessionId: l.sessionId, itemId: 'waiting', kind: 'waiting' as const, title: s?.title ?? null, lastActive: s?.lastActive ?? null };
          });
      }
      this.failures = 0;
      client.rest?.();
      this.publish({ state: 'ready', waiting, stopped: false });
      this.schedule(this.everyMs);
    } catch (e) {
      if (this.cancelled) return;
      client.rest?.();
      if (signedOutBy(e)) {
        this.publish({ state: 'signedOut', waiting: null, stopped: true });
        return;
      }
      this.failures += 1;
      const stopped = this.failures >= this.maxFailures;
      this.publish({ state: 'unreachable', waiting: null, stopped });
      if (!stopped) this.schedule(backoff(this.everyMs, this.failures));
    }
  }
}

/**
 * The saved gateways to watch, in saved order: every one but the gateway in
 * use, up to `MAX_GATEWAYS` connected in all. None with one gateway saved, in
 * the background, while the saved gateways are unread (locked), signed out, or
 * in the demo. `skip` leaves out gateways the watch has stopped on.
 */
export function watchPlan(o: { book: GatewayBook; loaded: boolean; foreground: boolean; skip?: (id: string) => boolean }): string[] {
  const { book } = o;
  if (!o.loaded || !o.foreground) return [];
  // None signed out or in the demo (no gateway in use); with one saved, there is no other to watch.
  const open = activeGateway(book);
  if (!open) return [];
  return book.gateways
    .filter((g) => g.id !== open.id && !(o.skip?.(g.id) ?? false))
    .slice(0, MAX_GATEWAYS - 1)
    .map((g) => g.id);
}

/** A quiet line for a watched gateway that cannot be checked. */
export interface WatchLine {
  gatewayId: string;
  state: 'signedOut' | 'unreachable';
  text: string;
}

/**
 * The watched gateways' part of Needs you, with two or more gateways saved:
 * their waiting chats, merged and marked with their gateway (`mergeWaiting`,
 * `hostMarks`, marks worked out over every saved gateway), and a quiet line for
 * each one signed out or out of reach. The open gateway's rows are its chat
 * store's, shown as they are today; its report, if any, is never used here.
 */
export function watchedNeeds(
  gateways: readonly { readonly id: string; readonly name: string; readonly baseUrl: string }[],
  openId: string | null,
  reports: ReadonlyMap<string, WatchReport>,
): { rows: WaitingRow<WatchedWaiting>[]; lines: WatchLine[] } {
  // With one gateway saved there is no other, and nothing below adds a row or a line.
  if (openId === null) return { rows: [], lines: [] };
  const stateOf = (r: WatchReport | undefined): GatewayState => (r?.state === 'ready' ? 'ready' : r?.state === 'signedOut' ? 'signedOut' : 'unreachable');
  const list: GatewayWaiting<WatchedWaiting>[] = gateways.map((g) => {
    if (g.id === openId) return { gateway: g, state: 'ready', items: [] };
    const r = reports.get(g.id);
    return { gateway: g, state: stateOf(r), items: r?.state === 'ready' ? (r.waiting ?? []) : [] };
  });
  const lastActive = new Map<string, number | null>();
  for (const g of list) for (const item of g.items) lastActive.set(`${g.gateway === 'demo' ? 'demo' : g.gateway.id}\n${item.sessionId}`, item.lastActive);
  const rows = mergeWaiting(list, (gatewayId, sessionId) => lastActive.get(`${gatewayId}\n${sessionId}`) ?? null);
  const marks = hostMarks(gateways);
  const lines: WatchLine[] = [];
  for (const g of gateways) {
    if (g.id === openId) continue;
    const state = reports.get(g.id)?.state;
    const mark = marks.get(g.id)!.text;
    if (state === 'signedOut') lines.push({ gatewayId: g.id, state, text: `${mark}: sign in again` });
    else if (state === 'unreachable') lines.push({ gatewayId: g.id, state, text: `${mark}: can’t reach` });
  }
  return { rows, lines };
}

/**
 * A tap on a watched gateway's waiting row: the gateway to switch to, the chat
 * to open there, and the scope (`chatScope`) the Chats list will have once it
 * has switched, so the chat is handed over to that list and no other. Null for
 * a gateway no longer saved.
 */
export function watchedOpen(book: GatewayBook, gatewayId: string, sessionId: string): { gatewayId: string; sessionId: string; scope: string } | null {
  if (!book.gateways.some((g) => g.id === gatewayId)) return null;
  const scope = chatScope(switchGateway(book, gatewayId));
  return scope === null ? null : { gatewayId, sessionId, scope };
}
