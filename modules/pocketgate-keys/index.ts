import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

export type KeyModifier = 'cmd' | 'shift' | 'alt' | 'ctrl';

export interface NativeKeyCommand {
  id: string;
  /** A single character, or one of the named keys: "enter", "escape", "up", "down". */
  input: string;
  modifiers: KeyModifier[];
  /** Shown in the iPad shortcut overlay (hold Command). */
  title: string;
}

interface PocketgateKeysNative {
  setCommands(commands: NativeKeyCommand[]): void;
  addListener(event: 'onKeyCommand', listener: (e: { id: string }) => void): EventSubscription;
}

/** Null in Expo Go, on web and in tests: shortcuts are an extra, never required. */
const native = requireOptionalNativeModule<PocketgateKeysNative>('PocketgateKeys');

export const keysAvailable = native !== null;

export function setCommands(commands: NativeKeyCommand[]): void {
  native?.setCommands(commands);
}

export function addKeyListener(listener: (id: string) => void): () => void {
  if (!native) return () => undefined;
  const sub = native.addListener('onKeyCommand', (e) => listener(e.id));
  return () => sub.remove();
}
