import { useState } from 'react';
import { LayoutAnimation, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { todoSummary, type TodoItem } from '../core/todos';
import { haptic } from './haptics';
import { useReduceMotion } from './motion';
import { font, radius, themed, useTheme } from './theme';

const MARK: Record<TodoItem['status'], string> = { pending: '○', in_progress: '◐', completed: '●', cancelled: '–' };

/**
 * The agent's task list, pinned above the message box while it works (1.2).
 * One line by default; tap to see every item. Read-only: the agent owns it.
 */
export function TaskList({ items }: { items: TodoItem[] }) {
  const styles = useStyles();
  const t = useTheme();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState(false);
  const { done, total, current } = todoSummary(items);
  const label = `Tasks ${done} of ${total}${current ? ` · ${current}` : ''}`;
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        accessibilityHint={open ? 'Hides the task list' : 'Shows every task'}
        onPress={() => {
          if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          haptic.tap();
          setOpen((o) => !o);
        }}
        style={({ pressed }) => [styles.head, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.bar} importantForAccessibility="no">
          <View style={[styles.fill, { width: `${total ? Math.round((done / total) * 100) : 0}%` }]} />
        </View>
        <Text numberOfLines={1} style={styles.headText}>
          <Text style={styles.count}>
            {done}/{total}
          </Text>
          {current ? `  ${current}` : '  Tasks'}
        </Text>
        <Text style={styles.chev}>{open ? '▾' : '▴'}</Text>
      </Pressable>
      {open ? (
        <ScrollView style={styles.list} nestedScrollEnabled>
          {items.map((i) => (
            <View key={i.id} style={[styles.item, i.parent ? styles.child : null]} accessible accessibilityLabel={`${i.content}, ${i.status.replace('_', ' ')}`}>
              <Text style={[styles.mark, { color: i.status === 'in_progress' ? t.accent : i.status === 'completed' ? t.success : t.muted }]}>{MARK[i.status]}</Text>
              <Text style={[styles.itemText, (i.status === 'completed' || i.status === 'cancelled') && styles.doneText, i.status === 'cancelled' && styles.cancelled]}>
                {i.content}
              </Text>
            </View>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    wrap: { backgroundColor: t.surface, borderRadius: radius.input, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, marginBottom: 8, overflow: 'hidden' },
    head: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12 },
    bar: { width: 28, height: 4, borderRadius: 2, backgroundColor: t.raised, overflow: 'hidden' },
    fill: { height: 4, backgroundColor: t.accent },
    headText: { flex: 1, fontFamily: font.medium, fontSize: 14, color: t.text },
    count: { fontFamily: font.bold, color: t.muted },
    chev: { fontSize: 12, color: t.muted },
    list: { maxHeight: 220, paddingHorizontal: 12, paddingBottom: 8 },
    item: { flexDirection: 'row', gap: 10, paddingVertical: 5 },
    child: { paddingLeft: 20 },
    mark: { fontSize: 13, lineHeight: 20, width: 14, textAlign: 'center' },
    itemText: { flex: 1, fontSize: 14, lineHeight: 20, color: t.text },
    doneText: { color: t.muted },
    cancelled: { textDecorationLine: 'line-through' },
  }),
);
