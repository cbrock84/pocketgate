/**
 * Gate design tokens (docs/decisions.md D5; spec in gate-design.md).
 *
 * Follows the system appearance. Amber is reserved for "needs you":
 * approvals, Review, the active connect step. Command and tool-output blocks
 * stay dark ink in both modes.
 */

import { useMemo } from 'react';
import { useColorScheme } from 'react-native';

import { dark, light, trueDark, type Theme } from '../core/palette';
import { readingMetrics, type ReadingMetrics } from '../core/readingComfort';
import { useReading } from '../platform/readingComfort';

export type { Theme };

export const themes = { dark, light } as const;

export function useTheme(): Theme {
  const reading = useReading();
  if (useColorScheme() === 'light') return light;
  return reading.trueDark ? trueDark : dark;
}

/** Reply text size and spacing from Settings > Reading. */
export function useReadingMetrics(): ReadingMetrics {
  const reading = useReading();
  return useMemo(() => readingMetrics(reading), [reading]);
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
