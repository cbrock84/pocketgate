/**
 * The watched gateways' marks on this phone, for their rows in the merged Chats list (1.3, D123): the pins, Done
 * marks and read marks of the chat store held for each watched gateway (`GatewaySwitch.hold`, D121), read and
 * written through `WatchedMarks` (`src/core/watchedMarks.ts`). One store per gateway id: opening a watched gateway
 * promotes that store, so what was marked on its rows is on its list when it opens, and no write there drops it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import type { PhoneMarks } from '../core/chatsAcross';
import type { SessionSummary } from '../core/gateway';
import { WatchedMarks as Marks, type HeldChats } from '../core/watchedMarks';

export interface WatchedMarks {
  get(gatewayId: string): PhoneMarks | undefined;
  togglePin(gatewayId: string, sessionId: string): void;
  /** Mark Done; false for a pinned chat, as on the gateway in use. */
  markDone(gatewayId: string, s: SessionSummary): boolean;
  undoDone(gatewayId: string, sessionId: string): void;
}

/** `stores`: the held chat store of each watched gateway shown in the list, by gateway id (`watchedChats`). */
export function useWatchedMarks(stores: ReadonlyMap<string, HeldChats>): WatchedMarks {
  const [version, setVersion] = useState(0);
  const marks = useRef<Marks | null>(null);
  if (marks.current === null) marks.current = new Marks(() => setVersion((v) => v + 1));
  useEffect(() => {
    marks.current?.track(stores);
  }, [stores]);
  useEffect(
    () => () => {
      marks.current?.dispose();
    },
    [],
  );
  return useMemo<WatchedMarks>(() => {
    const m = marks.current!;
    return {
      get: (id) => m.get(id),
      togglePin: (id, sessionId) => m.togglePin(id, sessionId),
      markDone: (id, s) => m.markDone(id, s),
      undoDone: (id, sessionId) => m.undoDone(id, sessionId),
    };
    // A new object on every change, so the list redraws with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
}
