import { describe, expect, it } from 'vitest';

import { CARD_SHEET_WIDTH, SIDEBAR_WIDTH, TWO_PANE_MIN_WIDTH } from '../layout';
import type { ApprovalRequest } from '../events';
import {
  approvalSheetKey,
  approvalTurn,
  composerTakesFocus,
  cursorBackAfterSheet,
  cursorOwedOnClose,
  latchPlacement,
  paneSheetTurn,
  sheetHeldElsewhere,
  choiceTarget,
  cursorFollowsFocus,
  dismissApproval,
  dismissedIn,
  reviewApproval,
  heldPane,
  latchForApproval,
  listHiddenNow,
  pruneDismissals,
  splitShortcuts,
  splitWaiting,
  NO_WAITING,
  keepSheetPane,
  canOpenBeside,
  closeSecondary,
  dropChat,
  emptySplit,
  focusPane,
  forScope,
  openAsPrimary,
  openBeside,
  openBesideHidesList,
  openChat,
  paneCenterX,
  sheetCardLeft,
  SPLIT_MIN_DETAIL_WIDTH,
  splitFits,
  splitPaneLabel,
  splitPossible,
  splitView,
  swapPanes,
  toggleFocus,
  type SplitState,
} from '../splitChats';

const SCOPE = 'gw-1 https://home.example';
const one = (id = 'a'): SplitState => openChat(emptySplit(SCOPE), id);
const two = (a = 'a', b = 'b'): SplitState => openBeside(one(a), b);

describe('opening chats', () => {
  it('opens the first chat as the only pane, focused', () => {
    expect(one()).toEqual({ scope: SCOPE, primary: 'a', secondary: null, focus: 'primary' });
  });

  it('replaces the chat in the focused pane, as the single pane always has', () => {
    expect(openChat(one('a'), 'c')).toMatchObject({ primary: 'c', secondary: null });
    const s = focusPane(two(), 'secondary');
    expect(openChat(s, 'c')).toMatchObject({ primary: 'a', secondary: 'c', focus: 'secondary' });
    expect(openChat(focusPane(s, 'primary'), 'c')).toMatchObject({ primary: 'c', secondary: 'b', focus: 'primary' });
  });

  it('never shows one chat in both panes: opening a chat already on screen focuses its pane', () => {
    const s = focusPane(two(), 'primary');
    const next = openChat(s, 'b');
    expect(next).toMatchObject({ primary: 'a', secondary: 'b', focus: 'secondary' });
    expect(openChat(next, 'a')).toMatchObject({ primary: 'a', secondary: 'b', focus: 'primary' });
  });

  it('opens a chat beside the open one and focuses it', () => {
    expect(two()).toEqual({ scope: SCOPE, primary: 'a', secondary: 'b', focus: 'secondary' });
  });

  it('opens beside nothing as the only pane', () => {
    expect(openBeside(emptySplit(SCOPE), 'b')).toMatchObject({ primary: 'b', secondary: null, focus: 'primary' });
  });

  it('refuses to open the open chat beside itself', () => {
    const s = one('a');
    expect(openBeside(s, 'a')).toBe(s);
  });

  it('opening the primary chat beside moves it across, swapping sides', () => {
    expect(openBeside(two(), 'a')).toMatchObject({ primary: 'b', secondary: 'a', focus: 'secondary' });
  });

  it('opening the second chat beside again only focuses it', () => {
    const s = focusPane(two(), 'primary');
    expect(openBeside(s, 'b')).toMatchObject({ primary: 'a', secondary: 'b', focus: 'secondary' });
  });

  it('replaces the second chat when another is opened beside', () => {
    expect(openBeside(two(), 'c')).toMatchObject({ primary: 'a', secondary: 'c', focus: 'secondary' });
  });

  it('opening the second chat as primary swaps the panes', () => {
    expect(openAsPrimary(two(), 'b')).toMatchObject({ primary: 'b', secondary: 'a', focus: 'primary' });
    expect(openAsPrimary(two(), 'c')).toMatchObject({ primary: 'c', secondary: 'b', focus: 'primary' });
    expect(openAsPrimary(two(), 'a')).toMatchObject({ primary: 'a', secondary: 'b', focus: 'primary' });
  });
});

describe('swap, focus and close', () => {
  it('swaps sides and keeps the same chat focused', () => {
    const s = swapPanes(two());
    expect(s).toMatchObject({ primary: 'b', secondary: 'a', focus: 'primary' });
    expect(swapPanes(one())).toEqual(one());
  });

  it('moves focus only to a pane that has a chat', () => {
    expect(focusPane(one(), 'secondary').focus).toBe('primary');
    expect(focusPane(two(), 'primary').focus).toBe('primary');
    expect(toggleFocus(two()).focus).toBe('primary');
    expect(toggleFocus(toggleFocus(two())).focus).toBe('secondary');
    expect(toggleFocus(one()).focus).toBe('primary');
  });

  it('closes the second chat and focuses the first', () => {
    expect(closeSecondary(two())).toMatchObject({ primary: 'a', secondary: null, focus: 'primary' });
  });
});

describe('chats that go away', () => {
  it('a deleted second chat closes its pane', () => {
    expect(dropChat(two(), 'b')).toMatchObject({ primary: 'a', secondary: null, focus: 'primary' });
  });

  it('a deleted first chat hands its place to the second', () => {
    expect(dropChat(focusPane(two(), 'primary'), 'a')).toMatchObject({ primary: 'b', secondary: null, focus: 'primary' });
  });

  it('a deleted only chat leaves nothing open', () => {
    expect(dropChat(one(), 'a')).toMatchObject({ primary: null, secondary: null, focus: 'primary' });
  });

  it('a chat on no pane changes nothing', () => {
    const s = two();
    expect(dropChat(s, 'z')).toBe(s);
  });

  it('starts over when the gateway in use, or its address, changes', () => {
    const s = two();
    expect(forScope(s, SCOPE)).toBe(s);
    expect(forScope(s, 'gw-2 https://office.example')).toEqual(emptySplit('gw-2 https://office.example'));
    expect(forScope(s, 'gw-1 https://moved.example')).toMatchObject({ primary: null, secondary: null });
    expect(forScope(s, null)).toMatchObject({ primary: null, secondary: null, scope: null });
  });
});

describe('what is on screen', () => {
  it('shows both panes when they fit', () => {
    expect(splitView(two(), true)).toEqual({
      split: true,
      panes: [
        { side: 'primary', id: 'a', focused: false },
        { side: 'secondary', id: 'b', focused: true },
      ],
      parked: null,
    });
  });

  it('collapses to the focused chat when the window is too narrow, keeping the other to come back', () => {
    expect(splitView(two(), false)).toEqual({ split: false, panes: [{ side: 'secondary', id: 'b', focused: true }], parked: 'a' });
    expect(splitView(focusPane(two(), 'primary'), false)).toEqual({ split: false, panes: [{ side: 'primary', id: 'a', focused: true }], parked: 'b' });
  });

  it('never draws one chat twice, even from a state built by hand', () => {
    const doubled: SplitState = { scope: SCOPE, primary: 'a', secondary: 'a', focus: 'secondary' };
    expect(splitView(doubled, true)).toEqual({ split: false, panes: [{ side: 'primary', id: 'a', focused: true }], parked: null });
  });

  it('a single chat is one pane whatever the width', () => {
    expect(splitView(one(), true)).toEqual({ split: false, panes: [{ side: 'primary', id: 'a', focused: true }], parked: null });
    expect(splitView(emptySplit(SCOPE), true)).toEqual({ split: false, panes: [], parked: null });
  });

  it('offers Open beside only on a window wide enough, beside an open chat, for a chat not already shown', () => {
    expect(canOpenBeside(one('a'), 'b', true)).toBe(true);
    expect(canOpenBeside(one('a'), 'b', false)).toBe(false);
    expect(canOpenBeside(one('a'), 'a', true)).toBe(false);
    expect(canOpenBeside(two(), 'b', true)).toBe(false);
    expect(canOpenBeside(two(), 'c', true)).toBe(true);
    expect(canOpenBeside(emptySplit(SCOPE), 'b', true)).toBe(false);
  });
});

describe('widths', () => {
  it('fits two chats when the space beside the list is wide enough', () => {
    expect(splitFits(SPLIT_MIN_DETAIL_WIDTH + SIDEBAR_WIDTH, true)).toBe(true);
    expect(splitFits(SPLIT_MIN_DETAIL_WIDTH + SIDEBAR_WIDTH - 1, true)).toBe(false);
    expect(splitFits(SPLIT_MIN_DETAIL_WIDTH, false)).toBe(true);
    expect(splitFits(SPLIT_MIN_DETAIL_WIDTH - 1, false)).toBe(false);
  });

  it('matches real windows: a 13-inch iPad in landscape fits with the list, an 11-inch one and a 13-inch one in portrait only without it, an 11-inch one in portrait never', () => {
    expect(splitFits(1366, true)).toBe(true);
    expect(splitFits(1180, true)).toBe(false);
    expect(splitFits(1180, false)).toBe(true);
    expect(splitFits(1024, false)).toBe(true);
    expect(splitFits(820, false)).toBe(false);
  });

  it('never splits a compact window', () => {
    // Follows from the widths: two panes need more room than the list-beside-chat layout starts at.
    expect(SPLIT_MIN_DETAIL_WIDTH).toBeGreaterThan(TWO_PANE_MIN_WIDTH);
    expect(splitPossible(TWO_PANE_MIN_WIDTH - 1)).toBe(false);
    expect(splitFits(TWO_PANE_MIN_WIDTH - 1, false)).toBe(false);
  });

  it('is possible when it fits with the list hidden', () => {
    expect(splitPossible(1180)).toBe(true);
    expect(splitPossible(SPLIT_MIN_DETAIL_WIDTH - 1)).toBe(false);
  });

  it('hides the list to open beside only when that is what makes room', () => {
    expect(openBesideHidesList(1180, true)).toBe(true);
    expect(openBesideHidesList(1366, true)).toBe(false);
    expect(openBesideHidesList(1180, false)).toBe(false);
    expect(openBesideHidesList(820, true)).toBe(false);
  });

  it('centers the approval card over its own pane', () => {
    // 1366 wide, list shown: panes of 513 from x = 340.
    const pane = (1366 - SIDEBAR_WIDTH) / 2;
    expect(paneCenterX(1366, true, 'primary', true)).toBe(SIDEBAR_WIDTH + pane / 2);
    expect(paneCenterX(1366, true, 'secondary', true)).toBe(SIDEBAR_WIDTH + pane + pane / 2);
    expect(paneCenterX(1180, false, 'secondary', true)).toBe(1180 * 0.75);
    // One pane: its middle.
    expect(paneCenterX(1180, false, 'primary', false)).toBe(590);
  });

  it('keeps the card on screen, at least 24 points from either edge', () => {
    expect(sheetCardLeft(1180 * 0.75, 1180)).toBe(1180 * 0.75 - CARD_SHEET_WIDTH / 2);
    expect(sheetCardLeft(1180 * 0.95, 1180)).toBe(1180 - CARD_SHEET_WIDTH - 24);
    expect(sheetCardLeft(10, 1180)).toBe(24);
    // Narrower than the card and both margins: centered.
    expect(sheetCardLeft(200, 500)).toBe((500 - CARD_SHEET_WIDTH) / 2);
  });
});

describe('one approval sheet at a time', () => {
  const none = { primary: false, secondary: false };

  it('gives the sheet to the focused pane first', () => {
    expect(approvalTurn(null, { primary: true, secondary: true }, 'secondary')).toBe('secondary');
    expect(approvalTurn(null, { primary: true, secondary: true }, 'primary')).toBe('primary');
  });

  it('gives it to the other pane when the focused one has none waiting', () => {
    expect(approvalTurn(null, { primary: true, secondary: false }, 'secondary')).toBe('primary');
  });

  it('keeps a sheet on screen while it is shown, whatever the focus, so Allow never changes under a finger', () => {
    expect(approvalTurn('primary', { primary: true, secondary: true }, 'secondary')).toBe('primary');
  });

  it('moves on once the shown approval is answered or put off', () => {
    expect(approvalTurn('primary', { primary: false, secondary: true }, 'primary')).toBe('secondary');
    expect(approvalTurn('primary', none, 'primary')).toBe(null);
  });
});

describe('labels', () => {
  it('says which chat is which, and which one the keyboard types into', () => {
    expect(splitPaneLabel('primary', true, 'Disk check')).toBe('Left chat, Disk check, focused');
    expect(splitPaneLabel('secondary', false, 'Logs')).toBe('Right chat, Logs');
    expect(splitPaneLabel('secondary', false, '')).toBe('Right chat, Chat');
  });
});

describe('approvals that stop waiting while the panes are collapsed', () => {
  it('counts no pane as waiting while two chats are not on screen', () => {
    expect(splitWaiting({ primary: true, secondary: false }, false)).toEqual(NO_WAITING);
    expect(splitWaiting({ primary: true, secondary: true }, true)).toEqual({ primary: true, secondary: true });
  });

  it('a report from before a collapse never holds the sheet after the panes come back', () => {
    // Left pane reported one waiting, then the window narrowed and it was answered with no report.
    const stale = { primary: true, secondary: false };
    const afterCollapse = splitWaiting(stale, false);
    // Back to two panes: only what the panes report again counts; the right pane's approval gets the sheet.
    const again = { ...afterCollapse, secondary: true };
    expect(approvalTurn(null, again, 'primary')).toBe('secondary');
  });
});

describe('the pane kept when the window narrows', () => {
  it('keeps the pane whose approval is on screen, not the focused one', () => {
    const s = focusPane(two(), 'secondary');
    expect(splitView(s, false, 'primary')).toEqual({ split: false, panes: [{ side: 'primary', id: 'a', focused: true }], parked: 'b' });
  });

  it('keeps the focused pane when no approval is on screen', () => {
    expect(splitView(two(), false, null)).toEqual(splitView(two(), false));
  });

  it('names the pane whose sheet is on screen', () => {
    expect(heldPane({ primary: false, secondary: true })).toBe('secondary');
    expect(heldPane({ primary: true, secondary: false })).toBe('primary');
    expect(heldPane(NO_WAITING)).toBe(null);
  });
});

describe('the text cursor follows the focused pane', () => {
  it('moves the cursor across when the other pane had it', () => {
    expect(cursorFollowsFocus('primary', 'secondary', false)).toEqual({ focus: 'secondary', blur: 'primary', owe: null });
  });

  it('never pops up a keyboard nobody was using', () => {
    expect(cursorFollowsFocus(null, 'secondary', false)).toEqual({ focus: null, blur: null, owe: null });
  });

  it('leaves a cursor already in the focused pane alone', () => {
    expect(cursorFollowsFocus('secondary', 'secondary', false)).toEqual({ focus: null, blur: null, owe: null });
  });

  it('under an approval sheet, takes the cursor out of the other pane and gives it back when the sheet closes', () => {
    expect(cursorFollowsFocus('primary', 'secondary', true)).toEqual({ focus: null, blur: 'primary', owe: 'secondary' });
  });
});

describe('the approval sheet stays where it opened', () => {
  it('keeps the chat and the place it opened with until that approval is answered or put off', () => {
    const first = latchForApproval(null, 'req-1', { chat: 'Logs', centerX: 900 });
    expect(first).toEqual({ key: 'req-1', value: { chat: 'Logs', centerX: 900 } });
    // A rotation or a swap moves the pane under it: the sheet stays put.
    expect(latchForApproval(first, 'req-1', { chat: 'Disk check', centerX: 300 })).toBe(first);
    // Leaving: the last values stay while it slides away.
    const leaving = latchForApproval(first, null, { chat: 'Disk check', centerX: 300 });
    expect(leaving?.value).toEqual({ chat: 'Logs', centerX: 900 });
    // The same approval back after Decide later and a swap: it opens where its pane is now.
    expect(latchForApproval(leaving, 'req-1', { chat: 'Logs', centerX: 300 })).toEqual({ key: 'req-1', value: { chat: 'Logs', centerX: 300 } });
    // The next approval takes the pane as it is now.
    expect(latchForApproval(first, 'req-2', { chat: 'Disk check', centerX: 300 })).toEqual({ key: 'req-2', value: { chat: 'Disk check', centerX: 300 } });
  });

  it('withdraws the two-chat shortcuts and the list toggle while a sheet is up', () => {
    expect(splitShortcuts({ twoPane: true, secondary: true, listToggle: true, sheetUp: false })).toEqual({ switchChat: true, closeSecond: true, listToggle: true });
    expect(splitShortcuts({ twoPane: true, secondary: true, listToggle: true, sheetUp: true })).toEqual({ switchChat: false, closeSecond: false, listToggle: false });
    expect(splitShortcuts({ twoPane: true, secondary: false, listToggle: true, sheetUp: false })).toEqual({ switchChat: false, closeSecond: false, listToggle: true });
    expect(splitShortcuts({ twoPane: false, secondary: true, listToggle: false, sheetUp: false })).toEqual({ switchChat: false, closeSecond: false, listToggle: false });
  });

  it('ignores a swap or close that would move the chat whose sheet is up', () => {
    const s = two();
    expect(keepSheetPane(s, swapPanes(s), 'secondary')).toBe(s);
    expect(keepSheetPane(s, closeSecondary(s), 'secondary')).toBe(s);
    expect(keepSheetPane(s, swapPanes(s), 'primary')).toBe(s);
    // Focus alone moves no chat.
    expect(keepSheetPane(s, focusPane(s, 'primary'), 'secondary')).toEqual(focusPane(s, 'primary'));
    // No sheet up: anything goes.
    expect(keepSheetPane(s, swapPanes(s), null)).toEqual(swapPanes(s));
  });
});

describe('answering an approval', () => {
  const req = (requestId: string, command = 'ls'): ApprovalRequest => ({ runId: 'r1', requestId, command, choices: ['once', 'deny'] });
  const item = (approval: ApprovalRequest) => ({ id: 'item-1', approval });

  it('answers the item on screen when it is the one shown', () => {
    const a = req('q1');
    const it1 = item(a);
    expect(choiceTarget(a, it1, true)).toBe(it1);
    // Same request, a fresh object (a resync): still the same approval.
    expect(choiceTarget(req('q1'), it1, true)).toBe(it1);
  });

  it('answers nothing when the pane may not show its sheet', () => {
    const a = req('q1');
    expect(choiceTarget(a, item(a), false)).toBe(null);
  });

  it('answers nothing when the sheet shows a different request from the waiting item', () => {
    expect(choiceTarget(req('q1'), item(req('q2')), true)).toBe(null);
    expect(choiceTarget(req('q1', 'ls'), item(req('q1', 'rm -rf /')), true)).toBe(null);
    expect(choiceTarget(null, item(req('q1')), true)).toBe(null);
    expect(choiceTarget(req('q1'), null, true)).toBe(null);
  });
});

describe('Decide later', () => {
  it('stays with the chat across a swap', () => {
    let m = dismissApproval(new Map(), 'a', 'item-1');
    const s = swapPanes(two());
    m = pruneDismissals(m, [s.primary, s.secondary]);
    expect(dismissedIn(m, 'a').has('item-1')).toBe(true);
    expect(dismissedIn(m, 'b').size).toBe(0);
  });

  it('is forgotten once the chat leaves both panes, so opening it again shows the sheet', () => {
    const m = dismissApproval(new Map(), 'a', 'item-1');
    expect(dismissedIn(pruneDismissals(m, ['b', null]), 'a').size).toBe(0);
  });

  it('Review brings a put-off approval back, in its own chat only', () => {
    let m = dismissApproval(dismissApproval(new Map(), 'a', 'item-1'), 'b', 'item-1');
    m = reviewApproval(m, 'a', 'item-1');
    expect(dismissedIn(m, 'a').has('item-1')).toBe(false);
    expect(dismissedIn(m, 'b').has('item-1')).toBe(true);
    expect(reviewApproval(m, 'a', 'item-9')).toBe(m);
  });

  it('changes nothing when nothing is pruned', () => {
    const m = dismissApproval(new Map(), 'a', 'item-1');
    expect(pruneDismissals(m, ['a', 'b'])).toBe(m);
  });
});

describe('the list hidden for Open beside', () => {
  it('hides the list for this screen only, over the saved choice', () => {
    expect(listHiddenNow(false, true)).toBe(true);
    expect(listHiddenNow(true, null)).toBe(true);
    expect(listHiddenNow(false, null)).toBe(false);
  });
});

describe('QC round 2: the cursor and focus around the approval sheet', () => {
  it('knows when another pane holds the sheet, from the sheet on screen or the turn handed on', () => {
    expect(sheetHeldElsewhere('primary', 'secondary', null)).toBe(true);
    expect(sheetHeldElsewhere('primary', null, 'secondary')).toBe(true);
    // Left answered, its sheet still sliding away, the turn already on the right.
    expect(sheetHeldElsewhere('primary', 'primary', 'secondary')).toBe(true);
    expect(sheetHeldElsewhere('primary', 'primary', 'primary')).toBe(false);
    expect(sheetHeldElsewhere('primary', null, null)).toBe(false);
  });

  it('typing into a pane focuses it, but never while the other pane holds the sheet', () => {
    expect(composerTakesFocus({ split: true, focused: false, sheetElsewhere: false })).toBe(true);
    expect(composerTakesFocus({ split: true, focused: false, sheetElsewhere: true })).toBe(false);
    expect(composerTakesFocus({ split: true, focused: true, sheetElsewhere: false })).toBe(false);
    expect(composerTakesFocus({ split: false, focused: false, sheetElsewhere: false })).toBe(false);
  });

  it('after the left sheet is answered and the right one appears, the left pane does not take the cursor back', () => {
    // The left pane had the cursor when its sheet opened.
    const owed = cursorOwedOnClose({ split: true, hadCursor: true, owed: false });
    expect(owed).toBe(true);
    // By the time its sheet has gone, focus is on the right pane, whose sheet is up.
    expect(cursorBackAfterSheet({ split: true, owed, focused: false, sheetElsewhere: true })).toBe(false);
    // Focused but the other pane's sheet is up (focus not moved yet): still no.
    expect(cursorBackAfterSheet({ split: true, owed, focused: true, sheetElsewhere: true })).toBe(false);
    // Nothing else on screen and still focused: it comes back.
    expect(cursorBackAfterSheet({ split: true, owed, focused: true, sheetElsewhere: false })).toBe(true);
    // Focus moved to the other pane with no sheet there: the cursor stays where the focus is.
    expect(cursorBackAfterSheet({ split: true, owed, focused: false, sheetElsewhere: false })).toBe(false);
    // Not owed: never.
    expect(cursorBackAfterSheet({ split: true, owed: false, focused: true, sheetElsewhere: false })).toBe(false);
  });

  it('a single pane never takes the cursor after a sheet, as it never did', () => {
    expect(cursorOwedOnClose({ split: false, hadCursor: true, owed: false })).toBe(false);
    expect(cursorOwedOnClose({ split: false, hadCursor: false, owed: true })).toBe(false);
    expect(cursorBackAfterSheet({ split: false, owed: true, focused: true, sheetElsewhere: false })).toBe(false);
    expect(cursorBackAfterSheet({ split: false, owed: true, focused: false, sheetElsewhere: false })).toBe(false);
  });

  it('a cursor owed by a focus move under the sheet comes back too', () => {
    expect(cursorOwedOnClose({ split: true, hadCursor: false, owed: true })).toBe(true);
    expect(cursorOwedOnClose({ split: true, hadCursor: false, owed: false })).toBe(false);
  });
});

describe('QC round 2: widening with a sheet up', () => {
  it('keeps the sheet on its pane in the commit the panes come back, before they report again', () => {
    // Collapsed with the right pane's sheet up; the window widens; nothing reported yet.
    expect(paneSheetTurn({ current: null, reported: NO_WAITING, split: true, held: 'secondary', focus: 'secondary' })).toBe('secondary');
    // Even with focus on the other pane.
    expect(paneSheetTurn({ current: null, reported: NO_WAITING, split: true, held: 'secondary', focus: 'primary' })).toBe('secondary');
    // And when the focused pane reports one waiting first: the sheet already up keeps the turn, never swapped under a finger.
    expect(paneSheetTurn({ current: null, reported: { primary: true, secondary: false }, split: true, held: 'secondary', focus: 'primary' })).toBe('secondary');
  });

  it('is the plain turn otherwise', () => {
    expect(paneSheetTurn({ current: null, reported: { primary: true, secondary: true }, split: true, held: null, focus: 'secondary' })).toBe('secondary');
    expect(paneSheetTurn({ current: 'primary', reported: { primary: false, secondary: true }, split: true, held: null, focus: 'primary' })).toBe('secondary');
    expect(paneSheetTurn({ current: null, reported: { primary: true, secondary: false }, split: false, held: 'primary', focus: 'primary' })).toBe(null);
    expect(paneSheetTurn({ current: null, reported: NO_WAITING, split: true, held: null, focus: 'primary' })).toBe(null);
  });
});

describe('QC round 2: one latch per approval in one chat', () => {
  const ask = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({ runId: 'r1', command: 'rm -rf build', choices: ['once', 'deny'], ...over });

  it('two chats asking for the same command never share a latch', () => {
    expect(approvalSheetKey(ask(), 'chat-a')).not.toBe(approvalSheetKey(ask(), 'chat-b'));
    expect(approvalSheetKey(ask({ runId: 'r1' }), 'chat-a')).not.toBe(approvalSheetKey(ask({ runId: 'r2' }), 'chat-a'));
  });

  it('is the same for the same request in the same chat', () => {
    expect(approvalSheetKey(ask(), 'chat-a')).toBe(approvalSheetKey(ask(), 'chat-a'));
    expect(approvalSheetKey(ask({ requestId: 'q1', command: 'ls' }), 'chat-a')).toBe(approvalSheetKey(ask({ requestId: 'q1', command: 'pwd' }), 'chat-a'));
    expect(approvalSheetKey(ask({ requestId: 'q1' }), 'chat-a')).not.toBe(approvalSheetKey(ask({ requestId: 'q2' }), 'chat-a'));
  });

  it('a chat id or run id cannot run into the request part', () => {
    expect(approvalSheetKey(ask({ runId: 'a', command: 'b c' }), undefined)).not.toBe(approvalSheetKey(ask({ runId: 'a b', command: 'c' }), undefined));
  });
});

describe('QC round 2: the card re-centres when the window changes size', () => {
  const at = (centerX: number | undefined, width = 1366, height = 1024) => ({ centerX, width, height });

  it('keeps its place while the window keeps its size, whatever the panes do', () => {
    const first = latchPlacement(null, 'k', at(1025));
    expect(first).toEqual({ key: 'k', value: at(1025) });
    // The list showing or the panes collapsing for another reason: no move.
    expect(latchPlacement(first, 'k', at(800))).toBe(first);
    expect(latchPlacement(first, 'k', at(undefined))).toBe(first);
  });

  it('takes its pane again on a real size change (a rotation)', () => {
    const first = latchPlacement(null, 'k', at(1025));
    expect(latchPlacement(first, 'k', at(undefined, 1024, 1366))).toEqual({ key: 'k', value: at(undefined, 1024, 1366) });
    expect(latchPlacement(first, 'k', at(700, 1180, 1024))).toEqual({ key: 'k', value: at(700, 1180, 1024) });
    // A Stage Manager window made taller or shorter only.
    expect(latchPlacement(first, 'k', at(683, 1366, 800))).toEqual({ key: 'k', value: at(683, 1366, 800) });
  });

  it('stays put while sliding away, and a new approval takes the pane as it is', () => {
    const first = latchPlacement(null, 'k', at(1025));
    const leaving = latchPlacement(first, null, at(300, 1024, 1366));
    expect(leaving?.value).toEqual(at(1025));
    expect(latchPlacement(first, 'k2', at(300))).toEqual({ key: 'k2', value: at(300) });
  });
});
