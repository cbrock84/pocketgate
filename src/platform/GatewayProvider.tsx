import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { usePathname } from 'expo-router';
import { AppState } from 'react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { ChatStore } from '../core/chatStore';
import { DashboardLogin, revokeSession, type DashboardTokens, type PkceTools } from '../core/dashboardAuth';
import { DashboardClient } from '../core/dashboardClient';
import { startBackgroundResync } from '../core/resyncTimer';
import { DemoGateway } from '../core/demoGateway';
import type { Gateway } from '../core/gateway';
import {
  activeGateway,
  canSaveGateway,
  emptyBook,
  enterDemo,
  forgetGateway,
  GATEWAY_LIMIT_MESSAGE,
  gatewayScope,
  hostOf,
  leave,
  renameGateway,
  sameConnection,
  setAlertId,
  saveGateway,
  switchGateway,
  updateTokens,
  type GatewayBook,
  type SavedGateway,
} from '../core/gatewayBook';
import { HermesClient, type FetchLike } from '../core/hermesClient';
import { refuseRedirects } from '../core/noRedirects';
import type { OpenSocket } from '../core/rpcSocket';
import { loadAllowLock } from './allowLock';
import { askForAlertsOnce, startApprovalAlerts } from './approvalNotifications';
import { clearCookies } from './cookies';
import { draftStoreFor } from './draftStore';
import { marksStoreFor } from './marksStore';
import { forgetGatewayData, loadBook, saveBook } from './profileStore';
import { clearPendingQuick } from './quickActions';

// expo/fetch streams response bodies on iOS and Android; the global fetch does not.
// Every gateway request refuses redirects (D31); the sign-in step that needs one asks for 'manual'.
export const streamingFetch = refuseRedirects(expoFetch as unknown as FetchLike);
const openSocket: OpenSocket = (url) => new WebSocket(url) as unknown as ReturnType<OpenSocket>;

/** PKCE for the dashboard sign-in (D13), from the platform's secure random source. */
export const pkce: PkceTools = {
  randomBytes: (count) => Crypto.getRandomBytes(count),
  sha256: async (data) =>
    new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as BufferSource)),
};

/** `onRenew` receives a signed-in gateway's rotated tokens so they can be saved. */
export function gatewayFor(saved: Omit<SavedGateway, 'id' | 'name'>, onRenew?: (tokens: DashboardTokens) => void): Gateway {
  if (saved.transport === 'api') return new HermesClient({ baseUrl: saved.baseUrl, apiKey: saved.secret, fetch: streamingFetch });
  if (!saved.login) return new DashboardClient({ baseUrl: saved.baseUrl, token: saved.secret, fetch: streamingFetch, openSocket });
  const login = new DashboardLogin({
    baseUrl: saved.baseUrl,
    fetch: streamingFetch,
    tokens: { accessToken: saved.secret, refreshToken: saved.login.refreshToken, provider: saved.login.provider },
    onRenew,
  });
  return new DashboardClient({ baseUrl: saved.baseUrl, login, fetch: streamingFetch, openSocket });
}

export type Profile = { mode: 'hermes'; gateway: SavedGateway } | { mode: 'demo' };

type GatewayState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'ready'; profile: Profile; gateway: Gateway; chats: ChatStore };

interface GatewayContextValue {
  state: GatewayState;
  /** Every saved gateway, for the switcher (D10). */
  book: GatewayBook;
  /**
   * Save a tested gateway and switch to it. With an `id`, the saved gateway
   * with that id is replaced. Rejects with GATEWAY_LIMIT_MESSAGE when it would
   * be a fifth gateway (D102).
   */
  connect(input: Omit<SavedGateway, 'id'> & { id?: string }): Promise<void>;
  /** Close the gateway in use and open another (D102). */
  switchTo(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  /** Remember the alert id a gateway's Pocketgate plugin uses (D59). */
  rememberAlertId(id: string, alertId: string): Promise<void>;
  /** Forget a gateway; forgetting the one in use opens the first one left. Resolves to the new book. */
  forget(id: string): Promise<GatewayBook>;
  enterDemo(): Promise<void>;
  /** Leave the gateway in use (or demo mode); saved gateways stay saved. */
  signOut(): Promise<void>;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

type OnRenew = (id: string, tokens: DashboardTokens) => void;

function stateFor(book: GatewayBook, onRenew: OnRenew): GatewayState {
  if (book.demo) {
    const gateway = new DemoGateway();
    return { status: 'ready', profile: { mode: 'demo' }, gateway, chats: new ChatStore(gateway, draftStoreFor('demo'), marksStoreFor('demo')) };
  }
  const saved = activeGateway(book);
  if (!saved) return { status: 'signedOut' };
  const gateway = gatewayFor(saved, (tokens) => onRenew(saved.id, tokens));
  return { status: 'ready', profile: { mode: 'hermes', gateway: saved }, gateway, chats: new ChatStore(gateway, draftStoreFor(saved.id), marksStoreFor(saved.id)) };
}

/** Same gateway in use: keep its open streams. */
function sameTarget(a: GatewayState, book: GatewayBook): boolean {
  if (a.status !== 'ready') return false;
  return sameConnection(a.profile.mode === 'demo' ? 'demo' : a.profile.gateway, book);
}

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GatewayState>({ status: 'loading' });
  const [book, setBook] = useState<GatewayBook>(emptyBook);
  const bookRef = useRef<GatewayBook>(emptyBook);
  // Read by the alert tap handler, which must not re-open the chat already on screen.
  const pathRef = useRef('');
  pathRef.current = usePathname();

  // A signed-in gateway rotated its tokens (D13): save them, and keep the open client and its streams.
  const onRenew = useCallback<OnRenew>((id, tokens) => {
    const next = updateTokens(bookRef.current, id, tokens);
    bookRef.current = next;
    setBook(next);
    void saveBook(next);
    const saved = next.gateways.find((g) => g.id === id);
    setState((prev) =>
      prev.status === 'ready' && prev.profile.mode === 'hermes' && prev.profile.gateway.id === id && saved
        ? { ...prev, profile: { mode: 'hermes', gateway: saved } }
        : prev,
    );
  }, []);

  useEffect(() => {
    clearCookies();
    // The Allow check (D53) is read before any gateway, so no approval can be shown without it.
    loadAllowLock()
      .then(loadBook)
      .then((loaded) => {
        bookRef.current = loaded;
        setBook(loaded);
        setState(stateFor(loaded, onRenew));
      })
      .catch(() => setState({ status: 'signedOut' }));
  }, [onRenew]);

  // Returning to the app reconnects any run stream the OS dropped while suspended (D9).
  const chats = state.status === 'ready' ? state.chats : null;
  useEffect(() => {
    if (!chats) return;
    // A reopened app starts with no streams: ask the server what is running so a
    // run that was waiting on the person shows under "Needs you" again (D19).
    void chats.resync();
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      chats.wakeAll();
      void chats.resync();
    });
    // A chat that starts waiting elsewhere shows without a pull to refresh (D81).
    const stopTimer = startBackgroundResync({
      resync: () => void chats.resync(),
      isActive: () => AppState.currentState === 'active',
      timers: { setInterval: (fn, ms) => setInterval(fn, ms), clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>) },
    });
    return () => {
      sub.remove();
      stopTimer();
    };
  }, [chats]);

  // A run waiting on an approval alerts the person once they leave the app (D12).
  // Permission is asked the first time an approval is on screen, with its reason in view.
  useEffect(() => {
    if (!chats) return;
    const stopAlerts = startApprovalAlerts(chats, () => pathRef.current);
    const unsubscribe = chats.subscribe(() => {
      if (AppState.currentState === 'active' && (chats.pendingApprovals().length > 0 || chats.pendingPrompts().length > 0)) void askForAlertsOnce();
    });
    return () => {
      unsubscribe();
      stopAlerts();
    };
  }, [chats]);

  /** Persist a new book; a different gateway closes the old one's streams (and its key's socket). */
  const commit = useCallback(async (next: GatewayBook) => {
    await saveBook(next);
    // Whatever a sign-in or the last server left in the cookie jar goes with the change (D45).
    clearCookies();
    bookRef.current = next;
    setBook(next);
    setState((prev) => {
      if (sameTarget(prev, next)) {
        // Same server; a rename only changes the label.
        return prev.status === 'ready' && prev.profile.mode === 'hermes'
          ? { ...prev, profile: { mode: 'hermes', gateway: activeGateway(next)! } }
          : prev;
      }
      // Another gateway (D102): the old one's streams, socket and in-memory transcripts close
      // before the new one opens, and a quick action meant for the old one is dropped.
      if (prev.status === 'ready') {
        prev.chats.dispose();
        prev.gateway.dispose?.();
      }
      clearPendingQuick();
      return stateFor(next, onRenew);
    });
  }, [onRenew]);

  const value = useMemo<GatewayContextValue>(
    () => ({
      state,
      book,
      connect: (input) =>
        canSaveGateway(bookRef.current, input)
          ? commit(saveGateway(bookRef.current, input))
          : Promise.reject(new Error(GATEWAY_LIMIT_MESSAGE)),
      switchTo: (id) => commit(switchGateway(bookRef.current, id)),
      rename: (id, name) => commit(renameGateway(bookRef.current, id, name)),
      rememberAlertId: (id, alertId) => {
        const g = bookRef.current.gateways.find((x) => x.id === id);
        if (!g || g.alertId === alertId) return Promise.resolve();
        return commit(setAlertId(bookRef.current, id, alertId));
      },
      forget: async (id) => {
        // A signed-in dashboard also ends this device's session on the server, best effort.
        const g = bookRef.current.gateways.find((x) => x.id === id);
        if (g?.login) {
          const tokens = { accessToken: g.secret, refreshToken: g.login.refreshToken, provider: g.login.provider };
          void revokeSession({ baseUrl: g.baseUrl, fetch: streamingFetch, tokens });
        }
        forgetGatewayData(id);
        const next = forgetGateway(bookRef.current, id);
        await commit(next);
        return next;
      },
      enterDemo: () => commit(enterDemo(bookRef.current)),
      signOut: () => commit(leave(bookRef.current)),
    }),
    [state, book, commit],
  );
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

/**
 * What the app is connected to: a gateway id, 'demo', or null. Screens keyed
 * on it start over when the gateway changes, so nothing from one gateway is
 * shown, or sent, on another (D102).
 */
export function useGatewayScope(): string | null {
  const { book, state } = useGatewayContext();
  return state.status === 'ready' ? gatewayScope(book) : null;
}

/** Host shown in the approval sheet's "Where" row. */
export function useGatewayLabel(): string {
  const { state } = useGatewayContext();
  if (state.status !== 'ready' || state.profile.mode === 'demo') return 'Demo (no gateway)';
  const g = state.profile.gateway;
  const host = hostOf(g.baseUrl);
  return g.name && g.name !== host ? `${g.name} · ${host}` : host;
}
