import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { diffTotals, type DiffFile } from '../core/diffs';
import { haptic } from './haptics';
import { font, mono, radius, themed, useReadingMetrics, useTheme } from './theme';

/** A change the agent shows or made, file by file. Read-only: Pocketgate never applies it. */
export function DiffCard({ files, source, omitted = 0 }: { files: DiffFile[]; source: string; omitted?: number }) {
  const styles = useStyles();
  const totals = diffTotals(files);
  const [open, setOpen] = useState<Set<number>>(() => new Set(files.length === 1 ? [0] : []));
  const [copied, setCopied] = useState(false);
  const toggle = (i: number) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  return (
    <View style={styles.card} accessibilityLabel={`Changes to ${totals.files + omitted} ${totals.files + omitted === 1 ? 'file' : 'files'}${omitted ? `, ${totals.files} shown` : ''}, ${totals.added} lines added, ${totals.removed} removed${omitted ? ' in the files shown' : ''}`}>
      {files.map((f, i) => (
        <View key={`${f.path}-${i}`} style={i > 0 && styles.divider}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open.has(i) }}
            accessibilityLabel={`${f.path}, ${STATUS[f.status]}, ${f.added} added, ${f.removed} removed`}
            onPress={() => {
              haptic.tap();
              toggle(i);
            }}
            style={({ pressed }) => [styles.head, pressed && { opacity: 0.7 }]}
          >
            <Text style={styles.chevron}>{open.has(i) ? '▾' : '▸'}</Text>
            <Text style={[styles.path, mono]} numberOfLines={1} ellipsizeMode="head">
              {f.status === 'renamed' && f.from ? `${f.from} → ${f.path}` : f.path}
            </Text>
            {f.status !== 'modified' ? <Text style={styles.status}>{STATUS[f.status]}</Text> : null}
            <Text style={styles.add}>+{f.added}</Text>
            <Text style={styles.del}>−{f.removed}</Text>
          </Pressable>
          {open.has(i) ? <FileLines file={f} /> : null}
        </View>
      ))}
      <View style={styles.foot}>
        <Text style={styles.total}>
          {omitted ? `${totals.files} of ${totals.files + omitted} files shown` : `${totals.files} ${totals.files === 1 ? 'file' : 'files'}`} · <Text style={styles.add}>+{totals.added}</Text> <Text style={styles.del}>−{totals.removed}</Text>
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy diff'}
          onPress={() =>
            void Clipboard.setStringAsync(source).then(() => {
              haptic.tap();
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            })
          }
          style={styles.copy}
        >
          <Text style={styles.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const STATUS = { modified: 'changed', added: 'new', deleted: 'deleted', renamed: 'renamed' } as const;

function FileLines({ file }: { file: DiffFile }) {
  const styles = useStyles();
  const t = useTheme();
  const m = useReadingMetrics();
  const text = { fontSize: m.code, lineHeight: m.codeLineHeight };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.lines}>
      <Text selectable={Platform.OS !== 'android'} style={[mono, text, { color: t.codeText }]}>
        {file.lines.map((l, i) => (
          <Text
            key={i}
            style={l.kind === 'add' ? styles.lineAdd : l.kind === 'del' ? styles.lineDel : l.kind === 'hunk' ? styles.lineHunk : undefined}
          >
            {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : l.kind === 'hunk' ? '' : '  '}
            {l.text}
            {i < file.lines.length - 1 ? '\n' : ''}
          </Text>
        ))}
      </Text>
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    card: { backgroundColor: t.codeBg, borderRadius: radius.input, borderWidth: 1, borderColor: t.codeBorder, overflow: 'hidden' },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.codeBorder },
    head: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12 },
    chevron: { color: t.codeMuted, fontSize: 13, width: 12 },
    path: { flex: 1, color: t.codeText, fontSize: 13 },
    status: { color: t.codeMuted, fontSize: 12, fontFamily: font.semibold },
    add: { color: t.codeAdd, fontFamily: font.semibold, fontSize: 13 },
    del: { color: t.codeDel, fontFamily: font.semibold, fontSize: 13 },
    lines: { paddingHorizontal: 12, paddingBottom: 10, flexGrow: 0 },
    lineAdd: { color: t.codeAdd },
    lineDel: { color: t.codeDel },
    lineHunk: { color: t.codeMuted },
    foot: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.codeBorder, paddingLeft: 12 },
    total: { flex: 1, color: t.codeMuted, fontSize: 13 },
    copy: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
    copyText: { fontFamily: font.semibold, fontSize: 13, color: t.codeMuted },
  }),
);
