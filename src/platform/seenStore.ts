import AsyncStorage from '@react-native-async-storage/async-storage';

import type { SeenStore } from '../core/chatSeen';
import { gatewayDataKeys } from '../core/gatewayBook';

/** Read marks for Unread (1.3, D109), kept on the phone per gateway. Chat ids and activity markers only, so plain storage. */
export function seenStoreFor(gatewayId: string): SeenStore {
  const key = gatewayDataKeys(gatewayId).seen;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (raw === null) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        const out: Record<string, string> = {};
        for (const [id, marker] of Object.entries(parsed)) if (typeof marker === 'string') out[id] = marker;
        return out;
      } catch {
        return null;
      }
    },
    save(seen) {
      // Saved even when empty: an empty record still says this gateway was listed before.
      void AsyncStorage.setItem(key, JSON.stringify(seen)).catch(() => undefined);
    },
  };
}
