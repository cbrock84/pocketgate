import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  columnLabel,
  DONE_NOTE,
  doneEdits,
  doneNoteProblem,
  moveTargets,
  taskConfirm,
  taskHasChildren,
  type KanbanSource,
  type KanbanTaskDetail,
  type TaskAction,
} from '../../core/kanban';
import { formatAgo } from '../../core/serverStats';
import { Button } from '../../ui/Button';
import { haptic } from '../../ui/haptics';
import { Card, DemoNote, Loading, Notice, ServerPage, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, radius, themed, useTheme } from '../../ui/theme';

/** How many of a task's comments are shown, newest last. */
const COMMENTS_SHOWN = 20;

/** One task on the Kanban board (1.4, D76): its details, moves, edits, and the chat it came from. */
export default function TaskScreen() {
  const params = useLocalSearchParams<{ id?: string; board?: string }>();
  const { server, demo, gatewayName } = useServerSource();
  const tasks = server?.tasks;
  if (!tasks || !params.id) {
    return (
      <ServerPage>
        <Notice title="Not available" body="Tasks can be opened on a gateway added with its Hermes dashboard address." />
      </ServerPage>
    );
  }
  return <TaskView tasks={tasks} id={params.id} board={params.board ?? null} demo={demo} gatewayName={gatewayName} />;
}

function when(ms: number): string {
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

type Pending = { action: TaskAction; to?: string; note?: string };

function TaskView({ tasks, id, board, demo, gatewayName }: { tasks: KanbanSource; id: string; board: string | null; demo: boolean; gatewayName: string }) {
  const t = useTheme();
  const styles = useStyles();
  const server = useServerStyles();
  // Read only while on screen; back from the editor, it reads at once.
  const focused = useIsFocused();
  const [loaded, reload] = usePoll(() => tasks.task(id, board), 30_000, [tasks, id, board], focused);
  // Whether the gateway starts on Triage tasks by itself, for the confirms (D144). Unknown until read.
  const [orchestration] = usePoll(() => tasks.orchestration(), null, [tasks]);
  const [busy, setBusy] = useState<Pending | null>(null);
  const [note, setNote] = useState<{ title: string; body: string } | null>(null);
  // The note a Done move sends as the task's summary, while it is being written; null when not moving to Done.
  const [doneNote, setDoneNote] = useState<string | null>(null);
  const [doneProblem, setDoneProblem] = useState<string | null>(null);
  // A confirm on screen, or a change in flight: a second tap stacks nothing.
  const asking = useRef(false);

  if (loaded.status === 'loading') return <ServerPage><Loading label="Loading task" /></ServerPage>;
  if (loaded.status === 'error') return <ServerPage onRefresh={reload}><Notice title="Couldn’t load this task" body={loaded.message} /></ServerPage>;
  const detail: KanbanTaskDetail | null = loaded.value;
  if (!detail) return <ServerPage onRefresh={reload}><Notice title="Task not found" body="It is no longer on the gateway. It may have been deleted." /></ServerPage>;
  const task = detail.task;
  const now = Date.now();

  const perform = async (p: Pending) => {
    setBusy(p);
    setNote(null);
    try {
      if (p.action === 'move' && p.to === 'done') {
        await tasks.update(task.id, doneEdits(p.note ?? '', task.result), board);
        setDoneNote(null);
      } else if (p.action === 'move' && p.to) await tasks.update(task.id, { status: p.to }, board);
      else if (p.action === 'archive' || p.action === 'delete') {
        await (p.action === 'archive' ? tasks.archive(task.id, board) : tasks.remove(task.id, board));
        haptic.success();
        router.back();
        return;
      }
      haptic.success();
    } catch (e) {
      haptic.error();
      setNote({ title: 'The gateway refused', body: (e as Error).message });
    } finally {
      setBusy(null);
    }
    void reload();
  };

  const ask = (p: Pending) => {
    if (asking.current || busy) return;
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    const autoDecompose = orchestration.status === 'ok' ? (orchestration.value?.autoDecompose ?? null) : null;
    const c = taskConfirm(p.action, { gateway: gatewayName, title: task.title, to: p.to, from: task.status, autoDecompose, hasChildren: taskHasChildren(detail) });
    Alert.alert(
      c.title,
      c.body,
      [
        { text: 'Cancel', style: 'cancel', onPress: done },
        {
          text: c.button,
          style: c.destructive ? 'destructive' : 'default',
          onPress: () => {
            done();
            void perform(p);
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  // Done asks for a note first: Hermes won't mark a task done without one (kanban.ts).
  const pick = (to: string) => {
    if (to !== 'done') return ask({ action: 'move', to });
    setDoneProblem(null);
    setDoneNote((n) => n ?? DONE_NOTE);
  };
  const confirmDone = () => {
    const problem = doneNoteProblem(doneNote ?? '');
    if (problem) return setDoneProblem(problem);
    ask({ action: 'move', to: 'done', note: doneNote ?? '' });
  };

  const targets = moveTargets(task.status);
  const comments = detail.comments.slice(-COMMENTS_SHOWN);

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {loaded.staleError ? <Text style={server.small}>Couldn’t refresh: {loaded.staleError}</Text> : null}
      {note ? (
        <View accessibilityRole="alert" style={[server.notice, { borderWidth: 1, borderColor: t.error }]}>
          <Text style={server.noticeTitle}>{note.title}</Text>
          <Text selectable style={server.small}>
            {note.body}
          </Text>
        </View>
      ) : null}

      <Card>
        <Text accessibilityRole="header" selectable style={{ fontFamily: font.bold, fontSize: 19, color: t.text }}>
          {task.title}
        </Text>
        <Stat label="Column" value={columnLabel(task.status)} />
        <Stat label="Priority" value={String(task.priority)} />
        <Stat label="Agent" value={task.assignee ?? 'None yet'} />
        {task.progress ? <Stat label="Follow-on tasks" value={`${task.progress.done} of ${task.progress.total} done`} /> : null}
        {task.createdAt ? <Stat label="Added" value={`${formatAgo(task.createdAt, now)} · ${when(task.createdAt)}`} /> : null}
        {task.completedAt ? <Stat label="Finished" value={`${formatAgo(task.completedAt, now)} · ${when(task.completedAt)}`} /> : null}
        {task.chatId ? (
          <Button label="Open the chat it came from" variant="secondary" onPress={() => router.push({ pathname: '/chat/[id]', params: { id: task.chatId!, title: '' } })} />
        ) : null}
      </Card>

      <Card title="Description">
        <Text selectable style={{ fontSize: 16, lineHeight: 23, color: task.body ? t.text : t.muted }}>
          {task.body || 'No description.'}
        </Text>
      </Card>

      {task.summary ? (
        <Card title="Latest handoff">
          <Text selectable style={{ fontSize: 15, lineHeight: 22, color: t.text }}>
            {task.summary}
          </Text>
        </Card>
      ) : null}
      {task.result && task.result !== task.summary ? (
        <Card title="Result">
          <Text selectable style={{ fontSize: 15, lineHeight: 22, color: t.text }}>
            {task.result}
          </Text>
        </Card>
      ) : null}

      {detail.linked.length > 0 ? (
        <Card title="Linked tasks">
          {detail.linked.map((l) => (
            <Pressable
              key={l.id}
              accessibilityRole="button"
              accessibilityLabel={`${l.relation === 'parent' ? 'Comes before' : 'Comes after'}: ${l.title}, ${columnLabel(l.status)}`}
              onPress={() => router.push({ pathname: '/server/task', params: { id: l.id, ...(board ? { board } : {}) } })}
              style={({ pressed }) => [styles.link, pressed && { opacity: 0.6 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.linkTitle} numberOfLines={1}>
                  {l.title}
                </Text>
                <Text style={server.small}>
                  {l.relation === 'parent' ? 'Comes before' : 'Comes after'} · {columnLabel(l.status)}
                </Text>
              </View>
              <Text style={{ color: t.muted, fontSize: 18 }}>›</Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {comments.length > 0 ? (
        <Card title="Comments">
          {detail.comments.length > comments.length ? <Text style={server.small}>The newest {comments.length} of {detail.comments.length}.</Text> : null}
          {comments.map((c) => (
            <View key={c.id} style={{ gap: 2 }}>
              <Text style={server.small}>
                {c.author}
                {c.at ? ` · ${formatAgo(c.at, now)}` : ''}
              </Text>
              <Text selectable style={{ fontSize: 15, lineHeight: 22, color: t.text }}>
                {c.body}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      {targets.length > 0 ? (
        <Card title="Move to">
          <View style={styles.chips}>
            {targets.map((to) => {
              const sending = busy?.action === 'move' && busy.to === to;
              return (
                <Pressable
                  key={to}
                  accessibilityRole="button"
                  accessibilityLabel={`Move to ${columnLabel(to)}`}
                  accessibilityState={{ busy: sending, disabled: !!busy }}
                  disabled={!!busy}
                  onPress={() => pick(to)}
                  style={({ pressed }) => [styles.chip, (pressed || sending) && { backgroundColor: t.raised, borderColor: t.accent }, !!busy && !sending && { opacity: 0.5 }]}
                >
                  <Text style={styles.chipText}>{sending ? 'Moving…' : columnLabel(to)}</Text>
                </Pressable>
              );
            })}
          </View>
          {task.status === 'running' ? <Text style={server.small}>An agent is working on this task. Moving it ends that work.</Text> : null}
        </Card>
      ) : null}

      {doneNote !== null && targets.includes('done') ? (
        <Card title="Move to Done">
          <Text style={server.small}>A short note on what was done. The gateway keeps it as the task’s summary, and won’t mark a task done without one.</Text>
          <TextInput
            value={doneNote}
            onChangeText={(v) => {
              setDoneNote(v);
              setDoneProblem(null);
            }}
            accessibilityLabel="Note for Done"
            maxLength={2000}
            multiline
            placeholderTextColor={t.muted}
            style={styles.input}
          />
          {doneProblem ? (
            <Text accessibilityRole="alert" style={[server.small, { color: t.error }]}>
              {doneProblem}
            </Text>
          ) : null}
          <Button label="Move to Done" busy={busy?.action === 'move' && busy.to === 'done'} disabled={!!busy} onPress={confirmDone} />
          <Button label="Cancel" variant="quiet" disabled={!!busy} onPress={() => setDoneNote(null)} />
        </Card>
      ) : null}

      <View style={{ gap: 10 }}>
        <Button
          label="Edit"
          variant="secondary"
          disabled={!!busy}
          onPress={() => router.push({ pathname: '/server/task-edit', params: { id: task.id, ...(board ? { board } : {}) } })}
        />
        <Button label="Archive" variant="secondary" busy={busy?.action === 'archive'} disabled={!!busy} onPress={() => ask({ action: 'archive' })} />
        <Button label="Delete" variant="quiet" busy={busy?.action === 'delete'} disabled={!!busy} onPress={() => ask({ action: 'delete' })} />
      </View>
    </ServerPage>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.input, borderWidth: 1, borderColor: t.controlBorder, alignItems: 'center', justifyContent: 'center' },
    chipText: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 },
    linkTitle: { fontFamily: font.semibold, fontSize: 15, color: t.text },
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
      paddingVertical: 12,
      textAlignVertical: 'top',
    },
  }),
);
