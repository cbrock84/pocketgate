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

/** Width of the chat pane next to the sidebar, or the whole window in compact mode. */
export function chatPaneWidth(windowWidth: number): number {
  return layoutFor(windowWidth) === 'twoPane' ? windowWidth - SIDEBAR_WIDTH : windowWidth;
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
