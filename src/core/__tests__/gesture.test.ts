import { describe, expect, it } from 'vitest';

import { menuGuard, projectedTravel, rubberBand, sheetShouldDismiss, springFor, swipeRest } from '../gesture';

describe('rubberBand', () => {
  it('moves less than the finger and never past the limit', () => {
    expect(rubberBand(10, 80)).toBeGreaterThan(0);
    expect(rubberBand(10, 80)).toBeLessThan(10);
    expect(rubberBand(100000, 80)).toBeLessThan(80);
    expect(rubberBand(40, 80)).toBeGreaterThan(rubberBand(20, 80));
  });

  it('is still inside the edge', () => {
    expect(rubberBand(0, 80)).toBe(0);
    expect(rubberBand(-5, 80)).toBe(0);
  });
});

describe('sheetShouldDismiss', () => {
  it('stays open after a short slow drag', () => {
    expect(sheetShouldDismiss(60, 0, 500)).toBe(false);
  });

  it('hides when dragged past the middle', () => {
    expect(sheetShouldDismiss(260, 0, 500)).toBe(true);
  });

  it('hides on a short downward flick', () => {
    expect(sheetShouldDismiss(40, 1500, 500)).toBe(true);
  });

  it('stays open when flicked back up from low down', () => {
    expect(sheetShouldDismiss(300, -1500, 500)).toBe(false);
  });

  it('never hides a sheet that has not been measured', () => {
    expect(sheetShouldDismiss(900, 5000, 0)).toBe(false);
  });
});

describe('swipeRest', () => {
  it('closes after a small drag', () => {
    expect(swipeRest(-30, 0, 168)).toBe(0);
  });

  it('opens past halfway', () => {
    expect(swipeRest(-90, 0, 168)).toBe(-168);
  });

  it('opens on a short flick left and closes on a flick right', () => {
    expect(swipeRest(-20, -1200, 168)).toBe(-168);
    expect(swipeRest(-150, 1200, 168)).toBe(0);
  });
});

describe('springFor', () => {
  it('is critically damped at a ratio of 1', () => {
    const s = springFor(0.3, 1);
    expect(s.damping).toBeCloseTo(2 * Math.sqrt(s.stiffness * s.mass), 6);
  });
});

describe('projectedTravel', () => {
  it('keeps the direction of the release', () => {
    expect(projectedTravel(1000)).toBeGreaterThan(0);
    expect(projectedTravel(-1000)).toBeLessThan(0);
    expect(projectedTravel(0)).toBe(0);
  });
});

describe('menuGuard', () => {
  it('drops the press that ends a long press, and takes presses again once the menu closes', () => {
    const guard = menuGuard();
    let opens = 0;
    const tap = () => guard.press(() => (opens += 1));
    tap();
    expect(opens).toBe(1);
    guard.opened();
    tap();
    expect(opens).toBe(1);
    guard.closed();
    tap();
    expect(opens).toBe(2);
  });

  it('keeps rows apart', () => {
    const a = menuGuard();
    const b = menuGuard();
    let opens = 0;
    a.opened();
    b.press(() => (opens += 1));
    expect(opens).toBe(1);
  });
});
