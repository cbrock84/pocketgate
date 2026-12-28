/**
 * The arithmetic behind drags that follow a finger and then settle (D29).
 * Pure numbers, so the thresholds can be tested without a device.
 */

/** Resistance past an edge: travel grows ever more slowly and never exceeds `dimension`. */
export function rubberBand(over: number, dimension: number, c = 0.55): number {
  if (over <= 0 || dimension <= 0) return 0;
  return (over * dimension * c) / (dimension + c * over);
}

/** How much farther a release at `velocity` (points per second) would coast. */
export function projectedTravel(velocity: number): number {
  const rate = 0.998;
  return (velocity / 1000) * (rate / (1 - rate)) * 0.12;
}

/** A downward release faster than this (points per second) is a flick, whatever the distance. */
export const FLICK_VELOCITY = 900;

/** A sheet dragged down by `offset` and let go: hide it on a flick down, or when it would land past its middle. */
export function sheetShouldDismiss(offset: number, velocity: number, height: number): boolean {
  if (height <= 0) return false;
  if (velocity >= FLICK_VELOCITY && offset > 12) return true;
  return offset + projectedTravel(velocity) > height / 2;
}

/** A row dragged left to `x` (0 closed, -openWidth open) and let go: where it rests. */
export function swipeRest(x: number, velocity: number, openWidth: number): number {
  return x + projectedTravel(velocity) < -openWidth / 2 ? -openWidth : 0;
}

/** A spring in the two numbers a designer thinks in: how long it takes and how much it bounces. */
export function springFor(response: number, dampingRatio: number): { stiffness: number; damping: number; mass: number } {
  return {
    stiffness: Math.pow((2 * Math.PI) / response, 2),
    damping: (4 * Math.PI * dampingRatio) / response,
    mass: 1,
  };
}

/**
 * Android's long-press menu opens while the finger is still down, and the row under it still gets the
 * press when the finger lifts. Without this, that press opens the row and takes the menu away with it.
 */
export function menuGuard() {
  let open = false;
  return {
    opened: () => void (open = true),
    closed: () => void (open = false),
    /** Run a row's press, unless its menu is open. */
    press: (run: () => void) => {
      if (!open) run();
    },
  };
}
