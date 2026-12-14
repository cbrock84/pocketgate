/**
 * The watched gateways' marks on this phone, for their rows in the merged Chats list (1.3, D123): each gateway's
 * own pins and Done marks (`marksStoreFor`) and its saved read marks (`seenStoreFor`), under its own id
 * (`gatewayDataKeys`), read when the Chats list mounts, and given only once both are read: until then its rows wait
 * (`chatsAcross`), so a chat marked Done never shows for a moment. Read marks are only read: a watched gateway is never
 * listed for them here, so its first listing on this phone still takes every chat as read. Pin, unpin and Done
 * stay on the phone and are written as they are on the gateway in use; Done also takes the chat as read
 * (`markReadIn`, D109). The Chats list starts over on every switch (keyed on the scope), so the gateway that
 * opens reads its own marks afresh and nothing here writes for it again.
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { ChatMarks, MARKS_READ_TIMEOUT_MS, settleWithin } from '../core/chatMarks';
import { markReadIn, savedUnread, type SavedSeen } from '../core/chatSeen';
import type { PhoneMarks } from '../core/chatsAcross';
import type { SessionSummary } from '../core/gateway';
import { marksStoreFor } from './marksStore';
import { seenStoreFor } from './seenStore';

interface Entry {
  marks: ChatMarks;
  seen: SavedSeen | null;
  unread: (s: SessionSummary) => boolean;
  /** Both its pins and Done marks and its read marks have been read (or could not be, or did not answer in time). */
  read: boolean;
  alive: boolean;
}

export interface WatchedMarks {
  get(gatewayId: string): PhoneMarks | undefined;
  togglePin(gatewayId: string, sessionId: string): void;
  /** Mark Done; false for a pinned chat, as on the gateway in use. */
  markDone(gatewayId: string, s: SessionSummary): boolean;
  undoDone(gatewayId: string, sessionId: string): void;
}

export function useWatchedMarks(gatewayIds: readonly string[]): WatchedMarks {
  const [version, setVersion] = useState(0);
  const entries = useRef(new Map<string, Entry>());
  const key = gatewayIds.join('\n');
  useEffect(() => {
    const want = new Set(gatewayIds);
    for (const [id, e] of [...entries.current]) {
      if (want.has(id)) continue;
      e.alive = false;
      entries.current.delete(id);
    }
    for (const id of gatewayIds) {
      if (entries.current.has(id)) continue;
      const entry: Entry = { marks: null as unknown as ChatMarks, seen: null, unread: () => false, read: false, alive: true };
      const bump = () => {
        if (entry.alive) setVersion((v) => v + 1);
      };
      entry.marks = new ChatMarks(bump, marksStoreFor(id));
      entries.current.set(id, entry);
      const seen = seenStoreFor(id)
        .load()
        .then(
          (saved) => {
            if (!entry.alive) return;
            entry.seen = saved;
            entry.unread = savedUnread(saved);
            // Read marks that answered after the rows were let through still apply.
            if (entry.read) bump();
          },
          () => undefined,
        );
      // Its rows wait for both reads (`chatsAcross` holds a gateway with no marks), so a Done chat never flashes;
      // a read that never answers lets them through after `MARKS_READ_TIMEOUT_MS`, with no marks (`settleWithin`
      // never rejects, so `read` is always set).
      void settleWithin(Promise.all([entry.marks.loaded, seen]), MARKS_READ_TIMEOUT_MS).then(() => {
        entry.read = true;
        bump();
      });
    }
    setVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(
    () => () => {
      for (const e of entries.current.values()) e.alive = false;
      entries.current.clear();
    },
    [],
  );
  return useMemo<WatchedMarks>(() => {
    const at = (id: string) => entries.current.get(id);
    return {
      get: (id) => {
        const e = at(id);
        if (!e || !e.read) return undefined;
        return { pinnedIds: e.marks.pinnedIds(), isDone: (s, waiting) => e.marks.isDone(s, waiting), isUnread: (s) => e.unread(s) };
      },
      togglePin: (id, sessionId) => {
        const e = at(id);
        if (!e) return;
        if (e.marks.isPinned(sessionId)) e.marks.unpin(sessionId);
        else e.marks.pin(sessionId);
      },
      markDone: (id, s) => {
        const e = at(id);
        if (!e || !e.marks.markDone(s)) return false;
        const next = markReadIn(e.seen, s);
        if (next) {
          e.seen = next;
          e.unread = savedUnread(next);
          seenStoreFor(id).save(next);
          setVersion((v) => v + 1);
        }
        return true;
      },
      undoDone: (id, sessionId) => at(id)?.marks.undo(sessionId),
    };
    // A new object on every change, so the list redraws with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
}
