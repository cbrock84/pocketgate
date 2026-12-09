import { describe, expect, it } from 'vitest';
import { RESYNC_EVERY_MS, startBackgroundResync } from '../resyncTimer';

function fakeTimers() {
  let fn: (() => void) | null = null;
  let ms = 0;
  return {
    timers: {
      setInterval: (f: () => void, every: number) => {
        fn = f;
        ms = every;
        return 1;
      },
      clearInterval: () => {
        fn = null;
      },
    },
    fire: () => fn?.(),
    get ms() {
      return ms;
    },
    get running() {
      return fn !== null;
    },
  };
}

describe('startBackgroundResync (D81)', () => {
  it('resyncs every 25 s while the app is in front', () => {
    const t = fakeTimers();
    let calls = 0;
    let active = true;
    const stop = startBackgroundResync({ resync: () => void calls++, isActive: () => active, timers: t.timers });
    expect(t.ms).toBe(RESYNC_EVERY_MS);
    expect(RESYNC_EVERY_MS).toBeGreaterThanOrEqual(20000);
    expect(RESYNC_EVERY_MS).toBeLessThanOrEqual(30000);
    t.fire();
    expect(calls).toBe(1);
    active = false;
    t.fire();
    expect(calls).toBe(1);
    stop();
    expect(t.running).toBe(false);
  });
});
