import { useState } from 'react';
import { ActivityIndicator, LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';

import type { StepsRow } from '../core/rows';
import { useReduceMotion } from './motion';
import { themed, useTheme, font, mono } from './theme';

const STATUS_WORD = { running: 'running', done: 'done', failed: 'failed' } as const;

/** One chip per turn for the agent's tool calls; tap to see each call and its output. */
export function StepsChip({ row }: { row: StepsRow }) {
  const styles = useStyles();
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const reduceMotion = useReduceMotion();
  const toggle = () => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen((o) => !o);
  };
  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.label}, ${STATUS_WORD[row.status]}`}
        accessibilityState={{ expanded: open }}
        onPress={toggle}
        hitSlop={6}
        style={({ pressed }) => [styles.chip, pressed && { opacity: 0.8 }]}
      >
        <StatusMark status={row.status} />
        <Text numberOfLines={1} style={[styles.label, mono]}>
          {row.label}
        </Text>
        <Text style={styles.caret}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      {open ? (
        <View style={styles.panel}>
          {row.steps.map((step) => (
            <View key={step.id} style={styles.step}>
              <View style={styles.stepHead}>
                <StatusMark status={step.status} />
                <Text style={styles.stepTool}>{step.tool}</Text>
              </View>
              {step.args ? (
                <Text selectable style={[styles.code, mono, { color: t.codeText }]}>
                  $ {step.args}
                </Text>
              ) : null}
              {step.result ? (
                <Text selectable numberOfLines={14} style={[styles.code, mono, { color: t.codeMuted }]}>
                  {step.result}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function StatusMark({ status }: { status: StepsRow['status'] }) {
  const styles = useStyles();
  const t = useTheme();
  if (status === 'running') return <ActivityIndicator size="small" color={t.accent} />;
  return <View style={[styles.dot, { backgroundColor: status === 'failed' ? t.error : t.success }]} />;
}

const useStyles = themed((t) =>
  StyleSheet.create({
  wrap: { alignSelf: 'flex-start', maxWidth: '100%', marginVertical: 6, gap: 8 },
  chip: {
    borderWidth: 1,
    borderColor: t.chipBorder,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: t.chipBg,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  label: { flexShrink: 1, fontSize: 13, color: t.text },
  caret: { fontSize: 11, color: t.muted },
  dot: { width: 8, height: 8, borderRadius: 4 },
  panel: { backgroundColor: t.surface, borderRadius: 16, borderWidth: 1, borderColor: t.surfaceBorder, padding: 12, gap: 12 },
  step: { gap: 6 },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepTool: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
  code: { fontSize: 12.5, lineHeight: 18, backgroundColor: t.codeBg, borderRadius: 8, padding: 8 },
  }),
);
