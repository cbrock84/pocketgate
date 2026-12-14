import AsyncStorage from '@react-native-async-storage/async-storage';

import type { MarksStore } from '../core/chatMarks';
import { gatewayDataKeys } from '../core/gatewayBook';

const doneKey = (gatewayId: string) => gatewayDataKeys(gatewayId).done;
const pinsKey = (gatewayId: string) => gatewayDataKeys(gatewayId).pins;

/** Chats marked Done (D87) and pinned chats (1.2.x), kept on the phone per gateway. Not a secret, so plain storage. */
export function marksStoreFor(gatewayId: string): MarksStore {
  const key = doneKey(gatewayId);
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
    async loadPins() {
      try {
        const raw = await AsyncStorage.getItem(pinsKey(gatewayId));
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
      } catch {
        return [];
      }
    },
    savePins(pins) {
      const k = pinsKey(gatewayId);
      const task = pins.length === 0 ? AsyncStorage.removeItem(k) : AsyncStorage.setItem(k, JSON.stringify(pins));
      void task.catch(() => undefined);
    },
  };
}
