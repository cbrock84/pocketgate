/**
 * Window-size rules for the adaptive layout (D15).
 *
 * Everything keys off the window's width, never the device model: an iPad in
 * Split View or Stage Manager, an unfolded iPhone Duo, an Android foldable and a
 * rotated phone are all just widths. The thresholds are starting points to tune
 * on real windows, not measurements of any one device.
 */

/** At or above this width the Chats list and the open chat sit side by side. */
export const TWO_PANE_MIN_WIDTH = 700;
/** Width of the Chats list in two-pane mode. */
export const SIDEBAR_WIDTH = 340;
/** Longest comfortable line for reading: transcript, composer and approval card stop here. */
export const READABLE_WIDTH = 720;
/** At or above this width the approval prompt is a centered card instead of a bottom sheet. */
export const CARD_SHEET_MIN_WIDTH = 600;
/** The approval card's width when centered. */
export const CARD_SHEET_WIDTH = 520;

export type LayoutMode = 'compact' | 'twoPane';

export function layoutFor(windowWidth: number): LayoutMode {
  return windowWidth >= TWO_PANE_MIN_WIDTH ? 'twoPane' : 'compact';
}

/** Horizontal padding that centers content of at most `READABLE_WIDTH` in a pane of `paneWidth`. */
export function readableInset(paneWidth: number, basePadding: number, max: number = READABLE_WIDTH): number {
  if (paneWidth <= 0) return basePadding;
  return Math.max(basePadding, Math.floor((paneWidth - max) / 2));
}

/** Width of the chat pane next to the sidebar, or the whole window in compact mode or with the list hidden. */
export function chatPaneWidth(windowWidth: number, listHidden = false): number {
  return layoutFor(windowWidth) === 'twoPane' && !listHidden ? windowWidth - SIDEBAR_WIDTH : windowWidth;
}

/**
 * Whether the Chats list shows beside the chat (1.3 "Hide the chat list").
 * `hidden` is the person's remembered choice. It applies only on a wide window
 * with a chat open: with nothing open the list is the only way to pick a chat,
 * so it comes back, and on a narrow window the list is the whole screen.
 */
export function listShown(mode: LayoutMode, hidden: boolean, chatOpen: boolean): boolean {
  if (mode === 'compact') return true;
  return !(hidden && chatOpen);
}

/** The saved hide-list choice after the toggle: a list on screen is hidden, a hidden one is shown. */
export function listHiddenAfterToggle(shownNow: boolean): boolean {
  return shownNow;
}

/** Whether the chat's title bar offers the show/hide list button. */
export function canHideList(mode: LayoutMode, chatOpen: boolean): boolean {
  return mode === 'twoPane' && chatOpen;
}

/** The stored form of the hide-list choice, kept per device. */
export function serializeListHidden(hidden: boolean): string {
  return hidden ? 'hidden' : 'shown';
}

/** Anything unreadable reads as shown: a lost setting must never hide the way to your chats. */
export function parseListHidden(raw: string | null | undefined): boolean {
  return raw === 'hidden';
}

/** How far from the bottom still counts as "following" a streaming reply. */
export const FOLLOW_SLACK = 80;

/** True when the reader is at, or within `slack` points of, the end of a scrolled list. */
export function isNearBottom(offsetY: number, viewportHeight: number, contentHeight: number, slack: number = FOLLOW_SLACK): boolean {
  if (contentHeight <= viewportHeight) return true;
  return offsetY + viewportHeight >= contentHeight - slack;
}

/**
 * Whether the transcript keeps following new content after a scroll event.
 *
 * Only the reader's own scrolling may turn following off. A scroll event also
 * fires when a tall row lands and the list has not caught up yet; treating that
 * as "the reader left" strands them mid-reply with a "Latest" pill they never
 * asked for.
 */
export function stillFollowing(following: boolean, nearBottom: boolean, readerScrolling: boolean): boolean {
  if (nearBottom) return true;
  return readerScrolling ? false : following;
}

/** Narrowest a table column is drawn, so a short heading still reads. */
export const TABLE_MIN_COLUMN = 56;

/**
 * Column widths that fit a table into the bubble when it is only a little too
 * wide, so a last heading is not cut off (audit of 1.2: "Statu"). Wider
 * columns give up space first and cells wrap between words, never inside
 * one: no column goes below its `floors` entry, the width of its longest
 * word. A table whose words alone do not fit (many columns, long paths)
 * keeps its widths and scrolls sideways, as before. A table narrower
 * than the bubble gets its last column widened to the edge, so the heading
 * band spans the table.
 */
export function fitTableColumns(
  widths: readonly number[],
  available: number,
  floors: readonly number[] = [],
): number[] {
  const total = widths.reduce((a, b) => a + b, 0);
  if (available <= 0 || widths.length === 0) return [...widths];
  if (total <= available) return widths.map((w, i) => (i === widths.length - 1 ? w + (available - total) : w));
  const floor = widths.map((w, i) => Math.min(w, Math.max(TABLE_MIN_COLUMN, floors[i] ?? 0)));
  const floorTotal = floor.reduce((a, b) => a + b, 0);
  if (floorTotal > available) return [...widths];
  // Shrink only the part of each column above its floor, all by the same share.
  const spare = total - floorTotal;
  const share = (available - floorTotal) / spare;
  return widths.map((w, i) => Math.floor(floor[i]! + (w - floor[i]!) * share));
}

/** The welcome screen's column on a wide window: a phone's width, centered. */
export const WELCOME_WIDTH = 460;
