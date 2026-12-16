import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { QuestionDraft } from '../core/cardShrink';
import type { ClarifyQuestion, PromptAnswer, PromptRequest } from '../core/events';
import { revealHidden } from '../core/hiddenText';
import { clarifyValue, promptWaitLine } from '../core/questions';
import type { ChatItem } from '../core/transcript';
import { Button } from './Button';
import { haptic } from './haptics';
import { ShrunkPill } from './ShrunkPill';
import { themed, useTheme, font, mono, radius } from './theme';

type PromptItem = Extract<ChatItem, { kind: 'prompt' }>;

interface Props {
  item: PromptItem;
  onAnswer(itemId: string, answer: PromptAnswer): void;
  /** Changes when the docked "Answer" bar brings this card into view: it takes focus and glows briefly. */
  focusSignal?: number;
  /** Which question of its turn this is (D125). A gateway asks several one at a time and never says how many. */
  questionNumber?: number;
  /**
   * A waiting question can shrink to a pill in its place so the chat behind it can be read (D146). What was
   * picked and typed is kept outside the card, per chat and run, so it survives the shrink and the list
   * scrolling the card out. Given for questions only: a secret or password is never kept.
   */
  shrink?: QuestionShrink;
}

export interface QuestionShrink {
  shrunk: boolean;
  onShrink(): void;
  onRestore(): void;
  draft?: QuestionDraft;
  onDraft(draft: QuestionDraft): void;
}

const OUTCOME = { answered: 'Answered', skipped: 'Skipped', expired: 'Question expired' } as const;

/** What a finished prompt leaves in the transcript. Never the value that was typed. */
function recordFor(prompt: PromptRequest, status: 'answered' | 'skipped' | 'expired'): string {
  const what =
    prompt.kind === 'clarify'
      ? (prompt.questions?.[0]?.question ?? 'Question')
      : prompt.kind === 'secret'
        ? `Value for ${prompt.envVar ?? 'a secret'}`
        : prompt.kind === 'sudo'
          ? 'Administrator password'
          : 'Request';
  return `${OUTCOME[status]} · ${what}`;
}

/**
 * A run that stopped to ask the person something (D19). It sits in the
 * transcript where the agent asked, in the "needs you" amber, and answers in
 * place: no sheet to dismiss by accident, and the question stays readable next
 * to the conversation that led to it.
 */
export function PromptCard({ item, onAnswer, focusSignal, questionNumber, shrink }: Props) {
  const styles = useStyles();
  const { prompt, status } = item;
  const card = useRef<ComponentRef<typeof View>>(null);
  const [glow, setGlow] = useState(false);
  // Brought here from the docked bar: a screen reader lands on the card, and everyone sees which card it is.
  useEffect(() => {
    if (!focusSignal) return;
    // findNodeHandle throws on web.
    const node = Platform.OS !== 'web' && card.current ? findNodeHandle(card.current) : null;
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
    setGlow(true);
    const timer = setTimeout(() => setGlow(false), 1200);
    return () => clearTimeout(timer);
  }, [focusSignal]);
  // The card arriving is the event; one haptic, with it.
  useEffect(() => {
    if (status === 'pending') haptic.warning();
    // Only when this prompt first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  if (status !== 'pending' && status !== 'sending') {
    return <Text style={styles.record}>{recordFor(prompt, status)}</Text>;
  }
  const sending = status === 'sending';
  const waitLine = promptWaitLine(prompt);
  const answer = (a: PromptAnswer) => onAnswer(item.id, a);
  // Shrunk, the card is a pill in its place that only brings it back (D146): no answer is sent from here.
  const canShrink = !!shrink && prompt.kind === 'clarify' && status === 'pending';
  if (canShrink && shrink.shrunk) {
    return (
      <View style={styles.pillRow}>
        <ShrunkPill kind="question" align="flex-start" onRestore={shrink.onRestore} />
      </View>
    );
  }

  return (
    <View ref={card} accessibilityRole="alert" style={[styles.card, glow && styles.cardGlow]}>
      <View style={styles.top}>
        <Text style={[styles.eyebrow, styles.grow]}>
          {prompt.kind === 'clarify' && questionNumber && questionNumber > 1 ? `Your agent’s question ${questionNumber}` : 'Your agent is waiting for you'}
        </Text>
        {canShrink ? (
          <Button label="Shrink" variant="secondary" compact onPress={shrink.onShrink} accessibilityLabel="Shrink to read the chat" />
        ) : null}
      </View>
      {waitLine ? <Text style={styles.hint}>{waitLine}</Text> : null}
      {prompt.kind === 'clarify' ? (
        <Questions questions={prompt.questions ?? []} sending={sending} onAnswer={answer} draft={shrink?.draft} onDraft={shrink?.onDraft} />
      ) : prompt.kind === 'secret' || prompt.kind === 'sudo' ? (
        <SecretEntry prompt={prompt} sending={sending} onAnswer={answer} />
      ) : (
        <>
          <Text style={styles.question}>The agent asked for something this app cannot show yet.</Text>
          {prompt.label ? <Text style={[styles.hint, mono]}>{revealHidden(prompt.label).text}</Text> : null}
          <Text style={styles.hint}>Skip it to let the run continue without an answer, or stop the run.</Text>
          <Button label="Skip" variant="secondary" compact busy={sending} onPress={() => answer({ kind: 'skip' })} />
        </>
      )}
    </View>
  );
}

function Questions({
  questions,
  sending,
  onAnswer,
  draft,
  onDraft,
}: {
  questions: ClarifyQuestion[];
  sending: boolean;
  onAnswer(a: PromptAnswer): void;
  /** What was picked and typed before the card shrank or scrolled away (D146). */
  draft?: QuestionDraft;
  onDraft?(draft: QuestionDraft): void;
}) {
  const styles = useStyles();
  const t = useTheme();
  const [picked, setPicked] = useState<Record<string, readonly string[]>>(() => ({ ...(draft?.picked ?? {}) }));
  const [typed, setTyped] = useState<Record<string, string>>(() => ({ ...(draft?.typed ?? {}) }));
  // Kept outside the card as it changes, so a shrink, or the list dropping the card, loses nothing.
  const draftRef = useRef(onDraft);
  draftRef.current = onDraft;
  const firstDraft = useRef(true);
  useEffect(() => {
    if (firstDraft.current) {
      firstDraft.current = false;
      return;
    }
    draftRef.current?.({ picked, typed });
  }, [picked, typed]);

  // Several picks go as a list Hermes reads as separate answers, not one joined line (clarifyValue, D125).
  const valueOf = (q: ClarifyQuestion): string | null => clarifyValue(q, picked[q.qid] ?? [], typed[q.qid] ?? '');
  const submit = (override?: Record<string, string>) => {
    const answers: Record<string, string | null> = {};
    for (const q of questions) answers[q.qid] = override?.[q.qid] ?? valueOf(q);
    onAnswer({ kind: 'clarify', answers });
  };
  const single = questions.length === 1 ? questions[0] : undefined;
  // One question with fixed choices and one pick answers on the tap itself.
  const oneTap = !!single && !single.multi && single.choices.length > 0;
  const ready = questions.every((q) => valueOf(q) !== null);

  const toggle = (q: ClarifyQuestion, choice: string) => {
    haptic.tap();
    if (oneTap) return submit({ [q.qid]: choice });
    setTyped((s) => ({ ...s, [q.qid]: '' }));
    setPicked((s) => {
      const cur = s[q.qid] ?? [];
      const next = q.multi ? (cur.includes(choice) ? cur.filter((c) => c !== choice) : [...cur, choice]) : [choice];
      return { ...s, [q.qid]: next };
    });
  };

  // A clarify request that arrived with no questions can only be skipped; Send would post an empty answer.
  if (questions.length === 0) {
    return (
      <>
        <Text style={styles.question}>Your agent has a question, but did not send its text.</Text>
        <Text style={styles.hint}>Skip it to let the run continue, then ask what it needs.</Text>
        <Button label="Skip" variant="secondary" compact busy={sending} onPress={() => onAnswer({ kind: 'skip' })} />
      </>
    );
  }

  return (
    <>
      {questions.length > 1 ? <Text style={styles.hint}>{`${questions.length} questions. Answer each, then send them together.`}</Text> : null}
      {questions.map((q) => {
        const chosen = picked[q.qid] ?? [];
        return (
          <View key={q.qid} style={styles.block}>
            <Text style={styles.question}>{q.question}</Text>
            {q.multi && q.choices.length > 0 ? <Text style={styles.hint}>Pick any that apply.</Text> : null}
            {q.choices.map((choice, i) => {
              const on = chosen.includes(choice);
              return (
                <Pressable
                  key={`${i}-${choice}`}
                  accessibilityRole={q.multi ? 'checkbox' : 'button'}
                  accessibilityState={{ checked: q.multi ? on : undefined, selected: !q.multi && on, disabled: sending }}
                  disabled={sending}
                  onPress={() => toggle(q, choice)}
                  style={({ pressed }) => [styles.choice, on && styles.choiceOn, pressed && styles.pressed]}
                >
                  <Text style={[styles.choiceText, on && { color: t.amberInk }]}>{choice}</Text>
                </Pressable>
              );
            })}
            <TextInput
              value={typed[q.qid] ?? ''}
              onChangeText={(text) => {
                setTyped((s) => ({ ...s, [q.qid]: text }));
                if (text) setPicked((s) => ({ ...s, [q.qid]: [] }));
              }}
              editable={!sending}
              placeholder={q.choices.length > 0 ? 'Or type your own answer' : 'Type your answer'}
              placeholderTextColor={t.muted}
              accessibilityLabel={`Answer: ${q.question}`}
              multiline
              style={styles.input}
            />
          </View>
        );
      })}
      <View style={styles.actions}>
        <Button label={questions.length > 1 ? 'Send answers' : 'Send answer'} variant="amber" compact busy={sending} disabled={!ready} onPress={() => submit()} style={styles.grow} />
        <Button label="Skip" variant="secondary" compact disabled={sending} onPress={() => onAnswer({ kind: 'skip' })} />
      </View>
    </>
  );
}

function SecretEntry({ prompt, sending, onAnswer }: { prompt: PromptRequest; sending: boolean; onAnswer(a: PromptAnswer): void }) {
  const styles = useStyles();
  const t = useTheme();
  // Held only while this card is on screen; never written to the transcript, a draft or storage.
  const [value, setValue] = useState('');
  const sudo = prompt.kind === 'sudo';
  // What the server says it is asking for is text the agent can shape: hidden characters are shown (D41, D47).
  const label = prompt.label ? revealHidden(prompt.label) : null;
  const envVar = prompt.envVar ? revealHidden(prompt.envVar).text : null;
  const send = () => {
    onAnswer({ kind: 'value', value });
    setValue('');
  };
  return (
    <>
      <Text style={styles.question}>{sudo ? 'A command needs the administrator password' : (label?.text ?? 'The agent needs a value it does not have')}</Text>
      {sudo && label ? (
        <View style={styles.command}>
          <Text selectable style={[styles.commandText, mono]}>
            <Text style={{ color: t.codePrompt }}>$ </Text>
            {label.text}
          </Text>
        </View>
      ) : null}
      {label && label.hidden > 0 ? (
        <Text accessibilityRole="alert" style={styles.hiddenWarning}>
          This request contains hidden characters, shown as ⟨U+…⟩. They can make it look different from what it is. Skip unless you expected them.
        </Text>
      ) : null}
      {!sudo && envVar ? <Text style={styles.hint}>Saved on your gateway as {envVar}.</Text> : null}
      <Text style={styles.hint}>It goes to your gateway and nowhere else. This app does not keep it.</Text>
      <TextInput
        value={value}
        onChangeText={setValue}
        editable={!sending}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        textContentType="none"
        placeholder={sudo ? 'Password' : 'Value'}
        placeholderTextColor={t.muted}
        accessibilityLabel={sudo ? 'Administrator password' : 'Secret value'}
        returnKeyType="send"
        onSubmitEditing={() => value !== '' && send()}
        style={styles.input}
      />
      <View style={styles.actions}>
        <Button label="Send" variant="amber" compact busy={sending} disabled={value === ''} onPress={send} style={styles.grow} />
        <Button label="Skip" variant="secondary" compact disabled={sending} onPress={() => onAnswer({ kind: 'skip' })} />
      </View>
    </>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    card: {
      alignSelf: 'stretch',
      marginVertical: 8,
      padding: 16,
      gap: 12,
      borderRadius: radius.card,
      borderWidth: 1,
      borderColor: t.amberBorder,
      backgroundColor: t.amberBg,
    },
    cardGlow: { borderWidth: 2, borderColor: t.amber },
    eyebrow: { fontFamily: font.bold, fontSize: 13, letterSpacing: 0.4, color: t.amberText },
    block: { gap: 8 },
    question: { fontFamily: font.bold, fontSize: 17, lineHeight: 24, color: t.text },
    hint: { fontSize: 14, lineHeight: 20, color: t.muted },
    hiddenWarning: { color: t.error, fontWeight: '600', fontSize: 14, lineHeight: 20 },
    choice: {
      minHeight: 48,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.amberBorder,
      backgroundColor: t.surface,
    },
    choiceOn: { backgroundColor: t.amber, borderColor: t.amber },
    choiceText: { fontFamily: font.semibold, fontSize: 16, lineHeight: 22, color: t.text },
    pressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.fieldBg,
      borderRadius: radius.input,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: t.text,
    },
    command: { backgroundColor: t.codeBg, borderRadius: radius.input, borderWidth: 1, borderColor: t.codeBorder, padding: 12 },
    commandText: { fontSize: 14, lineHeight: 21, color: t.codeText },
    actions: { flexDirection: 'row', gap: 10 },
    grow: { flex: 1 },
    top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    pillRow: { marginVertical: 8 },
    record: { alignSelf: 'flex-start', marginVertical: 4, fontFamily: font.medium, fontSize: 13, color: t.muted },
  }),
);
