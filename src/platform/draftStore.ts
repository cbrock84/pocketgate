import AsyncStorage from '@react-native-async-storage/async-storage';

import type { DraftStore } from '../core/chatStore';

/**
 * Unsent message text, kept on the phone between launches (D22). Plain storage
 * is right for this: a draft is not a credential, and the keychain is not a
 * place for arbitrary text. Kept per gateway so two servers never mix.
 */
export function draftStoreFor(gatewayId: string): DraftStore {
  const key = `pocketgate.drafts.${gatewayId}`;
  return {
    async load() {
      try {
        const raw = await AsyncStorage.getItem(key);
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        if (!parsed || typeof parsed !== 'object') return {};
        const out: Record<string, string> = {};
        for (const [id, text] of Object.entries(parsed)) if (typeof text === 'string') out[id] = text;
        return out;
      } catch {
        return {};
      }
    },
    save(drafts) {
      const task = Object.keys(drafts).length === 0 ? AsyncStorage.removeItem(key) : AsyncStorage.setItem(key, JSON.stringify(drafts));
      void task.catch(() => undefined);
    },
  };
}

/** Forget a gateway's drafts when the gateway itself is forgotten. */
export function clearDrafts(gatewayId: string): void {
  void AsyncStorage.removeItem(`pocketgate.drafts.${gatewayId}`).catch(() => undefined);
}
