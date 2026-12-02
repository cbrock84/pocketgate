/**
 * Pocketgate signs in with bearer tokens, never cookies (D45). A server can
 * still set one, and the native cookie jar would keep it on disk outside the
 * Keychain and attach it to WebSocket handshakes, which have no "omit" switch.
 * So the jar is emptied at launch and whenever the saved gateways change.
 */
import { TurboModuleRegistry, type TurboModule } from 'react-native';

interface NetworkingModule extends TurboModule {
  clearCookies?(callback: (cleared: boolean) => void): void;
}

export function clearCookies(): void {
  try {
    TurboModuleRegistry.get<NetworkingModule>('Networking')?.clearCookies?.(() => undefined);
  } catch {
    // No native networking module (web, tests): the browser owns its cookies there.
  }
}
