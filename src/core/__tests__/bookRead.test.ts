import { describe, expect, it } from 'vitest';

import { initialBookRead, offerStartOver, readFailed, readStarted, readSucceeded } from '../bookRead';

/** Start over removes every saved gateway, so it waits until Try again has failed too. */
describe('when the locked screen offers Start over', () => {
  it('not after the first failed read at launch (an iPhone not yet unlocked since it restarted)', () => {
    const s = readFailed(readStarted(initialBookRead, false));
    expect(offerStartOver(s)).toBe(false);
  });

  it('not after reads that ran on their own when the app came back', () => {
    let s = readFailed(readStarted(initialBookRead, false));
    s = readFailed(readStarted(s, false));
    s = readFailed(readStarted(s, false));
    expect(offerStartOver(s)).toBe(false);
  });

  it('once Try again has also failed', () => {
    let s = readFailed(readStarted(initialBookRead, false));
    s = readFailed(readStarted(s, true));
    expect(offerStartOver(s)).toBe(true);
  });

  it('not while a read is under way, and again once it fails', () => {
    let s = readFailed(readStarted(readFailed(readStarted(initialBookRead, false)), true));
    s = readStarted(s, true);
    expect(s.reading).toBe(true);
    expect(offerStartOver(s)).toBe(false);
    expect(offerStartOver(readFailed(s))).toBe(true);
  });

  it('a later automatic read keeps the offer once it has been made', () => {
    let s = readFailed(readStarted(readFailed(readStarted(initialBookRead, false)), true));
    s = readFailed(readStarted(s, false));
    expect(offerStartOver(s)).toBe(true);
  });

  it('a read that succeeds clears it', () => {
    const s = readFailed(readStarted(initialBookRead, true));
    expect(offerStartOver(readSucceeded())).toBe(false);
    expect(offerStartOver(s)).toBe(true);
  });
});
