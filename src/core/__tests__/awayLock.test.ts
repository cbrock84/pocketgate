import { describe, expect, it } from 'vitest';

import { AWAY_LOCK_MS, lockOnReturn, parsePrivacy, serializePrivacy, unlocked } from '../awayLock';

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

describe('unlocked', () => {
  it('opens only on a check that passed; anything else stays locked', async () => {
    expect(await unlocked(async () => ({ success: true }))).toBe(true);
    expect(await unlocked(async () => ({ success: false }))).toBe(false);
    expect(await unlocked(async () => { throw new Error('no sensor'); })).toBe(false);
    expect(await unlocked(async () => ({}) as { success: boolean })).toBe(false);
  });
});
