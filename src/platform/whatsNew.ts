import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';

import { whatsNewToShow } from '../core/whatsNew';
import { useGatewayContext } from './GatewayProvider';

const KEY = 'pocketgate.whatsNew.lastSeen';
const SETTLE_MS = 900;

export function appVersion(): string {
  return Constants.expoConfig?.version ?? '0.0.0';
}

/**
 * Open What's new once after an update, on the chats list. A person on the
 * welcome screen is a new install: their current version counts as seen, so
 * connecting for the first time never opens it.
 */
export function useWhatsNew(): void {
  const { state } = useGatewayContext();
  const pathname = usePathname();
  const done = useRef(false);

  useEffect(() => {
    if (done.current || state.status === 'loading') return;
    if (state.status !== 'ready') {
      done.current = true;
      void AsyncStorage.getItem(KEY)
        .then((seen) => (seen ? undefined : AsyncStorage.setItem(KEY, appVersion())))
        .catch(() => undefined);
      return;
    }
    if (pathname !== '/sessions') return;
    done.current = true;
    const timer = setTimeout(() => {
      void AsyncStorage.getItem(KEY)
        .catch(() => null)
        .then((lastSeen) => {
          const current = appVersion();
          const notes = whatsNewToShow({ current, lastSeen, hadAppBefore: true });
          void AsyncStorage.setItem(KEY, current).catch(() => undefined);
          if (notes.length > 0) router.push({ pathname: '/whats-new', params: { since: lastSeen ?? '' } });
        });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [state.status, pathname]);
}
