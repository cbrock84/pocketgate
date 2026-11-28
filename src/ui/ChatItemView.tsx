import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Row } from '../core/rows';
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
        <View style={[styles.bubble, styles.agent]}>
          <Text selectable style={styles.text}>
            {row.text}
            {row.streaming ? <Text style={{ color: t.accent }}> ▍</Text> : null}
          </Text>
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

const useStyles = themed((t) =>
  StyleSheet.create({
  bubble: { maxWidth: '88%', marginVertical: 5, paddingHorizontal: 16, paddingVertical: 12 },
  user: { alignSelf: 'flex-end', backgroundColor: t.userBubble, borderRadius: radius.card, borderBottomRightRadius: 8 },
  agent: {
    alignSelf: 'flex-start',
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.surfaceBorder,
    borderRadius: radius.card,
    borderBottomLeftRadius: 8,
  },
  text: { fontSize: 16, lineHeight: 24, color: t.text },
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
