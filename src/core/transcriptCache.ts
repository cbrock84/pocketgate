/**
 * Saved chats open at once (1.2.x, D90). Transcripts read this app session stay
 * in memory, a bounded few, so reopening a chat shows it straight away while a
 * fresh read runs behind it. Nothing here touches the disk (D48).
 */

import type { SessionSummary } from './gateway';
import type { ChatItem } from './transcript';

/** At most this many chats keep their transcript in memory; the least recently opened go first. */
export const MAX_CACHED_CHATS = 20;

/** Chats at the top of the Chats list whose transcripts are read ahead of a tap. */
export const PREFETCH_COUNT = 3;

/** A background refresh says so only once it has taken this long: a quick one shows nothing. */
export const REFRESH_HINT_MS = 1000;

function same(a: ChatItem, b: ChatItem): boolean {
  if (a === b) return true;
  if (a.kind !== b.kind || a.id !== b.id) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The fresh transcript, keeping the old object for every row that did not
 * change, so the list redraws only what moved. Returns `prev` itself when
 * nothing changed at all, which lets the caller skip the update entirely.
 * Rows the server no longer has go; rows it added appear; an edited row is the
 * server's version. Order is always the server's.
 */
export function reconcileItems(prev: readonly ChatItem[], next: readonly ChatItem[]): ChatItem[] {
  const byId = new Map(prev.map((item) => [item.id, item]));
  let unchanged = prev.length === next.length;
  const out = next.map((item, i) => {
    const old = byId.get(item.id);
    const kept = old && same(old, item) ? old : item;
    if (kept !== prev[i]) unchanged = false;
    return kept;
  });
  return unchanged ? (prev as ChatItem[]) : out;
}

/**
 * Which chats to read ahead: pinned ones first, in pin order, then the most
 * recently active. Only chats the gateway listed, each once.
 */
export function prefetchOrder(
  sessions: readonly SessionSummary[],
  pinnedIds: readonly string[],
  count: number = PREFETCH_COUNT,
): string[] {
  const listed = new Set(sessions.map((s) => s.id));
  const out: string[] = [];
  for (const id of pinnedIds) if (listed.has(id) && !out.includes(id)) out.push(id);
  const recent = [...sessions].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
  for (const s of recent) if (!out.includes(s.id)) out.push(s.id);
  return out.slice(0, Math.max(0, count));
}
