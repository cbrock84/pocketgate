import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ApprovalChoice, ApprovalRequest } from '../core/events';
import { Button } from './Button';
import { GateGlyph } from './GateGlyph';
import { HoldButton } from './HoldButton';
import { riseEasing, useReduceMotion } from './motion';
import { font, mono, radius, theme } from './theme';

interface Props {
  approval: ApprovalRequest | null;
  sending: boolean;
  /** The gateway host, for the "Where" row. */
  where: string;
  onChoose(choice: ApprovalChoice): void;
  /** Hide the sheet; the run keeps waiting and the transcript offers Review. */
  onDismiss(): void;
}

/**
 * The gate: a bottom sheet that holds a run until the person decides.
 * v1 offers only Allow once and Deny (D3), the two choices that cannot widen
 * what the agent may do later.
 */
export function ApprovalSheet({ approval, sending, where, onChoose, onDismiss }: Props) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const rise = useRef(new Animated.Value(0)).current;
  // Keep the last approval on screen while the sheet animates out.
  const [shown, setShown] = useState<ApprovalRequest | null>(approval);
  const visible = approval !== null;

  useEffect(() => {
    if (approval) setShown(approval);
    if (reduceMotion) {
      rise.setValue(visible ? 1 : 0);
      if (!visible) setShown(null);
      return;
    }
    Animated.timing(rise, {
      toValue: visible ? 1 : 0,
      duration: visible ? 420 : 220,
      easing: riseEasing,
      useNativeDriver: true,
    }).start(({ finished }) => finished && !visible && setShown(null));
  }, [approval, visible, reduceMotion, rise]);

  if (!shown) return null;
  const canAllow = shown.choices.includes('once');
  const translateY = rise.interpolate({ inputRange: [0, 1], outputRange: [480, 0] });

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onDismiss}>
      <Animated.View style={[styles.scrim, { opacity: rise }]}>
        <Pressable accessibilityLabel="Decide later" style={StyleSheet.absoluteFill} onPress={onDismiss} />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8, transform: [{ translateY }] }]}
      >
        <View style={styles.grabber} />
        <ScrollView bounces={false} contentContainerStyle={styles.content}>
          <View style={styles.head}>
            <GateGlyph />
            <View style={{ flex: 1 }}>
              <Text style={styles.kicker}>Needs you</Text>
              <Text accessibilityRole="header" style={styles.title}>
                Your agent wants to run a command
              </Text>
            </View>
          </View>

          {shown.command ? (
            <View style={styles.command}>
              <Text selectable style={[styles.commandText, mono]}>
                <Text style={{ color: theme.amber }}>$ </Text>
                {shown.command}
              </Text>
            </View>
          ) : null}

          <View style={styles.facts}>
            <Fact label="What" value={shown.description ?? 'Run a shell command on your server'} />
            <Fact label="Where" value={where} />
            <Fact label="Scope" value="This once. Asked again next time." last />
          </View>

          <View style={styles.actions}>
            {canAllow ? <HoldButton label="Hold to allow once" disabled={sending} onConfirm={() => onChoose('once')} /> : null}
            <Button label="Deny" variant="secondary" disabled={sending} onPress={() => onChoose('deny')} />
          </View>
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

function Fact({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.fact, !last && styles.factDivider]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(8, 6, 20, 0.62)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '88%',
    backgroundColor: theme.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: theme.border,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: theme.border, marginTop: 10 },
  content: { padding: 22, gap: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  kicker: { fontFamily: font.bold, fontSize: 13, color: theme.amber, textTransform: 'uppercase', letterSpacing: 1 },
  title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, color: theme.text, letterSpacing: -0.4 },
  command: { backgroundColor: theme.bg, borderRadius: radius.input, borderWidth: 1, borderColor: theme.border, padding: 14 },
  commandText: { fontSize: 15, lineHeight: 22, color: theme.text },
  facts: { backgroundColor: theme.raised, borderRadius: 16, paddingHorizontal: 14 },
  fact: { flexDirection: 'row', gap: 12, paddingVertical: 12 },
  factDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
  factLabel: { width: 56, fontFamily: font.semibold, fontSize: 14, color: theme.muted },
  factValue: { flex: 1, fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: theme.text },
  actions: { gap: 10, marginTop: 2 },
});
