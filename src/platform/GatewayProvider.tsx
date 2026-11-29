import { fetch as expoFetch } from 'expo/fetch';
import { AppState } from 'react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';

import { ChatStore } from '../core/chatStore';
import { DemoGateway } from '../core/demoGateway';
import type { Gateway } from '../core/gateway';
import { HermesClient, type FetchLike } from '../core/hermesClient';
import { askForAlertsOnce, startApprovalAlerts } from './approvalNotifications';
import { clearProfile, loadProfile, saveProfile, type Profile } from './profileStore';

// expo/fetch streams response bodies on iOS and Android; the global fetch does not.
const streamingFetch = expoFetch as unknown as FetchLike;

export function gatewayFor(profile: Profile): Gateway {
  return profile.mode === 'demo'
    ? new DemoGateway()
    : new HermesClient({ baseUrl: profile.baseUrl, apiKey: profile.apiKey, fetch: streamingFetch });
}

type GatewayState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'ready'; profile: Profile; gateway: Gateway; chats: ChatStore };

interface GatewayContextValue {
  state: GatewayState;
  activate(profile: Profile): Promise<void>;
  signOut(): Promise<void>;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

function ready(profile: Profile): GatewayState {
  const gateway = gatewayFor(profile);
  return { status: 'ready', profile, gateway, chats: new ChatStore(gateway) };
}

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GatewayState>({ status: 'loading' });

  useEffect(() => {
    loadProfile()
      .then((profile) => setState(profile ? ready(profile) : { status: 'signedOut' }))
      .catch(() => setState({ status: 'signedOut' }));
  }, []);

  // Returning to the app reconnects any run stream the OS dropped while suspended (D9).
  const chats = state.status === 'ready' ? state.chats : null;
  useEffect(() => {
    if (!chats) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') chats.wakeAll();
    });
    return () => sub.remove();
  }, [chats]);

  // A run waiting on an approval alerts the person once they leave the app (D12).
  // Permission is asked the first time an approval is on screen, with its reason in view.
  useEffect(() => {
    if (!chats) return;
    const stopAlerts = startApprovalAlerts(chats);
    const unsubscribe = chats.subscribe(() => {
      if (AppState.currentState === 'active' && chats.pendingApprovals().length > 0) void askForAlertsOnce();
    });
    return () => {
      unsubscribe();
      stopAlerts();
    };
  }, [chats]);

  // A replaced or signed-out gateway must not keep streams (and its key) alive.
  const replace = useCallback((next: GatewayState) => {
    setState((prev) => {
      if (prev.status === 'ready') prev.chats.dispose();
      return next;
    });
  }, []);

  const activate = useCallback(
    async (profile: Profile) => {
      await saveProfile(profile);
      replace(ready(profile));
    },
    [replace],
  );

  const signOut = useCallback(async () => {
    await clearProfile();
    replace({ status: 'signedOut' });
  }, [replace]);

  const value = useMemo(() => ({ state, activate, signOut }), [state, activate, signOut]);
  return <GatewayContext.Provider value={value}>{children}</GatewayContext.Provider>;
}

export function useGatewayContext(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) throw new Error('useGatewayContext must be used inside GatewayProvider');
  return ctx;
}

/** The active gateway. Only call from screens reached after sign-in. */
export function useGateway(): Gateway {
  const { state } = useGatewayContext();
  if (state.status !== 'ready') throw new Error('No gateway configured');
  return state.gateway;
}

/** The active gateway's conversations. Re-renders on every change. */
export function useChats(): ChatStore {
  const { state } = useGatewayContext();
  if (state.status !== 'ready') throw new Error('No gateway configured');
  const { chats } = state;
  useSyncExternalStore(chats.subscribe, chats.getVersion);
  return chats;
}

/** Host shown in the approval sheet's "Where" row. */
export function useGatewayLabel(): string {
  const { state } = useGatewayContext();
  if (state.status !== 'ready' || state.profile.mode === 'demo') return 'Demo (no server)';
  return state.profile.baseUrl.replace(/^https:\/\//i, '');
}
