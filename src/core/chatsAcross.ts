/**
 * One Chats list across gateways, as the Chats screen shows it (1.3; owner card D120, its recommended option;
 * D123). Pure TypeScript.
 *
 * With two or more gateways saved and one in use, the list is the gateway in use's chats (from its chat store's
 * listing, as today) and each watched gateway's chats (from the watcher's list results, `WatchReport.chats`,
 * D122), merged by last activity (`mergeChats`, D121), every row marked with its gateway (`hostMarks`). Needs you
 * stays above, and a chat waiting on the person shows there only. Each gateway's pins, Done and read marks are its
 * own, kept on this phone under its id (`gatewayDataKeys`), and apply to its rows before the merge.
 *
 * The header switcher filters by gateway: every gateway, or one. Project (D118) is offered only while the filter
 * is the gateway in use: a path on one gateway is not that folder on another. With one gateway saved, in the demo,
 * or signed out, nothing here applies (`chatsAcross` is null) and the screen is exactly as before.
 */

import { chatGroups, type ChatFilter, type GroupInput, type TabFilter } from './chatFilters';
import type { SessionSummary } from './gateway';
import type { WatchReport } from './gatewayWatch';
import type { InboxScope } from './jobInbox';
import { cutText } from './textCut';
import { hostMarks, keepHost, mergeChats, rowKey, type GatewayChats, type HostFilter, type HostMark, type MergedRow } from './multiGateway';

/** A watched gateway's marks on this phone: its pins, Done marks and read marks, each its own. */
export interface PhoneMarks {
  /** Pinned chat ids, newest pin first. */
  pinnedIds: readonly string[];
  /** As `ChatMarks.isDone` answers: never while waiting, never when pinned. */
  isDone(s: SessionSummary, waiting: boolean): boolean;
  /** As its read marks say, never listing it (`ChatSeen.isUnreadWatched`). */
  isUnread(s: SessionSummary): boolean;
}

export interface AcrossInput {
  /** Every saved gateway, in saved order. */
  gateways: readonly { readonly id: string; readonly name: string; readonly baseUrl: string }[];
  /** The gateway in use; null in the demo or signed out. */
  openId: string | null;
  /** The gateway in use's chats, as its Chats list groups them today. */
  open: GroupInput<SessionSummary>;
  /** Each watched gateway's last report (`GatewayProvider`'s `watched`). */
  watched: ReadonlyMap<string, WatchReport>;
  /** A watched gateway's marks on this phone, once read; none until then, and its rows are held until they are. */
  marks: (gatewayId: string) => PhoneMarks | undefined;
  filter: ChatFilter;
  host: HostFilter;
}

export interface AcrossView {
  pinned: MergedRow<SessionSummary>[];
  rest: MergedRow<SessionSummary>[];
  done: MergedRow<SessionSummary>[];
  /** The gateway filter applied: the one given, or every gateway when it names one no longer saved. */
  host: HostFilter;
  /** The filter applied: a Project is dropped to All unless the gateway filter is the gateway in use. */
  filter: ChatFilter;
  /** Whether the Project chip is offered: only while the gateway filter is the gateway in use. */
  projectOffered: boolean;
  /** What every gateway is called on a row, worked out over all of them, the one in use included. */
  marks: ReadonlyMap<string, HostMark>;
  openMark: HostMark;
  /** How many chats each tab would show, Needs you left out, under the gateway filter. */
  counts: Record<TabFilter, number>;
  /** Whether a watched gateway's chat is running (its live list); false where that is not known (Basic). */
  working(gatewayId: string, sessionId: string): boolean;
  /** Whether a watched gateway's chat is unread, by its saved read marks. */
  unread(gatewayId: string, s: SessionSummary): boolean;
}

/**
 * Where the Chats list is looking, for the Inbox (D145): 'single' when there is no list across gateways (as
 * `chatsAcross` is null), else every gateway, the gateway in use alone, or another gateway alone.
 */
export function inboxScope(gateways: AcrossInput['gateways'], openId: string | null, chosen: HostFilter): InboxScope {
  if (openId === null || gateways.length < 2 || !gateways.some((g) => g.id === openId)) return 'single';
  const host = keepHost(
    chosen,
    gateways.map((g) => ({ gateway: g })),
  );
  if (host === 'all') return 'all';
  return host.gatewayId === openId ? 'open' : 'other';
}

/**
 * The merged Chats list, or null when it does not apply: fewer than two gateways saved, or none in use (the
 * demo, signed out). Then the screen shows one gateway's list exactly as before.
 */
export function chatsAcross(i: AcrossInput): AcrossView | null {
  if (i.openId === null || i.gateways.length < 2 || !i.gateways.some((g) => g.id === i.openId)) return null;
  const openId = i.openId;
  const marks = hostMarks(i.gateways, openId);
  const openMark = marks.get(openId)!;
  const host = keepHost(
    i.host,
    i.gateways.map((g) => ({ gateway: g })),
  );
  const openOnly = host !== 'all' && host.gatewayId === openId;
  const filter: ChatFilter = typeof i.filter === 'object' && !openOnly ? 'all' : i.filter;

  const watchedOf = (gatewayId: string) => {
    const r = i.watched.get(gatewayId);
    const waiting = new Set((r?.state === 'ready' ? (r.waiting ?? []) : []).map((w) => w.sessionId));
    const working = new Set(r?.state === 'ready' ? (r.working ?? []) : []);
    return { r, waiting, working, m: i.marks(gatewayId) };
  };
  const byGateway = new Map(i.gateways.filter((g) => g.id !== openId).map((g) => [g.id, watchedOf(g.id)]));

  const list: GatewayChats<SessionSummary>[] = i.gateways.map((g) => {
      if (g.id === openId) return { gateway: g, state: 'ready', ...i.open };
      const { r, waiting, working, m } = byGateway.get(g.id)!;
      if (!r || r.state !== 'ready') return { gateway: g, state: r?.state === 'signedOut' ? 'signedOut' : 'unreachable', sessions: [] };
      // Its marks on this phone not read yet: its rows wait for them, so a chat marked Done never shows for a moment
      // in the list, and a pin never jumps into place.
      if (!m) return { gateway: g, state: 'ready', sessions: [] };
      const isWaiting = (id: string) => waiting.has(id);
      return {
        gateway: g,
        state: 'ready',
        sessions: (r.chats ?? []) as readonly SessionSummary[],
        pinnedIds: m.pinnedIds,
        waiting: isWaiting,
        working: (id) => working.has(id),
        done: (s) => m.isDone(s, isWaiting(s.id)),
        unread: (s) => m.isUnread(s),
      };
    });

  const view = (f: ChatFilter) => {
    if (openOnly) {
      // The gateway in use alone: its own groups, Project included, in its own order, as today; each row marked.
      const g = chatGroups(i.open, f);
      const row = (session: SessionSummary): MergedRow<SessionSummary> => ({ key: rowKey(openId, session.id), gatewayId: openId, session, host: openMark });
      return { pinned: g.pinned.map(row), rest: g.rest.map(row), done: g.done.map(row) };
    }
    const tab = typeof f === 'object' ? 'all' : f;
    const m = mergeChats(list, tab, host, openId);
    return { pinned: m.pinned, rest: m.rest, done: m.done };
  };

  const shown = view(filter);
  const count = (f: TabFilter) => {
    const v = view(f);
    return v.pinned.length + v.rest.length + v.done.length;
  };
  return {
    ...shown,
    host,
    filter,
    projectOffered: openOnly,
    marks,
    openMark,
    counts: { all: count('all'), unread: count('unread'), working: count('working') },
    working: (gatewayId, sessionId) => byGateway.get(gatewayId)?.working.has(sessionId) ?? false,
    unread: (gatewayId, s) => byGateway.get(gatewayId)?.m?.isUnread(s) ?? false,
  };
}

/** What a row offers. */
export interface RowActions {
  /** A tap switches to the row's gateway first (D122's path), then opens the chat. */
  switches: boolean;
  pin: boolean;
  done: boolean;
  copyId: boolean;
  openBeside: boolean;
  rename: boolean;
  delete: boolean;
  mute: boolean;
}

/**
 * What a row offers, by whether its gateway is the one in use (D123). The open gateway's rows: everything, as
 * today. Another gateway's rows: Open (which switches first), and only what stays on this phone (pin, Done,
 * copy the chat id); nothing that acts on the gateway (rename, delete, mute) or needs its chat on screen here
 * (Open beside: both panes are the gateway in use's, D114).
 */
export function rowActions(gatewayId: string | null, openId: string | null): RowActions {
  const open = gatewayId === openId;
  return { switches: !open, pin: true, done: true, copyId: true, openBeside: open, rename: open, delete: open, mute: open };
}

/** A row's menu item, by the id the menu, the swipe and VoiceOver's actions use for it. */
export type RowMenuId = 'open' | 'beside' | 'pin' | 'done' | 'mute' | 'unmute' | 'rename' | 'copyId' | 'delete';

/**
 * A row's menu, in order, from what it offers (`rowActions`): the screen draws the long-press menu, the swipe and
 * VoiceOver's actions from this alone, so another gateway's row can never offer what acts on that gateway. Done is
 * not offered on a pinned chat (Unpin is); Open beside only where there is room for it; Mute or Unmute by whether
 * the chat is muted.
 */
export function rowMenu(can: RowActions, o: { pinned: boolean; muted: boolean; besideRoom: boolean }): RowMenuId[] {
  const ids: RowMenuId[] = ['open'];
  if (can.openBeside && o.besideRoom) ids.push('beside');
  if (can.pin) ids.push('pin');
  if (can.done && !o.pinned) ids.push('done');
  if (can.mute) ids.push(o.muted ? 'unmute' : 'mute');
  if (can.rename) ids.push('rename');
  if (can.copyId) ids.push('copyId');
  if (can.delete) ids.push('delete');
  return ids;
}

/**
 * What a tap on a row does: open the chat on the gateway in use, or switch to the row's gateway first. While an
 * approval sheet is up (iPad, D114) another gateway's row does nothing: the switch would start the Chats screen
 * over and take both panes, the sheet's chat included, off screen.
 */
export function rowTap(gatewayId: string, openId: string | null, sheetUp: boolean): 'open' | 'switch' | 'ignore' {
  if (gatewayId === openId) return 'open';
  return sheetUp ? 'ignore' : 'switch';
}

/** How many characters of another gateway's name the pill shows beside the gateway in use, so that part stays in view. */
export const PILL_NAME_MAX = 14;

/**
 * The header pill: the gateway filter, and, when it shows another gateway than the one in use, the one in use as
 * well ("Lab · using Home"), since the pill's dot is its connection and New chat starts there. There the filter's
 * name is cut to `PILL_NAME_MAX` characters, so a long one never pushes the gateway in use out of the pill; an
 * unnamed gateway in use reads "in use here", never "using This gateway". The label says both, whole.
 */
export function hostPill(host: HostFilter, marks: ReadonlyMap<string, HostMark>, openMark: HostMark): { text: string; label: string } {
  const shown = hostFilterLabel(host, marks);
  const other = host !== 'all' && host.gatewayId !== openMark.gatewayId && marks.has(host.gatewayId);
  const using = openMark.neutral ? 'in use here' : `using ${openMark.text}`;
  const label = openMark.neutral ? `Showing ${shown}. ${openMark.text} is in use here` : `Showing ${shown}. Using ${openMark.text}`;
  return { text: other ? `${cutText(shown, PILL_NAME_MAX)} · ${using}` : shown, label };
}

/**
 * The gateway filter for the Needs you quick action (D96): the rows it points the person at are the gateway in
 * use's, so a filter showing only another gateway goes back to every gateway. Otherwise it is kept.
 */
export function needsQuickHost(host: HostFilter, openId: string): HostFilter {
  return host !== 'all' && host.gatewayId !== openId ? 'all' : host;
}

/**
 * The empty list under another gateway's filter, by its watch report: no report at all means it is saved but not
 * watched (more are saved than are watched at once), and says how to see its chats; not checked yet (or its marks
 * not read) reads "to show yet"; signed out or out of reach says what brings its chats back, never "yet" beside the
 * quiet line that says it cannot be checked, and a watch given up as out of reach says it is tried again when the
 * person comes back to the app (`retryGivenUp`); ready and empty says so, "else" when its chats are all under Needs you.
 */
export function otherGatewayEmpty(mark: string, report: WatchReport | undefined, marksRead: boolean, waitingShown: number): string {
  if (!report) return `${mark} isn’t watched; switch to it to see its chats.`;
  if (report.state === 'signedOut') return `Sign in to ${mark} again to see its chats.`;
  if (report.state === 'unreachable') return report.stopped ? `Couldn’t reach ${mark}. It’s checked again when you come back to the app.` : `${mark}’s chats show here once it answers.`;
  if (report.state !== 'ready' || !marksRead) return `No chats from ${mark} to show yet.`;
  return waitingShown > 0 ? `Nothing else from ${mark}.` : `No chats from ${mark}.`;
}

/**
 * A line with Try again when the gateway in use's listing failed but other gateways' rows fill the list, so the
 * empty state (which says it) never shows. None with one gateway saved, with nothing listed (the empty state
 * says it), or while the filter hides the gateway in use.
 */
export function openListingRetry(o: { failed: boolean; rows: number; openShown: boolean; openMark: HostMark | null }): string | null {
  if (!o.failed || o.rows === 0 || !o.openShown || !o.openMark) return null;
  return `Couldn’t load the chats on ${o.openMark.text}.`;
}

/** New chat starts on the gateway in use: named once two or more are saved (`openMark`), as before otherwise. */
export function newChatLabel(openMark: HostMark | null): string {
  return openMark ? `New chat on ${openMark.text}` : 'New chat';
}

/** Search looks on the gateway in use only (D11's dashboard search): it says so once two or more are saved. */
export function searchPlaceholder(openMark: HostMark | null): string {
  return openMark ? `Search chats on ${openMark.text}` : 'Search chats';
}

/** Every gateway, as the gateway filter names it. */
export const ALL_GATEWAYS_LABEL = 'All gateways';

/** The gateway filter's name: every gateway, or the one gateway's mark. */
export function hostFilterLabel(host: HostFilter, marks: ReadonlyMap<string, HostMark>): string {
  return host === 'all' ? ALL_GATEWAYS_LABEL : (marks.get(host.gatewayId)?.text ?? ALL_GATEWAYS_LABEL);
}
