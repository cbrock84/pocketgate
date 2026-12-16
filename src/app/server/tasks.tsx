import { router, Stack, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { boardForChat, columnLabel, type KanbanBoard, type KanbanColumn, type KanbanSource, type KanbanTask } from '../../core/kanban';
import { Button } from '../../ui/Button';
import { DemoNote, Loading, Notice, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, radius, themed, useTheme } from '../../ui/theme';
import { useLayout } from '../../ui/useLayout';

/** How often the board is read again while it is open. Pull to refresh reads it at once. */
const POLL_MS = 30_000;

/**
 * Tasks: the Hermes Kanban board (1.4, D76). Reached from the Chats menu and
 * Settings' Gateway section, not a tab (D82). A phone shows one column at a
 * time, picked from a row of columns; a wide window shows them side by side.
 * With `chat`, only the tasks made from that chat.
 */
export default function TasksScreen() {
  const params = useLocalSearchParams<{ chat?: string; title?: string }>();
  const { server, demo } = useServerSource();
  const tasks = server?.tasks;
  if (!tasks) {
    return (
      <ServerPage>
        <Notice title="Not available in Basic mode" body="Tasks come from the Hermes dashboard. Add this gateway again with its dashboard address to see them." />
      </ServerPage>
    );
  }
  return <Board tasks={tasks} demo={demo} chat={params.chat ?? null} chatTitle={params.title ?? null} />;
}

function Board({ tasks, demo, chat, chatTitle }: { tasks: KanbanSource; demo: boolean; chat: string | null; chatTitle: string | null }) {
  const t = useTheme();
  const styles = useStyles();
  const server = useServerStyles();
  const { mode } = useLayout();
  const [slug, setSlug] = useState<string | null>(null);
  const [boards] = usePoll(() => tasks.boards(), null, [tasks]);
  // Read only while on screen; back from a task or the editor, it reads at once and shows what changed.
  const focused = useIsFocused();
  const [loaded, reload] = usePoll(() => tasks.board(slug), POLL_MS, [tasks, slug], focused);
  const [picked, setPicked] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const board: KanbanBoard | null = loaded.status === 'ok' && loaded.value ? (chat ? boardForChat(loaded.value, chat) : loaded.value) : null;
  const columns = board?.columns ?? [];
  // The picked column, else the first that has tasks and isn't Done, else the first.
  const shown = useMemo(
    () => columns.find((c) => c.key === picked) ?? columns.find((c) => c.tasks.length > 0 && c.key !== 'done') ?? columns.find((c) => c.tasks.length > 0) ?? columns[0],
    [columns, picked],
  );
  const choices = boards.status === 'ok' && boards.value ? boards.value : [];
  const total = columns.reduce((n, c) => n + c.tasks.length, 0);
  const title = chat ? 'Tasks from this chat' : 'Tasks';

  const open = (task: KanbanTask) => router.push({ pathname: '/server/task', params: { id: task.id, ...(slug ? { board: slug } : {}) } });
  const refresh = () => {
    setRefreshing(true);
    void reload().finally(() => setRefreshing(false));
  };

  if (loaded.status === 'loading') return <ServerPage><Stack.Screen options={{ title }} /><Loading label="Loading tasks" /></ServerPage>;
  if (loaded.status === 'error') {
    return (
      <ServerPage onRefresh={reload}>
        <Stack.Screen options={{ title }} />
        <Notice title="Couldn’t load tasks" body={loaded.message} />
        {/* A picked board the gateway won't open (archived, gone): a way back to the one it opens by default. */}
        {slug ? <Button label="Show the current board" variant="secondary" onPress={() => setSlug(null)} /> : null}
      </ServerPage>
    );
  }
  if (!loaded.value) {
    return (
      <ServerPage onRefresh={reload}>
        <Stack.Screen options={{ title }} />
        <Notice title="Tasks aren’t offered here" body="This gateway’s Hermes has no Kanban board, or its Kanban plugin is turned off. Hermes 1.0 and later include it." />
      </ServerPage>
    );
  }

  const header = (
    <View style={{ gap: 12 }}>
      {demo ? <DemoNote /> : null}
      {loaded.staleError ? <Text style={server.small}>Couldn’t refresh: {loaded.staleError}</Text> : null}
      {chat ? (
        <Text style={server.small}>
          {chatTitle ? `Made from “${chatTitle}”. ` : ''}The agent adds these to the board while it works. Tasks made elsewhere are on the full board.
        </Text>
      ) : null}
      {choices.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Board">
          {choices.map((b) => {
            const on = slug ? b.slug === slug : b.current;
            return (
              <Pressable key={b.slug} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setSlug(b.current ? null : b.slug)} style={[styles.chip, on && { backgroundColor: t.raised, borderColor: t.accent }]}>
                <Text style={[styles.chipText, on && { color: t.text }]}>{b.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {total === 0 ? <Notice title="No tasks" body={chat ? 'Nothing on the board was made from this chat.' : 'The board is empty. Add a task, or ask your agent to put work on the board.'} /> : null}
    </View>
  );
  const add = !chat ? <Button label="Add task" variant="secondary" onPress={() => router.push({ pathname: '/server/task-edit', params: slug ? { board: slug } : {} })} /> : null;

  // A wide window: every column side by side, each scrolling on its own.
  if (mode === 'twoPane' && total > 0) {
    return (
      <View style={[server.flex, { paddingTop: 16, gap: 12 }]}>
        <Stack.Screen options={{ title }} />
        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          {header}
          {add ? <View style={{ alignSelf: 'flex-start', minWidth: 200 }}>{add}</View> : null}
        </View>
        <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 12, paddingBottom: 16 }}>
          {columns.map((c) => (
            <View key={c.key} style={styles.lane}>
              <Text accessibilityRole="header" style={server.cardTitle}>
                {c.label} · {c.tasks.length}
              </Text>
              <ScrollView contentContainerStyle={{ gap: 8 }} refreshControl={<RefreshControl tintColor={t.muted} refreshing={refreshing} onRefresh={refresh} />}>
                {c.tasks.map((task) => (
                  <TaskRow key={task.id} task={task} showStatus={false} onPress={() => open(task)} />
                ))}
                {c.tasks.length === 0 ? <Text style={server.small}>None</Text> : null}
              </ScrollView>
            </View>
          ))}
        </ScrollView>
      </View>
    );
  }

  return (
    <ServerPage onRefresh={reload}>
      <Stack.Screen options={{ title }} />
      {header}
      {total > 0 ? <ColumnPicker columns={columns} shown={shown?.key ?? null} onPick={setPicked} /> : null}
      {total > 0 && shown ? (
        <View style={{ gap: 8 }} accessibilityLabel={`${shown.label}, ${shown.tasks.length} ${shown.tasks.length === 1 ? 'task' : 'tasks'}`}>
          {shown.tasks.map((task) => (
            <TaskRow key={task.id} task={task} showStatus={false} onPress={() => open(task)} />
          ))}
          {shown.tasks.length === 0 ? <Text style={[server.small, { paddingHorizontal: 4 }]}>No tasks in {shown.label}.</Text> : null}
        </View>
      ) : null}
      {add}
    </ServerPage>
  );
}

/** One chip per column with its count. The row scrolls sideways on a narrow phone. */
function ColumnPicker({ columns, shown, onPick }: { columns: KanbanColumn[]; shown: string | null; onPick: (key: string) => void }) {
  const t = useTheme();
  const styles = useStyles();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} accessibilityRole="tablist">
      {columns.map((c) => {
        const on = c.key === shown;
        return (
          <Pressable
            key={c.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${c.label}, ${c.tasks.length}`}
            onPress={() => onPick(c.key)}
            style={[styles.chip, on && { backgroundColor: t.raised, borderColor: t.accent }]}
          >
            <Text style={[styles.chipText, on && { color: t.text }]}>
              {c.label} <Text style={styles.count}>{c.tasks.length}</Text>
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function TaskRow({ task, showStatus, onPress }: { task: KanbanTask; showStatus: boolean; onPress: () => void }) {
  const styles = useStyles();
  const t = useTheme();
  const facts = [
    showStatus ? columnLabel(task.status) : null,
    task.priority !== 0 ? `Priority ${task.priority}` : null,
    task.assignee ?? 'No agent yet',
    task.progress ? `${task.progress.done}/${task.progress.total} done` : null,
    task.commentCount > 0 ? `${task.commentCount} ${task.commentCount === 1 ? 'comment' : 'comments'}` : null,
  ].filter(Boolean);
  const line = facts.join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${task.title}. ${showStatus ? '' : `${columnLabel(task.status)}. `}${line}`}
      accessibilityHint="Opens the task"
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.rowTitle} numberOfLines={2}>
          {task.title}
        </Text>
        <Text style={styles.rowLine} numberOfLines={1}>
          {line}
        </Text>
        {task.summary && task.status === 'done' ? (
          <Text style={styles.rowLine} numberOfLines={2}>
            {task.summary}
          </Text>
        ) : null}
      </View>
      <Text style={{ color: t.muted, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    chips: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
    chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.input, borderWidth: 1, borderColor: t.controlBorder, alignItems: 'center', justifyContent: 'center' },
    chipText: { fontFamily: font.semibold, fontSize: 15, color: t.muted },
    count: { fontFamily: font.mono, fontSize: 14 },
    row: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: t.surface,
      borderRadius: radius.card,
      borderWidth: 1,
      borderColor: t.surfaceBorder,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    rowTitle: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    rowLine: { fontSize: 13, lineHeight: 18, color: t.muted },
    lane: { width: 300, gap: 10, flexShrink: 0 },
  }),
);
