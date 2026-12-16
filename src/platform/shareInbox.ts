/**
 * Shares from other apps, waiting to be put in a chat (D134). The native side
 * copies the shared files into the cache; this holds them in memory until the
 * person picks a chat or cancels, and opens the share screen whenever a
 * gateway is ready, so a share made while signed out waits through Connect.
 * Nothing survives a restart: leftover copies are deleted at launch.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { router, usePathname } from 'expo-router';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { hasShare, onShare, takeShare, type SharedPayload } from '../../modules/pocketgate-android';

let held: SharedPayload | null = null;
/** Bumped for each new share, so the screen opens once per share. */
let serial = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function deleteCopies(p: SharedPayload | null): void {
  for (const f of p?.files ?? []) {
    try {
      const file = new File(`file://${f.path}`);
      if (file.exists) file.delete();
    } catch {
      // The system clears the cache eventually.
    }
  }
}

/** Leftovers from a share never finished before the app last stopped. */
export function purgeShareCopies(): void {
  if (Platform.OS !== 'android') return;
  try {
    const dir = new Directory(Paths.cache, 'pg-share');
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to do.
  }
}

async function pull(): Promise<void> {
  if (!hasShare()) return;
  const next = await takeShare();
  if (!next || (next.text === null && next.subject === null && next.files.length === 0 && next.refused.length === 0)) return;
  // A newer share replaces one not yet used.
  deleteCopies(held);
  held = next;
  serial += 1;
  notify();
}

export function heldShare(): SharedPayload | null {
  return held;
}

/** Done with the share: used or cancelled. Copies not read are deleted. */
export function clearShare(): void {
  deleteCopies(held);
  held = null;
  notify();
}

/** Reads one shared file's bytes as base64 and deletes the copy. */
export async function readSharedFile(path: string): Promise<string> {
  const file = new File(`file://${path}`);
  try {
    return await file.base64();
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // The system clears the cache eventually.
    }
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useHeldShare(): SharedPayload | null {
  return useSyncExternalStore(subscribe, () => held, () => held);
}

/**
 * Call from the root navigator. `mounted`: the navigator is up (the saved profile is read). The share screen
 * opens for each new share, and again when a gateway becomes ready while one still waits (after Connect).
 */
export function useShareInbox(mounted: boolean, ready: boolean): void {
  const path = usePathname();
  const pending = useSyncExternalStore(subscribe, () => (held ? serial : 0), () => 0);
  // The share and readiness the screen last opened for, so it opens once for each, even if Connect was on top then.
  const shownFor = useRef('');
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void pull();
    const off = onShare(() => void pull());
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void pull();
    });
    return () => {
      off();
      sub.remove();
    };
  }, []);
  useEffect(() => {
    if (!mounted || pending === 0 || path === '/share' || path === '/connect') return;
    const key = `${pending}:${ready}`;
    if (shownFor.current === key) return;
    shownFor.current = key;
    router.push('/share');
  }, [mounted, ready, pending, path]);
}
