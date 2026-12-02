/**
 * Chats grouped by when they were last active: Today, Yesterday, Earlier this
 * week, Earlier. Calendar days in the phone's time zone, not 24-hour windows,
 * so a chat from 11 PM last night reads "Yesterday" at 8 AM.
 */

export type DayGroup = 'Today' | 'Yesterday' | 'This week' | 'Earlier';

export interface Dated {
  /** Unix seconds. */
  lastActive: number | null;
}

const DAY_MS = 86400000;

/** Local midnight at the start of `date`'s day. */
function dayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dayGroupOf(lastActive: number | null, now: Date): DayGroup {
  if (!lastActive) return 'Earlier';
  const today = dayStart(now);
  const at = lastActive * 1000;
  if (at >= today) return 'Today';
  // Subtracting whole days from local midnight can land an hour off across a clock change; re-anchor.
  const yesterday = dayStart(new Date(today - DAY_MS / 2));
  if (at >= yesterday) return 'Yesterday';
  const weekAgo = dayStart(new Date(today - 6 * DAY_MS + DAY_MS / 2));
  return at >= weekAgo ? 'This week' : 'Earlier';
}

export type Grouped<T> = { kind: 'header'; id: string; title: DayGroup } | { kind: 'item'; id: string; item: T };

/** Flatten a recency-ordered list into rows with a header before each group's first chat. */
export function withDayHeaders<T extends Dated & { id: string }>(items: readonly T[], now: Date): Grouped<T>[] {
  const rows: Grouped<T>[] = [];
  let current: DayGroup | null = null;
  for (const item of items) {
    const group = dayGroupOf(item.lastActive, now);
    if (group !== current) {
      current = group;
      rows.push({ kind: 'header', id: `header-${group}`, title: group });
    }
    rows.push({ kind: 'item', id: item.id, item });
  }
  return rows;
}

/** "3:42 PM" today, "Mon" this week, "Nov 12" before that. */
export function shortWhen(lastActive: number | null, now: Date, locale?: string): string {
  if (!lastActive) return '';
  const at = new Date(lastActive * 1000);
  const group = dayGroupOf(lastActive, now);
  if (group === 'Today' || group === 'Yesterday') return at.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (group === 'This week') return at.toLocaleDateString(locale, { weekday: 'short' });
  return at.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}
