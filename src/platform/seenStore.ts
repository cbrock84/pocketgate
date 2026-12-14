import AsyncStorage from '@react-native-async-storage/async-storage';

import { readSavedSeen, writeSavedSeen, type SeenStore } from '../core/chatSeen';
import { gatewayDataKeys } from '../core/gatewayBook';

/**
 * Read marks for Unread (1.3, D109), kept on the phone per gateway. Chat ids, activity markers and the ids of
 * chats on screen only, so plain storage. Demo mode has none: its chats are made anew on every launch.
 */
export function seenStoreFor(gatewayId: string): SeenStore {
  const key = gatewayDataKeys(gatewayId).seen;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        return raw === null ? null : readSavedSeen(JSON.parse(raw));
      } catch {
        return null;
      }
    },
    save(seen) {
      // Whether this gateway was listed before is the record's own `listed` flag, never its being there: a launch
      // that listed nothing (offline, or a gateway with no chats yet) saves `listed: false`.
      void AsyncStorage.setItem(key, writeSavedSeen(seen)).catch(() => undefined);
    },
  };
}
