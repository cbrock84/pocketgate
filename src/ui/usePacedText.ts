import { useEffect, useRef, useState } from 'react';

import { RevealClock, safeCut } from '../core/pacer';
import { useReduceMotion } from './motion';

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
  const clock = useRef(new RevealClock()).current;
  const pacing = !reduceMotion && shown < text.length;

  useEffect(() => {
    if (!pacing) {
      clock.reset();
      return;
    }
    let frame = 0;
    const tick = () => {
      const next = clock.step(Date.now(), shownRef.current, text.length, streaming);
      if (next !== null) {
        shownRef.current = next;
        setShown(next);
        if (next >= text.length) return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [pacing, text, streaming, clock]);

  if (reduceMotion || shown >= text.length) return text;
  return text.slice(0, safeCut(text, shown));
}
