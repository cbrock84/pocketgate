import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';

import type { Row } from '../core/rows';
import { haptic } from './haptics';
import { Markdown } from './Markdown';
import { StepsChip } from './StepsChip';
import { themed, useTheme, font, radius } from './theme';

interface Props {
  row: Row;
  /** Reopen the approval sheet for this item. */
  onReview(itemId: string): void;
}

export function ChatItemView({ row, onReview }: Props) {
  const styles = useStyles();
  const t = useTheme();
  switch (row.kind) {
    case 'user':
      return (
        <View style={[styles.bubble, styles.user]}>
          <Text selectable style={[styles.text, { color: t.userText }]}>
            {row.text}
          </Text>
        </View>
      );
    case 'assistant':
      return (
        <View style={styles.agentWrap}>
          <View style={[styles.bubble, styles.agent]}>
            <Markdown text={row.text} trailing={row.streaming ? <Text style={{ color: t.accent }}> ▍</Text> : null} />
          </View>
          {row.streaming ? null : <ReplyActions text={row.text} />}
        </View>
      );
    case 'steps':
      return <StepsChip row={row} />;
    case 'approval': {
      const { status, approval } = row;
      const waiting = status === 'pending' || status === 'sending';
      if (waiting) {
        return (
          <View accessibilityRole="alert" style={styles.waiting}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.waitingTitle}>Waiting for you</Text>
              {approval.command ? (
                <Text numberOfLines={1} style={styles.waitingCommand}>
                  {approval.command}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Review the command"
              onPress={() => onReview(row.id)}
              style={({ pressed }) => [styles.review, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.reviewText}>Review</Text>
            </Pressable>
          </View>
        );
      }
      const outcome = status === 'approved' ? 'Allowed once' : status === 'denied' ? 'Denied' : 'Approval expired';
      return (
        <Text style={styles.record}>
          {outcome}
          {approval.command ? ` · ${approval.command}` : ''}
        </Text>
      );
    }
    case 'notice':
      return <Text style={[styles.notice, { color: row.tone === 'error' ? t.error : t.muted }]}>{row.text}</Text>;
  }
}

/** Copy and Share under a finished reply: visible, so nobody has to discover a long press. */
function ReplyActions({ text }: { text: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <View style={styles.actions}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Copied' : 'Copy reply'}
        hitSlop={10}
        onPress={() =>
          void Clipboard.setStringAsync(text).then(() => {
            haptic.tap();
            setCopied(true);
          })
        }
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.actionText}>{copied ? 'Copied' : 'Copy'}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share reply"
        hitSlop={10}
        onPress={() => void Share.share({ message: text }).catch(() => undefined)}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.actionText}>Share</Text>
      </Pressable>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  bubble: { maxWidth: '88%', marginVertical: 5, paddingHorizontal: 16, paddingVertical: 12 },
  user: { alignSelf: 'flex-end', backgroundColor: t.userBubble, borderRadius: radius.card, borderBottomRightRadius: 8 },
  agent: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.surfaceBorder,
    borderRadius: radius.card,
    borderBottomLeftRadius: 8,
  },
  text: { fontSize: 16, lineHeight: 24, color: t.text },
  agentWrap: { alignSelf: 'flex-start', maxWidth: '88%' },
  actions: { flexDirection: 'row', gap: 18, paddingHorizontal: 8, marginBottom: 4 },
  action: { minHeight: 28, justifyContent: 'center' },
  actionText: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
  waiting: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginVertical: 6,
    padding: 12,
    paddingLeft: 16,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.amberBorder,
    backgroundColor: t.amberBg,
  },
  waitingTitle: { fontFamily: font.bold, fontSize: 15, color: t.amberText },
  waitingCommand: { fontFamily: font.mono, fontSize: 13, color: t.text },
  review: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: t.reviewBg, justifyContent: 'center' },
  reviewText: { fontFamily: font.bold, fontSize: 15, color: t.reviewText },
  record: { alignSelf: 'flex-start', marginVertical: 4, fontFamily: font.medium, fontSize: 13, color: t.muted },
  notice: { alignSelf: 'center', fontSize: 13, marginVertical: 8, textAlign: 'center' },
  }),
);
