import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  BLANK_TASK,
  describeTaskChanges,
  draftOfTask,
  taskConfirm,
  taskDraftProblem,
  taskEdits,
  type KanbanSource,
  type KanbanTask,
  type TaskDraft,
} from '../../core/kanban';
import { Button } from '../../ui/Button';
import { haptic } from '../../ui/haptics';
import { Card, DemoNote, Loading, Notice, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, radius, themed, useTheme } from '../../ui/theme';

/**
 * Add a task, or edit one's title, description and priority (1.4, D76). A
 * save sends only what changed (taskEdits); the agent, model and links stay as
 * the gateway has them.
 */
export default function TaskEditScreen() {
  const params = useLocalSearchParams<{ id?: string; board?: string }>();
  const { server, demo, gatewayName } = useServerSource();
  const tasks = server?.tasks;
  if (!tasks) {
    return (
      <ServerPage>
        <Notice title="Not available" body="Tasks can be changed on a gateway added with its Hermes dashboard address." />
      </ServerPage>
    );
  }
  const board = params.board ?? null;
  return params.id ? (
    <LoadThenEdit tasks={tasks} id={params.id} board={board} demo={demo} gatewayName={gatewayName} />
  ) : (
    <TaskForm tasks={tasks} original={null} board={board} demo={demo} gatewayName={gatewayName} />
  );
}

function LoadThenEdit({ tasks, id, board, demo, gatewayName }: { tasks: KanbanSource; id: string; board: string | null; demo: boolean; gatewayName: string }) {
  const [loaded] = usePoll(() => tasks.task(id, board), null, [tasks, id, board]);
  if (loaded.status === 'loading') return <ServerPage><Loading label="Loading task" /></ServerPage>;
  if (loaded.status === 'error') return <ServerPage><Notice title="Couldn’t load this task" body={loaded.message} /></ServerPage>;
  if (!loaded.value) return <ServerPage><Notice title="Task not found" body="It is no longer on the gateway." /></ServerPage>;
  return <TaskForm tasks={tasks} original={loaded.value.task} board={board} demo={demo} gatewayName={gatewayName} />;
}

function TaskForm({ tasks, original: loaded, board, demo, gatewayName }: { tasks: KanbanSource; original: KanbanTask | null; board: string | null; demo: boolean; gatewayName: string }) {
  const t = useTheme();
  const styles = useStyles();
  const server = useServerStyles();
  const [original, setOriginal] = useState<KanbanTask | null>(loaded);
  const [draft, setDraft] = useState<TaskDraft>(loaded ? draftOfTask(loaded) : BLANK_TASK);
  // Whether the gateway starts on Triage tasks by itself, for the add confirm (D144). Unknown until read.
  const [orchestration] = usePoll(() => (loaded ? Promise.resolve(null) : tasks.orchestration()), null, [tasks, loaded]);
  const autoDecompose = orchestration.status === 'ok' ? (orchestration.value?.autoDecompose ?? null) : null;
  const [problem, setProblem] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const asking = useRef(false);
  const committing = useRef(false);

  const set = (patch: Partial<TaskDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setProblem(null);
  };

  const save = () => {
    if (asking.current || saving) return;
    const stop = taskDraftProblem(draft);
    if (stop) return setProblem(stop);
    let changes: string[];
    if (original) {
      changes = describeTaskChanges(original, draft);
      if (changes.length === 0) return setProblem('Nothing changed.');
    } else {
      changes = [...(draft.priority.trim() && draft.priority.trim() !== '0' ? [`Priority: ${draft.priority.trim()}`] : []), ...(draft.body.trim() ? ['With a description'] : [])];
    }
    const c = taskConfirm(original ? 'save' : 'create', { gateway: gatewayName, title: original?.title ?? draft.title, changes, autoDecompose });
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      c.title,
      c.body,
      [
        { text: 'Cancel', style: 'cancel', onPress: done },
        {
          text: c.button,
          onPress: () => {
            done();
            void commit();
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const commit = async () => {
    if (committing.current) return;
    committing.current = true;
    setSaving(true);
    setRefusal(null);
    try {
      if (original) setOriginal(await tasks.update(original.id, taskEdits(original, draft), board));
      else await tasks.create(draft, board);
      haptic.success();
      router.back();
    } catch (e) {
      haptic.error();
      setRefusal((e as Error).message);
    } finally {
      committing.current = false;
      setSaving(false);
    }
  };

  return (
    <ServerPage>
      <Stack.Screen options={{ title: original ? 'Edit task' : 'New task' }} />
      {demo ? <DemoNote /> : null}
      {refusal ? (
        <View accessibilityRole="alert" style={[server.notice, { borderWidth: 1, borderColor: t.error }]}>
          <Text style={server.noticeTitle}>{original ? 'Not saved' : 'Not added'}</Text>
          <Text selectable style={server.small}>
            {refusal}
          </Text>
        </View>
      ) : null}
      <Card>
        <Field label="Title">
          <TextInput value={draft.title} onChangeText={(v) => set({ title: v })} placeholder="Rotate the backup key" placeholderTextColor={t.muted} accessibilityLabel="Title" maxLength={500} style={styles.input} />
        </Field>
        <Field label="Description" hint="What the agent that picks this up should know.">
          <TextInput
            value={draft.body}
            onChangeText={(v) => set({ body: v })}
            placeholder="Details, links, what done looks like."
            placeholderTextColor={t.muted}
            multiline
            accessibilityLabel="Description"
            maxLength={20000}
            style={[styles.input, styles.body]}
          />
        </Field>
        <Field label="Priority" hint="A whole number. Higher goes first; 0 is normal.">
          <TextInput
            value={draft.priority}
            onChangeText={(v) => set({ priority: v })}
            keyboardType="numbers-and-punctuation"
            accessibilityLabel="Priority"
            maxLength={7}
            style={[styles.input, { fontFamily: font.mono, width: 120 }]}
          />
        </Field>
      </Card>
      <Text style={server.small}>
        {original
          ? 'The agent, column and links stay as they are. Move a task from its own screen.'
          : 'A new task goes to Triage with no agent, so nothing starts on it. Move it to Ready from its screen when it should be worked on.'}
      </Text>
      {problem ? (
        <Text accessibilityRole="alert" style={[server.small, { color: t.error }]}>
          {problem}
        </Text>
      ) : null}
      <Button label={original ? 'Save' : 'Add task'} busy={saving} onPress={save} />
    </ServerPage>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const styles = useStyles();
  const server = useServerStyles();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {hint ? <Text style={server.small}>{hint}</Text> : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    label: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    input: {
      minHeight: 48,
      borderRadius: radius.input,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.fieldBg,
      color: t.text,
      fontFamily: font.medium,
      fontSize: 16,
      paddingHorizontal: 14,
    },
    body: { minHeight: 120, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' },
  }),
);
