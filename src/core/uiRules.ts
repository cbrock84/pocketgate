/**
 * Small rules the screens share, kept here so they can be tested without a
 * renderer: which of several overlapping requests may write its result, how a
 * Chats row reads to a screen reader, and chart sizes that cannot divide by
 * zero or overflow a narrow window.
 */

/**
 * Lets only the newest of several overlapping requests write its result.
 *
 * `begin()` marks a new request as the current one and returns a check that is
 * true only while no later request has begun. A slow "90 days" answer that
 * lands after a fast "7 days" one is dropped instead of drawn under the wrong
 * label; `cancel()` drops whatever is still in flight (the screen closed).
 */
export function latestOnly(): { begin(): () => boolean; cancel(): void } {
  let current = 0;
  return {
    begin() {
      const mine = ++current;
      return () => mine === current;
    },
    cancel() {
      current += 1;
    },
  };
}

/** `value / top` as a 0–1 share. A zero, negative or missing top never yields NaN or Infinity. */
export function shareOf(value: number, top: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(top) || top <= 0 || value <= 0) return 0;
  return Math.min(1, value / top);
}

/** Diameter for `count` gauges side by side in `available` points, never wider than `max` or smaller than `min`. */
export function gaugeSize(available: number, count: number, max = 96, min = 56, gap = 8): number {
  if (count <= 0 || available <= 0) return max;
  return Math.max(min, Math.min(max, Math.floor((available - gap * (count - 1)) / count)));
}

/**
 * What a screen reader says for a Chats row. The running dot and the Draft tag
 * are drawn, not text a reader would find, so they are spelled out here.
 */
export function sessionRowLabel(row: { title: string | null; live: boolean; draft: boolean; when: string; preview: string | null }): string {
  return [row.title || 'Untitled chat', row.live ? 'running' : null, row.draft ? 'has a draft' : null, row.when || null, row.preview || null]
    .filter((part): part is string => !!part)
    .join(', ');
}
