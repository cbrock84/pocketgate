import * as Clipboard from 'expo-clipboard';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { linkPrompt, plainText, reviewLink, type LinkReview } from '../core/linkReview';
import { isSafeLink, parseMarkdown, tableToTsv, type Align, type Block, type Inline } from '../core/markdown';
import { fitTableColumns } from '../core/layout';
import { looksLikeDiff, parseDiffShown } from '../core/diffs';
import { pageFromCode } from '../core/sealedPage';
import { isDiagramLang } from '../core/diagramInfo';
import { isMathLang } from '../core/markdown';
import { pathInReply } from '../core/chatFiles';
import { openLink } from '../platform/openLink';
import { DiagramCard } from './DiagramCard';
import { DiffCard } from './DiffCard';
import { MathView } from './MathView';
import { useFileLinks } from './fileLinks';
import { haptic } from './haptics';
import { PageCard } from './PageCard';
import { font, radius, themed, useReadingMetrics, useTheme } from './theme';

interface Props {
  text: string;
  /** Drawn after the last block while the reply is still streaming. */
  trailing?: ReactNode;
}

/** An agent reply as Markdown. Code blocks stay dark ink in both appearances (D5). */
export const Markdown = memo(function Markdown({ text, trailing }: Props) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const styles = useStyles();
  const m = useReadingMetrics();
  return (
    <View style={styles.root}>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} last={i === blocks.length - 1} trailing={trailing} />
      ))}
      {blocks.length === 0 && trailing ? <Text style={[styles.body, { fontSize: m.body, lineHeight: m.lineHeight }]}>{trailing}</Text> : null}
    </View>
  );
});

function useSized() {
  const styles = useStyles();
  const m = useReadingMetrics();
  return useMemo(
    () => ({
      body: [styles.body, { fontSize: m.body, lineHeight: m.lineHeight }],
      h1: { fontSize: m.heading, lineHeight: m.headingLineHeight },
      h3: { fontSize: m.body },
      code: [styles.codeText, { fontSize: m.code, lineHeight: m.codeLineHeight }],
      box: Math.max(16, Math.round(m.body * 1.05)),
      boxTop: Math.max(0, Math.round((m.lineHeight - Math.max(16, Math.round(m.body * 1.05))) / 2)),
    }),
    [styles, m],
  );
}

function BlockView({ block, last, trailing }: { block: Block; last: boolean; trailing?: ReactNode }) {
  const styles = useStyles();
  const sized = useSized();
  const tail = last ? trailing : null;
  switch (block.type) {
    case 'paragraph':
      return (
        <Text selectable style={sized.body}>
          <Inlines nodes={block.inline} />
          {tail}
        </Text>
      );
    case 'heading':
      return (
        <Text selectable accessibilityRole="header" style={[sized.body, block.level <= 2 ? styles.h1 : styles.h3, block.level <= 2 ? sized.h1 : sized.h3]}>
          <Inlines nodes={block.inline} />
          {tail}
        </Text>
      );
    case 'code':
      return <CodeOrPage lang={block.lang} text={block.text} tail={tail} />;
    case 'math':
      return (
        <MathView
          tex={block.tex}
          fallback={
            <Text selectable style={sized.body}>
              {block.raw}
              {tail}
            </Text>
          }
        />
      );
    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map((item, i) => (
            <View
              key={i}
              style={styles.item}
              accessible={block.checks?.[i] != null ? true : undefined}
              accessibilityRole={block.checks?.[i] != null ? 'checkbox' : undefined}
              accessibilityState={block.checks?.[i] != null ? { checked: block.checks[i]!, disabled: true } : undefined}
            >
              {block.checks?.[i] != null ? (
                <CheckBox checked={block.checks[i]!} size={sized.box} top={sized.boxTop} />
              ) : (
                <Text style={[sized.body, styles.marker]}>{block.ordered ? `${block.start + i}.` : '•'}</Text>
              )}
              <Text selectable style={[sized.body, styles.itemText, block.checks?.[i] === true && styles.done]}>
                <Inlines nodes={item} />
                {i === block.items.length - 1 ? tail : null}
              </Text>
            </View>
          ))}
        </View>
      );
    case 'quote':
      return (
        <View style={styles.quote}>
          {block.blocks.map((b, i) => (
            <BlockView key={i} block={b} last={last && i === block.blocks.length - 1} trailing={trailing} />
          ))}
        </View>
      );
    case 'rule':
      return <View style={styles.rule} />;
    case 'table':
      return <TableView table={block} />;
  }
}

/** A read-only checkbox: the agent's checklist, not a control the person can change. */
function CheckBox({ checked, size, top }: { checked: boolean; size: number; top: number }) {
  const styles = useStyles();
  return (
    <View style={[styles.box, { width: size, height: size, marginTop: top }, checked && styles.boxOn]}>
      {checked ? <Text style={[styles.boxTick, { fontSize: size - 4, lineHeight: size - 2 }]}>✓</Text> : null}
    </View>
  );
}

type Table = Extract<Block, { type: 'table' }>;

/** Column width from its longest cell, so rows line up without a layout pass. */
function columnWidths(table: Table, charWidth: number): number[] {
  const len = (nodes: Inline[]): number => nodes.reduce<number>((n, node) => n + ('text' in node ? node.text.length : len(node.children)), 0);
  return table.header.map((h, c) => {
    // Headings are bold, so they run about a tenth wider than body text.
    const longest = Math.max(len(h) * 1.1, ...table.rows.map((r) => len(r[c] ?? [])));
    // 24 of padding plus 8 of slack: short words of wide letters ("Name") run past the average glyph.
    return Math.min(260, Math.max(56, Math.ceil(longest * charWidth) + 32));
  });
}

/** Each column's longest single word, as a width: fitting never goes below it, so no word breaks. */
function wordFloors(table: Table, charWidth: number): number[] {
  const text = (nodes: Inline[]): string => nodes.map((node) => ('text' in node ? node.text : text(node.children))).join('');
  const longestWord = (nodes: Inline[]) => Math.max(0, ...text(nodes).split(/\s+/).map((w) => w.length));
  return table.header.map((h, c) => {
    // Bold headings run a tenth wider; the same slack as columnWidths, since a word split in two is the thing to avoid.
    const word = Math.max(longestWord(h) * 1.1, ...table.rows.map((r) => longestWord(r[c] ?? [])));
    return Math.ceil(word * charWidth) + 32;
  });
}

const ALIGN: Record<Exclude<Align, null>, 'left' | 'center' | 'right'> = { left: 'left', center: 'center', right: 'right' };

/**
 * A real grid that scrolls sideways (1.2). Cells are not selectable: on
 * Android selectable text inside a horizontal ScrollView froze the transcript
 * (see CodeBlock), and Copy table gives a cleaner copy anyway.
 */
function TableView({ table }: { table: Table }) {
  const styles = useStyles();
  const m = useReadingMetrics();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const cellText = { fontSize: Math.round(m.body * 0.9), lineHeight: Math.round(m.body * 0.9 * 1.4) };
  const [available, setAvailable] = useState(0);
  const widths = useMemo(
    () => fitTableColumns(columnWidths(table, cellText.fontSize * 0.56), available, wordFloors(table, cellText.fontSize * 0.56)),
    [table, cellText.fontSize, available],
  );
  const row = (cells: Inline[][], header: boolean, key: number) => (
    <View key={key} style={[styles.tableRow, header && styles.tableHead, !header && key % 2 === 0 && styles.tableStripe]}>
      {cells.map((cell, c) => (
        <View key={c} style={[styles.tableCell, { width: widths[c] }]}>
          <Text style={[styles.tableText, cellText, header && styles.strong, { textAlign: ALIGN[table.align[c] ?? 'left'] ?? 'left' }]}>
            <Inlines nodes={cell} />
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <View style={styles.table} onLayout={(e) => setAvailable(Math.floor(e.nativeEvent.layout.width) - 2)}>
      <ScrollView horizontal showsHorizontalScrollIndicator style={styles.codeScroll}>
        <View>
          {row(table.header, true, -1)}
          {table.rows.map((r, i) => row(r, false, i))}
        </View>
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Copied' : 'Copy table'}
        accessibilityHint="Copies the table as tab-separated text for a spreadsheet"
        hitSlop={10}
        onPress={() =>
          void Clipboard.setStringAsync(tableToTsv(table)).then(() => {
            haptic.tap();
            setCopied(true);
          })
        }
        style={({ pressed }) => [styles.tableCopy, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.tableCopyText}>{copied ? 'Copied' : 'Copy table'}</Text>
      </Pressable>
    </View>
  );
}

/** A code block with its own Copy: the thing people most often take out of a reply. */
/** An html or svg block is a page the agent drew: a card that opens it sealed. "Code" shows the source. */
function CodeOrPage({ lang, text, tail }: { lang: string; text: string; tail: ReactNode }) {
  const t = useTheme();
  const page = useMemo(() => pageFromCode(lang, text), [lang, text]);
  const diagram = !page && isDiagramLang(lang);
  const shown = useMemo(() => (!page && !tail && isDiffBlock(lang, text) ? parseDiffShown(text) : { files: [], omitted: 0 }), [page, tail, lang, text]);
  const diff = shown.files;
  const [code, setCode] = useState(false);
  if (!tail && isMathLang(lang)) return <MathView tex={text} fallback={<CodeBlock text={text} tail={tail} />} />;
  if (diff.length > 0) return <DiffCard files={diff} omitted={shown.omitted} source={text} />;
  if (!page && !diagram) return <CodeBlock text={text} tail={tail} />;
  if (code) {
    return (
      <View>
        <CodeBlock text={text} tail={tail} />
        <Pressable accessibilityRole="button" accessibilityLabel={diagram ? 'Show diagram' : 'Show page'} onPress={() => setCode(false)} style={pageBack}>
          <Text style={{ fontFamily: font.semibold, fontSize: 14, color: t.link }}>{diagram ? 'Show diagram' : 'Show page'}</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <>
      {page ? (
        <PageCard page={page} drawing={!!tail} onShowCode={() => setCode(true)} />
      ) : (
        <DiagramCard source={text} drawing={!!tail} onShowCode={() => setCode(true)} />
      )}
      {tail}
    </>
  );
}

/** ```diff and ```patch blocks, and an unlabeled block that is clearly a unified diff. */
function isDiffBlock(lang: string, text: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === 'diff' || l === 'patch' || (l === '' && looksLikeDiff(text));
}

const pageBack = { minHeight: 44, justifyContent: 'center' as const, alignSelf: 'flex-start' as const };

function CodeBlock({ text, tail }: { text: string; tail: ReactNode }) {
  const styles = useStyles();
  const sized = useSized();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <View style={styles.codeBlock}>
      {/* Android: a selectable Text inside a horizontal ScrollView measured far too tall and froze the transcript (cloud emulator, vc21). Copy covers selection there. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.codeScroll}>
        <Text selectable={Platform.OS !== 'android'} style={sized.code}>
          {text}
          {tail}
        </Text>
      </ScrollView>
      {tail ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy code'}
          hitSlop={10}
          onPress={() =>
            void Clipboard.setStringAsync(text).then(() => {
              haptic.tap();
              setCopied(true);
            })
          }
          style={({ pressed }) => [styles.codeCopy, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.codeCopyText}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      )}
    </View>
  );
}

/**
 * A reply's link never opens on the tap: the person sees where it really goes
 * first (D46). The web build has the browser's own address bar and status line.
 */
function confirmLink(review: LinkReview, scheme: 'light' | 'dark') {
  const open = () => void openLink(review.href, scheme).catch(() => undefined);
  if (Platform.OS === 'web') return open();
  const { title, message } = linkPrompt(review);
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: review.kind === 'mail' ? 'Write' : 'Open', onPress: open },
  ]);
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((node, i) => (
        <InlineView key={i} node={node} />
      ))}
    </>
  );
}

/** Inline code is the one inline node sized by Reading settings; it alone reads them. */
function InlineCode({ text }: { text: string }) {
  const styles = useStyles();
  const m = useReadingMetrics();
  const links = useFileLinks();
  const rel = links ? pathInReply(text, links.folder) : null;
  if (links && rel !== null) {
    return (
      <Text
        accessibilityRole="link"
        accessibilityHint="Opens this file from the chat's folder"
        onPress={() => {
          haptic.tap();
          links.open(rel);
        }}
        style={[styles.inlineCode, styles.fileLink, { fontSize: Math.round(m.body * 0.875) }]}
      >
        {text}
      </Text>
    );
  }
  return <Text style={[styles.inlineCode, { fontSize: Math.round(m.body * 0.875) }]}>{text}</Text>;
}

function InlineView({ node }: { node: Inline }) {
  const styles = useStyles();
  const t = useTheme();
  switch (node.type) {
    case 'text':
      return <>{node.text}</>;
    case 'strong':
      return (
        <Text style={styles.strong}>
          <Inlines nodes={node.children} />
        </Text>
      );
    case 'em':
      return (
        <Text style={styles.em}>
          <Inlines nodes={node.children} />
        </Text>
      );
    case 'strike':
      return (
        <Text style={styles.strike}>
          <Inlines nodes={node.children} />
        </Text>
      );
    case 'code':
      return <InlineCode text={node.text} />;
    case 'link': {
      // A link that cannot be reviewed stays plain text (D46).
      const review = isSafeLink(node.href) ? reviewLink(node.href, plainText(node.children)) : null;
      return (
        <Text
          accessibilityRole={review ? 'link' : undefined}
          accessibilityHint={review ? `Asks before opening ${review.target}` : undefined}
          style={review ? { color: t.link, textDecorationLine: 'underline' } : undefined}
          onPress={review ? () => confirmLink(review, t.scheme) : undefined}
        >
          <Inlines nodes={node.children} />
        </Text>
      );
    }
  }
}

const useStyles = themed((t) =>
  StyleSheet.create({
    root: { gap: 10 },
    body: { fontFamily: font.regular, fontSize: 16, lineHeight: 24, color: t.text },
    h1: { fontFamily: font.bold, fontSize: 19, lineHeight: 26 },
    h3: { fontFamily: font.bold, fontSize: 16 },
    strong: { fontFamily: font.bold },
    em: { fontStyle: 'italic' },
    strike: { textDecorationLine: 'line-through', color: t.muted },
    inlineCode: { fontFamily: font.mono, fontSize: 14, color: t.text, backgroundColor: t.raised },
    fileLink: { color: t.link, textDecorationLine: 'underline' },
    codeBlock: { backgroundColor: t.codeBg, borderRadius: radius.input, paddingHorizontal: 14, paddingVertical: 12 },
    codeText: { fontFamily: font.mono, fontSize: 13, lineHeight: 20, color: t.codeText },
    codeScroll: { flexGrow: 0 },
    codeCopy: { alignSelf: 'flex-end', minHeight: 28, justifyContent: 'center', marginTop: 6 },
    codeCopyText: { fontFamily: font.semibold, fontSize: 13, color: t.codeMuted },
    list: { gap: 4 },
    item: { flexDirection: 'row', gap: 8 },
    marker: { color: t.muted, minWidth: 16 },
    itemText: { flex: 1 },
    quote: { borderLeftWidth: 3, borderLeftColor: t.border, paddingLeft: 12, gap: 8 },
    rule: { height: StyleSheet.hairlineWidth, backgroundColor: t.divider, marginVertical: 4 },
    done: { color: t.muted },
    box: { borderWidth: 1.5, borderColor: t.controlBorder, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
    boxOn: { backgroundColor: t.accent, borderColor: t.accent },
    boxTick: { color: t.scheme === 'dark' ? t.bg : '#FFFFFF', fontFamily: font.bold, textAlign: 'center' },
    table: { borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, borderRadius: radius.input, overflow: 'hidden' },
    tableRow: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider },
    tableHead: { backgroundColor: t.raised },
    tableStripe: { backgroundColor: t.surface },
    tableCell: { paddingHorizontal: 12, paddingVertical: 8 },
    tableText: { fontFamily: font.regular, color: t.text },
    tableCopy: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6 },
    tableCopyText: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
  }),
);
