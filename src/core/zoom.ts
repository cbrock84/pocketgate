/**
 * The arithmetic behind the full-screen picture viewer (1.2.x): pinch to zoom
 * about the fingers, pan only as far as the picture's edges, double-tap to
 * 2.5x at the tapped point, and drag down at 1x to close. Pure numbers, so it
 * is tested here; the Android viewer drives it from a PanResponder, and iOS
 * uses the system's own zooming scroll view for the same behavior.
 *
 * Coordinates are points relative to the middle of the screen. A transform
 * draws a picture point `p` (relative to the picture's middle at 1x) at
 * `(x, y) + scale * p`, which is what React Native's
 * `[{ translateX }, { translateY }, { scale }]` does.
 */

import { FLICK_VELOCITY, projectedTravel, rubberBand } from './gesture';

export interface Transform {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 5;
/** Where a double-tap at 1x lands. */
export const DOUBLE_TAP_SCALE = 2.5;

export const IDENTITY: Transform = Object.freeze({ scale: 1, x: 0, y: 0 });

/** A picture's size on screen at 1x: as large as fits, aspect kept. */
export function fitSize(imageWidth: number, imageHeight: number, viewWidth: number, viewHeight: number): Size {
  if (imageWidth <= 0 || imageHeight <= 0 || viewWidth <= 0 || viewHeight <= 0) return { width: 0, height: 0 };
  const k = Math.min(viewWidth / imageWidth, viewHeight / imageHeight);
  return { width: imageWidth * k, height: imageHeight * k };
}

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** Change the scale to `scale` while the picture point under `focal` stays under it. */
export function zoomAt(t: Transform, scale: number, focal: Point): Transform {
  const k = scale / t.scale;
  return { scale, x: focal.x - k * (focal.x - t.x), y: focal.y - k * (focal.y - t.y) };
}

/** How far the middle may move each way: until the picture's edge meets the screen's edge, and not at all while it fits. */
export function panLimit(scale: number, view: Size, content: Size): Point {
  return {
    x: Math.max(0, (content.width * scale - view.width) / 2),
    y: Math.max(0, (content.height * scale - view.height) / 2),
  };
}

export function clampPan(t: Transform, view: Size, content: Size): Transform {
  const limit = panLimit(t.scale, view, content);
  const clamp = (v: number, m: number) => (m === 0 ? 0 : Math.min(m, Math.max(-m, v)));
  return { scale: t.scale, x: clamp(t.x, limit.x), y: clamp(t.y, limit.y) };
}

/** A scale past either limit, with resistance, so a pinch gives a little before it settles back. */
function softScale(scale: number): number {
  if (scale > MAX_SCALE) return MAX_SCALE + rubberBand(scale - MAX_SCALE, MAX_SCALE);
  if (scale < MIN_SCALE) return MIN_SCALE - rubberBand(MIN_SCALE - scale, MIN_SCALE);
  return scale;
}

/**
 * Two fingers that started `startDistance` apart around `startMid`, now
 * `distance` apart around `mid`: the picture scales by the spread about where
 * the fingers began, and moves with them.
 */
export function pinchTransform(start: Transform, startMid: Point, startDistance: number, mid: Point, distance: number): Transform {
  if (startDistance <= 0 || distance <= 0) return start;
  const scale = softScale((start.scale * distance) / startDistance);
  const k = scale / start.scale;
  return { scale, x: mid.x - k * (startMid.x - start.x), y: mid.y - k * (startMid.y - start.y) };
}

/** Where a picture rests after the fingers lift: inside the scale limits and the edges, centered at 1x. */
export function settleTransform(t: Transform, view: Size, content: Size): Transform {
  return clampPan({ scale: clampScale(t.scale), x: t.x, y: t.y }, view, content);
}

/** A double-tap: 2.5x at the tapped point from 1x, back to 1x from any zoom. */
export function doubleTapTarget(t: Transform, tap: Point, view: Size, content: Size): Transform {
  if (t.scale > MIN_SCALE + 0.01) return IDENTITY;
  return clampPan(zoomAt(t, DOUBLE_TAP_SCALE, tap), view, content);
}

/** A picture at 1x dragged down by `offset` and let go: close on a flick down, or once it would land a quarter of the screen down. */
export function viewerShouldClose(offset: number, velocity: number, height: number): boolean {
  if (height <= 0) return false;
  if (velocity >= FLICK_VELOCITY && offset > 12) return true;
  return offset + projectedTravel(velocity) > height / 4;
}

/** 0 to 1 as a close drag travels half the screen: how far the backdrop has faded. */
export function closeProgress(offset: number, height: number): number {
  if (height <= 0 || offset <= 0) return 0;
  return Math.min(1, offset / (height / 2));
}
