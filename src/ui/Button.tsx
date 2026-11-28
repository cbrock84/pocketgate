import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { font, radius, theme } from './theme';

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

const LOOK: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: theme.primary, fg: theme.primaryText, border: theme.primary },
  secondary: { bg: 'transparent', fg: theme.text, border: theme.border },
  amber: { bg: theme.amber, fg: theme.amberInk, border: theme.amber },
  quiet: { bg: theme.raised, fg: theme.text, border: theme.raised },
};

export function Button({ label, onPress, variant = 'primary', busy, disabled, compact, icon, accessibilityLabel, style }: Props) {
  const look = LOOK[variant];
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : styles.full,
        { backgroundColor: look.bg, borderColor: look.border, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        pressed && styles.pressed,
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={look.fg} /> : icon}
      {busy ? null : <Text style={[styles.label, compact && styles.compactLabel, { color: look.fg }]}>{label}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderWidth: 1, borderRadius: radius.button, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  full: { minHeight: 54, paddingHorizontal: 20 },
  compact: { minHeight: 44, paddingHorizontal: 16 },
  pressed: { transform: [{ scale: 0.98 }] },
  label: { fontFamily: font.bold, fontSize: 17 },
  compactLabel: { fontSize: 15 },
});
