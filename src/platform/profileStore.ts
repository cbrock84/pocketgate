/**
 * Where the server profile lives: the iOS Keychain / Android Keystore via
 * expo-secure-store. The API key never touches AsyncStorage, logs, or a backend.
 */
import * as SecureStore from 'expo-secure-store';

export type Profile = { mode: 'hermes'; baseUrl: string; apiKey: string } | { mode: 'demo' };

const KEY = 'pocketgate.profile.v1';

export async function loadProfile(): Promise<Profile | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<{ mode: string; baseUrl: string; apiKey: string }>;
    if (p.mode === 'demo') return { mode: 'demo' };
    if (p.mode === 'hermes' && typeof p.baseUrl === 'string' && typeof p.apiKey === 'string') {
      return { mode: 'hermes', baseUrl: p.baseUrl, apiKey: p.apiKey };
    }
  } catch {
    // Corrupt entry: treat as signed out.
  }
  return null;
}

export async function saveProfile(profile: Profile): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(profile), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
}

export async function clearProfile(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
