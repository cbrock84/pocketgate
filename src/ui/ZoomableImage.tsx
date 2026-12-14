import { useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Animated,
  Image,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { rubberBand } from '../core/gesture';
import {
  clampPan,
  closeProgress,
  DOUBLE_TAP_SCALE,
  doubleTapTarget,
  fitSize,
  IDENTITY,
  MAX_SCALE,
  MIN_SCALE,
  panLimit,
  pinchTransform,
  settleTransform,
  viewerShouldClose,
  type Point,
  type Size,
  type Transform,
} from '../core/zoom';
import { settleSpring } from './motion';

interface Props {
  uri: string;
  label: string;
  reduceMotion: boolean;
  /** 1 while the picture rests, falling toward 0 as it is dragged down to close. The screen fades its backdrop with it. */
  fade: Animated.Value;
  onClose(): void;
  onError(): void;
}

const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP = 40;

/**
 * One picture that zooms and pans under the fingers and closes when dragged
 * down at 1x (1.2.x). iOS uses the system's zooming scroll view, which gives
 * native pinch, pan and bounce for free; Android has no zooming scroll view,
 * so the same behavior is driven from a PanResponder with the math in
 * src/core/zoom.ts.
 */
export function ZoomableImage(props: Props) {
  return Platform.OS === 'ios' ? <IosZoom {...props} /> : <PanZoom {...props} />;
}

function useNaturalSize() {
  const [natural, setNatural] = useState<Size | null>(null);
  const onLoad = (e: { nativeEvent: { source?: { width: number; height: number } } }) => {
    const s = e.nativeEvent.source;
    if (s && s.width > 0 && s.height > 0) setNatural({ width: s.width, height: s.height });
  };
  return { natural, onLoad };
}

/** How far a picture at 1x has been pulled down, past the inset that centers it. */
function pullOf(ne: NativeScrollEvent): number {
  return -(ne.contentOffset.y + (ne.contentInset?.top ?? 0));
}

function IosZoom({ uri, label, reduceMotion, fade, onClose, onError }: Props) {
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const { natural, onLoad } = useNaturalSize();
  const content = natural ? fitSize(natural.width, natural.height, view.width, view.height) : view;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const zoom = useRef(1);
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null);
  const closing = useRef(false);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const ne = e.nativeEvent;
    zoom.current = ne.zoomScale ?? 1;
    if (closing.current) return;
    const pull = zoom.current <= 1.01 ? pullOf(ne) : 0;
    fade.setValue(1 - closeProgress(pull, view.height));
  };

  const onEndDrag = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const ne = e.nativeEvent;
    if ((ne.zoomScale ?? zoom.current) > 1.01) return;
    const pull = pullOf(ne);
    // The scroll view's own bounce resists, so the picture travels about half
    // as far as the finger: judge it against half the screen to match.
    const velocity = -(ne.velocity?.y ?? 0) * 1000;
    if (viewerShouldClose(pull, velocity, view.height / 2)) {
      closing.current = true;
      onClose();
    }
  };

  const onTap = (e: GestureResponderEvent) => {
    const { locationX: x, locationY: y } = e.nativeEvent;
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.at < DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) < DOUBLE_TAP_SLOP) {
      lastTap.current = null;
      const animated = !reduceMotion;
      if (zoom.current > 1.01) {
        scroll.current?.scrollResponderZoomTo({ x: 0, y: 0, width: content.width, height: content.height, animated });
      } else {
        const w = view.width / DOUBLE_TAP_SCALE;
        const h = view.height / DOUBLE_TAP_SCALE;
        scroll.current?.scrollResponderZoomTo({ x: x - w / 2, y: y - h / 2, width: w, height: h, animated });
      }
      return;
    }
    lastTap.current = { at: now, x, y };
  };

  return (
    <View style={styles.fill} onLayout={(e: LayoutChangeEvent) => setView({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}>
      {view.width > 0 ? (
        <ScrollView
          ref={scroll}
          style={styles.fill}
          // Sized to the picture and centered (by content insets), so zooming and panning stop at its edges.
          contentContainerStyle={{ width: content.width, height: content.height }}
          minimumZoomScale={MIN_SCALE}
          maximumZoomScale={MAX_SCALE}
          bouncesZoom
          centerContent
          alwaysBounceVertical
          alwaysBounceHorizontal={false}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          scrollEventThrottle={16}
          onScroll={onScroll}
          onScrollEndDrag={onEndDrag}
        >
          <Pressable accessible={false} onPress={onTap} style={{ width: content.width, height: content.height }}>
            <Image
              accessible
              accessibilityRole="image"
              accessibilityLabel={label}
              accessibilityIgnoresInvertColors
              source={{ uri }}
              resizeMode="contain"
              onLoad={onLoad}
              onError={onError}
              style={{ width: content.width, height: content.height }}
            />
          </Pressable>
        </ScrollView>
      ) : null}
    </View>
  );
}

type Mode = 'none' | 'pan' | 'pinch' | 'close';

function PanZoom({ uri, label, reduceMotion, fade, onClose, onError }: Props) {
  const [view, setView] = useState<Size>({ width: 0, height: 0 });
  const { natural, onLoad } = useNaturalSize();
  const content = natural ? fitSize(natural.width, natural.height, view.width, view.height) : { width: 0, height: 0 };
  const container = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef<Point>({ x: 0, y: 0 });

  // Read inside the responder, which is created once.
  const live = useRef({ view, content, reduceMotion, onClose });
  live.current = { view, content, reduceMotion, onClose };

  const scale = useRef(new Animated.Value(1)).current;
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const now = useRef<Transform>(IDENTITY);

  const pan = useMemo(() => {
    const g = {
      mode: 'none' as Mode,
      start: IDENTITY,
      startMid: { x: 0, y: 0 },
      startDistance: 0,
      startTouch: { x: 0, y: 0 },
      last: { x: 0, y: 0 },
      moved: false,
      at: 0,
    };
    let lastTap: { at: number; x: number; y: number } | null = null;

    // Counts every set(), so a value read back after a stop can tell whether the finger has moved the picture since.
    let sets = 0;
    const set = (t: Transform) => {
      sets++;
      now.current = t;
      scale.setValue(t.scale);
      tx.setValue(t.x);
      ty.setValue(t.y);
    };
    const animateTo = (t: Transform) => {
      now.current = t;
      const to = (v: Animated.Value, value: number) =>
        live.current.reduceMotion
          ? Animated.timing(v, { toValue: value, duration: 120, useNativeDriver: true })
          : Animated.spring(v, { toValue: value, ...settleSpring, useNativeDriver: true });
      Animated.parallel([to(scale, t.scale), to(tx, t.x), to(ty, t.y), to(fade, 1)]).start();
    };
    /** A touch as a point relative to the middle of the view. */
    const point = (t: { pageX: number; pageY: number }): Point => ({
      x: t.pageX - origin.current.x - live.current.view.width / 2,
      y: t.pageY - origin.current.y - live.current.view.height / 2,
    });
    const begin = (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      g.start = now.current;
      if (touches.length >= 2 && touches[0] && touches[1]) {
        const a = point(touches[0]);
        const b = point(touches[1]);
        g.mode = 'pinch';
        g.startMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        g.startDistance = Math.hypot(a.x - b.x, a.y - b.y);
        g.moved = true;
      } else {
        const p = point(touches[0] ?? e.nativeEvent);
        g.mode = now.current.scale > MIN_SCALE + 0.01 ? 'pan' : 'close';
        g.startTouch = p;
        g.last = p;
      }
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        g.moved = false;
        g.at = Date.now();
        // A finger landing mid-settle catches the picture where it is, not where it was heading.
        // With the native driver the stopped value comes back a moment later, so it is applied
        // only if nothing has moved the picture since.
        const before = sets;
        const seed = (key: keyof Transform) => (value: number) => {
          if (sets !== before) return;
          now.current = { ...now.current, [key]: value };
          g.start = { ...g.start, [key]: value };
          if (key === 'scale' && g.mode !== 'pinch') g.mode = value > MIN_SCALE + 0.01 ? 'pan' : 'close';
        };
        scale.stopAnimation(seed('scale'));
        tx.stopAnimation(seed('x'));
        ty.stopAnimation(seed('y'));
        begin(e);
      },
      onPanResponderMove: (e) => {
        const touches = e.nativeEvent.touches;
        // A second finger landing, or one lifting, starts over from where the picture is.
        if ((touches.length >= 2) !== (g.mode === 'pinch')) {
          if (g.mode === 'close') {
            // The picture snaps back to rest, so the backdrop does too.
            set(IDENTITY);
            fade.setValue(1);
          }
          begin(e);
        }
        const { view: v, content: c } = live.current;
        if (g.mode === 'pinch' && touches[0] && touches[1]) {
          const a = point(touches[0]);
          const b = point(touches[1]);
          set(pinchTransform(g.start, g.startMid, g.startDistance, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, Math.hypot(a.x - b.x, a.y - b.y)));
          return;
        }
        const p = point(touches[0] ?? e.nativeEvent);
        g.last = p;
        const dx = p.x - g.startTouch.x;
        const dy = p.y - g.startTouch.y;
        if (Math.abs(dx) + Math.abs(dy) > 6) g.moved = true;
        if (!g.moved) return;
        if (g.mode === 'pan') {
          const limit = panLimit(g.start.scale, v, c);
          const edge = (raw: number, m: number, dim: number) =>
            raw > m ? m + rubberBand(raw - m, dim) : raw < -m ? -m - rubberBand(-m - raw, dim) : raw;
          set({ scale: g.start.scale, x: edge(g.start.x + dx, limit.x, v.width), y: edge(g.start.y + dy, limit.y, v.height) });
        } else if (g.mode === 'close') {
          // At 1x the picture follows the finger; upward travel resists.
          set({ scale: 1, x: dx, y: dy > 0 ? dy : -rubberBand(-dy, 80) });
          fade.setValue(1 - closeProgress(dy, v.height));
        }
      },
      onPanResponderRelease: (_e, gs) => {
        const { view: v, content: c } = live.current;
        if (!g.moved && Date.now() - g.at < 250) {
          const tap = g.last;
          const at = Date.now();
          if (lastTap && at - lastTap.at < DOUBLE_TAP_MS && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < DOUBLE_TAP_SLOP) {
            lastTap = null;
            animateTo(doubleTapTarget(now.current, tap, v, c));
          } else {
            lastTap = { at, ...tap };
          }
          return;
        }
        lastTap = null;
        if (g.mode === 'close') {
          const dy = g.last.y - g.startTouch.y;
          if (viewerShouldClose(dy, gs.vy * 1000, v.height)) {
            if (live.current.reduceMotion) return live.current.onClose();
            Animated.parallel([
              Animated.timing(ty, { toValue: Math.max(dy, 0) + v.height, duration: 200, useNativeDriver: true }),
              Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }),
            ]).start(() => live.current.onClose());
            return;
          }
          animateTo(IDENTITY);
          return;
        }
        animateTo(settleTransform(now.current, v, c));
      },
      onPanResponderTerminate: () => {
        const { view: v, content: c } = live.current;
        animateTo(g.mode === 'close' ? IDENTITY : settleTransform(clampPan(now.current, v, c), v, c));
      },
    });
  }, [scale, tx, ty, fade]);

  const onLayout = (e: LayoutChangeEvent) => {
    setView({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height });
    container.current?.measureInWindow((x, y) => {
      origin.current = { x, y };
    });
  };

  return (
    <View ref={container} style={[styles.fill, styles.center]} onLayout={onLayout} {...pan.panHandlers}>
      <Animated.View style={{ transform: [{ translateX: tx }, { translateY: ty }, { scale }] }}>
        <Image
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          source={{ uri }}
          resizeMode="contain"
          onLoad={onLoad}
          onError={onError}
          // Until the picture's size is known it fills the view, so onLoad can fire.
          style={natural ? { width: content.width, height: content.height } : { width: view.width, height: view.height }}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
