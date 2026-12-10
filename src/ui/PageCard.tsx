import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { sealedDocument, type SealedPage } from '../core/sealedPage';
import { haptic } from './haptics';
import { SealedFrame } from './SealedFrame';
import { font, radius, themed, useTheme } from './theme';

/**
 * A page or chart the agent drew, as a card in the reply. Tapping it opens the
 * page full screen in the sealed view (no network, read-only, D85). While the
 * reply is still streaming the page is incomplete, so it cannot be opened yet.
 */
export function PageCard({ page, drawing, onShowCode }: { page: SealedPage; drawing: boolean; onShowCode(): void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const what = page.kind === 'svg' ? 'Drawing' : 'Page';
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={drawing ? `${what} still drawing` : `Open ${page.named ? page.title : what.toLowerCase()}`}
        accessibilityHint="Opens it full screen, read-only"
        accessibilityState={{ disabled: drawing }}
        disabled={drawing}
        onPress={() => {
          haptic.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.glyph}>
          <Text style={styles.glyphText}>{page.kind === 'svg' ? '◇' : '▤'}</Text>
        </View>
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={2}>
            {page.title}
          </Text>
          <Text style={styles.sub}>{drawing ? 'Drawing…' : `${what} · Tap to open`}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Show code" onPress={onShowCode} style={styles.codeButton}>
        <Text style={styles.codeLink}>Code</Text>
      </Pressable>
      {open ? <PageSheet page={page} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

export function PageSheet({ page, onClose }: { page: SealedPage; onClose(): void }) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const html = useMemo(() => sealedDocument(page, { bg: t.bg, text: t.text }), [page, t.bg, t.text]);
  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.sheet, { paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <View style={styles.barText}>
            <Text accessibilityRole="header" style={styles.barTitle} numberOfLines={1}>
              {page.title}
            </Text>
            <Text style={styles.sub}>Drawn by your agent. Read-only: no scripts, links or network.</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Close page" onPress={onClose} style={styles.close}>
            <Text style={styles.closeText}>Done</Text>
          </Pressable>
        </View>
        <View style={[styles.frame, { paddingBottom: insets.bottom }]}>
          <SealedFrame html={html} title={page.title} />
        </View>
      </View>
    </Modal>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    card: { flexDirection: 'row', alignItems: 'center', backgroundColor: t.surface, borderRadius: radius.card, borderWidth: 1, borderColor: t.border },
    main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, minHeight: 64 },
    glyph: { width: 40, height: 40, borderRadius: radius.input, backgroundColor: t.raised, alignItems: 'center', justifyContent: 'center' },
    glyphText: { fontSize: 20, color: t.accent },
    text: { flex: 1, gap: 2 },
    title: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    sub: { fontSize: 13, color: t.muted },
    codeButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
    codeLink: { fontFamily: font.semibold, fontSize: 14, color: t.link },
    sheet: { flex: 1, backgroundColor: t.bg },
    bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
    barText: { flex: 1, gap: 2 },
    barTitle: { fontFamily: font.semibold, fontSize: 17, color: t.text },
    close: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
    closeText: { fontFamily: font.semibold, fontSize: 16, color: t.link },
    frame: { flex: 1 },
  }),
);
