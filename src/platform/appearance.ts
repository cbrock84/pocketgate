import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { Appearance } from 'react-native';

import { parseAppearance, type AppearanceChoice } from '../core/appearance';

const KEY = 'pocketgate.appearance';
let current: AppearanceChoice = 'system';
const listeners = new Set<() => void>();

function apply(choice: AppearanceChoice) {
  current = choice;
  // 'unspecified' hands the choice back to the phone's own setting.
  Appearance.setColorScheme?.(choice === 'system' ? 'unspecified' : choice);
  listeners.forEach((l) => l());
}

/** Read the saved choice at launch, before the first screen is drawn. */
export async function loadAppearance(): Promise<void> {
  try {
    apply(parseAppearance(await AsyncStorage.getItem(KEY)));
  } catch {
    // Unreadable storage: keep following the phone.
  }
}

export function setAppearance(choice: AppearanceChoice): void {
  apply(choice);
  const task = choice === 'system' ? AsyncStorage.removeItem(KEY) : AsyncStorage.setItem(KEY, choice);
  void task.catch(() => undefined);
}

export function useAppearance(): AppearanceChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
