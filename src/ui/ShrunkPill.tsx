import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PILL, type ShrinkKind } from '../core/cardShrink';
import { haptic } from './haptics';
import { themed, font } from './theme';

/**
 * A shrunk approval or question card (D146). It names what waits and brings the card back, and that is all it
 * does: there is no Allow, Deny or answer here. Allow still needs the full card, its hold and the device check.
 */
export function ShrunkPill({ kind, onRestore, align = 'center' }: { kind: ShrinkKind; onRestore(): void; align?: 'center' | 'flex-start' }) {
  const styles = useStyles();
  const pill = PILL[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={pill.a11yLabel}
      accessibilityHint={pill.a11yHint}
      onPress={() => {
        haptic.tap();
        onRestore();
      }}
      style={({ pressed }) => [styles.pill, { alignSelf: align }, pressed && styles.pressed]}
    >
      <View style={styles.dot} />
      <Text numberOfLines={1} style={styles.label}>
        {pill.label}
      </Text>
      <Text style={styles.show}>Show</Text>
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    pill: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: t.amberBorder,
      backgroundColor: t.amberBg,
    },
    pressed: { opacity: 0.85 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amber },
    label: { fontFamily: font.semibold, fontSize: 15, lineHeight: 20, color: t.text },
    show: { fontFamily: font.bold, fontSize: 14, lineHeight: 20, color: t.amberText },
  }),
);
