import { describe, expect, it } from 'vitest';

import { FRESH_INSTALL_CUTOFF_MS, shouldForgetLeftoverSignIns } from '../freshInstall';

const after = FRESH_INSTALL_CUTOFF_MS + 60_000;
const before = FRESH_INSTALL_CUTOFF_MS - 60_000;

describe('shouldForgetLeftoverSignIns (D49)', () => {
  it('forgets on the first launch of a new iOS install', () => {
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: false, containerCreatedMs: after })).toBe(true);
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: false, containerCreatedMs: FRESH_INSTALL_CUTOFF_MS })).toBe(true);
  });

  it('keeps sign-ins once the install is marked', () => {
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: true, containerCreatedMs: after })).toBe(false);
  });

  it('keeps sign-ins of an install older than the marker (an update, not a reinstall)', () => {
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: false, containerCreatedMs: before })).toBe(false);
  });

  it('keeps sign-ins when the install date is unknown', () => {
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: false, containerCreatedMs: null })).toBe(false);
    expect(shouldForgetLeftoverSignIns({ platform: 'ios', marked: false, containerCreatedMs: Number.NaN })).toBe(false);
  });

  it('does nothing on Android and the web, where storage already goes with the app', () => {
    expect(shouldForgetLeftoverSignIns({ platform: 'android', marked: false, containerCreatedMs: after })).toBe(false);
    expect(shouldForgetLeftoverSignIns({ platform: 'web', marked: false, containerCreatedMs: after })).toBe(false);
  });
});
