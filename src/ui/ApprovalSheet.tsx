import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Animated, findNodeHandle, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CARD_SHEET_WIDTH } from '../core/layout';
import { useKeyCommands } from '../platform/keyCommands';
import { haptic } from './haptics';
import { useLayout } from './useLayout';

import type { ApprovalChoice, ApprovalRequest } from '../core/events';
import { Button } from './Button';
import { GateGlyph } from './GateGlyph';
import { HoldButton } from './HoldButton';
import { riseEasing, useReduceMotion } from './motion';
import { themed, useTheme, font, mono, radius } from './theme';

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
 * what the agent may do later. On a wide window (iPad, an unfolded iPhone Duo,
 * a tablet) it is a centered card instead (D15). Dismissing it, by the scrim,
 * Escape or Android back, only hides it: nothing but Allow ever approves.
 */
export function ApprovalSheet({ approval, sending, where, onChoose, onDismiss }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const layout = useLayout();
  const card = layout.cardSheet;
  const rise = useRef(new Animated.Value(0)).current;
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  // Keep the last approval on screen while the sheet animates out.
  const [shown, setShown] = useState<ApprovalRequest | null>(approval);
  const visible = approval !== null;

  // A blocking prompt: feel it, hear it, and put the screen reader on it.
  const approvalKey = approval ? (approval.requestId ?? approval.command ?? 'approval') : null;
  useEffect(() => {
    if (!approvalKey) return;
    haptic.warning();
    const timer = setTimeout(() => {
      // findNodeHandle throws on web; announce there instead.
      const node = Platform.OS !== 'web' && titleRef.current ? findNodeHandle(titleRef.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
      else AccessibilityInfo.announceForAccessibility('Your agent wants to run a command.');
    }, 450);
    return () => clearTimeout(timer);
  }, [approvalKey]);

  useKeyCommands([{ input: 'escape', title: 'Decide later', run: onDismiss }], visible);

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
  const translateY = rise.interpolate({ inputRange: [0, 1], outputRange: card ? [24, 0] : [480, 0] });
  const scale = rise.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] });
  const motion = card ? { opacity: rise, transform: [{ translateY }, { scale }] } : { transform: [{ translateY }] };

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onRequestClose={onDismiss}
    >
      <Animated.View style={[styles.scrim, { opacity: rise }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Decide later" style={StyleSheet.absoluteFill} onPress={onDismiss} />
      </Animated.View>
      <View style={card ? styles.cardWrap : styles.sheetWrap} pointerEvents="box-none">
      <Animated.View
        accessibilityViewIsModal
        style={[
          card ? styles.card : styles.sheet,
          card ? { maxHeight: layout.height - insets.top - insets.bottom - 48 } : { paddingBottom: Math.max(insets.bottom, 16) + 8 },
          motion,
        ]}
      >
        {card ? null : <View style={styles.grabber} />}
        <ScrollView bounces={false} contentContainerStyle={styles.content}>
          <View style={styles.head}>
            <GateGlyph joint={t.surface} />
            <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { flex: 1 }]}>
              Your agent wants to run a command
            </Text>
          </View>

          {shown.command ? (
            <View style={styles.command}>
              <Text selectable style={[styles.commandText, mono]}>
                <Text style={{ color: t.codePrompt }}>$ </Text>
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
            {sending ? (
              <Text accessibilityLiveRegion="polite" style={styles.sending}>
                Sending your answer…
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </Animated.View>
      </View>
    </Modal>
  );
}

function Fact({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.fact, !last && styles.factDivider]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.scrim },
  sheetWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', alignItems: 'center' },
  cardWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: {
    width: CARD_SHEET_WIDTH,
    maxWidth: '100%',
    backgroundColor: t.surface,
    borderRadius: radius.sheet,
    borderWidth: 1,
    borderColor: t.surfaceBorder,
    overflow: 'hidden',
  },
  sheet: {
    width: '100%',
    maxHeight: '88%',
    backgroundColor: t.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: t.surfaceBorder,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: t.border, marginTop: 10 },
  content: { padding: 22, gap: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, color: t.text, letterSpacing: -0.4 },
  command: { backgroundColor: t.codeBg, borderRadius: radius.input, borderWidth: 1, borderColor: t.codeBorder, padding: 14 },
  commandText: { fontSize: 15, lineHeight: 22, color: t.codeText },
  facts: { backgroundColor: t.raised, borderRadius: 16, paddingHorizontal: 14 },
  fact: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2, paddingVertical: 12 },
  factDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
  factLabel: { minWidth: 56, fontFamily: font.semibold, fontSize: 14, color: t.muted },
  factValue: { flex: 1, minWidth: 160, fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.text },
  actions: { gap: 10, marginTop: 2 },
  sending: { textAlign: 'center', fontFamily: font.medium, fontSize: 14, color: t.muted },
  }),
);
