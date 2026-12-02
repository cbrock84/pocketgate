import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';

import { rubberBand, swipeRest } from '../core/gesture';
import { haptic } from './haptics';
import { flickSpring, settleSpring, useReduceMotion } from './motion';
import { themed, font } from './theme';

export interface SwipeAction {
  label: string;
  destructive?: boolean;
  onPress(): void;
}

const ACTION_WIDTH = 84;

/** Only one row is open at a time; opening another closes it. */
let closeOpenRow: (() => void) | null = null;

let lastSwipeAt = 0;

/**
 * True right after a swipe or a tap that closed a row. The row's own press
 * handler checks it, so the gesture that moved the row never also opens it.
 */
export function swipeJustHappened(): boolean {
  return Date.now() - lastSwipeAt < 350;
}

/** Close whichever row is open, for example when the list scrolls. */
export function closeSwipeRows(): void {
  closeOpenRow?.();
}

/**
 * A list row that slides left under the finger to show its actions (D29).
 * It follows the finger exactly, resists past the last button, and a short
 * flick is enough. The long-press menu and the screen reader actions on the
 * row stay; this is the quick path, not the only one.
 */
export function SwipeRow({ actions, children }: { actions: SwipeAction[]; children: ReactNode }) {
  const styles = useStyles();
  const reduceMotion = useReduceMotion();
  const x = useRef(new Animated.Value(0)).current;
  const now = useRef(0);
  const from = useRef(0);
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  const reduceRef = useRef(reduceMotion);
  reduceRef.current = reduceMotion;
  const width = actions.length * ACTION_WIDTH;
  const widthRef = useRef(width);
  widthRef.current = width;

  const rest = useRef((to: number, velocity = 0) => {
    const opening = to !== 0;
    if (opening && !openRef.current) haptic.tap();
    openRef.current = opening;
    setOpen(opening);
    now.current = to;
    if (opening) {
      if (closeOpenRow && closeOpenRow !== close.current) closeOpenRow();
      closeOpenRow = close.current;
    } else if (closeOpenRow === close.current) {
      closeOpenRow = null;
    }
    if (reduceRef.current) {
      Animated.timing(x, { toValue: to, duration: 120, useNativeDriver: true }).start();
      return;
    }
    Animated.spring(x, { toValue: to, velocity, ...(velocity ? flickSpring : settleSpring), useNativeDriver: true }).start();
  }).current;
  const close = useRef(() => rest(0));

  useEffect(
    () => () => {
      if (closeOpenRow === close.current) closeOpenRow = null;
    },
    [],
  );

  const pan = useMemo(
    () =>
      PanResponder.create({
        // An open row takes the next touch, so a tap on it closes it instead of opening the chat.
        onStartShouldSetPanResponderCapture: () => openRef.current,
        onMoveShouldSetPanResponder: (_e, g) =>
          widthRef.current > 0 && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5 && (openRef.current || g.dx < 0),
        onMoveShouldSetPanResponderCapture: (_e, g) =>
          widthRef.current > 0 && Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5 && (openRef.current || g.dx < 0),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          x.stopAnimation();
          from.current = now.current;
        },
        onPanResponderMove: (_e, g) => {
          const w = widthRef.current;
          const raw = from.current + g.dx;
          const next = raw > 0 ? rubberBand(raw, 60) : raw < -w ? -w - rubberBand(-raw - w, 120) : raw;
          now.current = next;
          x.setValue(next);
        },
        onPanResponderRelease: (_e, g) => {
          lastSwipeAt = Date.now();
          // A touch that never moved is a tap on an open row: close it.
          if (Math.abs(g.dx) < 4 && Math.abs(g.dy) < 4) return rest(0);
          rest(swipeRest(now.current, g.vx * 1000, widthRef.current), g.vx * 1000);
        },
        onPanResponderTerminate: () => {
          lastSwipeAt = Date.now();
          rest(openRef.current ? -widthRef.current : 0);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [x],
  );

  return (
    <View style={styles.wrap}>
      <View
        style={[styles.actions, { width }]}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        pointerEvents={open ? 'auto' : 'none'}
      >
        {actions.map((a) => (
          <Pressable
            key={a.label}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            onPress={() => {
              rest(0);
              a.onPress();
            }}
            style={({ pressed }) => [styles.action, a.destructive ? styles.destructive : styles.plain, pressed && { opacity: 0.8 }]}
          >
            <Text style={[styles.actionText, a.destructive && styles.destructiveText]} maxFontSizeMultiplier={1.3} numberOfLines={1}>
              {a.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <Animated.View style={[styles.slide, { transform: [{ translateX: x }] }]} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    wrap: { overflow: 'hidden' },
    actions: { position: 'absolute', top: 0, bottom: 0, right: 0, flexDirection: 'row' },
    action: { width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center' },
    plain: { backgroundColor: t.raised },
    destructive: { backgroundColor: t.scheme === 'light' ? '#B3261E' : '#7A2333' },
    actionText: { fontFamily: font.bold, fontSize: 14, color: t.text },
    destructiveText: { color: t.scheme === 'light' ? '#FFFFFF' : '#FFE1E1' },
    slide: { backgroundColor: t.bg },
  }),
);
