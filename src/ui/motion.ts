import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform } from 'react-native';

import { springFor } from '../core/gesture';

/** Exponential ease-out for anything that rises into place. */
export const riseEasing = Easing.out(Easing.exp);
/** The hold-to-allow fill: cubic-bezier(.16,1,.3,1). */
export const holdEasing = Easing.bezier(0.16, 1, 0.3, 1);

function useAccessibilityFlag(
  read: () => Promise<boolean>,
  event: 'reduceMotionChanged' | 'screenReaderChanged',
): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    read().then((v) => live && setOn(v), () => undefined);
    const sub = AccessibilityInfo.addEventListener(event, setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, [read, event]);
  return on;
}

export function useReduceMotion(): boolean {
  return useAccessibilityFlag(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');
}

// react-native-web cannot detect a screen reader and always answers true,
// which would let one click approve a command (D15). Treat web as no reader.
const readScreenReader = Platform.OS === 'web' ? () => Promise.resolve(false) : AccessibilityInfo.isScreenReaderEnabled;

export function useScreenReader(): boolean {
  return useAccessibilityFlag(readScreenReader, 'screenReaderChanged');
}

/** Settles without overshoot: sheets and rows coming to rest on their own. */
export const settleSpring = springFor(0.3, 1);
/** A little give, for a release that carries the finger's speed. */
export const flickSpring = springFor(0.35, 0.8);

/**
 * A control that answers the moment a finger lands, not when it lifts (D29):
 * it sinks slightly on touch-down and springs back on release. With Reduce
 * Motion on it does not move; the caller's pressed color is the feedback.
 */
export function usePressScale(to = 0.97) {
  const reduceMotion = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  return useMemo(
    () => ({
      scale,
      onPressIn: () => {
        if (reduceMotion) return;
        Animated.timing(scale, { toValue: to, duration: 90, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
      },
      onPressOut: () => {
        if (reduceMotion) return;
        Animated.spring(scale, { toValue: 1, ...springFor(0.25, 0.7), useNativeDriver: true }).start();
      },
    }),
    [scale, to, reduceMotion],
  );
}
