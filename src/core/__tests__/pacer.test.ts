import { describe, expect, it } from 'vitest';

import { FRAME_MS, nextReveal, RevealClock, safeCut } from '../pacer';

describe('nextReveal', () => {
  it('reveals a burst over several frames instead of at once', () => {
    let shown = 0;
    const frames: number[] = [];
    for (let i = 0; i < 4; i++) {
      shown = nextReveal(shown, 40, 16, true);
      frames.push(shown);
    }
    expect(frames[0]).toBeGreaterThan(0);
    expect(frames[0]).toBeLessThan(40);
    expect(frames).toEqual([...frames].sort((a, b) => a - b));
  });

  it('keeps up with a large backlog within about half a second', () => {
    let shown = 0;
    for (let t = 0; t < 600; t += 16) shown = nextReveal(shown, 2000, 16, true);
    expect(shown).toBeGreaterThan(1200);
  });

  it('finishes a completed reply quickly', () => {
    let shown = 100;
    for (let t = 0; t < 400; t += 16) shown = nextReveal(shown, 1000, 16, false);
    expect(shown).toBe(1000);
  });

  it('never goes past the text or backwards', () => {
    expect(nextReveal(10, 12, 1000, true)).toBe(12);
    expect(nextReveal(50, 20, 16, true)).toBe(20);
    expect(nextReveal(5, 10, 0, true)).toBe(6);
  });
});

describe('safeCut', () => {
  it('does not split an emoji', () => {
    const text = 'ok 👍 done';
    expect(safeCut(text, 4)).toBe(3);
    expect(safeCut(text, 5)).toBe(5);
    expect(safeCut(text, 99)).toBe(text.length);
  });
});

describe('RevealClock', () => {
  it('keeps revealing while deltas land faster than a frame', () => {
    const clock = new RevealClock();
    let shown = 0;
    let arrived = 0;
    // A delta every 10 ms; each one restarts the view's loop, which calls step once.
    for (let t = 1000; t <= 1300; t += 10) {
      arrived += 4;
      const next = clock.step(t, shown, arrived, true);
      if (next !== null) shown = next;
    }
    expect(shown).toBeGreaterThan(20);
  });

  it('waits a frame before the first step and after a reset', () => {
    const clock = new RevealClock();
    expect(clock.step(1000, 0, 100, true)).toBeNull();
    expect(clock.step(1000 + FRAME_MS, 0, 100, true)).toBeGreaterThan(0);
    clock.reset();
    expect(clock.step(5000, 0, 100, true)).toBeNull();
  });
});
