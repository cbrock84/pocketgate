import { MenuView } from '@react-native-menu/menu';
import Constants from 'expo-constants';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, LayoutAnimation, Linking, Platform, Pressable, Share, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { looksLikeDiff, REVIEW_DRAFTS } from '../core/diffs';
import type { PromptAnswer } from '../core/events';
import { revealHidden } from '../core/hiddenText';
import { reportMailto } from '../core/reportReply';
import { parseMarkdown } from '../core/markdown';
import type { Row } from '../core/rows';
import { haptic } from './haptics';
import { ClipIcon } from './Icons';
import { speakReply, stopSpeaking, useSpeaking } from '../platform/speech';
import { Markdown } from './Markdown';
import { usePacedText } from './usePacedText';
import { useReduceMotion } from './motion';
import { PromptCard, type QuestionShrink } from './PromptCard';
import { StepsChip } from './StepsChip';
import { themed, useReadingMetrics, useTheme, font, radius } from './theme';

interface Props {
  row: Row;
  /** Show Copy and Share under this reply: only a turn's last one gets them. */
  actions?: boolean;
  /** Reopen the approval sheet for this item. */
  onReview(itemId: string): void;
  /** The saved name of the gateway a waiting approval runs on (D111), or "This gateway". Never an address. */
  host?: string;
  onAnswer(itemId: string, answer: PromptAnswer): void;
  /** The chat this row belongs to; keeps read-aloud state per chat. */
  chatId?: string;
  /** Edit and resend this message (1.2, D75). Shown as a visible action on the newest message; a long press opens it on any. */
  onEdit?(itemId: string): void;
  /** Show the visible Edit action under this message. */
  editAction?: boolean;
  /** Put review words in the message box (a reply that proposes a diff; 1.2). Never sends. */
  onDraft?(text: string): void;
  /** Quote this message in the message box (1.2.x), from its long-press menu. Never sends. */
  onQuote?(text: string): void;
  /** Start a new chat with everything up to and including this reply (1.2.x, D96). Long-press menu only. */
  onBranch?(itemId: string): void;
  /** Start a new chat with everything before this reply's message, then send that message again. Newest reply only. */
  onRegenerate?(itemId: string): void;
  /** A question card brought into view by the docked bar takes focus when this changes. */
  focusSignal?: number;
  /** Which question of its turn a question card is (D125): the second and later say so. */
  questionNumber?: number;
  /** A waiting question card's shrink to a pill and its kept answers (D146). */
  questionShrink?: QuestionShrink;
}

/** SF Symbols exist on iOS only; Android menus go without icons. */
const symbol = (name: string) => (Platform.OS === 'ios' ? name : undefined);

export function ChatItemView({ row, chatId, actions = false, onReview, host, onAnswer, onEdit, editAction = false, onDraft, onQuote, onBranch, onRegenerate, focusSignal, questionNumber, questionShrink }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const reading = useReadingMetrics();
  switch (row.kind) {
    case 'user': {
      const editable = !!onEdit && !row.steer && !row.attachments?.length && row.text.trim() !== '';
      const quotable = !!onQuote && row.text.trim() !== '';
      const bubble = (
        <View style={[styles.bubble, styles.user, (editable || quotable) && styles.fill]}>
          {row.steer ? <Text style={styles.steerLabel}>Note during the turn</Text> : null}
          {row.text ? (
            <Text selectable style={[styles.text, { color: t.userText, fontSize: reading.body, lineHeight: reading.lineHeight }]}>
              {row.text}
            </Text>
          ) : null}
          {row.attachments?.map((name, i) => (
            <View key={`${i}-${name}`} style={styles.attachedRow}>
              <ClipIcon color={t.userText} />
              <Text numberOfLines={1} style={styles.attached}>
                {name}
              </Text>
            </View>
          ))}
        </View>
      );
      if (!editable && !quotable) return bubble;
      return (
        <View style={styles.userWrap}>
          <MessageMenu
            style={styles.userPress}
            grouped
            text={row.text}
            onQuote={quotable ? () => onQuote!(row.text) : undefined}
            onEdit={editable ? () => onEdit!(row.id) : undefined}
          >
            {bubble}
          </MessageMenu>
          {editable && editAction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit and resend this message"
              onPress={() => {
                haptic.tap();
                onEdit!(row.id);
              }}
              style={({ pressed }) => [styles.editAction, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.actionText}>Edit</Text>
            </Pressable>
          ) : null}
        </View>
      );
    }
    case 'assistant':
      return (
        <View style={styles.agentWrap}>
          <MessageMenu
            text={row.text}
            onQuote={onQuote && !row.streaming && row.text.trim() !== '' ? () => onQuote(row.text) : undefined}
            onBranch={onBranch && !row.streaming ? () => onBranch(row.id) : undefined}
            onRegenerate={onRegenerate && !row.streaming ? () => onRegenerate(row.id) : undefined}
          >
            <View style={[styles.bubble, styles.agent]}>
              <PacedMarkdown text={row.text} streaming={row.streaming} />
            </View>
          </MessageMenu>
          {onDraft && !row.streaming && proposesDiff(row.text) ? <ReviewChoices onDraft={onDraft} /> : null}
          {actions && !row.streaming ? <ReplyActions text={row.text} speakKey={`${chatId ?? ''}:${row.id}`} /> : null}
        </View>
      );
    case 'steps':
      return <StepsChip row={row} />;
    case 'reasoning':
      return <Reasoning text={row.text} streaming={row.streaming} />;
    case 'prompt':
      return <PromptCard item={row} onAnswer={onAnswer} focusSignal={focusSignal} questionNumber={questionNumber} shrink={questionShrink} />;
    case 'approval': {
      const { status, approval } = row;
      const waiting = status === 'pending' || status === 'sending';
      // Shown the way the sheet shows it (D41): a hidden or direction-flipping character cannot dress the command up here either.
      const command = approval.command ? revealHidden(approval.command).text : null;
      if (waiting) {
        return (
          <View accessibilityRole="alert" style={styles.waiting}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1} style={styles.waitingTitle}>
                Waiting for you{host ? <Text style={styles.waitingHost}>{` · ${host}`}</Text> : null}
              </Text>
              {command ? (
                <Text numberOfLines={1} style={styles.waitingCommand}>
                  {command}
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
        <Text numberOfLines={3} style={styles.record}>
          {outcome}
          {command ? ` · ${command}` : ''}
        </Text>
      );
    }
    case 'notice':
      return <Text style={[styles.notice, { color: row.tone === 'error' ? t.error : t.muted }]}>{row.text}</Text>;
  }
}

/**
 * A message's long-press menu: Quote, Copy, and Edit and resend on your own
 * messages; Branch from here and, on the newest reply, Regenerate as new chat
 * on agent replies where the gateway can fork (D96). The same choices are screen reader actions. Web has no native
 * menu, so there a long press keeps opening Edit, as before.
 *
 * `grouped` makes the message one screen reader element, which is what lets a
 * screen reader reach its actions. Only for a plain bubble (your own
 * messages): grouping an agent reply would hide the links and buttons inside it.
 */
function MessageMenu({
  text,
  onQuote,
  onEdit,
  onBranch,
  onRegenerate,
  grouped = false,
  style,
  children,
}: {
  text: string;
  onQuote?: () => void;
  onEdit?: () => void;
  onBranch?: () => void;
  onRegenerate?: () => void;
  grouped?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  if (!onQuote && !onEdit) return <View style={style}>{children}</View>;
  const pick = (action: string) => {
    if (action === 'quote' && onQuote) {
      haptic.tap();
      onQuote();
    } else if (action === 'edit' && onEdit) {
      haptic.light();
      onEdit();
    } else if (action === 'branch' && onBranch) {
      haptic.light();
      onBranch();
    } else if (action === 'regenerate' && onRegenerate) {
      haptic.light();
      onRegenerate();
    } else if (action === 'copy') {
      void Clipboard.setStringAsync(text).then(
        () => haptic.tap(),
        () => haptic.error(),
      );
    }
  };
  const a11y = [
    ...(onQuote ? [{ name: 'quote', label: 'Quote in your message' }, { name: 'copy', label: 'Copy' }] : []),
    ...(onEdit ? [{ name: 'edit', label: 'Edit and resend' }] : []),
    ...(onBranch ? [{ name: 'branch', label: 'Branch from here' }] : []),
    ...(onRegenerate ? [{ name: 'regenerate', label: 'Regenerate as new chat' }] : []),
  ];
  if (Platform.OS === 'web') {
    return (
      <Pressable style={style} onLongPress={onEdit ? () => pick('edit') : undefined} accessibilityActions={a11y} onAccessibilityAction={(e) => pick(e.nativeEvent.actionName)}>
        {children}
      </Pressable>
    );
  }
  return (
    <MenuView
      shouldOpenOnLongPress
      style={style}
      actions={[
        ...(onQuote ? [{ id: 'quote', title: 'Quote', image: symbol('text.quote') }] : []),
        { id: 'copy', title: 'Copy', image: symbol('doc.on.doc') },
        ...(onEdit ? [{ id: 'edit', title: 'Edit and resend', image: symbol('pencil') }] : []),
        ...(onBranch ? [{ id: 'branch', title: 'Branch from here', image: symbol('arrow.triangle.branch') }] : []),
        ...(onRegenerate ? [{ id: 'regenerate', title: 'Regenerate as new chat', image: symbol('arrow.clockwise') }] : []),
      ]}
      onPressAction={({ nativeEvent }) => pick(nativeEvent.event)}
    >
      <View accessible={grouped} accessibilityActions={a11y} onAccessibilityAction={(e) => pick(e.nativeEvent.actionName)}>
        {children}
      </View>
    </MenuView>
  );
}

/** A reply with a ```diff or ```patch block (or an unlabeled unified diff) proposes changes. */
function proposesDiff(text: string): boolean {
  return parseMarkdown(text).some((b) => b.type === 'code' && (/^(diff|patch)$/i.test(b.lang) || (b.lang === '' && looksLikeDiff(b.text))));
}

/**
 * Review a proposed change in words: each choice fills the message box for the
 * person to read, edit and send. Nothing is sent and nothing is approved here;
 * a command still needs the hold (D7).
 */
function ReviewChoices({ onDraft }: { onDraft(text: string): void }) {
  const styles = useStyles();
  const choices: [string, string][] = [
    ['Go ahead', REVIEW_DRAFTS.go],
    ['Ask for changes', REVIEW_DRAFTS.change],
    ['Skip', REVIEW_DRAFTS.skip],
  ];
  return (
    <View style={styles.reviewRow} accessibilityLabel="Review these changes">
      {choices.map(([label, text]) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint="Puts a reply in the message box for you to send"
          onPress={() => {
            haptic.tap();
            onDraft(text);
          }}
          style={({ pressed }) => [styles.reviewChip, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.reviewChipText}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The model's own notes on a turn: one quiet line, open on request. Never mixed into the reply. */
/** A reply drawn at an even pace while it streams, with the caret until the reveal catches up. */
function PacedMarkdown({ text, streaming }: { text: string; streaming: boolean }) {
  const t = useTheme();
  const shown = usePacedText(text, streaming);
  const typing = streaming || shown.length < text.length;
  return <Markdown text={shown} trailing={typing ? <Text style={{ color: t.accent }}> ▍</Text> : null} />;
}

function Reasoning({ text, streaming }: { text: string; streaming: boolean }) {
  const styles = useStyles();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.reasoning}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={streaming ? 'Thinking' : 'Show the thinking behind this reply'}
        hitSlop={8}
        onPress={() => {
          if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          haptic.tap();
          setOpen((o) => !o);
        }}
        style={({ pressed }) => [styles.reasoningHead, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.reasoningLabel}>
          {streaming ? 'Thinking…' : 'Thought it through'} {open ? '▴' : '▾'}
        </Text>
      </Pressable>
      {open ? (
        <Text selectable style={styles.reasoningText}>
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * D64: flag an offensive or harmful reply. There is no Pocketgate server, so this opens an email
 * the person reads and sends themselves; nothing is sent from here.
 */
function reportReply(text: string) {
  haptic.tap();
  Alert.alert(
    'Report this reply?',
    'Replies come from the model on your own gateway. Pocketgate will open an email to the developer with this reply quoted. Nothing is sent until you press Send.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Write email',
        onPress: () => {
          const url = reportMailto(text, Constants.expoConfig?.version ?? '', Platform.OS);
          void Linking.openURL(url).catch(() =>
            Alert.alert('No mail app', 'Send the report to hello@chrisbrockllc.com, or open an issue on GitHub from Settings.'),
          );
        },
      },
    ],
  );
}

/** Copy, Share and Report under a finished reply: visible, so nobody has to discover a long press. */
function ReplyActions({ text, speakKey }: { text: string; speakKey: string }) {
  const styles = useStyles();
  const speaking = useSpeaking(speakKey);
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
          void Clipboard.setStringAsync(text).then(
            () => {
              haptic.tap();
              setCopied(true);
            },
            () => haptic.error(),
          )
        }
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.actionText}>{copied ? 'Copied' : 'Copy'}</Text>
      </Pressable>
      {Platform.OS === 'web' ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={speaking ? 'Stop reading' : 'Read reply aloud'}
          hitSlop={10}
          onPress={() => {
            haptic.tap();
            if (speaking) stopSpeaking();
            else speakReply(speakKey, text);
          }}
          style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.actionText}>{speaking ? 'Stop' : 'Read'}</Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share reply"
        hitSlop={10}
        onPress={() => void Share.share({ message: text }).catch(() => undefined)}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.actionText}>Share</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Report reply"
        hitSlop={10}
        onPress={() => reportReply(text)}
        style={({ pressed }) => [styles.action, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.actionText}>Report</Text>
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
  attachedRow: { flexDirection: 'row', alignItems: 'center', gap: 6, opacity: 0.9 },
  attached: { flexShrink: 1, fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.userText },
  steerLabel: { fontFamily: font.semibold, fontSize: 12, color: t.userText, opacity: 0.75, marginBottom: 2 },
  reasoning: { alignSelf: 'flex-start', maxWidth: '100%', marginVertical: 2 },
  reasoningHead: { minHeight: 32, justifyContent: 'center' },
  reasoningLabel: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
  reasoningText: { fontSize: 14, lineHeight: 21, color: t.muted, paddingLeft: 10, borderLeftWidth: 2, borderLeftColor: t.border, marginBottom: 4 },
  agentWrap: { alignSelf: 'flex-start', maxWidth: '88%' },
  actions: { flexDirection: 'row', gap: 18, paddingHorizontal: 8, marginBottom: 4 },
  action: { minHeight: 28, justifyContent: 'center' },
  userWrap: { alignItems: 'flex-end' },
  userPress: { maxWidth: '88%' },
  fill: { maxWidth: '100%' },
  reviewRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  reviewChip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: t.controlBorder, justifyContent: 'center' },
  reviewChipText: { fontFamily: font.semibold, fontSize: 14, color: t.text },
  editAction: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'flex-end', marginTop: -6 },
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
  waitingHost: { fontFamily: font.medium, color: t.muted },
  waitingCommand: { fontFamily: font.mono, fontSize: 13, color: t.text },
  review: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: t.reviewBg, justifyContent: 'center' },
  reviewText: { fontFamily: font.bold, fontSize: 15, color: t.reviewText },
  record: { alignSelf: 'flex-start', marginVertical: 4, fontFamily: font.medium, fontSize: 13, color: t.muted },
  notice: { alignSelf: 'center', fontSize: 13, marginVertical: 8, textAlign: 'center' },
  }),
);
