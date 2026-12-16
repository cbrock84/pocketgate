import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

/** A file another app shared, copied into the cache by the native side (D134). */
export interface SharedFile {
  path: string;
  name: string;
  mime: string;
  bytes: number;
}

export interface SharedRefusal {
  name: string;
  reason: 'too-many' | 'too-big' | 'empty' | 'not-readable';
}

export interface SharedPayload {
  text: string | null;
  subject: string | null;
  files: SharedFile[];
  refused: SharedRefusal[];
}

interface PocketgateAndroidNative {
  setHideContent(on: boolean): void;
  hasShare(): boolean;
  takeShare(): Promise<SharedPayload | null>;
  setNeedsYouSnapshot(count: number, asOf: number): void;
  clearNeedsYouSnapshot(): void;
  addListener(event: 'onShare', listener: () => void): EventSubscription;
}

/** Null on iOS, on web, in Expo Go and in tests: every surface here is an Android extra. */
const native = requireOptionalNativeModule<PocketgateAndroidNative>('PocketgateAndroid');

export const androidHomeAvailable = native !== null;

function quietly<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

export function setHideContent(on: boolean): void {
  quietly(() => native?.setHideContent(on), undefined);
}

export function hasShare(): boolean {
  return quietly(() => native?.hasShare() === true, false);
}

export async function takeShare(): Promise<SharedPayload | null> {
  try {
    return (await native?.takeShare()) ?? null;
  } catch {
    return null;
  }
}

export function onShare(listener: () => void): () => void {
  if (!native) return () => undefined;
  const sub = native.addListener('onShare', listener);
  return () => sub.remove();
}

export function setNeedsYouSnapshot(count: number, asOf: Date): void {
  quietly(() => native?.setNeedsYouSnapshot(count, asOf.getTime()), undefined);
}

export function clearNeedsYouSnapshot(): void {
  quietly(() => native?.clearNeedsYouSnapshot(), undefined);
}
