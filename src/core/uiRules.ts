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

/**
 * One action at a time, decided at the tap rather than at the next render: a second tap that lands before
 * React shows the first one as busy is refused (Agents, D150). `run` resolves with undefined when refused.
 */
export function oneAtATime(): { run<T>(action: () => Promise<T>): Promise<T | undefined>; readonly busy: boolean } {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async run<T>(action: () => Promise<T>): Promise<T | undefined> {
      if (busy) return undefined;
      busy = true;
      try {
        return await action();
      } finally {
        busy = false;
      }
    },
  };
}

/** A polled value: still loading, loaded (possibly stale after a failed refresh), or failed with nothing to show. */
export type Polled<T> = { status: 'loading' } | { status: 'ok'; value: T; staleError?: string } | { status: 'error'; message: string };

/**
 * State after a poll fails (D54). A loaded value stays on screen so a blip does
 * not blank it, but is marked stale so the screen can say the figures are old.
 */
export function pollFailed<T>(s: Polled<T>, message: string): Polled<T> {
  return s.status === 'ok' ? { status: 'ok', value: s.value, staleError: message } : { status: 'error', message };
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
export function sessionRowLabel(row: {
  title: string | null;
  status: 'needs' | 'working' | null;
  draft: boolean;
  when: string;
  preview: string | null;
  /** Moved since the person last had it on screen (1.3, D109). */
  unread?: boolean;
  /** Where it came from and its step count, when the list carries them (`rowFacts`, D117). */
  facts?: readonly string[];
}): string {
  const status = row.status === 'needs' ? 'needs you' : row.status === 'working' ? 'working' : null;
  return [
    row.title || 'Untitled chat',
    row.unread ? 'unread' : null,
    status,
    row.draft ? 'has a draft' : null,
    row.when || null,
    ...(row.facts ?? []),
    row.preview || null,
  ]
    .filter((part): part is string => !!part)
    .join(', ');
}

/** Longest name the rename prompt accepts; longer input is cut, not refused. */
export const MAX_NAME_LENGTH = 120;

/**
 * What a rename prompt's input means: the new name to save, or `null` when
 * there is nothing to do (empty, only spaces, or the same as now). Inner runs
 * of whitespace, including pasted newlines, collapse to one space.
 */
export function renameValue(input: string | undefined, current: string | null | undefined): string | null {
  const name = (input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  if (!name || name === (current ?? '').trim()) return null;
  return name;
}
