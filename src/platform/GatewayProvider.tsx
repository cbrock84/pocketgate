import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import { usePathname } from 'expo-router';
import { AppState, Platform } from 'react-native';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { approvalHost, ownerForScope, type HostName, type ScopedOwner } from '../core/approvalHost';
import { initialBookRead, offerStartOver, readFailed, readStarted, readSucceeded, type BookRead } from '../core/bookRead';
import { seenStoreUnlessDemo } from '../core/chatSeen';
import { ChatStore } from '../core/chatStore';
import { DashboardLogin, revokeSession, type DashboardTokens, type PkceTools } from '../core/dashboardAuth';
import { DashboardClient } from '../core/dashboardClient';
import { startBackgroundResync } from '../core/resyncTimer';
import { DemoGateway } from '../core/demoGateway';
import { socketHeaders, withAccess, type GatewayAccess } from '../core/gatewayAccess';
import type { Gateway } from '../core/gateway';
import type { ChatProfileStore } from '../core/chatProfiles';
import {
  activeGateway,
  addressTakenBy,
  addressTakenMessage,
  canSaveGateway,
  emptyBook,
  enterDemo,
  forgetGateway,
  GATEWAY_LIMIT_MESSAGE,
  chatScope,
  isScopeOf,
  leave,
  nameTakenBy,
  NameTakenError,
  renameGateway,
  setAlertId,
  setAccess as setAccessOf,
  saveGateway,
  switchGateway,
  type GatewayBook,
  type SavedGateway,
} from '../core/gatewayBook';
import { GatewaySwitch, type CommitResult, type OpenGateway } from '../core/gatewaySwitch';
import { GatewayWatcher, pruneWatched, releasesWatch, retryGivenUp, stoppedOn, watchedNeeds, watchedRecord, watchedViews, watchPlan, watchResume, type WatchedRecord, type WatchLine, type WatchReport, type WatchedWaiting } from '../core/gatewayWatch';
import type { HostFilter, WaitingRow } from '../core/multiGateway';
import { HermesClient, type FetchLike } from '../core/hermesClient';
import { refuseRedirects } from '../core/noRedirects';
import { refuseSocketRedirects } from '../../modules/pocketgate-keys';
import type { OpenSocket } from '../core/rpcSocket';
import { loadAllowLock } from './allowLock';
import { shrinkStore } from './cardShrinkStore';
import { askForAlertsOnce, startApprovalAlerts } from './approvalNotifications';
import { clearCookies } from './cookies';
import { draftStoreFor } from './draftStore';
import { marksStoreFor } from './marksStore';
import { seenStoreFor } from './seenStore';
import { startStoreFor } from './startStore';
import { chatProfileStoreFor } from './chatProfileStore';
import { deleteBook, forgetGatewayData, loadBook, saveBook } from './profileStore';
import { clearPendingQuick } from './quickActions';

// expo/fetch streams response bodies on iOS and Android; the global fetch does not.
// Every gateway request refuses redirects (D31); the sign-in step that needs one asks for 'manual'.
export const streamingFetch = refuseRedirects(expoFetch as unknown as FetchLike);

/**
 * The fetch for one gateway: its proxy headers (D103) go on requests to its own address and nowhere else.
 * Use it for every request to a gateway, including sign-in and sign-out.
 */
export function fetchFor(baseUrl: string, access: GatewayAccess | undefined): FetchLike {
  return withAccess(streamingFetch, baseUrl, access);
}

/**
 * React Native's WebSocket takes headers for the upgrade request on iOS and Android (third argument,
 * read by RCTWebSocketModule and WebSocketModule); the DOM typings in scope do not declare it.
 */
const NativeSocket = WebSocket as unknown as new (url: string, protocols: undefined, options: { headers: Record<string, string> }) => WebSocket;

/**
 * D103: proxy headers go on the upgrade only where a redirect cannot carry them to another host. On Android
 * that needs the native guard in modules/pocketgate-keys (OkHttp follows redirects otherwise); it is
 * installed again just before each socket opens, and a build without it opens the socket with no headers.
 */
function socketPlatform() {
  return { os: Platform.OS, redirectsRefused: Platform.OS === 'android' && refuseSocketRedirects() };
}

function openSocketFor(baseUrl: string, access: GatewayAccess | undefined): OpenSocket {
  return (url) => {
    const headers = socketHeaders(url, baseUrl, access, socketPlatform());
    return (headers ? new NativeSocket(url, undefined, { headers }) : new WebSocket(url)) as unknown as ReturnType<OpenSocket>;
  };
}

/** PKCE for the dashboard sign-in (D13), from the platform's secure random source. */
export const pkce: PkceTools = {
  randomBytes: (count) => Crypto.getRandomBytes(count),
  sha256: async (data) =>
    new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as BufferSource)),
};

/** `onRenew` receives a signed-in gateway's rotated tokens so they can be saved. */
/** `chatProfiles` keeps which agent each chat belongs to (D150), for the gateway in use; a connection test needs none. */
export function gatewayFor(
  saved: Omit<SavedGateway, 'id' | 'name'>,
  onRenew?: (tokens: DashboardTokens) => void,
  chatProfiles?: ChatProfileStore,
): Gateway {
  const fetch = fetchFor(saved.baseUrl, saved.access);
  const openSocket = openSocketFor(saved.baseUrl, saved.access);
  if (saved.transport === 'api') return new HermesClient({ baseUrl: saved.baseUrl, apiKey: saved.secret, fetch });
  if (!saved.login) return new DashboardClient({ baseUrl: saved.baseUrl, token: saved.secret, fetch, openSocket, chatProfiles });
  const login = new DashboardLogin({
    baseUrl: saved.baseUrl,
    fetch,
    tokens: { accessToken: saved.secret, refreshToken: saved.login.refreshToken, provider: saved.login.provider },
    onRenew,
  });
  return new DashboardClient({ baseUrl: saved.baseUrl, login, fetch, openSocket, chatProfiles });
}

export type Profile = { mode: 'hermes'; gateway: SavedGateway } | { mode: 'demo' };

type GatewayState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  /**
   * The saved gateways could not be read: the keychain is locked until the device is unlocked, or (Android)
   * its key was lost for good. Nothing can be saved. `reading` while Try again reads; `canStartOver` once
   * Try again has failed too (src/core/bookRead.ts).
   */
  | { status: 'locked'; reading: boolean; canStartOver: boolean }
  /**
   * `open` is the very object the switch published: its saved entry (the name) and its chat store, together,
   * so an approval is named from the gateway whose store holds it (D111).
   */
  | { status: 'ready'; profile: Profile; gateway: Gateway; chats: ChatStore; open: OpenGateway };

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
  /** Set or clear a gateway's proxy sign-in (D103). The gateway reopens with it if it is the one in use. */
  setAccess(id: string, access: GatewayAccess | undefined): Promise<void>;
  /** Remember the alert id a gateway's Pocketgate plugin uses (D59). */
  rememberAlertId(id: string, alertId: string): Promise<void>;
  /** Forget a gateway; forgetting the one in use opens the first one left. Resolves to the new book. */
  forget(id: string): Promise<GatewayBook>;
  enterDemo(): Promise<void>;
  /** Leave the gateway in use (or demo mode); saved gateways stay saved. */
  signOut(): Promise<void>;
  /** Read the saved gateways again after a failed read (Try again). */
  retryLoad(): void;
  /**
   * Only while locked: remove the saved gateways that could not be read and start with none. Rejects,
   * with nothing changed, if they could not be removed.
   */
  startOver(): Promise<void>;
  /** Why the gateway in use did not open after it was saved or read, or null. It stays saved. */
  openProblem: string | null;
  /**
   * What each watched gateway last reported (1.3 watch, D122), by gateway id: the saved gateways other than
   * the one in use, while the app is in front. Empty with one gateway saved. A ready report carries the
   * gateway's chat list for the merged Chats list (D123), in memory only: titles, previews and activity, never
   * saved, gone with the gateway's record when it is forgotten.
   */
  watched: ReadonlyMap<string, WatchReport>;
  /**
   * The chat store held for each gateway in `watched` (D121), by gateway id: its rows' pins, Done and read marks
   * are that store's own (D123, `useWatchedMarks`), the store that opening the gateway promotes.
   */
  watchedChats: ReadonlyMap<string, ChatStore>;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

type Ready = Extract<GatewayState, { status: 'ready' }>;
type OpenOne = OpenGateway & { gateway: Gateway; chats: ChatStore };

function openFor(book: GatewayBook, renew: (id: string, tokens: DashboardTokens, heldBy: ReadonlySet<string>) => void): OpenOne | null {
  if (book.demo) {
    const gateway = new DemoGateway();
    // No saved read marks in demo (D109, `seenStoreUnlessDemo`). Unread works in memory for the session.
    const seen = seenStoreUnlessDemo(true, () => seenStoreFor('demo'));
    return { target: 'demo', gateway, chats: new ChatStore(gateway, draftStoreFor('demo'), marksStoreFor('demo'), seen) };
  }
  const saved = activeGateway(book);
  if (!saved) return null;
  // Each renewal carries the refresh tokens this client has held, so a client that has since been replaced
  // cannot write over a newer sign-in.
  // The same set identifies this client to the switch, so a closed client's late renewal is not taken for it.
  const held = new Set(saved.login ? [saved.login.refreshToken] : []);
  const gateway = gatewayFor(
    saved,
    (tokens) => {
      held.add(tokens.refreshToken);
      renew(saved.id, tokens, held);
    },
    // Which agent each chat belongs to (D150), kept per gateway; Forget gateway removes it.
    chatProfileStoreFor(saved.id),
  );
  return { target: saved, gateway, held, chats: new ChatStore(
      gateway,
      draftStoreFor(saved.id),
      marksStoreFor(saved.id),
      seenStoreUnlessDemo(false, () => seenStoreFor(saved.id)),
      // The starting instruction and each new chat's copy (D148). Demo mode keeps them in memory only.
      startStoreFor(saved.id),
    ),
  };
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A watched gateway's last report, with the saved entry as it was when the report came (so a stopped watch starts
 * again only once its connection changes, `stoppedOn`) and the time of its check (`watchResume`).
 */
type Watched = WatchedRecord;

/** One watch under way: its client is the one `GatewaySwitch.hold` gave (one client per gateway, D121). */
interface Watching {
  cancelled: boolean;
  watcher: GatewayWatcher | null;
  gateway: Gateway | null;
}

const timeouts = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

function stateOf(open: OpenOne | null): GatewayState {
  if (!open) return { status: 'signedOut' };
  const profile: Profile = open.target === 'demo' ? { mode: 'demo' } : { mode: 'hermes', gateway: open.target };
  return { status: 'ready', profile, gateway: open.gateway, chats: open.chats, open } satisfies Ready;
}

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GatewayState>({ status: 'loading' });
  const [book, setBook] = useState<GatewayBook>(emptyBook);
  const [read, setRead] = useState<BookRead>(initialBookRead);
  const [lockedOut, setLockedOut] = useState(false);
  const [openProblem, setOpenProblem] = useState<string | null>(null);
  // Read by the alert tap handler, which must not re-open the chat already on screen.
  const pathRef = useRef('');
  pathRef.current = usePathname();
  // A tapped alert from another gateway goes there only while it is still saved (D121).
  const savedIdsRef = useRef<readonly string[]>([]);
  savedIdsRef.current = book.gateways.map((g) => g.id);

  // Every change to the book goes through one queue (D102), each applied to the book as it is when its turn
  // comes; a different gateway closes the old one's streams, socket and transcripts first (src/core/gatewaySwitch.ts).
  const switcherRef = useRef<GatewaySwitch<OpenOne> | null>(null);
  if (switcherRef.current === null) {
    const switcher: GatewaySwitch<OpenOne> = new GatewaySwitch<OpenOne>(
      {
        save: saveBook,
        clearCookies,
        clearPendingQuick,
        // A signed-in gateway rotated its tokens (D13): save them, and keep the open client and its streams.
        open: (b) => openFor(b, (id, tokens, heldBy) => void switcher.renew(id, tokens, heldBy).catch(() => undefined)),
        publish: (b, open) => {
          setBook(b);
          setState(stateOf(open));
        },
      },
      emptyBook,
    );
    switcherRef.current = switcher;
  }
  const switcher = switcherRef.current;

  // A failed read is not an empty book: until a read succeeds the switch refuses every change, so the next
  // Connect or Try the demo cannot write over the saved gateways, and the start screen asks for an unlock.
  const loadingRef = useRef(false);
  const readBook = useMemo(
    () => (manual: boolean) => {
      if (loadingRef.current || switcher.isLoaded) return;
      loadingRef.current = true;
      setRead((r) => readStarted(r, manual));
      // The Allow check (D53) is read before any gateway, so no approval can be shown without it.
      loadAllowLock()
        .then(loadBook)
        .then((loaded) => {
          setRead(readSucceeded());
          setLockedOut(false);
          // A gateway that will not open is published signed out with the book kept (src/core/gatewaySwitch.ts).
          const error = switcher.load(loaded);
          setOpenProblem(error === null ? null : messageOf(error));
        })
        .catch(() => {
          setRead(readFailed);
          setLockedOut(true);
        })
        .finally(() => {
          loadingRef.current = false;
        });
    },
    [switcher],
  );

  useEffect(() => {
    clearCookies();
    readBook(false);
    // Unlocking the device and coming back to the app reads the book again.
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') readBook(false);
    });
    return () => sub.remove();
  }, [readBook]);

  // Watch (1.3, D122): the saved gateways other than the one in use are watched while the app is in front, for
  // their list and whether anything waits; each through the one client the switch holds for it (D121). None with
  // one gateway saved, in the background, while locked, signed out, or in the demo (`watchPlan`). Declared before
  // the open gateway's effects, so a gateway that has just opened stops being watched before its store resyncs.
  // Only the background releases the watched clients (`releasesWatch`): iOS goes 'inactive' for Control Center,
  // Face ID and alerts, and the person has not left. Back to 'active', each watch picks up (`resume`), no sooner
  // than a minute after its last check.
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [watchedState, setWatched] = useState<ReadonlyMap<string, Watched>>(new Map());
  const watchedRef = useRef(watchedState);
  watchedRef.current = watchedState;
  const watchingRef = useRef(new Map<string, Watching>());
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (releasesWatch(next)) setForeground(false);
      if (next !== 'active') return;
      setForeground(true);
      for (const w of watchingRef.current.values()) w.watcher?.resume();
      // Back in front, a gateway the watch gave up on as out of reach is tried again, at once; a signed-out one is not.
      setWatched(retryGivenUp);
    });
    return () => sub.remove();
  }, []);
  // A forgotten gateway's record goes: its saved entry (key, refresh token) is not kept in memory.
  useEffect(() => {
    setWatched((m) => pruneWatched(m, book));
  }, [book]);
  // The gateway actually open, from the app's state (not only the one the book names).
  const openId = state.status === 'ready' && state.open.target !== 'demo' ? state.open.target.id : null;
  // A gateway once open is known afresh: what its watch last said (a stop included) goes, so signing in again
  // there and switching away watches it again.
  useEffect(() => {
    if (openId === null) return;
    setWatched((m) => {
      if (!m.has(openId)) return m;
      const next = new Map(m);
      next.delete(openId);
      return next;
    });
  }, [openId]);
  const plan = watchPlan({
    book,
    openId,
    openProblem: openProblem !== null,
    loaded: switcher.isLoaded && !lockedOut,
    foreground,
    skip: (id) =>
      stoppedOn(
        watchedState.get(id),
        book.gateways.find((g) => g.id === id),
      ),
  });
  const planKey = plan.join('\n');
  useEffect(() => {
    const watching = watchingRef.current;
    const want = new Set(plan);
    const end = (id: string, w: Watching, release: boolean) => {
      w.cancelled = true;
      w.watcher?.stop();
      watching.delete(id);
      // Queued after any hold still on its way, so that client closes too. A gateway now open is not closed by this.
      if (release) void switcher.release(id);
    };
    for (const [id, w] of [...watching]) {
      if (!want.has(id)) end(id, w, true);
      // The switch replaced or dropped the held client (a new address or key, or it would not reopen): start over.
      else if (w.gateway !== null && switcher.held.get(id)?.gateway !== w.gateway) end(id, w, false);
    }
    for (const id of plan) {
      if (watching.has(id)) continue;
      const w: Watching = { cancelled: false, watcher: null, gateway: null };
      watching.set(id, w);
      switcher.hold(id, { untilOpened: true }).then(
        (client) => {
          if (w.cancelled) return;
          if (!client || client.target === 'demo') {
            watching.delete(id);
            return;
          }
          const gateway = client.gateway;
          const target = client.target;
          w.gateway = gateway;
          // The same connection as the last watch: its check time and rows carry over (`watchResume`).
          const { previous, lastCheckAt } = watchResume(watchedRef.current.get(id), target);
          w.watcher = new GatewayWatcher({
            client: {
              listSessions: () => gateway.listSessions(),
              liveSessions: gateway.liveSessions ? () => gateway.liveSessions!() : undefined,
              // Only while this client is still the held one, never once it is the gateway in use.
              rest: () => {
                if (switcher.held.get(id)?.gateway === gateway) gateway.rest?.();
              },
            },
            timers: timeouts,
            isActive: () => AppState.currentState === 'active',
            // The entry as saved when the report comes, not as it was held: the client may have renewed its tokens.
            // Kept only while that entry is still the connection this client was opened on (`watchedRecord`).
            onReport: (report, at) => {
              if (w.cancelled) return;
              const record = watchedRecord(
                target,
                switcher.saved.gateways.find((g) => g.id === id),
                report,
                at,
              );
              if (record) setWatched((m) => new Map(m).set(id, record));
            },
            previous,
            lastCheckAt,
          });
          w.watcher.start();
        },
        () => {
          // Will not open (an entry the client refuses) or past the cap: reported as out of reach, quietly.
          if (w.cancelled) return;
          watching.delete(id);
          const entry = switcher.saved.gateways.find((g) => g.id === id);
          if (entry) setWatched((m) => new Map(m).set(id, { report: { state: 'unreachable', waiting: null, stopped: true }, entry, at: null }));
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, book, switcher]);
  // Leaving the provider ends every watch.
  useEffect(
    () => () => {
      for (const w of watchingRef.current.values()) {
        w.cancelled = true;
        w.watcher?.stop();
      }
      watchingRef.current.clear();
    },
    [],
  );
  // Reports only for saved gateways that are not in use: a forgotten gateway's, or the one just opened, go.
  // A stopped watch's report is shown while its connection is the one it stopped on; a held store only while the
  // gateway is in the plan (`watchedViews`). A report comes only after its hold, so this is read again with it.
  const [watched, watchedChats] = useMemo(() => {
    const { reports, stores } = watchedViews({ gateways: book.gateways, openId, plan: planKey ? planKey.split('\n') : [], records: watchedState, held: switcher.held });
    return [reports, stores] as const;
  }, [book, watchedState, openId, planKey, switcher]);

  // Returning to the app reconnects any run stream the OS dropped while suspended (D9).
  const chats = state.status === 'ready' ? state.chats : null;
  useEffect(() => {
    if (!chats) return;
    // A reopened app starts with no streams: ask the gateway what is running so a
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
  // Each alert's key names the gateway its chats belong to (D121); a new chat store comes with every open.
  const alertGateway = state.status === 'ready' ? (state.open.target === 'demo' ? 'demo' : state.open.target.id) : null;
  useEffect(() => {
    if (!chats || alertGateway === null) return;
    const stopAlerts = startApprovalAlerts(chats, alertGateway, () => pathRef.current, () => savedIdsRef.current);
    const unsubscribe = chats.subscribe(() => {
      if (AppState.currentState === 'active' && (chats.pendingApprovals().length > 0 || chats.pendingPrompts().length > 0)) void askForAlertsOnce();
    });
    return () => {
      unsubscribe();
      stopAlerts();
    };
  }, [chats, alertGateway]);

  // Shrunk cards and question drafts (D146) settle from every chat the open gateway's store holds, whether or
  // not the chat is on screen: one answered from an alert or expired elsewhere drops its pill and draft at once.
  const shrinkScope = state.status === 'ready' ? chatScope(book) : null;
  useEffect(() => {
    if (!chats || shrinkScope === null) return;
    return shrinkStore.follow(chats, shrinkScope);
  }, [chats, shrinkScope]);

  const value = useMemo<GatewayContextValue>(() => {
    const shown: GatewayState = lockedOut ? { status: 'locked', reading: read.reading, canStartOver: offerStartOver(read) } : state;
    // A change that was saved resolves, even if the gateway then would not open; that is reported beside it.
    const noteResult = (r: CommitResult) => setOpenProblem(r.error === null ? null : messageOf(r.error));
    const commit = (change: (b: GatewayBook) => GatewayBook) => switcher.commit(change).then(noteResult);
    return {
      state: shown,
      book,
      connect: (input) =>
        commit((b) => {
          // Checked when this change's turn comes, against the book as it is then.
          if (!canSaveGateway(b, input)) throw new Error(GATEWAY_LIMIT_MESSAGE);
          const taken = addressTakenBy(b, input);
          if (taken) throw new Error(addressTakenMessage(taken));
          const named = nameTakenBy(b, input);
          if (named) throw new NameTakenError(named);
          return saveGateway(b, input);
        }),
      switchTo: (id) => commit((b) => switchGateway(b, id)),
      rename: (id, name) =>
        commit((b) => {
          // Checked when this change's turn comes (D113): two gateways never end up with names that look the same.
          const named = nameTakenBy(b, { id, name });
          if (named) throw new NameTakenError(named);
          return renameGateway(b, id, name);
        }),
      setAccess: (id, access) => commit((b) => setAccessOf(b, id, access)),
      rememberAlertId: (id, alertId) => commit((b) => (b.gateways.find((x) => x.id === id)?.alertId === alertId ? b : setAlertId(b, id, alertId))),
      forget: async (id) => {
        let removed: SavedGateway | undefined;
        // The book is written first: if that fails, nothing else has happened and the gateway is still saved.
        // Once it is written the gateway is gone, so its data and sign-in go too, even if opening the next one failed.
        const result = await switcher.commit((b) => {
          removed = b.gateways.find((x) => x.id === id);
          return forgetGateway(b, id);
        });
        noteResult(result);
        const next = result.book;
        forgetGatewayData(id);
        // Nothing picked or typed on a card outlives a forgotten gateway (D146); other gateways' cards are left alone.
        shrinkStore.forgetScopes((scope) => isScopeOf(scope, id));
        // A signed-in dashboard also ends this device's session on the gateway, best effort.
        if (removed?.login) {
          const tokens = { accessToken: removed.secret, refreshToken: removed.login.refreshToken, provider: removed.login.provider };
          void revokeSession({ baseUrl: removed.baseUrl, fetch: fetchFor(removed.baseUrl, removed.access), tokens });
        }
        return next;
      },
      enterDemo: () => commit(enterDemo),
      signOut: () => {
        // Nothing picked or typed on a card outlives signing out (D146).
        shrinkStore.reset();
        return commit(leave);
      },
      retryLoad: () => readBook(true),
      startOver: async () => {
        // The screen offers this only after a manual retry failed; check again here (destructive).
        if (switcher.isLoaded || loadingRef.current || !offerStartOver(read)) return;
        loadingRef.current = true;
        try {
          await deleteBook();
          setRead(readSucceeded());
          setLockedOut(false);
          setOpenProblem(null);
          switcher.load(emptyBook);
        } finally {
          loadingRef.current = false;
        }
      },
      openProblem,
      watched,
      watchedChats,
    };
  }, [state, read, lockedOut, book, switcher, readBook, openProblem, watched, watchedChats]);
  return <GatewayContext.Provider value={value}>{children}</GatewayContext.Provider>;
}

export function useGatewayContext(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) throw new Error('useGatewayContext must be used inside GatewayProvider');
  return ctx;
}

/**
 * The watched gateways' part of Needs you (1.3 watch, D122): their waiting chats, each marked with its gateway,
 * and a quiet line for each one signed out or out of reach. Empty with one gateway saved. These rows carry no
 * approval: one is answered only after a tap has switched to its gateway, from that gateway's own store (D111).
 */
export function useWatchedNeeds(host: HostFilter = 'all'): { rows: WaitingRow<WatchedWaiting>[]; lines: WatchLine[] } {
  const { book, state, watched } = useGatewayContext();
  const openId = state.status === 'ready' && state.open.target !== 'demo' ? state.open.target.id : null;
  // The Chats list's gateway filter (D123) narrows these to one gateway's rows and line.
  const hostKey = host === 'all' ? '' : host.gatewayId;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => watchedNeeds(book.gateways, openId, watched, host), [book.gateways, openId, watched, hostKey]);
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
 * What the app is connected to: a gateway id with its address, 'demo', or
 * null. Screens keyed on it start over when the gateway or its address
 * changes, so nothing from one gateway (or address) is shown, or sent, on
 * another (D102).
 */
export function useGatewayScope(): string | null {
  const { book, state } = useGatewayContext();
  return state.status === 'ready' ? chatScope(book) : null;
}

/**
 * The gateway an approval from `owner` (the chat store it came from) will run on, by saved name, never its
 * address (D111). Null when `owner` is not the open gateway's store: an approval from a gateway that has been
 * closed is named after no one, and is not shown. The name and the store compared against are the same
 * published object (`state.open`), so they cannot come from two different gateways.
 */
export function useApprovalHost(owner: ChatStore | null): HostName | null {
  const { state } = useGatewayContext();
  if (state.status !== 'ready') return null;
  return approvalHost(owner, state.open);
}

/**
 * The chat store a screen's approvals belong to: the one open when it mounted, kept while the same gateway
 * (id and address) stays in use, and kept as it was once another gateway opens, so `useApprovalHost` names
 * no one there rather than the new gateway (D111, `ownerForScope`). Pass `useChats()`.
 */
export function useApprovalOwner(live: ChatStore): ChatStore {
  const scope = useGatewayScope();
  const pinned = useRef<ScopedOwner<ChatStore> | null>(null);
  pinned.current = ownerForScope(pinned.current, scope, live);
  return pinned.current.owner;
}
