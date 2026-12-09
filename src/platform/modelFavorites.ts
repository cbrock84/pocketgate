import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { parseFavorites } from '../core/modelPicker';

/** Favorite models, by provider/model, kept on this device only. */
const KEY = 'pocketgate.modelFavorites.v1';
let current = new Set<string>();
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  void AsyncStorage.getItem(KEY)
    .then((raw) => {
      current = new Set([...parseFavorites(raw), ...current]);
      emit();
    })
    .catch(() => undefined);
}

export function toggleFavorite(key: string): void {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  current = next;
  emit();
  void AsyncStorage.setItem(KEY, JSON.stringify([...next])).catch(() => undefined);
}

export function useModelFavorites(): ReadonlySet<string> {
  ensureLoaded();
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
