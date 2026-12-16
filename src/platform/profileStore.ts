/**
 * Where the saved gateways live: the iOS Keychain / Android Keystore via
 * expo-secure-store. Secrets never touch AsyncStorage, logs, or a backend.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { shouldForgetLeftoverSignIns } from '../core/freshInstall';
import { emptyBook, gatewayDataKeys, parseBook, type GatewayBook } from '../core/gatewayBook';

const KEY = 'pocketgate.gateways.v2';
/** The single profile builds before D10 stored; read once, then removed. */
const LEGACY_KEY = 'pocketgate.profile.v1';

const OPTIONS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** Lives in app storage, which iOS removes with the app; the Keychain it guards is not removed. */
const INSTALLED_KEY = 'pocketgate.installed';

/**
 * First launch of a new iOS install: drop sign-ins a deleted copy left in the
 * Keychain (D49). Any doubt, or any error, keeps them.
 */
async function forgetLeftoverSignIns(): Promise<void> {
  try {
    if ((await AsyncStorage.getItem(INSTALLED_KEY)) !== null) return;
    let containerCreatedMs: number | null = null;
    try {
      containerCreatedMs = new Directory(Paths.document).info().creationTime ?? null;
    } catch {
      // Unknown age: treated as an existing install.
    }
    if (shouldForgetLeftoverSignIns({ platform: Platform.OS, marked: false, containerCreatedMs })) {
      await SecureStore.deleteItemAsync(KEY);
      await SecureStore.deleteItemAsync(LEGACY_KEY);
    }
    await AsyncStorage.setItem(INSTALLED_KEY, '1');
  } catch {
    // Storage unavailable: leave everything as it is.
  }
}

export async function loadBook(): Promise<GatewayBook> {
  await forgetLeftoverSignIns();
  const raw = await SecureStore.getItemAsync(KEY);
  if (raw) return parseBook(raw);
  const legacy = await SecureStore.getItemAsync(LEGACY_KEY);
  if (!legacy) return emptyBook;
  const book = parseBook(legacy);
  await saveBook(book);
  await SecureStore.deleteItemAsync(LEGACY_KEY);
  return book;
}

export async function saveBook(book: GatewayBook): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(book), OPTIONS);
}

/**
 * Start over after the saved gateways could not be read (an Android keystore
 * key that was lost for good): remove them, so the next save writes afresh.
 */
export async function deleteBook(): Promise<void> {
  // Legacy first: if the second delete fails, nothing is migrated back on the next read.
  await SecureStore.deleteItemAsync(LEGACY_KEY);
  await SecureStore.deleteItemAsync(KEY);
}

/** Remove a forgotten gateway's drafts, Done marks, pins, read marks, starting instruction and chat agents (plain storage, not the keychain). */
export function forgetGatewayData(gatewayId: string): void {
  void AsyncStorage.multiRemove(Object.values(gatewayDataKeys(gatewayId))).catch(() => undefined);
}
