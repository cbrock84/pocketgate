import { describe, expect, it } from 'vitest';

import { AWAY_LOCK_MS, lockAfterAway, lockOnReturn, parsePrivacy, privacyUnreadable, serializePrivacy, unlocked } from '../awayLock';

describe('parsePrivacy / serializePrivacy (D133)', () => {
  it('reads both settings, off by default and when unreadable', () => {
    expect(parsePrivacy(null)).toEqual({ hideInRecents: false, lockAway: false });
    expect(parsePrivacy('not json')).toEqual({ hideInRecents: false, lockAway: false });
    expect(parsePrivacy('{"hideInRecents":"yes","lockAway":1}')).toEqual({ hideInRecents: false, lockAway: false });
    expect(parsePrivacy(serializePrivacy({ hideInRecents: true, lockAway: true }))).toEqual({ hideInRecents: true, lockAway: true });
  });
});

describe('lockOnReturn', () => {
  const on = { lockAway: true };
  it('locks after a minute or more away', () => {
    expect(lockOnReturn(on, 1_000, 1_000 + AWAY_LOCK_MS)).toBe(true);
    expect(lockOnReturn(on, 1_000, 1_000 + AWAY_LOCK_MS - 1)).toBe(false);
  });
  it('never locks with the setting off', () => {
    expect(lockOnReturn({ lockAway: false }, 0, 10 * AWAY_LOCK_MS)).toBe(false);
    expect(lockOnReturn({ lockAway: false }, null, 10)).toBe(false);
  });
  it('fails closed: an unknown time away (a fresh launch) or a clock that went backwards locks', () => {
    expect(lockOnReturn(on, null, 5)).toBe(true);
    expect(lockOnReturn(on, 10_000, 5_000)).toBe(true);
  });
});

describe('lockAfterAway (two clocks)', () => {
  const on = { lockAway: true };
  it('locks when the wall clock says a minute passed even if the monotonic clock slept', () => {
    expect(lockAfterAway(on, { wall: 0, mono: 0 }, { wall: 3_600_000, mono: 5_000 })).toBe(true);
  });
  it('locks when the monotonic clock says a minute passed even if the wall clock was set back', () => {
    expect(lockAfterAway(on, { wall: 100_000, mono: 0 }, { wall: 100_010, mono: AWAY_LOCK_MS })).toBe(true);
  });
  it('stays open when both clocks agree it was under a minute', () => {
    expect(lockAfterAway(on, { wall: 0, mono: 0 }, { wall: 5_000, mono: 5_000 })).toBe(false);
  });
  it('fails closed with no away time, and never locks with the setting off', () => {
    expect(lockAfterAway(on, null, { wall: 1, mono: 1 })).toBe(true);
    expect(lockAfterAway({ lockAway: false }, { wall: 0, mono: 0 }, { wall: 1e9, mono: 1e9 })).toBe(false);
  });
});

describe('privacyUnreadable', () => {
  it('flags stored text that is present but not readable, so the lock fails closed', () => {
    expect(privacyUnreadable('not json')).toBe(true);
    expect(privacyUnreadable('[]')).toBe(true);
    expect(privacyUnreadable(null)).toBe(false);
    expect(privacyUnreadable(serializePrivacy({ hideInRecents: false, lockAway: true }))).toBe(false);
  });
});

describe('unlocked', () => {
  it('opens only on a check that passed; anything else stays locked', async () => {
    expect(await unlocked(async () => ({ success: true }))).toBe(true);
    expect(await unlocked(async () => ({ success: false }))).toBe(false);
    expect(await unlocked(async () => { throw new Error('no sensor'); })).toBe(false);
    expect(await unlocked(async () => ({}) as { success: boolean })).toBe(false);
  });
});
