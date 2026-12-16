import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { skippedLine, startLine, type ChatStart } from '../core/startInstruction';
import { haptic } from './haptics';
import { themed, font } from './theme';

/**
 * The starting instruction a chat was started with (1.4, D148), at the top of the chat: a small note that
 * shows the instruction on a tap. It shows the chat's own copy, as it was when the chat started, and whether
 * it went to the gateway; editing the instruction in Settings never changes it.
 */
export function StartNote({ start }: { start: ChatStart }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  // The newest message went without it (an image or PDF, or a "/" command, on a gateway session): said under the status (D148).
  const line = start.skipped ? `${startLine(start.status)} ${skippedLine(start.skipped)}` : startLine(start.status);
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Starting instruction. ${line}`}
        accessibilityHint={open ? 'Hides the instruction' : 'Shows the instruction'}
        onPress={() => {
          haptic.tap();
          setOpen((o) => !o);
        }}
        style={({ pressed }) => [styles.head, pressed && styles.pressed]}
      >
        <Text style={styles.title}>Starting instruction</Text>
        <Text style={styles.toggle}>{open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      <Text style={styles.line}>{line}</Text>
      {open ? (
        <Text selectable style={styles.text}>
          {start.text}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    wrap: { alignSelf: 'stretch', gap: 2, paddingHorizontal: 12, paddingBottom: 10, marginVertical: 8, borderRadius: 14, backgroundColor: t.chipBg },
    head: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    pressed: { opacity: 0.6 },
    title: { fontFamily: font.semibold, fontSize: 13, color: t.text },
    toggle: { fontFamily: font.semibold, fontSize: 13, color: t.accent },
    line: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.muted },
    text: { marginTop: 6, fontSize: 14, lineHeight: 20, color: t.text },
  }),
);
