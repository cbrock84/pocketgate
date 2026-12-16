import { router, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';

import { chatTasksLine, tasksForChat, type KanbanSource, type KanbanTask } from '../core/kanban';
import { usePoll } from './serverKit';
import { font, radius, themed, useTheme } from './theme';

/**
 * How often a chat looks at the board again while it is open and on screen.
 * The whole board comes back each time, so it is read seldom: the line is a
 * pointer to the board, not a live view of it.
 */
const POLL_MS = 5 * 60_000;

async function chatTasks(source: KanbanSource, chatId: string): Promise<KanbanTask[]> {
  // A gateway without Kanban is asked once in a while, not on every chat (KanbanSource.offered).
  if (!(await source.offered())) return [];
  const board = await source.board();
  return board ? tasksForChat(board, chatId) : [];
}

/**
 * Whether the gateway in use has a Kanban board, for showing the way to Tasks
 * only where they exist (D141). False until known, and when the read fails;
 * asked again each time the screen comes into view, so a board turned on later shows up.
 */
export function useTasksOffered(source: KanbanSource | undefined): boolean {
  const focused = useIsFocused();
  const [answer, setAnswer] = useState<{ source: KanbanSource; offered: boolean } | null>(null);
  // Asked again each time the screen comes into view; the client's own cache bounds the requests.
  useEffect(() => {
    if (!source || !focused) return;
    let live = true;
    source.offered().then(
      (offered) => live && setAnswer({ source, offered }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [source, focused]);
  return answer !== null && answer.source === source ? answer.offered : false;
}

/**
 * The Kanban tasks this chat made, as one line above the message box (1.4,
 * D76). Not the agent's own to-do list (TaskList): these are board tasks, and
 * the line says so. Draws nothing when the chat made none, the gateway has no
 * Kanban board, or the board can't be read.
 */
export function ChatTasks({ source, chatId, title }: { source: KanbanSource; chatId: string; title: string }) {
  const styles = useStyles();
  const t = useTheme();
  // Read only while the chat is on screen: a chat left open under another screen doesn't keep reading the board.
  const focused = useIsFocused();
  const [loaded] = usePoll(() => chatTasks(source, chatId), POLL_MS, [source, chatId], focused);
  const line = loaded.status === 'ok' ? chatTasksLine(loaded.value) : null;
  if (!line) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint="Opens the Kanban tasks made from this chat"
      onPress={() => router.push({ pathname: '/server/tasks', params: { chat: chatId, title } })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
    >
      <Text style={[styles.mark, { color: t.accent }]}>▦</Text>
      <Text numberOfLines={1} style={styles.text}>
        {line}
      </Text>
      <Text style={styles.chev}>›</Text>
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 44,
      paddingHorizontal: 12,
      marginBottom: 8,
      backgroundColor: t.surface,
      borderRadius: radius.input,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
    },
    mark: { fontSize: 13, width: 28, textAlign: 'center' },
    text: { flex: 1, fontFamily: font.medium, fontSize: 14, color: t.text },
    chev: { fontSize: 16, color: t.muted },
  }),
);
