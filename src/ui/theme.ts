/**
 * Gate design tokens (docs/decisions.md D5; spec in gate-design.md).
 *
 * Follows the system appearance. Amber is reserved for "needs you":
 * approvals, Review, the active connect step. Command and tool-output blocks
 * stay dark ink in both modes.
 */

import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

const dark = {
  scheme: 'dark' as 'dark' | 'light',
  bg: '#14112A',
  surface: '#1F1B3B',
  surfaceBorder: '#1F1B3B',
  raised: '#2A2550',
  border: '#3A3466',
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
  codePrompt: '#FFB547',
  scrim: 'rgba(8, 6, 20, 0.62)',
  glyphOuter: '#FFB547',
  glyphInner: '#6E62B8',
};

export type Theme = typeof dark;

const light: Theme = {
  scheme: 'light',
  bg: '#F7F6FB',
  surface: '#FFFFFF',
  surfaceBorder: '#ECE9F6',
  raised: '#EEEBFA',
  border: '#DAD5F0',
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
  amberOutline: '#F0A12E',
  needsCommand: '#17132E',
  success: '#1E8A55',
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
  codePrompt: '#FFB547',
  scrim: 'rgba(23, 19, 46, 0.38)',
  glyphOuter: '#F0A12E',
  glyphInner: '#5B4BD6',
};

export const themes = { dark, light } as const;

export function useTheme(): Theme {
  return useColorScheme() === 'light' ? light : dark;
}

/** Styles that depend on the palette, rebuilt only when the appearance changes. */
export function themed<T>(factory: (t: Theme) => T): () => T {
  const cache = new Map<Theme, T>();
  return function useThemedStyles() {
    const t = useTheme();
    return useMemo(() => {
      let styles = cache.get(t);
      if (!styles) {
        styles = factory(t);
        cache.set(t, styles);
      }
      return styles;
    }, [t]);
  };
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
