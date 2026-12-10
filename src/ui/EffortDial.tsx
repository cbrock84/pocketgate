import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { EFFORT_CHOICES, effortLabel, type Effort } from '../core/modelPicker';
import type { Gateway } from '../core/gateway';
import { haptic } from './haptics';
import { font, radius, themed } from './theme';

/**
 * How hard the agent thinks in this chat (Hermes `reasoning`, 1.2). Hidden
 * when the gateway can't report it, so an older Hermes never shows a control
 * that does nothing.
 */
export function EffortDial({ gateway, sessionId }: { gateway: Gateway; sessionId: string }) {
  const styles = useStyles();
  const [effort, setEffort] = useState<Effort | null | undefined>(undefined);
  const [scope, setScope] = useState<'chat' | 'default'>('chat');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Read again whenever the sheet comes back into view, so two sheets never disagree.
  useFocusEffect(
    useCallback(() => {
      let live = true;
      if (!gateway.getEffort) {
        setEffort(null);
        return;
      }
      gateway.getEffort(sessionId).then(
        (e) => {
          if (!live) return;
          setEffort(e?.level ?? null);
          if (e) setScope(e.scope);
        },
        () => live && setEffort(null),
      );
      return () => {
        live = false;
      };
    }, [gateway, sessionId]),
  );

  if (!gateway.setEffort || effort === null) return null;
  // Hold the dial's place while it loads so the list below does not jump.
  if (effort === undefined) return <View style={styles.placeholder} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;

  const choices = EFFORT_CHOICES.some((c) => c.id === effort) ? EFFORT_CHOICES : [...EFFORT_CHOICES, { id: effort, label: effortLabel(effort) }];

  const pick = async (next: Effort) => {
    if (next === effort || saving) return;
    const before = effort;
    haptic.tap();
    setEffort(next);
    setSaving(true);
    setError(null);
    try {
      await gateway.setEffort!(sessionId, next);
      setScope('chat');
    } catch (e) {
      haptic.error();
      setEffort(before);
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.block}>
      <Text style={styles.label}>Thinking</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="How hard the agent thinks in this chat" style={styles.segments}>
        {choices.map((c) => {
          const on = c.id === effort;
          return (
            <Pressable
              key={c.id}
              accessibilityRole="radio"
              accessibilityLabel={`Thinking: ${c.label}`}
              accessibilityState={{ checked: on, disabled: saving }}
              disabled={saving}
              onPress={() => void pick(c.id)}
              style={[styles.segment, on && styles.segmentOn]}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.segmentText, on && styles.segmentTextOn]}>
                {c.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[styles.hint, error ? styles.error : null]}>{error ??
          (scope === 'default'
            ? 'Your gateway’s default. Pick a level to set it for this chat only. More thinking is slower and uses more tokens.'
            : 'More thinking is slower and uses more tokens. Applies to this chat only.')}</Text>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    block: { gap: 8 },
    placeholder: { height: 124 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    segments: { flexDirection: 'row', backgroundColor: t.surface, borderRadius: radius.card, padding: 4, gap: 4 },
    segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.card - 4, paddingHorizontal: 4 },
    segmentOn: { backgroundColor: t.bg },
    segmentText: { fontFamily: font.semibold, fontSize: 14, color: t.muted },
    segmentTextOn: { color: t.text },
    hint: { fontSize: 13, lineHeight: 19, color: t.muted },
    error: { color: t.error },
  }),
);
