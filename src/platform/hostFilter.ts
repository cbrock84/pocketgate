/**
 * The Chats list's gateway filter (1.3, D123): every gateway, or one. Kept per device, not per gateway, and
 * every gateway until the person picks one. Read with the other display choices at launch. The rules live in
 * src/core/chatsAcross.ts; a saved filter naming a gateway no longer saved shows every gateway (`keepHost`).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { parseHostFilter, serializeHostFilter, type HostFilter } from '../core/multiGateway';

const KEY = 'pocketgate.gatewayFilter';
let current: HostFilter = 'all';
const listeners = new Set<() => void>();

function apply(next: HostFilter) {
  current = next;
  listeners.forEach((l) => l());
}

/** Read the saved filter at launch, before the first screen is drawn. */
export async function loadHostFilter(): Promise<void> {
  try {
    apply(parseHostFilter(await AsyncStorage.getItem(KEY)));
  } catch {
    // Unreadable storage: every gateway.
  }
}

export function setHostFilter(next: HostFilter): void {
  apply(next);
  void AsyncStorage.setItem(KEY, serializeHostFilter(next)).catch(() => undefined);
}

export function useHostFilter(): HostFilter {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => current,
  );
}
