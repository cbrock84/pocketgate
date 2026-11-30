import { useEffect, useState } from 'react';
import { AccessibilityInfo, Easing, Platform } from 'react-native';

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
