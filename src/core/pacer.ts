/**
 * Even-paced streaming: how much of a streaming reply to show on each frame.
 *
 * Gateways send text in bursts (a provider flushes 40 characters, then
 * nothing for 300 ms). Showing each burst as it lands makes a reply jump. The
 * pacer reveals the text at a steady rate that speeds up with the backlog, so
 * it never falls more than about half a second behind the gateway, and it
 * finishes quickly once the reply is complete.
 */

/** Slowest reveal, characters per second: a calm reading pace. */
const MIN_RATE = 45;
/** How far behind the gateway the reveal may fall, in seconds, while streaming. */
const LAG_S = 0.5;
/** Once the reply is complete, the backlog's time constant, in seconds. */
const FINISH_S = 0.25;
/** Once the reply is complete, a floor rate so the reveal lands in finite time (about a third of a second). */
const FINISH_RATE = 2000;

/**
 * How many characters to show after `dtMs` milliseconds, given how many are
 * shown now and how many have arrived. Never goes backwards, never past the
 * arrived text, and lands on the whole text when the reply is complete.
 */
export function nextReveal(shown: number, arrived: number, dtMs: number, streaming: boolean): number {
  if (arrived <= shown) return arrived;
  const backlog = arrived - shown;
  const dt = Math.max(0, Math.min(dtMs, 100)) / 1000;
  // Proportional to the backlog plus a floor: catches up smoothly, and always lands.
  const rate = streaming ? MIN_RATE + backlog / LAG_S : FINISH_RATE + backlog / FINISH_S;
  const step = Math.max(1, Math.round(rate * dt));
  return Math.min(arrived, shown + step);
}

/**
 * Where to cut `text` so a reveal at `count` never splits a surrogate pair
 * (an emoji would show as a broken glyph for one frame).
 */
export function safeCut(text: string, count: number): number {
  if (count <= 0) return 0;
  if (count >= text.length) return text.length;
  const code = text.charCodeAt(count - 1);
  return code >= 0xd800 && code <= 0xdbff ? count - 1 : count;
}

/** Redraw at most this often: the Markdown under a reply re-renders on every step. */
export const FRAME_MS = 32;

/**
 * The reveal's frame clock. It outlives each burst of text: a view restarts its
 * animation loop on every delta, and a clock reset per delta would never reach a
 * frame while deltas land faster than one, so the reply would freeze, then jump.
 */
export class RevealClock {
  private last = 0;

  /** The reveal at `now`, or null when no frame is due yet. */
  step(now: number, shown: number, arrived: number, streaming: boolean): number | null {
    if (this.last === 0) this.last = now;
    if (now - this.last < FRAME_MS) return null;
    const next = nextReveal(shown, arrived, now - this.last, streaming);
    this.last = now;
    return next;
  }

  /** Pacing stopped (caught up): the next burst starts a fresh frame. */
  reset(): void {
    this.last = 0;
  }
}
