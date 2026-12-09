import { useEffect, useRef, useState } from 'react';

import { nextReveal, safeCut } from '../core/pacer';
import { useReduceMotion } from './motion';

/** Redraw at most this often: the Markdown under it re-renders on every step. */
const FRAME_MS = 32;

/**
 * The part of a streaming reply to draw now, revealed at an even pace (see
 * core/pacer). A reply that was never streaming here (history, a reload) shows
 * whole at once, and so does everything under Reduce Motion.
 */
export function usePacedText(text: string, streaming: boolean): string {
  const reduceMotion = useReduceMotion();
  // A bubble first seen complete is not animated.
  const [shown, setShown] = useState(() => (streaming ? 0 : text.length));
  const shownRef = useRef(shown);
  const pacing = !reduceMotion && shown < text.length;

  useEffect(() => {
    if (!pacing) return;
    let frame = 0;
    let last = Date.now();
    const tick = () => {
      const now = Date.now();
      if (now - last >= FRAME_MS) {
        const next = nextReveal(shownRef.current, text.length, now - last, streaming);
        last = now;
        shownRef.current = next;
        setShown(next);
        if (next >= text.length) return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [pacing, text, streaming]);

  if (reduceMotion || shown >= text.length) return text;
  return text.slice(0, safeCut(text, shown));
}
