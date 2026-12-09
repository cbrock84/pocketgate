import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { DEFAULT_READING, parseReading, type ReadingComfort } from '../core/readingComfort';

const KEY = 'pocketgate.reading.v1';
let current: ReadingComfort = DEFAULT_READING;
const listeners = new Set<() => void>();

function apply(next: ReadingComfort) {
  current = next;
  listeners.forEach((l) => l());
}

/** Read the saved choices at launch, before the first screen is drawn. */
export async function loadReading(): Promise<void> {
  try {
    apply(parseReading(await AsyncStorage.getItem(KEY)));
  } catch {
    // Unreadable storage: defaults.
  }
}

export function setReading(patch: Partial<ReadingComfort>): void {
  apply({ ...current, ...patch });
  void AsyncStorage.setItem(KEY, JSON.stringify(current)).catch(() => undefined);
}

export function useReading(): ReadingComfort {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
