import { useSyncExternalStore } from 'react';

import { ShrinkStore, type ShrinkState } from '../core/cardShrink';

/**
 * Shrunk cards and question drafts (D146), for the whole app and in memory only: kept outside any one pane, so
 * a chat that changes sides (D114), a question card the list scrolls out and back, or a chat left and opened
 * again keeps them until the request settles. The gateway provider keeps it following every chat the open
 * gateway's store holds (`ShrinkStore.follow`), drops a forgotten gateway's cards (`forgetScopes`) and resets it on
 * Sign out. The rules are in
 * src/core/cardShrink.ts.
 */
export const shrinkStore = new ShrinkStore();

export function updateShrink(change: (s: ShrinkState) => ShrinkState): void {
  shrinkStore.update(change);
}

export function readShrink(): ShrinkState {
  return shrinkStore.read();
}

export function useShrink(): ShrinkState {
  return useSyncExternalStore(shrinkStore.subscribe, shrinkStore.read, shrinkStore.read);
}
