import * as Clipboard from 'expo-clipboard';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { linkPrompt, plainText, reviewLink, type LinkReview } from '../core/linkReview';
import { isSafeLink, parseMarkdown, type Block, type Inline } from '../core/markdown';
import { haptic } from './haptics';
import { font, radius, themed, useTheme } from './theme';

interface Props {
  text: string;
  /** Drawn after the last block while the reply is still streaming. */
  trailing?: ReactNode;
}

/** An agent reply as Markdown. Code blocks stay dark ink in both appearances (D5). */
export const Markdown = memo(function Markdown({ text, trailing }: Props) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const styles = useStyles();
  return (
    <View style={styles.root}>
      {blocks.map((block, i) => (
        <BlockView key={i} block={block} last={i === blocks.length - 1} trailing={trailing} />
      ))}
      {blocks.length === 0 && trailing ? <Text style={styles.body}>{trailing}</Text> : null}
    </View>
  );
});

function BlockView({ block, last, trailing }: { block: Block; last: boolean; trailing?: ReactNode }) {
  const styles = useStyles();
  const tail = last ? trailing : null;
  switch (block.type) {
    case 'paragraph':
      return (
        <Text selectable style={styles.body}>
          <Inlines nodes={block.inline} />
          {tail}
        </Text>
      );
    case 'heading':
      return (
        <Text selectable accessibilityRole="header" style={[styles.body, block.level <= 2 ? styles.h1 : styles.h3]}>
          <Inlines nodes={block.inline} />
          {tail}
        </Text>
      );
    case 'code':
      return <CodeBlock text={block.text} tail={tail} />;
    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.item}>
              <Text style={[styles.body, styles.marker]}>{block.ordered ? `${block.start + i}.` : '•'}</Text>
              <Text selectable style={[styles.body, styles.itemText]}>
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
  }
}

/** A code block with its own Copy: the thing people most often take out of a reply. */
function CodeBlock({ text, tail }: { text: string; tail: ReactNode }) {
  const styles = useStyles();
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
        <Text selectable={Platform.OS !== 'android'} style={styles.codeText}>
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
function confirmLink(review: LinkReview) {
  const open = () => void Linking.openURL(review.href).catch(() => undefined);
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
      return <Text style={styles.inlineCode}>{node.text}</Text>;
    case 'link': {
      // A link that cannot be reviewed stays plain text (D46).
      const review = isSafeLink(node.href) ? reviewLink(node.href, plainText(node.children)) : null;
      return (
        <Text
          accessibilityRole={review ? 'link' : undefined}
          accessibilityHint={review ? `Asks before opening ${review.target}` : undefined}
          style={review ? { color: t.link, textDecorationLine: 'underline' } : undefined}
          onPress={review ? () => confirmLink(review) : undefined}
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
  }),
);
