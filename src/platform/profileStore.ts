/**
 * Where the saved gateways live: the iOS Keychain / Android Keystore via
 * expo-secure-store. Secrets never touch AsyncStorage, logs, or a backend.
 */
import * as SecureStore from 'expo-secure-store';

import { emptyBook, parseBook, type GatewayBook } from '../core/gatewayBook';

const KEY = 'pocketgate.gateways.v2';
/** The single profile builds before D10 stored; read once, then removed. */
const LEGACY_KEY = 'pocketgate.profile.v1';

const OPTIONS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export async function loadBook(): Promise<GatewayBook> {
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
