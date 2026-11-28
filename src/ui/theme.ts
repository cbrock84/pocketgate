/**
 * Gate design tokens (docs/decisions.md D5; spec in the design thread's gate-design.md).
 *
 * Only the dark palette is designed, so the app is dark-only for now.
 * Amber is reserved for "needs you": approvals, Review, the active connect step.
 */

export const theme = {
  bg: '#14112A',
  surface: '#1F1B3B',
  raised: '#2A2550',
  border: '#3A3466',
  divider: '#262145',
  text: '#F3F0FF',
  muted: '#ABA5CC',
  userBubble: '#3A3170',
  accent: '#9C8CFF',
  link: '#B9AEFF',
  amber: '#FFB547',
  amberInk: '#241703',
  amberSoft: '#FFE3B3',
  amberBg: '#2B2216',
  amberBorder: '#6B4E1E',
  success: '#6BE0A0',
  successBg: '#2E5B45',
  error: '#FF9B9B',
  primary: '#F3F0FF',
  primaryText: '#14112A',
} as const;

export type Theme = typeof theme;

export function useTheme(): Theme {
  return theme;
}

export const font = {
  regular: 'Manrope_400Regular',
  medium: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  heavy: 'Manrope_800ExtraBold',
  mono: 'JetBrainsMono_400Regular',
  monoBold: 'JetBrainsMono_600SemiBold',
} as const;

export const mono = { fontFamily: font.mono } as const;

export const radius = { card: 22, input: 12, button: 18, sheet: 32 } as const;

/** Large title 34/40 800, −0.03em. */
export const largeTitle = { fontFamily: font.heavy, fontSize: 34, lineHeight: 40, letterSpacing: -1 } as const;
