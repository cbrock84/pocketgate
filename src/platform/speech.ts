import * as Speech from 'expo-speech';
import { useSyncExternalStore } from 'react';

import { speakableText, speechChunks } from '../core/speakable';

/**
 * Read a reply aloud with the device's own voice (1.2). On-device; nothing is
 * sent anywhere. One reply at a time: starting another stops the first.
 */

let speaking: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  speaking = next;
  listeners.forEach((l) => l());
}

export function speakReply(key: string, markdown: string): void {
  void Speech.stop();
  const text = speakableText(markdown);
  if (!text) return set(null);
  set(key);
  const end = () => {
    if (speaking === key) set(null);
  };
  // Android refuses text over maxSpeechInputLength; speak it in pieces, queued in order.
  const limit = Math.max(200, (Speech.maxSpeechInputLength || 4000) - 100);
  const chunks = speechChunks(text, limit);
  chunks.forEach((chunk, i) => {
    const last = i === chunks.length - 1;
    try {
      Speech.speak(chunk, { onDone: last ? end : undefined, onStopped: end, onError: end });
    } catch {
      end();
    }
  });
}

export function stopSpeaking(): void {
  void Speech.stop();
  set(null);
}

/** True while this reply is the one being read. */
export function useSpeaking(key: string): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => speaking === key,
    () => speaking === key,
  );
}
