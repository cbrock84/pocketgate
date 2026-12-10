import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { notesFor, whatsNewToShow } from '../core/whatsNew';
import { appVersion } from '../platform/whatsNew';
import { Button } from '../ui/Button';
import { font, themed } from '../ui/theme';

/**
 * What's new (1.2). Opened once after an update with `since` set to the last
 * version seen, or from Settings with no `since` to show this version's notes.
 */
export default function WhatsNew() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { since } = useLocalSearchParams<{ since?: string }>();
  const current = appVersion();
  const notes = since
    ? whatsNewToShow({ current, lastSeen: since, hadAppBefore: true })
    : [notesFor(current)].filter((n) => n !== null);

  return (
    <ScrollView contentContainerStyle={[styles.root, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
      <Text accessibilityRole="header" style={styles.title}>
        What’s new
      </Text>
      {notes.length === 0 ? <Text style={styles.item}>Nothing new to show for {current}.</Text> : null}
      {notes.map((n) => (
        <View key={n.version} style={styles.version}>
          <Text style={styles.label}>Version {n.version}</Text>
          {n.items.map((item) => (
            <View key={item} style={styles.row}>
              <View style={styles.dot} />
              <Text style={styles.item}>{item}</Text>
            </View>
          ))}
        </View>
      ))}
      <Button label="Continue" onPress={() => router.back()} />
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    root: { padding: 24, paddingTop: 28, gap: 20, backgroundColor: t.bg },
    title: { fontFamily: font.heavy, fontSize: 28, lineHeight: 34, letterSpacing: -0.6, color: t.text },
    version: { gap: 12 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent, marginTop: 9 },
    item: { flex: 1, fontFamily: font.regular, fontSize: 16, lineHeight: 24, color: t.text },
  }),
);
