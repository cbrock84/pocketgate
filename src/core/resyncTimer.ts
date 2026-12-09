/**
 * Ask the gateway what is running every 25 s while the app is in front, so a
 * chat that starts waiting on the person elsewhere shows up without a pull
 * to refresh (D81 item 2). Paused in the background: the OS suspends the app
 * there anyway, and returning to the front resyncs at once.
 */

export const RESYNC_EVERY_MS = 25_000;

export interface IntervalTimers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export function startBackgroundResync(options: {
  resync: () => void;
  isActive: () => boolean;
  timers: IntervalTimers;
  everyMs?: number;
}): () => void {
  const { resync, isActive, timers } = options;
  const handle = timers.setInterval(() => {
    if (isActive()) resync();
  }, options.everyMs ?? RESYNC_EVERY_MS);
  return () => timers.clearInterval(handle);
}
