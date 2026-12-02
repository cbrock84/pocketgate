import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { haptic } from './haptics';
import { holdEasing, useReduceMotion, useScreenReader } from './motion';
import { themed, font, radius } from './theme';
import { useHover } from './useHover';

export const HOLD_MS = 600;
/** How long a first tap stays armed before it needs tapping again. */
export const ARM_MS = 5000;

interface Props {
  label: string;
  /** Shown while the person is holding. */
  holdingLabel?: string;
  /** Shown after a first tap, until the second tap or the timeout. */
  armedLabel?: string;
  disabled?: boolean;
  /** Never confirm on one activation, even with a screen reader (G174: the command hides characters). */
  strict?: boolean;
  onConfirm(): void;
}

/**
 * Hold to confirm, or tap twice (D14).
 *
 * Holding is the quick path. Tapping arms the button and a second tap within a
 * few seconds confirms, which is what Full Keyboard Access, Switch Control and
 * Voice Control can do: React Native cannot detect those, so the two-step path
 * is open to everyone. A single stray touch still cannot run a command. A
 * screen reader user activates it once: VoiceOver and TalkBack already demand
 * a deliberate double tap (D7).
 */
export function HoldButton({ label, holdingLabel = 'Keep holding…', armedLabel = 'Tap again to allow', disabled, strict, onConfirm }: Props) {
  const styles = useStyles();
  const fill = useRef(new Animated.Value(0)).current;
  const holding = useRef(false);
  const fired = useRef(false);
  const [armed, setArmed] = useState(false);
  const screenReader = useScreenReader();
  const quick = screenReader && !strict;
  const reduceMotion = useReduceMotion();
  const [hovered, hover] = useHover();

  useEffect(() => () => fill.stopAnimation(), [fill]);

  // Re-arm when the button is enabled again, for example after a failed approval.
  useEffect(() => {
    if (disabled) return;
    fired.current = false;
    holding.current = false;
    setArmed(false);
    fill.setValue(0);
  }, [disabled, fill]);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  const confirm = () => {
    if (fired.current) return;
    fired.current = true;
    setArmed(false);
    haptic.success();
    onConfirm();
  };

  const start = () => {
    if (disabled || quick || armed) return;
    holding.current = true;
    fired.current = false;
    haptic.light();
    Animated.timing(fill, { toValue: 1, duration: HOLD_MS, easing: holdEasing, useNativeDriver: false }).start(({ finished }) => {
      if (finished && holding.current) confirm();
    });
  };

  const cancel = () => {
    holding.current = false;
    if (fired.current || armed) return;
    fill.stopAnimation();
    Animated.timing(fill, { toValue: 0, duration: reduceMotion ? 0 : 180, useNativeDriver: false }).start();
  };

  const press = () => {
    if (disabled || fired.current) return;
    if (quick || armed) return confirm();
    // A short tap, or a keyboard, switch or voice activation: arm and ask for a second one.
    fill.stopAnimation();
    fill.setValue(0);
    setArmed(true);
    haptic.tap();
    AccessibilityInfo.announceForAccessibility(`${armedLabel}.`);
  };

  const width = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });
  const shown = armed ? armedLabel : label;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={shown}
      accessibilityHint={
        quick ? 'Runs the command once.' : armed ? 'Activate again to run the command once.' : 'Hold, or activate twice, to run the command once.'
      }
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={start}
      onPressOut={cancel}
      onPress={press}
      {...hover}
      style={[styles.track, armed && styles.armed, hovered && !armed && styles.hovered, disabled && { opacity: 0.5 }]}
    >
      <Animated.View style={[styles.fill, { width }]} />
      <View style={styles.center} pointerEvents="none">
        <Text style={styles.label} maxFontSizeMultiplier={1.8}>
          {shown}
        </Text>
      </View>
      {armed ? null : <HoldHint fill={fill} text={holdingLabel} />}
    </Pressable>
  );
}

function HoldHint({ fill, text }: { fill: Animated.Value; text: string }) {
  const styles = useStyles();
  const opacity = fill.interpolate({ inputRange: [0, 0.08, 0.95, 1], outputRange: [0, 1, 1, 0] });
  return (
    <Animated.Text pointerEvents="none" maxFontSizeMultiplier={1.4} style={[styles.hint, { opacity }]}>
      {text}
    </Animated.Text>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    track: {
      minHeight: 56,
      paddingVertical: 14,
      borderRadius: radius.button,
      backgroundColor: t.amberSoft,
      overflow: 'hidden',
      justifyContent: 'center',
    },
    armed: { backgroundColor: t.amber, borderWidth: 2, borderColor: t.amberInk },
    hovered: { borderWidth: 1, borderColor: t.amber },
    fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: t.amber },
    center: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
    label: { fontFamily: font.heavy, fontSize: 17, color: t.amberInk, textAlign: 'center' },
    hint: {
      position: 'absolute',
      bottom: 4,
      alignSelf: 'center',
      fontFamily: font.semibold,
      fontSize: 11,
      color: t.amberInk,
    },
  }),
);
