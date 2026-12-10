/**
 * Reading comfort (1.2): reply text size, line spacing, and a true-black dark
 * mode for OLED screens. Plain data so the arithmetic is tested without a
 * renderer. These multiply on top of the phone's own text size setting.
 */

export type TextSizeChoice = 'small' | 'default' | 'large' | 'largest';
export type SpacingChoice = 'compact' | 'default' | 'relaxed';

export interface ReadingComfort {
  size: TextSizeChoice;
  spacing: SpacingChoice;
  /** Black page behind dark mode. Has no effect in light mode. */
  trueDark: boolean;
}

export const DEFAULT_READING: ReadingComfort = { size: 'default', spacing: 'default', trueDark: false };

export const SIZE_CHOICES: { id: TextSizeChoice; label: string }[] = [
  { id: 'small', label: 'Small' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
  { id: 'largest', label: 'Largest' },
];

export const SPACING_CHOICES: { id: SpacingChoice; label: string }[] = [
  { id: 'compact', label: 'Compact' },
  { id: 'default', label: 'Default' },
  { id: 'relaxed', label: 'Relaxed' },
];

const BODY: Record<TextSizeChoice, number> = { small: 14, default: 16, large: 18, largest: 21 };
const RATIO: Record<SpacingChoice, number> = { compact: 1.35, default: 1.5, relaxed: 1.7 };

export function parseReading(raw: string | null | undefined): ReadingComfort {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') v = parsed as Record<string, unknown>;
  } catch {
    // Unreadable storage: defaults.
  }
  return {
    size: SIZE_CHOICES.some((c) => c.id === v.size) ? (v.size as TextSizeChoice) : DEFAULT_READING.size,
    spacing: SPACING_CHOICES.some((c) => c.id === v.spacing) ? (v.spacing as SpacingChoice) : DEFAULT_READING.spacing,
    trueDark: v.trueDark === true,
  };
}

export interface ReadingMetrics {
  body: number;
  lineHeight: number;
  heading: number;
  headingLineHeight: number;
  code: number;
  codeLineHeight: number;
}

export function readingMetrics(r: ReadingComfort): ReadingMetrics {
  const body = BODY[r.size];
  const ratio = RATIO[r.spacing];
  const heading = Math.round(body * 1.19);
  const code = Math.round(body * 0.81);
  return {
    body,
    lineHeight: Math.round(body * ratio),
    heading,
    headingLineHeight: Math.round(heading * Math.max(1.3, ratio - 0.1)),
    code,
    codeLineHeight: Math.round(code * Math.max(1.4, ratio)),
  };
}
