import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { usePathname } from 'expo-router';
import * as StoreReview from 'expo-store-review';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { ChatStore } from '../core/chatStore';
import { judgeRun, localDay, markAsked, parseReviewState, recordRun, shouldAsk, type ReviewState } from '../core/reviewPrompt';
import { useGatewayContext } from './GatewayProvider';

/**
 * The store rating prompt (D56). Runs that finish are judged as they end; the
 * ask itself waits for a calm moment: coming back to the app, or back to the
 * chats list, and never while a run or an approval is open. The rules live in
 * core/reviewPrompt.ts; this file only reads the clock, storage and the store.
 */

const KEY = 'pocketgate.review';
const SETTLE_MS = 1200;

let cached: ReviewState | null = null;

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

async function maybeAsk(chats: ChatStore, demo: boolean): Promise<void> {
  const state = await load();
  const version = Constants.expoConfig?.version ?? '';
  const ctx = { today: localDay(new Date()), version, demo, busy: chats.anyBusy(), waiting: chats.waitingChats().size > 0 };
  if (!shouldAsk(state, ctx)) return;
  if (!(await StoreReview.hasAction().catch(() => false))) return;
  // The app can't know whether the sheet appeared, so the attempt is what counts.
  save(markAsked(state, ctx.today, version));
  await StoreReview.requestReview().catch(() => undefined);
}

export function useReviewPrompt(): void {
  const { state } = useGatewayContext();
  const chats = state.status === 'ready' ? state.chats : null;
  const demo = state.status === 'ready' && state.profile.mode === 'demo';
  const pathname = usePathname();
  const lastPath = useRef(pathname);

  // Judge each run as it ends.
  useEffect(() => {
    if (!chats || demo) return;
    const busy = new Map<string, boolean>();
    for (const id of chats.sessionIds()) busy.set(id, chats.get(id).busy);
    return chats.subscribe(() => {
      for (const id of chats.sessionIds()) {
        const now = chats.get(id).busy;
        if (busy.get(id) && !now) {
          const outcome = judgeRun(chats.get(id).items);
          void load().then((s) => {
            const next = recordRun(s, localDay(new Date()), outcome);
            if (next !== s) save(next);
          });
        }
        busy.set(id, now);
      }
    });
  }, [chats, demo]);

  // Ask on coming back to the app.
  useEffect(() => {
    if (!chats) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      setTimeout(() => void maybeAsk(chats, demo), SETTLE_MS);
    });
    return () => sub.remove();
  }, [chats, demo]);

  // Ask on returning to the chats list from somewhere else.
  useEffect(() => {
    const from = lastPath.current;
    lastPath.current = pathname;
    if (!chats || pathname !== '/sessions' || from === pathname) return;
    const timer = setTimeout(() => void maybeAsk(chats, demo), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [chats, demo, pathname]);
}
