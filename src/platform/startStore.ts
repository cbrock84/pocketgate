import AsyncStorage from '@react-native-async-storage/async-storage';

import { gatewayDataKeys } from '../core/gatewayBook';
import { emptyStarts, readSavedStarts, writeSavedStarts, type StartStore } from '../core/startInstruction';

/**
 * A gateway's starting instruction and each new chat's copy of it (1.4, D148), kept on the phone per gateway,
 * next to drafts, Done marks and pins. The person's own words, not a secret, so plain storage; Forget gateway
 * removes it with the rest (`forgetGatewayData`). Nothing here is sent anywhere.
 */
export function startStoreFor(gatewayId: string): StartStore {
  const key = gatewayDataKeys(gatewayId).start;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        return raw === null ? emptyStarts : readSavedStarts(JSON.parse(raw));
      } catch {
        return emptyStarts;
      }
    },
    save(saved) {
      const task = saved.instruction === '' && saved.chats.length === 0 ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, writeSavedStarts(saved));
      void task.catch(() => undefined);
    },
  };
}
