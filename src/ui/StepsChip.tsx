import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';

import { looksLikeDiff, parseDiffShown } from '../core/diffs';
import type { StepsRow, ToolItem } from '../core/rows';
import { DiffCard } from './DiffCard';
import { haptic } from './haptics';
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
    haptic.tap();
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
            <Step key={step.id} step={step} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function seconds(value: number): string {
  if (value < 1) return `${Math.round(value * 1000)} ms`;
  return value < 60 ? `${Math.round(value * 10) / 10} s` : `${Math.floor(value / 60)} min ${Math.round(value % 60)} s`;
}

/** One tool call: what was run, what came back, how long it took. Output is capped until asked for. */
function Step({ step }: { step: ToolItem }) {
  const styles = useStyles();
  const t = useTheme();
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const input = step.input ?? step.args;
  const output = step.output ?? step.result;
  // A patch step's output that is a unified diff shows as a diff card.
  const shown = useMemo(() => (output && step.status !== 'running' && looksLikeDiff(output) ? parseDiffShown(output) : { files: [], omitted: 0 }), [output, step.status]);
  const diff = shown.files;
  const long = diff.length === 0 && !!output && (output.length > 700 || output.split('\n').length > 14);
  return (
    <View style={styles.step}>
      <View style={styles.stepHead}>
        <StatusMark status={step.status} />
        <Text style={styles.stepTool}>{step.tool}</Text>
        {step.seconds !== undefined ? <Text style={styles.stepTime}>{seconds(step.seconds)}</Text> : null}
        <View style={{ flex: 1 }} />
        {output ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copied ? 'Copied' : 'Copy output'}
            hitSlop={10}
            onPress={() =>
              void Clipboard.setStringAsync(output).then(
                () => {
                  haptic.tap();
                  setCopied(true);
                },
                () => haptic.error(),
              )
            }
            style={({ pressed }) => pressed && { opacity: 0.6 }}
          >
            <Text style={styles.stepAction}>{copied ? 'Copied' : 'Copy'}</Text>
          </Pressable>
        ) : null}
      </View>
      {input ? (
        <Text selectable style={[styles.code, mono, { color: t.codeText }]}>
          {step.input ? input : `$ ${input}`}
        </Text>
      ) : null}
      {diff.length > 0 ? (
        <DiffCard files={diff} omitted={shown.omitted} source={output!} />
      ) : output ? (
        <Text selectable numberOfLines={all ? undefined : 14} style={[styles.code, mono, { color: t.codeMuted }]}>
          {output}
        </Text>
      ) : null}
      {long ? (
        <Pressable accessibilityRole="button" hitSlop={10} onPress={() => setAll((v) => !v)} style={({ pressed }) => pressed && { opacity: 0.6 }}>
          <Text style={styles.stepAction}>{all ? 'Show less' : 'Show all output'}</Text>
        </Pressable>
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
  stepTime: { fontSize: 13, color: t.muted },
  stepAction: { fontFamily: font.semibold, fontSize: 13, color: t.link },
  code: { fontSize: 12.5, lineHeight: 18, backgroundColor: t.codeBg, borderRadius: 8, padding: 8 },
  }),
);
