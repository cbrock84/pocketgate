import type { ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { usePressScale } from './motion';

import { themed, useTheme, font, radius, type Theme } from './theme';
import { useHover } from './useHover';

type Variant = 'primary' | 'secondary' | 'amber' | 'quiet';

interface Props {
  label: string;
  onPress(): void;
  variant?: Variant;
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  icon?: ReactNode;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

const lookFor = (t: Theme): Record<Variant, { bg: string; fg: string; border: string }> => ({
  primary: { bg: t.primary, fg: t.primaryText, border: t.primary },
  secondary: { bg: 'transparent', fg: t.text, border: t.controlBorder },
  amber: { bg: t.amber, fg: t.amberInk, border: t.amber },
  quiet: { bg: t.raised, fg: t.text, border: t.raised },
});

export function Button({ label, onPress, variant = 'primary', busy, disabled, compact, icon, accessibilityLabel, style }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const look = lookFor(t)[variant];
  const off = disabled || busy;
  const [hovered, hover] = useHover();
  const press = usePressScale();
  return (
    <Animated.View style={[{ transform: [{ scale: press.scale }] }, style]}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      {...hover}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : styles.full,
        { backgroundColor: look.bg, borderColor: look.border, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        hovered && !off && !pressed && { opacity: 0.9 },
      ]}
    >
      {busy ? <ActivityIndicator color={look.fg} /> : icon}
      {busy ? null : <Text maxFontSizeMultiplier={1.8} style={[styles.label, compact && styles.compactLabel, { color: look.fg }]}>{label}</Text>}
    </Pressable>
    </Animated.View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  base: { borderWidth: 1, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  full: { minHeight: 54, paddingHorizontal: 20 },
  compact: { minHeight: 44, paddingHorizontal: 16 },
  label: { fontFamily: font.bold, fontSize: 17 },
  compactLabel: { fontSize: 15 },
  }),
);
