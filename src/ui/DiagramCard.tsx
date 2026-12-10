import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { diagramTitle } from '../core/diagramInfo';
import type { SealedPage } from '../core/sealedPage';
import { haptic } from './haptics';
import { diagramRenderer } from './lazyRenderers';
import { PageSheet } from './PageCard';
import { font, radius, themed, useTheme } from './theme';

/**
 * A ```mermaid block as a card (1.2). The diagram is laid out only when the
 * card is tapped, so a long chat never stalls on drawing, and it opens in the
 * sealed view (D85). One Pocketgate can't draw says so and shows its code.
 */
export function DiagramCard({ source, drawing, onShowCode }: { source: string; drawing: boolean; onShowCode(): void }) {
  const styles = useStyles();
  const t = useTheme();
  const [page, setPage] = useState<SealedPage | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const title = diagramTitle(source);

  const open = () => {
    haptic.tap();
    setState('busy');
    // Let the "Drawing…" line paint before layout takes the thread.
    setTimeout(() => {
      const got = diagramRenderer().diagramPage(source, { bg: t.bg, text: t.text, accent: t.accent });
      if (got) {
        setPage(got);
        setState('idle');
      } else setState('failed');
    }, 16);
  };

  const sub = drawing ? 'Still writing…' : state === 'busy' ? 'Drawing…' : state === 'failed' ? 'Too big or not a kind Pocketgate draws. Tap Code.' : 'Diagram · Tap to open';
  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={drawing ? `${title} still being written` : `Open ${title}`}
        accessibilityHint="Draws it full screen, read-only"
        accessibilityState={{ disabled: drawing || state !== 'idle', busy: state === 'busy' }}
        disabled={drawing || state !== 'idle'}
        onPress={open}
        style={({ pressed }) => [styles.main, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.glyph}>
          <Text style={styles.glyphText}>◇</Text>
        </View>
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.sub}>{sub}</Text>
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Show code" onPress={onShowCode} style={styles.codeButton}>
        <Text style={styles.codeLink}>Code</Text>
      </Pressable>
      {page ? <PageSheet page={page} onClose={() => setPage(null)} /> : null}
    </View>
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
  }),
);
