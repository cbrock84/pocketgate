/**
 * Two chats side by side on a wide window (1.3, D114).
 *
 * Pure TypeScript: which chat is in which pane, which pane the keyboard types
 * into, when two panes fit, and which pane's approval is on screen. The Chats
 * screen (`src/app/sessions.tsx`) holds the state and draws the panes.
 *
 * Rules:
 * - One chat is never in both panes. Opening a chat that is already on screen
 *   focuses its pane rather than showing it twice.
 * - Opening a chat (a row, Needs you, New chat) puts it in the focused pane,
 *   as the single pane always has. "Open beside" puts it in the second pane.
 * - Opening the second chat as the first swaps the panes.
 * - Too narrow for two (rotation, Split View, showing the list): only the
 *   focused chat stays on screen and the other is kept, to come back when the
 *   width does. Nothing changes in the state; it is a view of it.
 * - A deleted chat leaves its pane; the second chat takes the first pane's
 *   place. The state belongs to one gateway and address (`chatScope`, D102):
 *   any other scope starts empty. Nothing is saved between launches.
 */

import { CARD_SHEET_WIDTH, chatPaneWidth, layoutFor, SIDEBAR_WIDTH } from './layout';

export type PaneSide = 'primary' | 'secondary';

export interface SplitState {
  /** The gateway and address the chats belong to (`chatScope`). */
  readonly scope: string | null;
  readonly primary: string | null;
  readonly secondary: string | null;
  /** The pane the keyboard and the chat list act on. */
  readonly focus: PaneSide;
}

/**
 * Two chats need at least this much width beside the list (or the whole
 * window with the list hidden): two panes of 500 pt, about the narrowest a
 * transcript, a composer and its Steer and Queue buttons sit in comfortably.
 * A 13-inch iPad in landscape fits with the list showing; an 11-inch one fits
 * with the list hidden; no iPad in portrait fits.
 */
export const SPLIT_MIN_DETAIL_WIDTH = 1000;
/** The approval card keeps this far from the window's edges. */
const CARD_MARGIN = 24;

export function emptySplit(scope: string | null): SplitState {
  return { scope, primary: null, secondary: null, focus: 'primary' };
}

export function otherPane(side: PaneSide): PaneSide {
  return side === 'primary' ? 'secondary' : 'primary';
}

/** The state the rules allow: a first pane before a second, two different chats, focus on a pane with a chat. */
function settle(s: SplitState): SplitState {
  let { primary, secondary, focus } = s;
  if (primary === null && secondary !== null) {
    primary = secondary;
    secondary = null;
    focus = 'primary';
  }
  if (secondary !== null && secondary === primary) secondary = null;
  if (focus === 'secondary' && secondary === null) focus = 'primary';
  if (primary === s.primary && secondary === s.secondary && focus === s.focus) return s;
  return { scope: s.scope, primary, secondary, focus };
}

function chatIn(s: SplitState, side: PaneSide): string | null {
  return side === 'primary' ? s.primary : s.secondary;
}

function sideOf(s: SplitState, id: string): PaneSide | null {
  if (s.primary === id) return 'primary';
  if (s.secondary === id) return 'secondary';
  return null;
}

/** Open a chat in the focused pane. One already on screen is focused instead, never shown twice. */
export function openChat(s: SplitState, id: string): SplitState {
  const on = sideOf(s, id);
  if (on) return focusPane(s, on);
  return settle(s.focus === 'secondary' ? { ...s, secondary: id } : { ...s, primary: id });
}

/**
 * Open a chat in the second pane and focus it. Beside nothing it is the only
 * chat. The first pane's own chat moves across (the panes swap); the open
 * chat alone cannot go beside itself, so nothing changes.
 */
export function openBeside(s: SplitState, id: string): SplitState {
  if (s.primary === null) return openChat(s, id);
  if (s.primary === id) return s.secondary === null ? s : swapPanes(focusPane(s, 'primary'));
  return settle({ ...s, secondary: id, focus: 'secondary' });
}

/** Open a chat in the first pane and focus it. The second pane's chat swaps across. */
export function openAsPrimary(s: SplitState, id: string): SplitState {
  if (s.secondary === id) return settle({ ...s, primary: id, secondary: s.primary, focus: 'primary' });
  return settle({ ...s, primary: id, focus: 'primary' });
}

/** Exchange the panes' chats; the same chat stays focused. */
export function swapPanes(s: SplitState): SplitState {
  if (s.secondary === null) return s;
  return { ...s, primary: s.secondary, secondary: s.primary, focus: otherPane(s.focus) };
}

export function closeSecondary(s: SplitState): SplitState {
  return settle({ ...s, secondary: null, focus: 'primary' });
}

/** Focus a pane; one without a chat cannot take it. */
export function focusPane(s: SplitState, side: PaneSide): SplitState {
  if (chatIn(s, side) === null || s.focus === side) return s;
  return { ...s, focus: side };
}

export function toggleFocus(s: SplitState): SplitState {
  return focusPane(s, otherPane(s.focus));
}

/** A chat that no longer exists (deleted) leaves its pane. */
export function dropChat(s: SplitState, id: string): SplitState {
  const on = sideOf(s, id);
  if (on === 'secondary') return closeSecondary(s);
  if (on === 'primary') return settle({ ...s, primary: null });
  return s;
}

/** The state for the scope in use: another gateway, or another address, starts empty. */
export function forScope(s: SplitState, scope: string | null): SplitState {
  return s.scope === scope ? s : emptySplit(scope);
}

export interface PaneView {
  side: PaneSide;
  id: string;
  focused: boolean;
}

export interface SplitView {
  /** Two panes on screen. */
  split: boolean;
  /** Left to right. */
  panes: PaneView[];
  /** The chat kept off screen while the window is too narrow, to come back when it widens. */
  parked: string | null;
}

/** What is on screen for a state, given whether two panes fit now. */
export function splitView(s: SplitState, fits: boolean): SplitView {
  const p = settle(s);
  if (p.primary === null) return { split: false, panes: [], parked: null };
  if (p.secondary === null) return { split: false, panes: [{ side: 'primary', id: p.primary, focused: true }], parked: null };
  if (fits) {
    return {
      split: true,
      panes: [
        { side: 'primary', id: p.primary, focused: p.focus === 'primary' },
        { side: 'secondary', id: p.secondary, focused: p.focus === 'secondary' },
      ],
      parked: null,
    };
  }
  const shown = chatIn(p, p.focus)!;
  return { split: false, panes: [{ side: p.focus, id: shown, focused: true }], parked: chatIn(p, otherPane(p.focus)) };
}

/** Whether a chat row offers "Open beside": a window that can hold two, a chat open, and this chat not on screen. */
export function canOpenBeside(s: SplitState, id: string, possible: boolean): boolean {
  return possible && s.primary !== null && sideOf(s, id) === null;
}

/**
 * Whether two panes fit beside the list as it is now. Never on a compact
 * window: `SPLIT_MIN_DETAIL_WIDTH` is above `TWO_PANE_MIN_WIDTH` (tested).
 */
export function splitFits(windowWidth: number, listShown: boolean): boolean {
  return chatPaneWidth(windowWidth, !listShown) >= SPLIT_MIN_DETAIL_WIDTH;
}

/** Whether two panes can fit on this window at all, with the list hidden. */
export function splitPossible(windowWidth: number): boolean {
  return splitFits(windowWidth, false);
}

/** Opening a chat beside hides the list when, and only when, that is what makes room. */
export function openBesideHidesList(windowWidth: number, listShown: boolean): boolean {
  return listShown && !splitFits(windowWidth, true) && splitPossible(windowWidth);
}

/** The middle of a pane, in window points, so its approval card sits over it. Panes split the space evenly. */
export function paneCenterX(windowWidth: number, listShown: boolean, side: PaneSide, split: boolean): number {
  const left = layoutFor(windowWidth) === 'twoPane' && listShown ? SIDEBAR_WIDTH : 0;
  const detail = windowWidth - left;
  if (!split) return left + detail / 2;
  const pane = detail / 2;
  return left + (side === 'primary' ? pane / 2 : pane + pane / 2);
}

/** Where the approval card's left edge goes to sit over `centerX`, kept on screen. */
export function sheetCardLeft(centerX: number, windowWidth: number): number {
  if (windowWidth < CARD_SHEET_WIDTH + 2 * CARD_MARGIN) return (windowWidth - CARD_SHEET_WIDTH) / 2;
  const want = centerX - CARD_SHEET_WIDTH / 2;
  return Math.min(Math.max(want, CARD_MARGIN), windowWidth - CARD_SHEET_WIDTH - CARD_MARGIN);
}

/**
 * Which pane's approval is on screen: one sheet at a time (a window presents
 * one), and the one on screen stays until it is answered or put off, so
 * focusing the other pane never swaps the command under a finger on Allow.
 * Next turn goes to the focused pane, then the other.
 */
export function approvalTurn(current: PaneSide | null, waiting: Readonly<Record<PaneSide, boolean>>, focus: PaneSide): PaneSide | null {
  if (current !== null && waiting[current]) return current;
  if (waiting[focus]) return focus;
  const other = otherPane(focus);
  return waiting[other] ? other : null;
}

/** What VoiceOver says for a pane: which side, which chat, and whether the keyboard types into it. */
export function splitPaneLabel(side: PaneSide, focused: boolean, title: string): string {
  return [side === 'primary' ? 'Left chat' : 'Right chat', title.trim() || 'Chat', focused ? 'focused' : null].filter(Boolean).join(', ');
}
