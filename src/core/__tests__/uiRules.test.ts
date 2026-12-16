import { describe, expect, it } from 'vitest';

import { gaugeSize, latestOnly, oneAtATime, MAX_NAME_LENGTH, pollFailed, renameValue, sessionRowLabel, shareOf } from '../uiRules';

describe('latestOnly', () => {
  it('lets a lone request write', () => {
    const guard = latestOnly();
    const current = guard.begin();
    expect(current()).toBe(true);
  });

  it('drops an older request once a newer one has begun, whichever lands first', () => {
    const guard = latestOnly();
    const ninetyDays = guard.begin();
    const sevenDays = guard.begin();
    expect(sevenDays()).toBe(true);
    // The slow first answer arrives last: it must not overwrite the newer one.
    expect(ninetyDays()).toBe(false);
  });

  it('drops everything in flight after cancel, and works again afterwards', () => {
    const guard = latestOnly();
    const inFlight = guard.begin();
    guard.cancel();
    expect(inFlight()).toBe(false);
    expect(guard.begin()()).toBe(true);
  });
});

describe('oneAtATime (Agents, D150)', () => {
  it('refuses a second tap while the first one runs, and takes the next once it ends, even after a failure', async () => {
    const once = oneAtATime();
    let release!: () => void;
    let runs = 0;
    const first = once.run(() => {
      runs += 1;
      return new Promise<string>((r) => (release = () => r('opened')));
    });
    expect(once.busy).toBe(true);
    expect(await once.run(async () => (runs += 1))).toBeUndefined();
    release();
    expect(await first).toBe('opened');
    expect(runs).toBe(1);
    await expect(once.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(await once.run(async () => 'again')).toBe('again');
  });
});

describe('shareOf', () => {
  it('is the fraction of the top value', () => {
    expect(shareOf(50, 200)).toBe(0.25);
    expect(shareOf(200, 200)).toBe(1);
  });

  it('never returns NaN or Infinity when the top value is zero', () => {
    expect(shareOf(0, 0)).toBe(0);
    expect(shareOf(5, 0)).toBe(0);
    expect(shareOf(5, Number.NaN)).toBe(0);
  });

  it('stays inside 0 to 1', () => {
    expect(shareOf(300, 200)).toBe(1);
    expect(shareOf(-3, 200)).toBe(0);
  });
});

describe('gaugeSize', () => {
  it('keeps the full size when there is room', () => {
    expect(gaugeSize(340, 3)).toBe(96);
  });

  it('shrinks three gauges to fit a narrow Split View card', () => {
    // 320-point window: 320 - 32 page padding - 36 card padding.
    const size = gaugeSize(252, 3);
    expect(size).toBe(78);
    expect(size * 3 + 8 * 2).toBeLessThanOrEqual(252);
  });

  it('never goes below the smallest readable size or breaks on no width', () => {
    expect(gaugeSize(100, 3)).toBe(56);
    expect(gaugeSize(0, 3)).toBe(96);
  });
});

describe('sessionRowLabel', () => {
  it('reads the title, state, time and preview in order', () => {
    expect(sessionRowLabel({ title: 'Disk check', status: 'working', draft: true, when: '2h', preview: 'All clear' })).toBe(
      'Disk check, working, has a draft, 2h, All clear',
    );
  });

  it('says when a chat needs the person', () => {
    expect(sessionRowLabel({ title: 'Disk check', status: 'needs', draft: false, when: '', preview: null })).toBe('Disk check, needs you');
  });

  it('reads the row’s source and step count after the time, before the preview (D117)', () => {
    expect(sessionRowLabel({ title: 'Disk check', status: null, draft: false, when: '2h', preview: 'All clear', facts: ['Telegram', '3 steps'] })).toBe(
      'Disk check, 2h, Telegram, 3 steps, All clear',
    );
  });

  it('leaves out what is not there', () => {
    expect(sessionRowLabel({ title: null, status: null, draft: false, when: '', preview: null })).toBe('Untitled chat');
  });

  it('says a chat is unread right after its title (1.3)', () => {
    expect(sessionRowLabel({ title: 'Disk check', status: 'working', draft: false, when: '2h', preview: null, unread: true })).toBe('Disk check, unread, working, 2h');
  });
});

describe('pollFailed (D54)', () => {
  it('keeps the last good value but marks it stale with the error', () => {
    expect(pollFailed({ status: 'ok', value: 7 }, 'timeout')).toEqual({ status: 'ok', value: 7, staleError: 'timeout' });
  });
  it('reports the error when nothing has loaded yet', () => {
    expect(pollFailed({ status: 'loading' }, 'timeout')).toEqual({ status: 'error', message: 'timeout' });
    expect(pollFailed({ status: 'error', message: 'old' }, 'new')).toEqual({ status: 'error', message: 'new' });
  });
});

describe('renameValue', () => {
  it('returns the trimmed new name', () => {
    expect(renameValue('  Weekly report  ', 'Old')).toBe('Weekly report');
  });
  it('ignores empty input and input of only spaces', () => {
    expect(renameValue('', 'Old')).toBeNull();
    expect(renameValue('   ', 'Old')).toBeNull();
    expect(renameValue(undefined, 'Old')).toBeNull();
  });
  it('ignores a name equal to the current one', () => {
    expect(renameValue(' Old ', 'Old')).toBeNull();
  });
  it('accepts a name when there is no current one', () => {
    expect(renameValue('First', null)).toBe('First');
  });
  it('collapses pasted newlines and runs of spaces', () => {
    expect(renameValue('a\n\n  b\tc', 'x')).toBe('a b c');
  });
  it('cuts a long name to the limit', () => {
    const got = renameValue('x'.repeat(500), 'y');
    expect(got).toHaveLength(MAX_NAME_LENGTH);
  });
});
