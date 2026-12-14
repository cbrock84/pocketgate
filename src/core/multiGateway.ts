/**
 * One Chats list and one Needs you list across saved gateways (1.3
 * groundwork, D121).
 *
 * Needs you uses `mergeWaiting` and `hostMarks` for watched gateways (D122,
 * `src/core/gatewayWatch.ts`); the merged Chats list uses `mergeChats` through
 * `chatsAcross` (D123, `src/core/chatsAcross.ts`). The owner's choice between "watch" (the other gateways give their
 * list and a waiting check only) and "live" (each keeps a full chat store) is
 * pending (D119); watch, the recommended option, is what is built. Both need
 * the same merge rules, which live here and are tested:
 *
 * - A row is one chat on one gateway (`rowKey`): two gateways' chats with the
 *   same id are two rows and never collide.
 * - Each row carries its gateway's mark (`hostMarks`), by saved name only, by
 *   the rule approvals use (`gatewayNameForApproval`, D111/D113). One gateway
 *   with no name fit to show reads "This gateway" only when it is the one open,
 *   as its approvals do; any other reads "Unnamed gateway", and two or more
 *   read "Unnamed gateway 1", "Unnamed gateway 2"… in saved order. A gateway
 *   that is not open is never "this" one.
 * - Pins, Done and the filter are each gateway's own (`chatGroups`, D110),
 *   applied before the merge; then the list is sorted by last activity.
 * - Only a gateway that is ready contributes rows; the others are reported
 *   with their state.
 * - The gateway filter shows one gateway's rows, with the marks they had among
 *   all of them, so a filter never renames anything.
 */

import { DEMO_HOST_NAME, gatewayNameForApproval } from './approvalHost';
import { chatGroups, type TabFilter } from './chatFilters';
import type { SessionSummary } from './gateway';
import { nameKey } from './gatewayNames';

/** A saved gateway as the merge needs it (from the book), or demo mode. */
export type GatewayRef = { readonly id: string; readonly name: string; readonly baseUrl: string } | 'demo';

/** Where a gateway stands: only `ready` lists chats. */
export type GatewayState = 'ready' | 'signedOut' | 'unreachable' | 'locked';

/** What a merged row calls its gateway. */
export interface HostMark {
  gatewayId: string;
  text: string;
  /** True when the saved name is not shown and `text` is a label in its place. */
  neutral: boolean;
}

/** Every gateway, or one. An object, as Project is (`ProjectFilter`), so no saved id can be mistaken for "all". */
export type HostFilter = 'all' | { readonly gatewayId: string };

/** Shown, numbered, for each of two or more gateways with no name fit to show. */
export const UNNAMED_GATEWAY_LABEL = 'Unnamed gateway';

const idOf = (g: GatewayRef): string => (g === 'demo' ? 'demo' : g.id);

/**
 * One chat on one gateway. The gateway id is percent-encoded, so it holds no
 * `/` and the pair reads back one way only.
 */
export function rowKey(gatewayId: string, sessionId: string): string {
  return `${encodeURIComponent(gatewayId)}/${sessionId}`;
}

/**
 * One waiting item (an approval or a question) in one chat on one gateway:
 * the chat's `rowKey`, then the item, percent-encoded so it holds no `#` and
 * the key reads back one way only. Needs you rows and approval alerts
 * (`alertKey`) use the same key.
 */
export function waitingKey(gatewayId: string, sessionId: string, itemId: string): string {
  return `${rowKey(gatewayId, sessionId)}#${encodeURIComponent(itemId)}`;
}

/**
 * What each gateway is called on a merged row, for the gateways in saved
 * order, `openId` being the gateway in use (null when none is, or the caller
 * cannot say). Every mark differs from every other (compared as `nameKey`
 * does, so case and look-alike letters count as the same): a name that is not
 * fit to show, or two names that read the same once cut to one line, are
 * labelled in place of the name. One such gateway reads "This gateway" when it
 * is the one open, as its approvals do, and "Unnamed gateway" when it is not;
 * two or more are numbered by their place among them. A label never reads like
 * a name shown beside it: a number that would is skipped, and a lone
 * "Unnamed gateway" that would is numbered.
 */
export function hostMarks(gateways: readonly GatewayRef[], openId: string | null = null): Map<string, HostMark> {
  const shown = new Map<string, HostMark>();
  for (const g of gateways) {
    if (g === 'demo') shown.set('demo', { gatewayId: 'demo', text: DEMO_HOST_NAME, neutral: false });
    else shown.set(g.id, { gatewayId: g.id, ...gatewayNameForApproval(g) });
  }
  // Names that read the same once cut would name two gateways with one word.
  const byKey = new Map<string, HostMark[]>();
  for (const m of shown.values()) {
    if (m.neutral) continue;
    const k = nameKey(m.text);
    byKey.set(k, [...(byKey.get(k) ?? []), m]);
  }
  for (const same of byKey.values()) if (same.length > 1) for (const m of same) m.neutral = true;

  const unnamed = [...shown.values()].filter((m) => m.neutral);
  // The open gateway alone keeps "This gateway", the label `gatewayNameForApproval` gave it, so its rows and its
  // approvals agree. Any other gateway is not "this" one, wherever it is shown.
  if (unnamed.length === 1 && unnamed[0]!.gatewayId === openId) return shown;
  const taken = new Set([...shown.values()].filter((m) => !m.neutral).map((m) => nameKey(m.text)));
  if (unnamed.length === 1 && !taken.has(nameKey(UNNAMED_GATEWAY_LABEL))) {
    unnamed[0]!.text = UNNAMED_GATEWAY_LABEL;
    return shown;
  }
  let n = 0;
  for (const m of unnamed) {
    let text: string;
    do {
      n += 1;
      text = `${UNNAMED_GATEWAY_LABEL} ${n}`;
    } while (taken.has(nameKey(text)));
    m.text = text;
  }
  return shown;
}

/** The filter as given, or every gateway when the one it names is no longer listed. */
export function keepHost(filter: HostFilter, gateways: readonly { gateway: GatewayRef }[]): HostFilter {
  if (filter === 'all') return filter;
  return gateways.some((g) => idOf(g.gateway) === filter.gatewayId) ? filter : 'all';
}

/**
 * The gateway filter as kept on this device (D123): every gateway, or one gateway by id. Read back with
 * `parseHostFilter`; anything it cannot read is every gateway. A saved id that names a gateway no longer saved
 * shows every gateway (`keepHost`).
 */
export function serializeHostFilter(filter: HostFilter): string {
  return JSON.stringify(filter === 'all' ? 'all' : { gatewayId: filter.gatewayId });
}

export function parseHostFilter(raw: string | null): HostFilter {
  if (raw === null) return 'all';
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const id = (v as { gatewayId?: unknown }).gatewayId;
      if (typeof id === 'string' && id !== '') return { gatewayId: id };
    }
  } catch {
    // Unreadable: every gateway.
  }
  return 'all';
}

/** One gateway's listing, and, when known, its own pins, Done marks and the rest (`GroupInput`). */
export interface GatewayChats<T extends SessionSummary> {
  gateway: GatewayRef;
  state: GatewayState;
  /** Its chat list, newest first. */
  sessions: readonly T[];
  pinnedIds?: readonly string[];
  waiting?: (sessionId: string) => boolean;
  working?: (sessionId: string) => boolean;
  done?: (s: T) => boolean;
  unread?: (s: T) => boolean;
}

export interface MergedRow<T> {
  /** `rowKey(gatewayId, session.id)`. */
  key: string;
  gatewayId: string;
  session: T;
  host: HostMark;
}

export interface MergedChats<T> {
  pinned: MergedRow<T>[];
  rest: MergedRow<T>[];
  done: MergedRow<T>[];
  /** Every gateway given, in saved order, ready or not, with its mark. */
  hosts: { gatewayId: string; mark: HostMark; state: GatewayState }[];
}

const no = () => false;

/** Newest activity first; a row with no time after every row with one; otherwise the order given. */
function byActivity<R>(rows: readonly R[], at: (r: R) => number | null): R[] {
  return rows
    .map((r, i) => ({ r, i, t: at(r) }))
    .sort((a, b) => {
      if (a.t !== b.t) {
        if (a.t === null) return 1;
        if (b.t === null) return -1;
        return b.t - a.t;
      }
      return a.i - b.i;
    })
    .map((x) => x.r);
}

/**
 * One Chats list across gateways, given in saved order. Each gateway's rows
 * are grouped by its own pins, Done marks and the filter (`chatGroups`), then
 * merged: pinned rows by gateway in saved order, each in its own pin order (two
 * gateways' pins have no common order); the list and Done by last activity,
 * ties in saved order. When only one ready gateway lists rows (one saved, the
 * others not ready, or the gateway filter), they keep that gateway's own order. Project (D118) is not offered here: a path on one
 * gateway is not the same folder as that path on another.
 */
export function mergeChats<T extends SessionSummary>(
  gateways: readonly GatewayChats<T>[],
  filter: TabFilter,
  host: HostFilter = 'all',
  openId: string | null = null,
): MergedChats<T> {
  const marks = hostMarks(
    gateways.map((g) => g.gateway),
    openId,
  );
  const only = keepHost(host, gateways);
  const out: MergedChats<T> = { pinned: [], rest: [], done: [], hosts: [] };
  let listing = 0;
  for (const g of gateways) {
    const gatewayId = idOf(g.gateway);
    const mark = marks.get(gatewayId)!;
    out.hosts.push({ gatewayId, mark, state: g.state });
    if (g.state !== 'ready' || (only !== 'all' && only.gatewayId !== gatewayId)) continue;
    listing++;
    const groups = chatGroups(
      {
        sessions: g.sessions,
        pinnedIds: g.pinnedIds ?? [],
        waiting: g.waiting ?? no,
        working: g.working ?? no,
        done: g.done ?? no,
        unread: g.unread ?? no,
      },
      filter,
    );
    const row = (session: T): MergedRow<T> => ({ key: rowKey(gatewayId, session.id), gatewayId, session, host: mark });
    out.pinned.push(...groups.pinned.map(row));
    out.rest.push(...groups.rest.map(row));
    out.done.push(...groups.done.map(row));
  }
  // One gateway listing: its own order, exactly as one gateway shows it today. Several: by last activity.
  if (listing > 1) {
    out.rest = byActivity(out.rest, (r) => r.session.lastActive);
    out.done = byActivity(out.done, (r) => r.session.lastActive);
  }
  return out;
}

/** One thing waiting on the person: an approval, a question, or a chat only known to be waiting. */
export interface WaitingItem {
  sessionId: string;
  /** Unique within its chat on its gateway. */
  itemId: string;
  kind: 'approval' | 'prompt' | 'waiting';
}

export interface GatewayWaiting<W extends WaitingItem = WaitingItem> {
  gateway: GatewayRef;
  state: GatewayState;
  items: readonly W[];
}

export interface WaitingRow<W extends WaitingItem = WaitingItem> {
  /** Unique across gateways: the chat's `rowKey` and the item. */
  key: string;
  /** `rowKey(gatewayId, sessionId)`: the chat to open. */
  chatKey: string;
  gatewayId: string;
  sessionId: string;
  item: W;
  host: HostMark;
}

const KIND_ORDER: Record<WaitingItem['kind'], number> = { approval: 0, prompt: 1, waiting: 2 };

/**
 * One Needs you list across gateways, given in saved order. Approvals first,
 * then questions, then chats only known to be waiting, as on one gateway
 * today; within each, the chat with the newest activity first (`lastActive`,
 * when known), then saved order. A gateway that is not ready adds nothing.
 */
export function mergeWaiting<W extends WaitingItem>(
  gateways: readonly GatewayWaiting<W>[],
  lastActive: (gatewayId: string, sessionId: string) => number | null = () => null,
  host: HostFilter = 'all',
  /** The gateway in use, the only one whose lone neutral mark reads "This gateway" (`hostMarks`). */
  openId: string | null = null,
): WaitingRow<W>[] {
  const marks = hostMarks(
    gateways.map((g) => g.gateway),
    openId,
  );
  const only = keepHost(host, gateways);
  const rows: WaitingRow<W>[] = [];
  for (const g of gateways) {
    const gatewayId = idOf(g.gateway);
    if (g.state !== 'ready' || (only !== 'all' && only.gatewayId !== gatewayId)) continue;
    const host = marks.get(gatewayId)!;
    for (const item of g.items) {
      const chatKey = rowKey(gatewayId, item.sessionId);
      rows.push({ key: waitingKey(gatewayId, item.sessionId, item.itemId), chatKey, gatewayId, sessionId: item.sessionId, item, host });
    }
  }
  const kinds = ([0, 1, 2] as const).map((k) => rows.filter((r) => KIND_ORDER[r.item.kind] === k));
  return kinds.flatMap((group) => byActivity(group, (r) => lastActive(r.gatewayId, r.sessionId)));
}
