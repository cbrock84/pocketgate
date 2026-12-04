import { describe, expect, it, vi } from 'vitest';

import { mayAllow, mayChangeLock, NO_DEVICE_LOCK_MESSAGE, parseAllowLock } from '../allowLock';

const yes = async () => ({ success: true });
const no = async () => ({ success: false });
const broken = async () => {
  throw new Error('no biometric hardware');
};

describe('parseAllowLock (D53)', () => {
  it('is on only for the exact saved value', () => {
    expect(parseAllowLock('on')).toBe(true);
    for (const raw of [null, undefined, '', 'off', 'true', '1', 1, true]) expect(parseAllowLock(raw)).toBe(false);
  });
});

describe('mayAllow (D53)', () => {
  it('does not ask when the setting is off', async () => {
    const ask = vi.fn(yes);
    expect(await mayAllow(false, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('allows only after a successful check when the setting is on', async () => {
    expect(await mayAllow(true, yes)).toBe(true);
    expect(await mayAllow(true, no)).toBe(false);
  });

  it('fails closed when the check itself breaks or answers oddly', async () => {
    expect(await mayAllow(true, broken)).toBe(false);
    expect(await mayAllow(true, async () => ({ success: 'yes' }) as never)).toBe(false);
    expect(await mayAllow(true, async () => undefined as never)).toBe(false);
  });
});

describe('mayChangeLock (D53)', () => {
  it('refuses, with a reason, on a device that has no lock', async () => {
    const ask = vi.fn(yes);
    expect(await mayChangeLock(false, ask)).toEqual({ ok: false, message: NO_DEVICE_LOCK_MESSAGE });
    expect(ask).not.toHaveBeenCalled();
  });

  it('needs a successful check, in either direction', async () => {
    expect(await mayChangeLock(true, yes)).toEqual({ ok: true });
    expect(await mayChangeLock(true, no)).toEqual({ ok: false, message: null });
    expect(await mayChangeLock(true, broken)).toEqual({ ok: false, message: null });
  });
});
