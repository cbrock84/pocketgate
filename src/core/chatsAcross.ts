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
import { hostMarks, keepHost, mergeChats, rowKey, type GatewayChats, type HostFilter, type HostMark, type MergedRow } from './multiGateway';

/** A watched gateway's marks on this phone: its pins, Done marks and read marks, each its own. */
export interface PhoneMarks {
  /** Pinned chat ids, newest pin first. */
  pinnedIds: readonly string[];
  /** As `ChatMarks.isDone` answers: never while waiting, never when pinned. */
  isDone(s: SessionSummary, waiting: boolean): boolean;
  /** As its saved read marks say (`savedUnread`). */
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
  /** A watched gateway's marks on this phone, once read; none until then. */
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
  /** Whether a watched gateway's chat is Done, by its marks on this phone. */
  isDone(gatewayId: string, s: SessionSummary): boolean;
}

const no = () => false;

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
      const isWaiting = (id: string) => waiting.has(id);
      return {
        gateway: g,
        state: 'ready',
        sessions: (r.chats ?? []) as readonly SessionSummary[],
        pinnedIds: m?.pinnedIds ?? [],
        waiting: isWaiting,
        working: (id) => working.has(id),
        done: m ? (s) => m.isDone(s, isWaiting(s.id)) : no,
        unread: m ? (s) => m.isUnread(s) : no,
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
    isDone: (gatewayId, s) => {
      const w = byGateway.get(gatewayId);
      return w?.m?.isDone(s, w.waiting.has(s.id)) ?? false;
    },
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
export function rowActions(gatewayId: string, openId: string | null): RowActions {
  const open = gatewayId === openId;
  return { switches: !open, pin: true, done: true, copyId: true, openBeside: open, rename: open, delete: open, mute: open };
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
