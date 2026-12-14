/**
 * Cutting text to a length a person counts: by grapheme (what draws as one
 * character, such as a flag) where the runtime has `Intl.Segmenter`, and by
 * code point otherwise, so an emoji is never split into a lone surrogate.
 * `String.prototype.slice` counts UTF-16 units and can cut through either.
 */

interface Segmenter {
  segment(text: string): Iterable<{ segment: string }>;
}

type SegmenterCtor = new (locale?: string, options?: { granularity: 'grapheme' }) => Segmenter;

let cached: Segmenter | null | undefined;

/** The runtime's grapheme segmenter, or null where there is none (Hermes builds without it). */
function defaultSegmenter(): Segmenter | null {
  if (cached !== undefined) return cached;
  const ctor = (globalThis as { Intl?: { Segmenter?: SegmenterCtor } }).Intl?.Segmenter;
  try {
    cached = ctor ? new ctor(undefined, { granularity: 'grapheme' }) : null;
  } catch {
    cached = null;
  }
  return cached;
}

/** The characters of `text`. Pass `null` as `segmenter` to count code points only. */
export function characters(text: string, segmenter: Segmenter | null = defaultSegmenter()): string[] {
  if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
  return Array.from(text);
}

/** The first `max` characters of `text`, with nothing added. */
export function firstCharacters(text: string, max: number, segmenter?: Segmenter | null): string {
  const chars = characters(text, segmenter);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

/** `text` in at most `max` characters, the last of them `mark` when it had to be cut. */
export function cutText(text: string, max: number, segmenter?: Segmenter | null, mark = '…'): string {
  const chars = characters(text, segmenter);
  return chars.length <= max ? text : `${chars.slice(0, Math.max(0, max - 1)).join('')}${mark}`;
}
