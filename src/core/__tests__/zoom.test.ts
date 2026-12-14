import { describe, expect, it } from 'vitest';

import {
  DOUBLE_TAP_SCALE,
  MAX_SCALE,
  clampPan,
  clampScale,
  closeProgress,
  doubleTapTarget,
  fitSize,
  IDENTITY,
  panLimit,
  pinchTransform,
  settleTransform,
  viewerShouldClose,
  zoomAt,
} from '../zoom';

const view = { width: 400, height: 800 };
// A landscape picture fitted to the width: 400 x 200 on screen at 1x.
const content = { width: 400, height: 200 };

describe('fitSize', () => {
  it('fits a wide picture to the width and a tall one to the height', () => {
    expect(fitSize(4000, 2000, 400, 800)).toEqual({ width: 400, height: 200 });
    expect(fitSize(1000, 4000, 400, 800)).toEqual({ width: 200, height: 800 });
  });

  it('is empty until both sizes are known', () => {
    expect(fitSize(0, 100, 400, 800)).toEqual({ width: 0, height: 0 });
    expect(fitSize(100, 100, 0, 800)).toEqual({ width: 0, height: 0 });
  });
});

describe('clampScale', () => {
  it('stays between 1x and 5x', () => {
    expect(clampScale(0.4)).toBe(1);
    expect(clampScale(3)).toBe(3);
    expect(clampScale(12)).toBe(MAX_SCALE);
    expect(MAX_SCALE).toBe(5);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the fingers where it was', () => {
    const focal = { x: 100, y: -50 };
    const next = zoomAt(IDENTITY, 2, focal);
    // The content point under the focal point at 1x is (100, -50); after the zoom it must still map there.
    expect(next.scale).toBe(2);
    expect(next.x + next.scale * 100).toBeCloseTo(focal.x, 6);
    expect(next.y + next.scale * -50).toBeCloseTo(focal.y, 6);
  });

  it('zooms about the middle when the focal point is the middle', () => {
    expect(zoomAt(IDENTITY, 3, { x: 0, y: 0 })).toEqual({ scale: 3, x: 0, y: 0 });
  });
});

describe('panLimit and clampPan', () => {
  it('lets nothing move at 1x', () => {
    expect(panLimit(1, view, content)).toEqual({ x: 0, y: 0 });
  });

  it('lets a zoomed picture move only until its edge reaches the screen edge', () => {
    // At 2x the picture is 800 x 400: 200 spare each side across, and still shorter than the screen down.
    expect(panLimit(2, view, content)).toEqual({ x: 200, y: 0 });
    expect(clampPan({ scale: 2, x: 500, y: 90 }, view, content)).toEqual({ scale: 2, x: 200, y: 0 });
    expect(clampPan({ scale: 2, x: -500, y: 0 }, view, content)).toEqual({ scale: 2, x: -200, y: 0 });
  });
});

describe('pinchTransform', () => {
  it('scales by how far the fingers spread, about where they started', () => {
    const next = pinchTransform(IDENTITY, { x: 50, y: 20 }, 100, { x: 50, y: 20 }, 200);
    expect(next.scale).toBeCloseTo(2, 6);
    expect(next.x).toBeCloseTo(-50, 6);
    expect(next.y).toBeCloseTo(-20, 6);
  });

  it('carries the picture along when both fingers move together', () => {
    const next = pinchTransform({ scale: 2, x: 0, y: 0 }, { x: 0, y: 0 }, 100, { x: 30, y: -10 }, 100);
    expect(next).toEqual({ scale: 2, x: 30, y: -10 });
  });

  it('resists past the limits instead of stopping dead', () => {
    const over = pinchTransform({ scale: 5, x: 0, y: 0 }, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 200);
    expect(over.scale).toBeGreaterThan(5);
    expect(over.scale).toBeLessThan(10);
    const under = pinchTransform(IDENTITY, { x: 0, y: 0 }, 100, { x: 0, y: 0 }, 25);
    expect(under.scale).toBeLessThan(1);
    expect(under.scale).toBeGreaterThan(0.25);
  });

  it('ignores a pinch that started with both fingers in one place', () => {
    expect(pinchTransform({ scale: 2, x: 5, y: 5 }, { x: 0, y: 0 }, 0, { x: 0, y: 0 }, 80)).toEqual({ scale: 2, x: 5, y: 5 });
  });
});

describe('settleTransform', () => {
  it('springs back to 1x and the middle after pinching too small', () => {
    expect(settleTransform({ scale: 0.7, x: 40, y: 12 }, view, content)).toEqual(IDENTITY);
  });

  it('comes back to 5x after pinching too far, and inside the edges', () => {
    const s = settleTransform({ scale: 7, x: 5000, y: 0 }, view, content);
    expect(s.scale).toBe(5);
    expect(s.x).toBe(panLimit(5, view, content).x);
  });
});

describe('doubleTapTarget', () => {
  it('zooms to 2.5x at the tapped point from 1x', () => {
    const tap = { x: 80, y: 30 };
    const next = doubleTapTarget(IDENTITY, tap, view, content);
    expect(next.scale).toBe(DOUBLE_TAP_SCALE);
    expect(DOUBLE_TAP_SCALE).toBe(2.5);
    // Content point (80, 30) stays under the finger, within the pan limits.
    expect(next.x).toBeCloseTo(80 - 2.5 * 80, 6);
    expect(next.y).toBe(0); // the zoomed picture (500 tall) is still shorter than the screen
  });

  it('goes back to 1x from any zoom', () => {
    expect(doubleTapTarget({ scale: 3.2, x: 100, y: 0 }, { x: 0, y: 0 }, view, content)).toEqual(IDENTITY);
  });
});

describe('viewerShouldClose', () => {
  it('springs back after a short slow drag', () => {
    expect(viewerShouldClose(60, 0, 800)).toBe(false);
  });

  it('closes when dragged a quarter of the way down', () => {
    expect(viewerShouldClose(220, 0, 800)).toBe(true);
  });

  it('closes on a short downward flick', () => {
    expect(viewerShouldClose(40, 1400, 800)).toBe(true);
  });

  it('stays when flicked back up', () => {
    expect(viewerShouldClose(240, -1400, 800)).toBe(false);
  });

  it('never closes on a screen that has not been measured, or on an upward drag', () => {
    expect(viewerShouldClose(900, 3000, 0)).toBe(false);
    expect(viewerShouldClose(-300, 0, 800)).toBe(false);
  });
});

describe('closeProgress', () => {
  it('runs from 0 to 1 over the close distance and stays there', () => {
    expect(closeProgress(0, 800)).toBe(0);
    expect(closeProgress(-50, 800)).toBe(0);
    expect(closeProgress(200, 800)).toBeCloseTo(0.5, 6);
    expect(closeProgress(2000, 800)).toBe(1);
  });
});
