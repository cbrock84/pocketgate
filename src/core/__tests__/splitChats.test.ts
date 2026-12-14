import { describe, expect, it } from 'vitest';

import { CARD_SHEET_WIDTH, SIDEBAR_WIDTH, TWO_PANE_MIN_WIDTH } from '../layout';
import {
  approvalTurn,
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

  it('matches real windows: a 13-inch iPad in landscape fits with the list, an 11-inch one only without it, portrait never', () => {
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
