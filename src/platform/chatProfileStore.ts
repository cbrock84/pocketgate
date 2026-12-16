import AsyncStorage from '@react-native-async-storage/async-storage';

import { readSavedBindings, writeSavedBindings, type ChatProfileStore } from '../core/chatProfiles';
import { gatewayDataKeys } from '../core/gatewayBook';

/**
 * Which agent (Hermes profile) each of a gateway's chats belongs to (1.4 Agents, D150), kept on the phone per
 * gateway next to its drafts, Done marks and pins: a chat id and a profile name, not a secret, so plain storage.
 * Sign out keeps it; Forget gateway removes it with the rest (`forgetGatewayData`). Nothing here is sent anywhere.
 */
export function chatProfileStoreFor(gatewayId: string): ChatProfileStore {
  const key = gatewayDataKeys(gatewayId).agents;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        return raw === null ? [] : readSavedBindings(JSON.parse(raw));
      } catch {
        return [];
      }
    },
    save(bindings) {
      const task = bindings.length === 0 ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, writeSavedBindings(bindings));
      void task.catch(() => undefined);
    },
  };
}
