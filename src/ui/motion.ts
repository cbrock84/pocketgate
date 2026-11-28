import { useEffect, useState } from 'react';
import { AccessibilityInfo, Easing } from 'react-native';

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

export function useScreenReader(): boolean {
  return useAccessibilityFlag(AccessibilityInfo.isScreenReaderEnabled, 'screenReaderChanged');
}
