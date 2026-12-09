/**
 * The device side of "Ask for Face ID before allowing" (D53). The check is the
 * system's own: Face ID, Touch ID or fingerprint, falling back to the device
 * passcode. Pocketgate never sees biometric data, only whether it passed.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { mayAllow, mayChangeLock, parseAllowLock, type LockChange } from '../core/allowLock';

const KEY = 'pocketgate.allowLock';
let required = false;
const listeners = new Set<() => void>();

/** Read the saved setting at launch, before any chat can show an approval. */
export async function loadAllowLock(): Promise<void> {
  try {
    required = parseAllowLock(await AsyncStorage.getItem(KEY));
  } catch {
    // Unreadable storage reads as never turned on.
  }
  listeners.forEach((l) => l());
}

const authenticate = (promptMessage: string) => () =>
  LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel' });

/** Called with every Allow. Resolves true at once when the setting is off. */
export function confirmAllow(): Promise<boolean> {
  return mayAllow(required, authenticate('Allow this command'));
}

/** Flip the setting. A message comes back only when there is something to tell the person. */
export async function setAllowLock(on: boolean): Promise<LockChange> {
  let deviceHasLock = false;
  try {
    deviceHasLock = (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    // Unknown reads as no lock: the setting stays as it is.
  }
  const result = await mayChangeLock(deviceHasLock, authenticate(on ? 'Turn on the check before allowing' : 'Turn off the check before allowing'));
  if (!result.ok) return result;
  try {
    await (on ? AsyncStorage.setItem(KEY, 'on') : AsyncStorage.removeItem(KEY));
  } catch {
    return { ok: false, message: 'The setting could not be saved. Try again.' };
  }
  required = on;
  listeners.forEach((l) => l());
  return result;
}

export function useAllowLock(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => required,
    () => required,
  );
}

/** What the check uses on this platform, for the settings row. */
export const ALLOW_LOCK_HINT =
  Platform.OS === 'ios'
    ? 'Asks for Face ID, Touch ID or your passcode each time you allow a command. Deny never asks.'
    : 'Asks for your fingerprint, face or screen lock each time you allow a command. Deny never asks.';

/**
 * Before the app writes keys to the host (D35, D59): the device's own check when
 * it has a lock. A device with no lock cannot be asked, so the hold alone stands.
 */
export async function confirmKeyChange(): Promise<boolean> {
  if (Platform.OS === 'web') return true;
  try {
    if ((await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE) return true;
  } catch {
    return false;
  }
  return mayAllow(true, authenticate('Save keys to your gateway'));
}
