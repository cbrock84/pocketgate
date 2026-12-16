/**
 * The device side of D133: hide in recent apps (Android) and lock after a
 * minute away. Settings are kept in plain storage: they are choices, not
 * secrets, and an unreadable value reads as off for hiding but the lock never
 * opens without a passing check.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { setHideContent } from '../../modules/pocketgate-android';
import { mayChangeLock, type LockChange } from '../core/allowLock';
import { lockOnReturn, parsePrivacy, PRIVACY_OFF, serializePrivacy, unlocked, type PrivacySettings } from '../core/awayLock';

const KEY = 'pocketgate.privacy';
let settings: PrivacySettings = PRIVACY_OFF;
let locked = false;
let awayAt: number | null = null;
/** A clock that never runs backwards while the app runs (D133): a wall clock set back would skip the lock. */
const monotonic = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Read at launch. With the lock on, a fresh launch starts locked: how long the app was away is not known. */
export async function loadPrivacy(): Promise<void> {
  let unreadable = false;
  try {
    settings = parsePrivacy(await AsyncStorage.getItem(KEY));
  } catch {
    settings = PRIVACY_OFF;
    unreadable = true;
  }
  setHideContent(settings.hideInRecents);
  // Fails closed: a setting that could not be read may have been on.
  locked = unreadable || lockOnReturn(settings, null, monotonic());
  notify();
}

AppState.addEventListener('change', (next) => {
  if (next === 'background') awayAt = monotonic();
  else if (next === 'active') {
    if (!locked && awayAt !== null && lockOnReturn(settings, awayAt, monotonic())) {
      locked = true;
      notify();
    }
    awayAt = null;
  }
});

const check = (promptMessage: string) => () => LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel' });

async function deviceHasLock(): Promise<boolean> {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return false;
  }
}

async function save(next: PrivacySettings): Promise<boolean> {
  try {
    await AsyncStorage.setItem(KEY, serializePrivacy(next));
  } catch {
    return false;
  }
  settings = next;
  setHideContent(next.hideInRecents);
  notify();
  return true;
}

export async function setHideInRecents(on: boolean): Promise<boolean> {
  return save({ ...settings, hideInRecents: on });
}

/** Either direction asks the device to confirm, as D53's setting does, so the person it guards against cannot switch it off. */
export async function setLockAway(on: boolean): Promise<LockChange> {
  const result = await mayChangeLock(await deviceHasLock(), check(on ? 'Turn on the lock' : 'Turn off the lock'));
  if (!result.ok) return result;
  return (await save({ ...settings, lockAway: on })) ? result : { ok: false, message: 'The setting could not be saved. Try again.' };
}

/** One unlock attempt from the cover. Stays locked on anything but a pass. */
export async function unlock(): Promise<boolean> {
  // Locked only because storage could not be read, on a device with no lock to ask: nothing could ever pass.
  const ok = (!settings.lockAway && !(await deviceHasLock())) || (await unlocked(check('Unlock Pocketgate')));
  if (ok) {
    locked = false;
    notify();
  }
  return ok;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function usePrivacy(): PrivacySettings {
  return useSyncExternalStore(subscribe, () => settings, () => settings);
}

export function isLocked(): boolean {
  return locked;
}

export function useLocked(): boolean {
  return useSyncExternalStore(subscribe, () => locked, () => locked);
}

/** Hiding in recent apps is an Android setting; iOS has no matching control an app may set. */
export const HIDE_IN_RECENTS_OFFERED = Platform.OS === 'android';
export const HIDE_IN_RECENTS_HINT =
  typeof Platform.Version === 'number' && Platform.Version >= 33
    ? 'Shows a blank card for Pocketgate in recent apps. Screenshots still work.'
    : 'Shows a blank card for Pocketgate in recent apps. On this Android version it also blocks screenshots and screen sharing.';
export const LOCK_AWAY_HINT =
  Platform.OS === 'ios'
    ? 'Asks for Face ID, Touch ID or your passcode when you come back after a minute or more away.'
    : 'Asks for your fingerprint, face or screen lock when you come back after a minute or more away.';
