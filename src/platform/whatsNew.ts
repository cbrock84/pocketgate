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
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    if (done.current || state.status === 'loading' || state.status === 'locked') return;
    if (state.status !== 'ready') {
      done.current = true;
      void AsyncStorage.getItem(KEY)
        .then((seen) => (seen ? undefined : AsyncStorage.setItem(KEY, appVersion())))
        .catch(() => undefined);
      return;
    }
    if (pathname !== '/sessions') return;
    const { chats } = state;
    // On iPad the chats list hosts an open chat: never cover something waiting on the person or a live run.
    const busy = () => chats.waitingChats().size > 0 || chats.anyBusy();
    if (busy()) return;
    const timer = setTimeout(() => {
      if (done.current || busy() || pathnameRef.current !== '/sessions') return;
      done.current = true;
      void AsyncStorage.getItem(KEY)
        .catch(() => null)
        .then((lastSeen) => {
          const current = appVersion();
          const notes = whatsNewToShow({ current, lastSeen, hadAppBefore: true });
          void AsyncStorage.setItem(KEY, current).catch(() => undefined);
          if (notes.length > 0 && pathnameRef.current === '/sessions' && !busy()) router.push({ pathname: '/whats-new', params: { since: lastSeen ?? '' } });
        });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [state, pathname]);
}
