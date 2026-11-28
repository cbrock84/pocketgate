import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { holdEasing, useScreenReader } from './motion';
import { themed, useTheme, font, radius } from './theme';

export const HOLD_MS = 600;

interface Props {
  label: string;
  /** Shown while the person is holding. */
  holdingLabel?: string;
  disabled?: boolean;
  onConfirm(): void;
}

/**
 * Press and hold to confirm. A tap does nothing, so a stray touch on a sheet
 * that appeared under a thumb cannot run a command. A screen reader user
 * activates it directly: VoiceOver and TalkBack already demand a deliberate
 * double tap, and holding through them is unreliable.
 */
export function HoldButton({ label, holdingLabel = 'Keep holding…', disabled, onConfirm }: Props) {
  const styles = useStyles();
  const fill = useRef(new Animated.Value(0)).current;
  const holding = useRef(false);
  const fired = useRef(false);
  const screenReader = useScreenReader();

  useEffect(() => () => fill.stopAnimation(), [fill]);

  // Re-arm when the button is enabled again, for example after a failed approval.
  useEffect(() => {
    if (disabled) return;
    fired.current = false;
    holding.current = false;
    fill.setValue(0);
  }, [disabled, fill]);

  const confirm = () => {
    if (fired.current) return;
    fired.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    onConfirm();
  };

  const start = () => {
    if (disabled || screenReader) return;
    holding.current = true;
    fired.current = false;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    Animated.timing(fill, { toValue: 1, duration: HOLD_MS, easing: holdEasing, useNativeDriver: false }).start(({ finished }) => {
      if (finished && holding.current) confirm();
    });
  };

  const cancel = () => {
    holding.current = false;
    if (fired.current) return;
    fill.stopAnimation();
    Animated.timing(fill, { toValue: 0, duration: 180, useNativeDriver: false }).start();
  };

  const width = fill.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={screenReader ? 'Runs the command once.' : 'Press and hold to run the command once.'}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPressIn={start}
      onPressOut={cancel}
      onPress={screenReader ? confirm : undefined}
      style={[styles.track, disabled && { opacity: 0.5 }]}
    >
      <Animated.View style={[styles.fill, { width }]} />
      <View style={styles.center} pointerEvents="none">
        <Text style={styles.label}>{label}</Text>
      </View>
      <HoldHint fill={fill} text={holdingLabel} />
    </Pressable>
  );
}

function HoldHint({ fill, text }: { fill: Animated.Value; text: string }) {
  const styles = useStyles();
  const opacity = fill.interpolate({ inputRange: [0, 0.08, 0.95, 1], outputRange: [0, 1, 1, 0] });
  return (
    <Animated.Text pointerEvents="none" style={[styles.hint, { opacity }]}>
      {text}
    </Animated.Text>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  track: {
    minHeight: 56,
    borderRadius: radius.button,
    backgroundColor: t.amberSoft,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: t.amber },
  center: { alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: font.heavy, fontSize: 17, color: t.amberInk },
  hint: {
    position: 'absolute',
    bottom: 5,
    alignSelf: 'center',
    fontFamily: font.semibold,
    fontSize: 11,
    color: t.amberInk,
  },
  }),
);
