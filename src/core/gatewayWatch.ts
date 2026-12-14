/**
 * Watch (1.3, D122; the owner's card D119 is pending, this is its recommended
 * option A): one gateway is in use; up to three other saved gateways are
 * watched while the app is in front. A watched gateway gives its chat list
 * (each chat's title, activity, preview and newest reply, D123), which of its
 * chats are running, and whether anything waits on the person, all held in
 * memory only and never saved; nothing else: never an attached stream, never
 * an approval shown in place. A tap on one of its rows switches
 * to it by the usual path, then opens the chat, where the approval appears as
 * it does today, from the store now open (`approvalHost`, D111).
 *
 * Pure TypeScript. The provider (`src/platform/GatewayProvider.tsx`) holds one
 * client per watched gateway with `GatewaySwitch.hold` (one client per gateway
 * id, D121: never a second) and gives it to a `GatewayWatcher`.
 */

import { SignInExpired } from './dashboardAuth';
import type { LiveSession, SessionSummary } from './gateway';
import { sameAccess } from './gatewayAccess';
import { activeGateway, chatScope, MAX_GATEWAYS, switchGateway, type GatewayBook, type SavedGateway } from './gatewayBook';
import { HermesError } from './hermesClient';
import { hostMarks, keepHost, mergeWaiting, type GatewayState, type GatewayWaiting, type HostFilter, type WaitingItem, type WaitingRow } from './multiGateway';

/** One check a minute: slower than the open gateway's 25 s (D81), since nothing is shown in place. */
export const WATCH_EVERY_MS = 60_000;

/**
 * How long one check may take, the list and the live list together, before it
 * counts as a failure (out of reach) and the socket is rested. A dashboard's
 * list has no timeout of its own, and a check that never answered would hold
 * the watch forever.
 */
export const WATCH_CHECK_TIMEOUT_MS = 30_000;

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

/**
 * A chat on a watched gateway's list, for its row in the merged Chats list (D123): only what a row and
 * `chatGroups` need (the id, title, last activity and message count, which Done and Unread compare), and the
 * preview and newest reply the open gateway's rows show. Held in memory only, never saved. No folder (Project
 * stays on the gateway in use, D118), no step count, no source.
 */
export type WatchedChat = Pick<SessionSummary, 'id' | 'title' | 'preview' | 'lastReply' | 'lastActive' | 'messageCount'>;

/** What a watched chat keeps of its list row: nothing else the row carried. */
export function watchedChat(s: SessionSummary): WatchedChat {
  const c: WatchedChat = { id: s.id, title: s.title, preview: s.preview, lastActive: s.lastActive, messageCount: s.messageCount };
  if (s.lastReply !== undefined) c.lastReply = s.lastReply;
  return c;
}

export interface WatchReport {
  state: WatchState;
  /** Chats waiting on the person, or null when this gateway cannot say (Basic has no live list). */
  waiting: readonly WatchedWaiting[] | null;
  /** Its chat list, newest first, when ready (D123). */
  chats?: readonly WatchedChat[];
  /** Chats whose agent is running and not waiting, or null when this gateway cannot say (Basic). When ready. */
  working?: readonly string[] | null;
  /** The watch has stopped: signed out, or unreachable `WATCH_MAX_FAILURES` times in a row. */
  stopped: boolean;
}

/**
 * Whether a check that failed (not signed out) keeps the last report on screen: only the first failure in a row
 * after a ready report this watcher published itself, from a check that answered in this run (`ownReady`), and
 * never one that stops the watch. Rows carried over from an earlier watch (`previous`) were checked by that watch,
 * up to minutes ago: a failure before this one has answered is not a blip after a good check, and drops them.
 */
export function holdsReady(last: WatchReport, failuresInRow: number, stopped: boolean, ownReady: boolean): boolean {
  return ownReady && last.state === 'ready' && failuresInRow === 1 && !stopped;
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
 * Whether the app moving to `appState` (React Native's AppState) releases the
 * watched clients: only 'background'. iOS reports 'inactive' for Control
 * Center, Face ID, the app switcher and system alerts; the person has not left,
 * so the watches and their clients stay, and pick up again on 'active'
 * (`GatewayWatcher.resume`).
 */
export function releasesWatch(appState: string): boolean {
  return appState === 'background';
}

/**
 * Checks one watched gateway: on `start`, then every `everyMs` while the app
 * is in front, one check at a time. Asks the live list first where the
 * client has one (it opens a dashboard's socket), then lists (plain requests,
 * with each chat's newest reply from that open socket, D123), then rests the
 * client so the socket does not stay open between checks. A check that
 * fails backs off, and after `maxFailures` in a row the watch stops. `stop`
 * (the gateway opened, was forgotten, or the app left for the background) ends
 * it at once: nothing more is reported, and a check still out does not rest a
 * client that may now be the open one. A check that has not answered within
 * `checkTimeoutMs` fails as out of reach, and its answer, if one comes later,
 * is ignored.
 *
 * A watch started again for the same gateway (the app back from the
 * background) is given its last check time and rows: it checks no sooner than
 * `everyMs` after that check, and shows those rows, not "checking", until the
 * next check answers.
 */
export class GatewayWatcher {
  private state: WatchReport;
  private timer: unknown = null;
  private cancelled = false;
  private checking = false;
  private failures = 0;
  /** A check of this watcher's own has answered: the ready report on screen is its own, not carried over. */
  private ownReady = false;
  private checkedAt: number | null;
  /** Which check is current: one timed out or given up on is no longer, and what it answers later is ignored. */
  private checkId = 0;
  private checkTimer: unknown = null;
  private checkStartedAt = 0;
  private readonly everyMs: number;
  private readonly checkTimeoutMs: number;
  private readonly maxFailures: number;
  private readonly now: () => number;

  constructor(
    private readonly o: {
      client: WatchClient;
      timers: WatchTimers;
      /** True while the app is in front. A timer that fires otherwise checks nothing and sets no other, until `resume`. */
      isActive(): boolean;
      /** Each report, with the time of the check it came from (null before the first). */
      onReport(report: WatchReport, checkedAt: number | null): void;
      everyMs?: number;
      checkTimeoutMs?: number;
      maxFailures?: number;
      now?: () => number;
      /** When this gateway was last checked, by an earlier watch on the same connection (`watchResume`). */
      lastCheckAt?: number | null;
      /** That watch's last report, shown until this one's first check answers. Only a ready one is used. */
      previous?: WatchReport | null;
    },
  ) {
    this.everyMs = o.everyMs ?? WATCH_EVERY_MS;
    this.checkTimeoutMs = o.checkTimeoutMs ?? WATCH_CHECK_TIMEOUT_MS;
    this.maxFailures = o.maxFailures ?? WATCH_MAX_FAILURES;
    this.now = o.now ?? Date.now;
    this.checkedAt = o.lastCheckAt ?? null;
    const prev = o.previous;
    this.state = prev && prev.state === 'ready' ? { ...prev, stopped: false } : { state: 'checking', waiting: null, stopped: false };
  }

  get report(): WatchReport {
    return this.state;
  }

  /** When this gateway was last checked (a check that answered or failed), or null. */
  get lastCheckAt(): number | null {
    return this.checkedAt;
  }

  start(): void {
    if (this.cancelled) return;
    this.o.onReport(this.state, this.checkedAt);
    this.checkWhenDue();
  }

  /**
   * The app is in front again: a check that came due while it was not (its
   * timer fired and did nothing) is made, no sooner than `everyMs` after the
   * last; one not yet due keeps its timer. Nothing while a check is out, or
   * once the watch has stopped, except that a check out for longer than
   * `checkTimeoutMs` (the app was suspended and its timeout never fired) is
   * given up on, the socket rested, and a new one made at once.
   */
  resume(): void {
    if (this.cancelled || this.state.stopped) return;
    if (this.checking) {
      if (this.now() - this.checkStartedAt < this.checkTimeoutMs) return;
      this.endCheck();
      this.o.client.rest?.();
      void this.check();
      return;
    }
    if (this.timer !== null) return;
    this.checkWhenDue();
  }

  /** Check now, or once `everyMs` has passed since the last check. */
  private checkWhenDue(): void {
    const wait = this.checkedAt === null ? 0 : this.checkedAt + this.everyMs - this.now();
    if (wait > 0) this.schedule(wait);
    else void this.check();
  }

  stop(): void {
    this.cancelled = true;
    if (this.timer !== null) this.o.timers.clearTimeout(this.timer);
    this.timer = null;
    this.endCheck();
  }

  /** The check out is over (answered, failed, timed out or given up on): what it answers later is ignored. */
  private endCheck(): void {
    this.checkId += 1;
    this.checking = false;
    if (this.checkTimer !== null) this.o.timers.clearTimeout(this.checkTimer);
    this.checkTimer = null;
  }

  private publish(next: WatchReport): void {
    this.state = next;
    this.o.onReport(next, this.checkedAt);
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
    const id = ++this.checkId;
    const current = () => !this.cancelled && id === this.checkId;
    this.checking = true;
    this.checkStartedAt = this.now();
    this.checkTimer = this.o.timers.setTimeout(() => {
      this.checkTimer = null;
      if (current()) this.failed(new Error('The watched gateway did not answer in time.'));
    }, this.checkTimeoutMs);
    try {
      // The live list first: on a dashboard it opens the socket, and the listing asks that socket for each chat's
      // newest reply only when it is already open (`DashboardClient.lastReplies`). Listed first, after the last
      // check's rest, the rows would never carry one (D123). The same two requests, then the rest.
      // A live list that fails (a socket that would not open: on a token-mode dashboard, a revoked key) still lets
      // the listing answer, so a refused key there reads as signed out. If the listing answers, the check still fails
      // with the live list's error: unlike an older dashboard without the call (its RpcError is a known answer, []),
      // the failure says nothing about who is waiting, and an empty Needs you would claim nobody is.
      let live: LiveSession[] | null = null;
      let liveFailed: { e: unknown } | null = null;
      if (client.liveSessions) {
        try {
          live = await client.liveSessions();
        } catch (e) {
          if (signedOutBy(e)) throw e;
          liveFailed = { e };
        }
        if (!current()) return;
      }
      const sessions = await client.listSessions();
      if (!current()) return;
      if (liveFailed) throw liveFailed.e;
      let waiting: WatchedWaiting[] | null = null;
      let working: string[] | null = null;
      if (live) {
        const byId = new Map(sessions.map((s) => [s.id, s]));
        waiting = live
          .filter((l) => l.waiting)
          .map((l) => {
            const s = byId.get(l.sessionId);
            return { sessionId: l.sessionId, itemId: 'waiting', kind: 'waiting' as const, title: s?.title ?? null, lastActive: s?.lastActive ?? null };
          });
        working = live.filter((l) => !l.waiting).map((l) => l.sessionId);
      }
      this.endCheck();
      this.failures = 0;
      this.ownReady = true;
      this.checkedAt = this.now();
      client.rest?.();
      this.publish({ state: 'ready', waiting, chats: sessions.map(watchedChat), working, stopped: false });
      this.schedule(this.everyMs);
    } catch (e) {
      if (!current()) return;
      this.failed(e);
    }
  }

  /** A check failed, or timed out: signed out stops the watch; anything else backs off, and stops after `maxFailures`. */
  private failed(e: unknown): void {
    this.endCheck();
    this.checkedAt = this.now();
    this.o.client.rest?.();
    if (signedOutBy(e)) {
      this.publish({ state: 'signedOut', waiting: null, stopped: true });
      return;
    }
    this.failures += 1;
    const stopped = this.failures >= this.maxFailures;
    // One failed check keeps the last ready list on screen (a blip on the network, a dashboard slow to answer
    // once): its rows and Needs you rows stay until the next check, which backs off as any failure. The second
    // failure in a row drops them, and so does the first when those rows were carried over from an earlier watch.
    if (holdsReady(this.state, this.failures, stopped, this.ownReady)) this.publish(this.state);
    else this.publish({ state: 'unreachable', waiting: null, stopped });
    if (!stopped) this.schedule(backoff(this.everyMs, this.failures));
  }
}

/**
 * The saved gateways to watch, in saved order: every one but the gateway in
 * use, up to `MAX_GATEWAYS` connected in all. `openId` is the gateway actually
 * open (the app's state), not only the one the book names: nothing is watched
 * until they agree, and none while the gateway in use did not open
 * (`openProblem`), so nothing is held beside a gateway with a problem. None
 * with one gateway saved, in the background, while the saved gateways are
 * unread (locked), signed out, or in the demo. `skip` leaves out gateways the
 * watch has stopped on (`stoppedOn`).
 */
export function watchPlan(o: {
  book: GatewayBook;
  openId: string | null;
  openProblem: boolean;
  loaded: boolean;
  foreground: boolean;
  skip?: (id: string) => boolean;
}): string[] {
  const { book } = o;
  if (!o.loaded || !o.foreground || o.openProblem) return [];
  // None signed out, in the demo, or with the gateway in use not open; with one saved, there is no other to watch.
  const open = activeGateway(book);
  if (!open || o.openId !== open.id) return [];
  return book.gateways
    .filter((g) => g.id !== open.id && !(o.skip?.(g.id) ?? false))
    .slice(0, MAX_GATEWAYS - 1)
    .map((g) => g.id);
}

/** A watched gateway's last report, the saved entry as it was when that report came, and the time of its check. */
export interface WatchedRecord {
  report: WatchReport;
  entry: SavedGateway;
  at: number | null;
}

/**
 * Whether `b` reaches the gateway `a` did in the same way: the same id,
 * address, kind (dashboard or API server), proxy sign-in, and key, or for a
 * signed-in dashboard the same account. A signed-in dashboard's tokens are not
 * compared: the watched client renews them itself (D13), and that is not a new
 * connection. A rename or an alert id is not either. False for a gateway no
 * longer saved.
 */
export function sameWatchedGateway(a: SavedGateway, b: SavedGateway | undefined): boolean {
  if (!b || a.id !== b.id || a.baseUrl !== b.baseUrl || a.transport !== b.transport || !sameAccess(a.access, b.access)) return false;
  if (a.login || b.login) return !!a.login && !!b.login && a.login.username === b.login.username && a.login.provider === b.login.provider;
  return a.secret === b.secret;
}

/** Whether a watch stopped (signed out, or out of reach too often) on the connection `current` still has: it is left alone. */
export function stoppedOn(prior: WatchedRecord | undefined, current: SavedGateway | undefined): boolean {
  return !!prior && prior.report.stopped && sameWatchedGateway(prior.entry, current);
}

/**
 * What is shown of the saved gateways not in use, in saved order: the report
 * of each one in the watch plan, and of one whose watch stopped on the
 * connection it still has (`stoppedOn`, so its quiet line stays); and the
 * store held for it, only while it is in the plan. A stopped gateway is out of
 * the plan, so its report gives no rows, and a store still held for it is not
 * read for marks (a demo one never is).
 */
export function watchedViews<S>(o: {
  gateways: readonly SavedGateway[];
  openId: string | null;
  plan: readonly string[];
  records: ReadonlyMap<string, WatchedRecord>;
  held: ReadonlyMap<string, { target: SavedGateway | 'demo'; chats: S }>;
}): { reports: Map<string, WatchReport>; stores: Map<string, S> } {
  const reports = new Map<string, WatchReport>();
  const stores = new Map<string, S>();
  for (const g of o.gateways) {
    const w = o.records.get(g.id);
    if (!w || g.id === o.openId) continue;
    const planned = o.plan.includes(g.id);
    if (planned || stoppedOn(w, g)) reports.set(g.id, w.report);
    const held = o.held.get(g.id);
    if (planned && held && held.target !== 'demo') stores.set(g.id, held.chats);
  }
  return { reports, stores };
}

/**
 * What a watch started again for `entry` takes from the last one: its check
 * time, so it checks no sooner than a minute after it, and its rows, if it was
 * ready, so they stay on screen until the next check answers. Nothing when the
 * connection has changed since, or when that watch had stopped.
 */
export function watchResume(prior: WatchedRecord | undefined, entry: SavedGateway): { previous: WatchReport | null; lastCheckAt: number | null } {
  // After a stop there are no rows to keep on screen: it checks at once rather than show "checking" for a minute.
  if (!prior || prior.report.stopped || !sameWatchedGateway(prior.entry, entry)) return { previous: null, lastCheckAt: null };
  return { previous: prior.report.state === 'ready' ? prior.report : null, lastCheckAt: prior.at };
}

/**
 * Back in front: each watch given up on as out of reach is tried again, at
 * once (its check time dropped, so `watchResume` does not hold the new watch
 * back a minute with nothing to show). A signed-out one is not: its refresh
 * token is spent. The same map when there is nothing to try again.
 */
export function retryGivenUp(records: ReadonlyMap<string, WatchedRecord>): ReadonlyMap<string, WatchedRecord> {
  const gaveUp = (w: WatchedRecord) => w.report.stopped && w.report.state === 'unreachable';
  if (![...records.values()].some(gaveUp)) return records;
  const next = new Map(records);
  for (const [id, w] of records) if (gaveUp(w)) next.set(id, { ...w, report: { ...w.report, stopped: false }, at: null });
  return next;
}

/**
 * Only the records of gateways still saved: a forgotten gateway's (its saved
 * entry, with its key or refresh token) is not kept in memory. The same map
 * when every one is still saved.
 */
export function pruneWatched(records: ReadonlyMap<string, WatchedRecord>, book: GatewayBook): ReadonlyMap<string, WatchedRecord> {
  const saved = new Set(book.gateways.map((g) => g.id));
  if ([...records.keys()].every((id) => saved.has(id))) return records;
  const next = new Map<string, WatchedRecord>();
  for (const [id, w] of records) if (saved.has(id)) next.set(id, w);
  return next;
}

/**
 * The record to keep for a report from a client opened on `target`, with
 * `saved` the entry as saved now: that entry (its renewed tokens included),
 * or null when it is no longer the connection the client was opened on (a new
 * address, key or account since, or forgotten), so an old client's report is
 * never recorded against a new connection.
 */
export function watchedRecord(target: SavedGateway, saved: SavedGateway | undefined, report: WatchReport, at: number | null): WatchedRecord | null {
  return saved && sameWatchedGateway(target, saved) ? { report, entry: saved, at } : null;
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
 * `hostMarks`, marks worked out over every saved gateway; a lone unnamed one
 * reads "Unnamed gateway", never "This gateway"), and a quiet line for each
 * one signed out or out of reach. The open gateway's rows are its chat
 * store's, shown as they are today; its report, if any, is never used here.
 */
export function watchedNeeds(
  gateways: readonly { readonly id: string; readonly name: string; readonly baseUrl: string }[],
  openId: string | null,
  reports: ReadonlyMap<string, WatchReport>,
  /** The Chats list's gateway filter (D123): one gateway's rows and line only; a gateway no longer saved shows all. */
  host: HostFilter = 'all',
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
  // Marked with no gateway as the open one: only watched gateways' rows and lines are made here, and a gateway
  // that is not open is never "This gateway" (`hostMarks`). A lone unnamed one reads "Unnamed gateway".
  const only = keepHost(host, list);
  const rows = mergeWaiting(list, (gatewayId, sessionId) => lastActive.get(`${gatewayId}\n${sessionId}`) ?? null, only);
  const marks = hostMarks(gateways);
  const lines: WatchLine[] = [];
  for (const g of gateways) {
    if (g.id === openId || (only !== 'all' && only.gatewayId !== g.id)) continue;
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

/**
 * Whether a switch that failed takes back the chat it handed over (the Chats list's `open` and `scope` params):
 * only while the latest handover, recorded when its tap was made, is still its own. A later tap on another row
 * recorded its own, and the params are left for that switch. The route's params are not compared: they change only
 * at the next render, so a second tap made before then would not be seen there yet.
 */
export function failedSwitchClears(latest: { sessionId: string; scope: string } | null, target: { sessionId: string; scope: string }): boolean {
  return latest !== null && latest.sessionId === target.sessionId && latest.scope === target.scope;
}
