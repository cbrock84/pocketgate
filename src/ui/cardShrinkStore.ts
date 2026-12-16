import { useSyncExternalStore } from 'react';

import { EMPTY_SHRINK, type ShrinkState } from '../core/cardShrink';

/**
 * Shrunk cards and question drafts (D146), for the whole app and in memory only: kept outside any one pane, so
 * a chat that changes sides (D114), a question card the list scrolls out and back, or a chat left and opened
 * again keeps them until the request settles. The rules are in src/core/cardShrink.ts.
 */
let state: ShrinkState = EMPTY_SHRINK;
const listeners = new Set<() => void>();

export function updateShrink(change: (s: ShrinkState) => ShrinkState): void {
  const next = change(state);
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

export function readShrink(): ShrinkState {
  return state;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useShrink(): ShrinkState {
  return useSyncExternalStore(subscribe, readShrink, readShrink);
}
