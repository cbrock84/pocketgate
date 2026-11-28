import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import type { ApprovalChoice } from '../core/events';
import type { ChatItem } from '../core/transcript';
import { mono, useTheme } from './theme';

const CHOICE_LABEL: Record<ApprovalChoice, string> = {
  once: 'Allow once',
  session: 'Allow for this chat',
  always: 'Always allow',
  deny: 'Deny',
};

// v1 offers only the two choices that cannot widen future permissions.
const SHOWN_CHOICES: readonly ApprovalChoice[] = ['once', 'deny'];

interface Props {
  item: ChatItem;
  onApprove(itemId: string, choice: ApprovalChoice): void;
}

export function ChatItemView({ item, onApprove }: Props) {
  const t = useTheme();
  switch (item.kind) {
    case 'user':
      return (
        <View style={[styles.bubble, styles.user, { backgroundColor: t.userBubble }]}>
          <Text selectable style={[styles.text, { color: t.userText }]}>
            {item.text}
          </Text>
        </View>
      );
    case 'assistant':
      return (
        <View style={[styles.bubble, styles.assistant, { backgroundColor: t.surface, borderColor: t.border }]}>
          <Text selectable style={[styles.text, { color: t.text }]}>
            {item.text}
            {item.streaming ? ' ▍' : ''}
          </Text>
        </View>
      );
    case 'tool': {
      const label = item.status === 'running' ? 'Running' : item.status === 'failed' ? 'Failed' : 'Done';
      return (
        <View
          accessibilityLabel={`Tool ${item.tool}, ${label}`}
          style={[styles.card, { backgroundColor: t.code, borderColor: t.border }]}
        >
          <View style={styles.row}>
            {item.status === 'running' ? <ActivityIndicator size="small" color={t.muted} /> : null}
            <Text style={[styles.toolName, { color: item.status === 'failed' ? t.error : t.muted }]}>
              {item.tool} · {label}
            </Text>
          </View>
          {item.args ? (
            <Text selectable numberOfLines={4} style={[styles.code, mono, { color: t.text }]}>
              {item.args}
            </Text>
          ) : null}
          {item.result ? (
            <Text selectable numberOfLines={8} style={[styles.code, mono, { color: t.muted }]}>
              {item.result}
            </Text>
          ) : null}
        </View>
      );
    }
    case 'approval': {
      const { approval, status } = item;
      const choices = SHOWN_CHOICES.filter((c) => approval.choices.includes(c));
      return (
        <View
          accessibilityRole="alert"
          style={[styles.card, { backgroundColor: t.warnBg, borderColor: t.warnBorder }]}
        >
          <Text style={[styles.approvalTitle, { color: t.text }]}>Hermes wants to run a command</Text>
          {approval.description ? <Text style={[styles.text, { color: t.text }]}>{approval.description}</Text> : null}
          {approval.command ? (
            <Text selectable style={[styles.code, mono, { color: t.text, backgroundColor: t.code }]}>
              {approval.command}
            </Text>
          ) : null}
          {status === 'pending' || status === 'sending' ? (
            <View style={styles.row}>
              {choices.map((choice) => (
                <Pressable
                  key={choice}
                  accessibilityRole="button"
                  disabled={status === 'sending'}
                  onPress={() => onApprove(item.id, choice)}
                  style={({ pressed }) => [
                    styles.button,
                    choice === 'deny'
                      ? { borderColor: t.border, backgroundColor: t.surface }
                      : { borderColor: t.accent, backgroundColor: t.accent },
                    (pressed || status === 'sending') && { opacity: 0.6 },
                  ]}
                >
                  <Text style={{ color: choice === 'deny' ? t.text : t.accentText, fontWeight: '600' }}>
                    {CHOICE_LABEL[choice]}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Text style={[styles.toolName, { color: t.muted }]}>
              {status === 'approved' ? 'Allowed once' : status === 'denied' ? 'Denied' : 'No longer pending'}
            </Text>
          )}
        </View>
      );
    }
    case 'notice':
      return (
        <Text style={[styles.notice, { color: item.tone === 'error' ? t.error : t.muted }]}>{item.text}</Text>
      );
  }
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '88%', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, marginVertical: 4 },
  user: { alignSelf: 'flex-end', borderBottomRightRadius: 4 },
  assistant: { alignSelf: 'flex-start', borderBottomLeftRadius: 4, borderWidth: StyleSheet.hairlineWidth },
  text: { fontSize: 16, lineHeight: 22 },
  card: { borderRadius: 12, borderWidth: 1, padding: 12, marginVertical: 4, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  toolName: { fontSize: 13, fontWeight: '600' },
  code: { fontSize: 13, lineHeight: 18, borderRadius: 6, padding: 6 },
  approvalTitle: { fontSize: 16, fontWeight: '700' },
  button: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  notice: { alignSelf: 'center', fontSize: 13, marginVertical: 6, textAlign: 'center' },
});
