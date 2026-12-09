import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Gateway } from '../core/gateway';
import { updateNotices, type UpdateNotice } from '../core/updates';
import { Button } from './Button';
import { haptic } from './haptics';
import { themed, useTheme, font, radius } from './theme';

/** What the gateway should update, read once per gateway. Empty while loading, on demo, or when current. */
export function useUpdateNotices(gateway: Gateway | null): UpdateNotice[] {
  const [notices, setNotices] = useState<UpdateNotice[]>([]);
  useEffect(() => {
    setNotices([]);
    if (!gateway?.versions) return;
    let live = true;
    gateway.versions().then(
      (v) => live && setNotices(updateNotices(v)),
      () => undefined, // Unreachable is the connection check's job, not this notice's.
    );
    return () => {
      live = false;
    };
  }, [gateway]);
  return notices;
}

/** The full notices, with the update command to copy (Settings). */
export function UpdateNoticeCards({ notices }: { notices: readonly UpdateNotice[] }) {
  const styles = useStyles();
  if (notices.length === 0) return null;
  return (
    <View style={styles.card} accessibilityRole="alert">
      {notices.map((n) => (
        <View key={n.id} style={styles.item}>
          <Text style={styles.text}>{n.text}</Text>
          {n.command ? (
            <>
              <Text selectable style={styles.code}>
                {n.command}
              </Text>
              <Button
                label="Copy command"
                variant="secondary"
                compact
                onPress={() => {
                  void Clipboard.setStringAsync(n.command ?? '');
                  haptic.success();
                }}
              />
            </>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** One line on the Chats list that leads to the details in Settings. */
export function UpdateNoticeLine({ notices, onPress }: { notices: readonly UpdateNotice[]; onPress(): void }) {
  const styles = useStyles();
  const t = useTheme();
  if (notices.length === 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Your gateway needs an update. Opens Settings."
      onPress={onPress}
      style={({ pressed }) => [styles.line, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.dot, { backgroundColor: t.amberOutline }]} />
      <Text style={styles.lineText}>Your gateway needs an update</Text>
      <Text style={styles.lineAction}>Details</Text>
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  card: { backgroundColor: t.surface, borderRadius: radius.card, borderWidth: 1, borderColor: t.amberOutline, padding: 14, gap: 14 },
  item: { gap: 8 },
  text: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.text },
  code: { fontFamily: font.mono, fontSize: 12, lineHeight: 17, color: t.text, backgroundColor: t.raised, borderRadius: 8, padding: 10 },
  line: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  lineText: { flex: 1, fontFamily: font.medium, fontSize: 14, color: t.text },
  lineAction: { fontFamily: font.bold, fontSize: 14, color: t.link },
  }),
);
