import { fetch as expoFetch } from 'expo/fetch';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { DemoGateway } from '../core/demoGateway';
import type { Gateway } from '../core/gateway';
import { HermesClient, type FetchLike } from '../core/hermesClient';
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
  | { status: 'ready'; profile: Profile; gateway: Gateway };

interface GatewayContextValue {
  state: GatewayState;
  activate(profile: Profile): Promise<void>;
  signOut(): Promise<void>;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GatewayState>({ status: 'loading' });

  useEffect(() => {
    loadProfile()
      .then((profile) => setState(profile ? { status: 'ready', profile, gateway: gatewayFor(profile) } : { status: 'signedOut' }))
      .catch(() => setState({ status: 'signedOut' }));
  }, []);

  const activate = useCallback(async (profile: Profile) => {
    await saveProfile(profile);
    setState({ status: 'ready', profile, gateway: gatewayFor(profile) });
  }, []);

  const signOut = useCallback(async () => {
    await clearProfile();
    setState({ status: 'signedOut' });
  }, []);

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
