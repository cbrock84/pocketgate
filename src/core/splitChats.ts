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

import type { ApprovalRequest } from './events';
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
 * A 13-inch iPad in landscape fits with the list showing; an 11-inch one in
 * landscape, and a 13-inch one in portrait (1,024), fit with the list hidden;
 * an 11-inch iPad or an iPad mini in portrait does not fit.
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

/**
 * What is on screen for a state, given whether two panes fit now. Too narrow
 * for two, the pane kept is `keep` when given (the pane whose approval sheet
 * is up, so a rotation never takes the chat out from under its sheet), else
 * the focused one.
 */
export function splitView(s: SplitState, fits: boolean, keep: PaneSide | null = null): SplitView {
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
  const side = keep ?? p.focus;
  return { split: false, panes: [{ side, id: chatIn(p, side)!, focused: true }], parked: chatIn(p, otherPane(side)) };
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

/** Which pane has an approval waiting to be shown, as the panes report it. */
export type PaneFlags = Readonly<Record<PaneSide, boolean>>;

export const NO_WAITING: PaneFlags = Object.freeze({ primary: false, secondary: false });

/**
 * The reports that count for `approvalTurn`: none while two chats are not on
 * screen. A pane only reports while the panes are side by side, so anything
 * reported before a collapse is stale by the time they come back (an approval
 * answered in the single pane would otherwise hold the sheet for ever); the
 * panes report again when they reappear.
 */
export function splitWaiting(reported: PaneFlags, split: boolean, held: PaneSide | null = null): PaneFlags {
  if (!split) return NO_WAITING;
  return held === null || reported[held] ? reported : { ...reported, [held]: true };
}

/**
 * Which pane's approval may be on screen now (`approvalTurn` over `splitWaiting`), or null while two chats are
 * not side by side. `held` is the pane whose sheet is on screen this moment: widening from one pane to two with a
 * sheet up, the panes have not reported again yet, so the turn starts from the sheet already up rather than
 * dropping it for a frame.
 */
export function paneSheetTurn(o: { current: PaneSide | null; reported: PaneFlags; split: boolean; held: PaneSide | null; focus: PaneSide }): PaneSide | null {
  if (!o.split) return null;
  return approvalTurn(o.current ?? o.held, splitWaiting(o.reported, true, o.held), o.focus);
}

/** The pane whose approval sheet is on screen now, if any. */
export function heldPane(shown: PaneFlags): PaneSide | null {
  if (shown.primary) return 'primary';
  if (shown.secondary) return 'secondary';
  return null;
}

/**
 * A change to the panes made while an approval sheet is up (a swap, a close):
 * ignored when it would move the chat whose sheet it is, or take it off
 * screen, until that approval is answered or put off. Focus alone moves no chat.
 */
export function keepSheetPane(s: SplitState, next: SplitState, sheetPane: PaneSide | null): SplitState {
  if (sheetPane === null) return next;
  return chatIn(next, sheetPane) === chatIn(s, sheetPane) ? next : s;
}

/** Which of the screen's two-chat shortcuts are offered: none of them while an approval sheet is up. */
export function splitShortcuts(o: { twoPane: boolean; secondary: boolean; listToggle: boolean; sheetUp: boolean }): {
  switchChat: boolean;
  closeSecond: boolean;
  listToggle: boolean;
} {
  const both = o.twoPane && o.secondary && !o.sheetUp;
  return { switchChat: both, closeSecond: both, listToggle: o.listToggle && !o.sheetUp };
}

export interface CursorMove {
  /** The pane whose message box takes the text cursor now. */
  focus: PaneSide | null;
  /** The pane whose message box lets it go. */
  blur: PaneSide | null;
  /** The pane whose message box takes it once the approval sheet closes. */
  owe: PaneSide | null;
}

/**
 * The text cursor goes with the focused pane, so what is typed and what
 * Cmd-Return sends are always the same chat. It moves only when the other
 * pane's message box had it: focus changing never brings up a keyboard nobody
 * was using. Under an approval sheet it leaves the other pane and comes back
 * to the focused one when the sheet closes.
 */
export function cursorFollowsFocus(cursor: PaneSide | null, focus: PaneSide, sheetUp: boolean): CursorMove {
  if (cursor === null || cursor === focus) return { focus: null, blur: null, owe: null };
  return sheetUp ? { focus: null, blur: cursor, owe: focus } : { focus, blur: cursor, owe: null };
}

/** Whether the other pane holds the approval sheet: its sheet is on screen, or the turn has passed to it. */
export function sheetHeldElsewhere(side: PaneSide, sheetPane: PaneSide | null, sheetTurn: PaneSide | null): boolean {
  return (sheetPane !== null && sheetPane !== side) || (sheetTurn !== null && sheetTurn !== side);
}

/** Where a pane stands, for the text cursor (D114). */
export interface CursorPane {
  /** Two chats side by side. */
  split: boolean;
  /** This pane is the focused one. */
  focused: boolean;
  /** The other pane holds the approval sheet (`sheetHeldElsewhere`). */
  sheetElsewhere: boolean;
}

/**
 * Whether typing into a pane's message box makes it the focused pane: only with two chats on screen, and never
 * while the other pane holds the sheet, so the sheet's pane keeps the focus (and its accent bar) until it closes.
 */
export function composerTakesFocus(p: CursorPane): boolean {
  return p.split && !p.focused && !p.sheetElsewhere;
}

/**
 * When a pane's sheet closes: whether its message box is owed the cursor, because it had it when the sheet
 * opened or focus moved to it under the sheet. Only with two chats on screen; a single pane never takes the
 * cursor after a sheet, as it never has.
 */
export function cursorOwedOnClose(o: { split: boolean; hadCursor: boolean; owed: boolean }): boolean {
  return o.split && (o.hadCursor || o.owed);
}

/**
 * Once a pane's sheet has gone: whether its message box takes the cursor back. Only when it is owed it, two
 * chats are on screen, the pane is still the focused one, and the other pane does not hold the next sheet, so
 * answering one pane's approval never takes the focus from the pane whose sheet came up next.
 */
export function cursorBackAfterSheet(o: CursorPane & { owed: boolean }): boolean {
  return o.owed && o.split && o.focused && !o.sheetElsewhere;
}

/**
 * What an approval sheet is keyed on: the chat, the run and the request (its id, else its command). Two chats,
 * or two runs, asking for the same command are two approvals, so one never inherits the other's latched Chat
 * row or place, or skips its haptic. The parts are encoded as a JSON array, so no id or command can run into
 * the next part.
 */
export function approvalSheetKey(approval: ApprovalRequest, chatId: string | undefined): string {
  return JSON.stringify([chatId ?? '', approval.runId, approval.requestId ?? approval.command ?? 'approval']);
}

/** Where the approval card sits, and the window size it was placed for. */
export interface CardPlacement {
  readonly centerX?: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where the card sits: latched like the Chat row (`latchForApproval`), but taken again over its pane when the
 * window really changes size (a rotation, a resize in Split View or Stage Manager), so it is not left clamped to
 * an edge over the wrong place. A change to the panes alone (the list showing, a collapse with the same window)
 * never moves it.
 */
export function latchPlacement(last: Latched<CardPlacement> | null, key: string | null, live: CardPlacement): Latched<CardPlacement> | null {
  if (key !== null && last?.key === key && (last.value.width !== live.width || last.value.height !== live.height)) return { key, value: live };
  return latchForApproval(last, key, live);
}

/** A value kept for one approval while its sheet is on screen. */
export interface Latched<T> {
  /** The approval the value was taken for; null once its sheet has left, so it comes back where its pane is then. */
  readonly key: string | null;
  readonly value: T;
}

/**
 * What an approval sheet shows about its pane (the Chat row, where the card
 * sits), taken when that approval appears and kept until it is answered or put
 * off, and while it slides away: a rotation, a swap or the list showing never
 * moves the card, or changes its chat, under a finger on Allow. `key` is the
 * approval on screen, or null while none is.
 */
export function latchForApproval<T>(last: Latched<T> | null, key: string | null, live: T): Latched<T> | null {
  if (key === null) return last === null || last.key === null ? last : { key: null, value: last.value };
  if (last?.key === key) return last;
  return { key, value: live };
}

/**
 * The waiting item a choice on the sheet answers: only one the pane may show
 * now, and only when the sheet is showing that same request. Otherwise
 * nothing, so a press meant for one command never answers another.
 */
export function choiceTarget<I extends { approval: ApprovalRequest }>(displayed: ApprovalRequest | null, item: I | null, allowed: boolean): I | null {
  if (!allowed || displayed === null || item === null) return null;
  const a = item.approval;
  if (displayed === a) return item;
  return displayed.runId === a.runId && displayed.requestId === a.requestId && displayed.command === a.command ? item : null;
}

/** Approvals put off with Decide later, by chat, so a swap or a collapse keeps them put off. */
export type Dismissals = ReadonlyMap<string, ReadonlySet<string>>;

const NONE_DISMISSED: ReadonlySet<string> = new Set();

export function dismissedIn(m: Dismissals, chat: string): ReadonlySet<string> {
  return m.get(chat) ?? NONE_DISMISSED;
}

export function dismissApproval(m: Dismissals, chat: string, item: string): Dismissals {
  const next = new Map(m);
  next.set(chat, new Set(dismissedIn(m, chat)).add(item));
  return next;
}

/** Review on the transcript's Waiting line: the sheet comes back for that approval. */
export function reviewApproval(m: Dismissals, chat: string, item: string): Dismissals {
  const had = dismissedIn(m, chat);
  if (!had.has(item)) return m;
  const next = new Map(m);
  const left = new Set(had);
  left.delete(item);
  next.set(chat, left);
  return next;
}

/** A chat that leaves both panes forgets what was put off, as a single pane always has: opening it again shows the sheet. */
export function pruneDismissals(m: Dismissals, onScreen: readonly (string | null)[]): Dismissals {
  const keep = [...m.keys()].filter((c) => onScreen.includes(c));
  if (keep.length === m.size) return m;
  return new Map(keep.map((c) => [c, m.get(c)!]));
}

/**
 * Whether the Chats list is hidden now: Open beside can hide it for this
 * screen only (`splitHidden`), over the choice saved on the device, so a
 * relaunch shows the list as the person left it.
 */
export function listHiddenNow(saved: boolean, splitHidden: boolean | null): boolean {
  return splitHidden ?? saved;
}

/** What VoiceOver says for a pane: which side, which chat, and whether the keyboard types into it. */
export function splitPaneLabel(side: PaneSide, focused: boolean, title: string): string {
  return [side === 'primary' ? 'Left chat' : 'Right chat', title.trim() || 'Chat', focused ? 'focused' : null].filter(Boolean).join(', ');
}

/** What Android's back does on a wide window (At home on Android, D131). */
export type WideBack = 'system' | 'closeSecondary' | 'showList' | 'closeChat';

/**
 * Back on a wide window steps out of the list-detail layout one level at a
 * time, the way a phone's back leaves a chat: the second chat, then a hidden
 * list comes back, then the open chat closes, then the system takes over
 * (leaves the app). While an approval sheet is up, back belongs to the sheet,
 * which only ever puts the decision off: back never allows or denies.
 */
export function wideBack(o: { split: SplitState; listShown: boolean; sheetUp: boolean }): WideBack {
  if (o.sheetUp) return 'system';
  if (o.split.secondary !== null) return 'closeSecondary';
  if (o.split.primary === null) return 'system';
  return o.listShown ? 'closeChat' : 'showList';
}
