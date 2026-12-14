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
  addListener(event: 'onQuickAction', listener: () => void): EventSubscription;
  /** iOS only: the Home Screen quick action chosen and not yet handled, once (D96). Android quick actions arrive as links. */
  takeQuickAction?(): string | null;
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

/** The type of the Home Screen quick action chosen since the last call, or null. iOS only. */
export function takeQuickAction(): string | null {
  return native?.takeQuickAction?.() ?? null;
}

/** Told when a quick action is chosen while the app runs; call takeQuickAction then. */
export function addQuickActionListener(listener: () => void): () => void {
  if (!native?.takeQuickAction) return () => undefined;
  const sub = native.addListener('onQuickAction', listener);
  return () => sub.remove();
}
