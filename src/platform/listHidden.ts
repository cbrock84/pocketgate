/**
 * The remembered "hide the Chats list" choice on wide windows (1.3), kept per
 * device. The rules for when it applies live in src/core/layout.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { parseListHidden, serializeListHidden } from '../core/layout';

const KEY = 'pocketgate.listHidden';
let hidden = false;
const listeners = new Set<() => void>();

function apply(next: boolean) {
  hidden = next;
  listeners.forEach((l) => l());
}

/** Read the saved choice at launch, before the first screen is drawn. */
export async function loadListHidden(): Promise<void> {
  try {
    apply(parseListHidden(await AsyncStorage.getItem(KEY)));
  } catch {
    // Unreadable storage: the list shows.
  }
}

export function setListHidden(next: boolean): void {
  apply(next);
  void AsyncStorage.setItem(KEY, serializeListHidden(next)).catch(() => undefined);
}

export function useListHidden(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => hidden,
    () => hidden,
  );
}
