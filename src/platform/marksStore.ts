import AsyncStorage from '@react-native-async-storage/async-storage';

import type { MarksStore } from '../core/chatMarks';

/** Chats marked Done, kept on the phone per gateway (D87). Not a secret, so plain storage. */
export function marksStoreFor(gatewayId: string): MarksStore {
  const key = `pocketgate.done.${gatewayId}`;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object') return {};
        const out: Record<string, string> = {};
        for (const [id, marker] of Object.entries(parsed)) if (typeof marker === 'string') out[id] = marker;
        return out;
      } catch {
        return {};
      }
    },
    save(done) {
      const task = Object.keys(done).length === 0 ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, JSON.stringify(done));
      void task.catch(() => undefined);
    },
  };
}

export function clearMarks(gatewayId: string): void {
  void AsyncStorage.removeItem(`pocketgate.done.${gatewayId}`).catch(() => undefined);
}
