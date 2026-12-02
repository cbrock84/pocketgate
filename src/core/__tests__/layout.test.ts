import { describe, expect, it } from 'vitest';
import { chatPaneWidth, isNearBottom, stillFollowing, layoutFor, readableInset, SIDEBAR_WIDTH, TWO_PANE_MIN_WIDTH } from '../layout';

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
