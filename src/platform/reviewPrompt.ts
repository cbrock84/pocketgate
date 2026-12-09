import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { usePathname } from 'expo-router';
import * as StoreReview from 'expo-store-review';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import type { ChatStore } from '../core/chatStore';
import {
  endedRuns,
  judgeRun,
  localDay,
  markAsked,
  parseReviewState,
  recordRun,
  shouldAsk,
  type ReviewState,
  type RunSnapshot,
} from '../core/reviewPrompt';
import { useGatewayContext } from './GatewayProvider';

/**
 * The store rating prompt (D56). Runs that finish are judged as they end; the
 * ask itself waits for a calm moment on the chats list: coming back to the app,
 * or back to the list from a chat, and never while a run or an approval is open.
 * The rules live in core/reviewPrompt.ts; this file only reads the clock,
 * storage and the store.
 *
 * iOS only until Pocketgate is listed on Google Play: before that, Play has no
 * listing to rate.
 */

const KEY = 'pocketgate.review';
const SETTLE_MS = 1200;
const ASKS_ON_THIS_PLATFORM = Platform.OS === 'ios';

let cached: ReviewState | null = null;
let asking = false;

async function load(): Promise<ReviewState> {
  if (cached) return cached;
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  cached = parseReviewState(raw, localDay(new Date()));
  if (!raw) save(cached);
  return cached;
}

function save(state: ReviewState): void {
  cached = state;
  void AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => undefined);
}

function version(): string {
  return Constants.expoConfig?.version ?? '';
}

/** The person opened the store page from Settings: that counts as this version's ask. */
export function noteRateOpened(): void {
  void load().then((s) => save(markAsked(s, localDay(new Date()), version())));
}

async function maybeAsk(chats: ChatStore, demo: boolean, stillOnList: () => boolean): Promise<void> {
  if (!ASKS_ON_THIS_PLATFORM || asking) return;
  asking = true;
  try {
    // Coming back from the background, runs and approvals may have changed on the
    // server; look before deciding the moment is calm.
    await chats.resync().catch(() => undefined);
    if (!stillOnList()) return;
    const state = await load();
    const ctx = { today: localDay(new Date()), version: version(), demo, busy: chats.anyBusy(), waiting: chats.waitingChats().size > 0 };
    if (!shouldAsk(state, ctx)) return;
    if (!(await StoreReview.hasAction().catch(() => false))) return;
    // The app can't know whether the sheet appeared, so the attempt is what counts.
    // Saved first, so a crash inside the store sheet can't cause a second ask.
    save(markAsked(state, ctx.today, ctx.version));
    await StoreReview.requestReview().catch(() => undefined);
  } finally {
    asking = false;
  }
}

function snapshots(chats: ChatStore): Array<[string, RunSnapshot]> {
  return chats.sessionIds().map((id) => {
    const s = chats.get(id);
    return [id, { busy: s.busy, reconnecting: s.reconnecting }];
  });
}

export function useReviewPrompt(): void {
  const { state } = useGatewayContext();
  const chats = state.status === 'ready' ? state.chats : null;
  const demo = state.status === 'ready' && state.profile.mode === 'demo';
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  const currentPath = useRef(pathname);
  currentPath.current = pathname;

  // Judge each run as it ends.
  useEffect(() => {
    if (!chats || demo) return;
    let seen = endedRuns(new Map(), snapshots(chats)).next;
    return chats.subscribe(() => {
      const { ended, next } = endedRuns(seen, snapshots(chats));
      seen = next;
      for (const id of ended) {
        const outcome = judgeRun(chats.get(id).items);
        void load().then((s) => {
          const after = recordRun(s, localDay(new Date()), outcome);
          if (after !== s) save(after);
        });
      }
    });
  }, [chats, demo]);

  // Ask on coming back to the app, if it opens on the chats list.
  useEffect(() => {
    if (!chats) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onList = () => currentPath.current === '/sessions';
    const sub = AppState.addEventListener('change', (next) => {
      clearTimeout(timer);
      if (next !== 'active') return;
      timer = setTimeout(() => {
        if (onList()) void maybeAsk(chats, demo, onList);
      }, SETTLE_MS);
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [chats, demo]);

  // Ask on returning to the chats list from a chat or Settings. The launch
  // redirect from "/" is not a return.
  useEffect(() => {
    const from = lastPath.current;
    lastPath.current = pathname;
    if (!chats || pathname !== '/sessions' || from === pathname || from === '/') return;
    const onList = () => currentPath.current === '/sessions';
    const timer = setTimeout(() => void maybeAsk(chats, demo, onList), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [chats, demo, pathname]);
}
