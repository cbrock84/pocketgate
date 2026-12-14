import { describe, expect, it } from 'vitest';
import {
  canHideList,
  chatPaneWidth,
  isNearBottom,
  listHiddenAfterToggle,
  listShown,
  parseListHidden,
  serializeListHidden,
  stillFollowing,
  layoutFor,
  readableInset,
  SIDEBAR_WIDTH,
  TWO_PANE_MIN_WIDTH,
} from '../layout';

describe('layoutFor', () => {
  it('keys off window width only', () => {
    expect(layoutFor(390)).toBe('compact'); // phone portrait
    expect(layoutFor(TWO_PANE_MIN_WIDTH - 1)).toBe('compact'); // narrow Split View half
    expect(layoutFor(TWO_PANE_MIN_WIDTH)).toBe('twoPane');
    expect(layoutFor(1366)).toBe('twoPane'); // large iPad landscape
  });

  it('gives the chat pane what the sidebar leaves', () => {
    expect(chatPaneWidth(1024)).toBe(1024 - SIDEBAR_WIDTH);
    expect(chatPaneWidth(500)).toBe(500);
  });

  it('gives the chat pane the whole window once the list is hidden', () => {
    expect(chatPaneWidth(1024, true)).toBe(1024);
    expect(chatPaneWidth(500, true)).toBe(500);
  });
});

describe('hiding the Chats list (1.3)', () => {
  it('hides the list only on a wide window with a chat open', () => {
    expect(listShown('twoPane', true, true)).toBe(false);
    expect(listShown('twoPane', false, true)).toBe(true);
  });

  it('brings the list back when no chat is open, so there is always a way to pick one', () => {
    expect(listShown('twoPane', true, false)).toBe(true);
  });

  it('never hides the list on a narrow window, where the list is the whole screen', () => {
    expect(listShown('compact', true, true)).toBe(true);
    expect(listShown('compact', true, false)).toBe(true);
  });

  it('offers the toggle only beside an open chat on a wide window', () => {
    expect(canHideList('twoPane', true)).toBe(true);
    expect(canHideList('twoPane', false)).toBe(false);
    expect(canHideList('compact', true)).toBe(false);
  });

  it('the toggle hides a list that is showing and shows one that is hidden', () => {
    expect(listHiddenAfterToggle(true)).toBe(true);
    expect(listHiddenAfterToggle(false)).toBe(false);
    // Round trip through listShown: a toggle always flips what is on screen.
    for (const shown of [true, false]) expect(listShown('twoPane', listHiddenAfterToggle(shown), true)).toBe(!shown);
  });

  it('remembers the choice per device and reads anything else as shown', () => {
    expect(parseListHidden(serializeListHidden(true))).toBe(true);
    expect(parseListHidden(serializeListHidden(false))).toBe(false);
    expect(parseListHidden(null)).toBe(false);
    expect(parseListHidden('')).toBe(false);
    expect(parseListHidden('true')).toBe(false);
  });
});

describe('readableInset', () => {
  it('keeps the base padding on narrow panes and centers on wide ones', () => {
    expect(readableInset(390, 16)).toBe(16);
    expect(readableInset(1366, 16)).toBe(323);
    expect(readableInset(0, 16)).toBe(16);
  });
});

describe('isNearBottom', () => {
  it('follows when the content fits or the reader is at the end', () => {
    expect(isNearBottom(0, 800, 600)).toBe(true);
    expect(isNearBottom(1200, 800, 2000)).toBe(true);
    expect(isNearBottom(1150, 800, 2000)).toBe(true);
  });

  it('stops following once the reader scrolls up', () => {
    expect(isNearBottom(600, 800, 2000)).toBe(false);
  });
});

describe('stillFollowing', () => {
  it('keeps following when the content grew under a reader who did not move', () => {
    // A tall row landed; the scroll event reports "not near the bottom" before the list catches up.
    expect(stillFollowing(true, false, false)).toBe(true);
  });
  it('stops following when the reader scrolls away', () => {
    expect(stillFollowing(true, false, true)).toBe(false);
  });
  it('resumes when the reader returns to the bottom, however they got there', () => {
    expect(stillFollowing(false, true, true)).toBe(true);
    expect(stillFollowing(false, true, false)).toBe(true);
  });
  it('stays off while a reader who left is not moving', () => {
    expect(stillFollowing(false, false, false)).toBe(false);
  });
});
