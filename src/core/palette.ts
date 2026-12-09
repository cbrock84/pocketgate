/**
 * Gate palette (docs/decisions.md D5, contrast fixes D44). Plain data, so the
 * contrast rules in `__tests__/palette.test.ts` run without a renderer.
 */

export const dark = {
  scheme: 'dark' as 'dark' | 'light',
  bg: '#14112A',
  surface: '#1F1B3B',
  surfaceBorder: '#1F1B3B',
  raised: '#2A2550',
  border: '#3A3466',
  /** Outline of inputs and outlined buttons: 3:1 against the surfaces they sit on. */
  controlBorder: '#746DA6',
  divider: '#262145',
  text: '#F3F0FF',
  muted: '#ABA5CC',
  userBubble: '#3A3170',
  userText: '#FFFFFF',
  accent: '#9C8CFF',
  link: '#B9AEFF',
  amber: '#FFB547',
  amberInk: '#241703',
  /** Amber used as text, for example the "Needs you" label. */
  amberText: '#FFB547',
  amberSoft: '#FFE3B3',
  amberBg: '#2B2216',
  amberBorder: '#6B4E1E',
  /** The active connect step's outline. */
  amberOutline: '#FFB547',
  needsCommand: '#FFE3B3',
  success: '#6BE0A0',
  successBg: '#2E5B45',
  error: '#FF9B9B',
  primary: '#F3F0FF',
  primaryText: '#14112A',
  /** Review buttons: amber in dark, ink in light. */
  reviewBg: '#FFB547',
  reviewText: '#241703',
  chipBg: '#2A2550',
  chipBorder: '#2A2550',
  fieldBg: '#1F1B3B',
  codeBg: '#14112A',
  codeBorder: '#3A3466',
  codeText: '#F3F0FF',
  codeMuted: '#ABA5CC',
  /** Added and removed lines in a diff, on the dark code ink of every appearance. */
  codeAdd: '#6BE0A0',
  codeDel: '#FF9B9B',
  codePrompt: '#FFB547',
  scrim: 'rgba(8, 6, 20, 0.62)',
};

export type Theme = typeof dark;

export const light: Theme = {
  scheme: 'light',
  bg: '#F7F6FB',
  surface: '#FFFFFF',
  surfaceBorder: '#ECE9F6',
  raised: '#EEEBFA',
  border: '#DAD5F0',
  controlBorder: '#8580B0',
  divider: '#ECE9F6',
  text: '#17132E',
  muted: '#5E5880',
  userBubble: '#3A3170',
  userText: '#FFFFFF',
  accent: '#5B4BD6',
  link: '#5B4BD6',
  amber: '#FFB547',
  amberInk: '#241703',
  amberText: '#8A5200',
  amberSoft: '#FFE3B3',
  amberBg: '#FFF3DE',
  amberBorder: '#F0C987',
  amberOutline: '#B86E00',
  needsCommand: '#17132E',
  success: '#177245',
  successBg: '#DDF3E7',
  error: '#B3261E',
  primary: '#17132E',
  primaryText: '#FFFFFF',
  reviewBg: '#17132E',
  reviewText: '#FFFFFF',
  chipBg: '#F7F6FB',
  chipBorder: '#DAD5F0',
  fieldBg: '#FFFFFF',
  codeBg: '#17132E',
  codeBorder: '#17132E',
  codeText: '#FFE2B0',
  codeMuted: '#CFC9EA',
  /** Added and removed lines in a diff, on the dark code ink of every appearance. */
  codeAdd: '#6BE0A0',
  codeDel: '#FF9B9B',
  codePrompt: '#FFB547',
  scrim: 'rgba(23, 19, 46, 0.38)',
};

/** WCAG 2.x contrast ratio between two `#RRGGBB` colors. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * True dark (1.2 reading comfort): the dark palette on a black page for OLED
 * screens. Cards sit one step above black so they still read as cards.
 */
export const trueDark: Theme = {
  ...dark,
  bg: '#000000',
  surface: '#121022',
  surfaceBorder: '#1E1A38',
  raised: '#1E1A38',
  divider: '#1A1730',
  fieldBg: '#121022',
  codeBg: '#000000',
  chipBg: '#1E1A38',
  chipBorder: '#1E1A38',
  amberBg: '#1F180C',
};
