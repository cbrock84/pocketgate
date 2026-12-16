/**
 * Home Screen quick actions (1.2.x, D96): two static choices on the app icon,
 * New chat and Needs you. Static on purpose: they name no chat, so nothing
 * about the person's chats is shown on the Home Screen or kept by the system.
 *
 * Each opens `pocketgate://quick?a=<action>`. Any app can open a pocketgate://
 * link (D52), so this link carries nothing secret and only navigates: to the
 * Chats list, where New chat starts one exactly as the button there does,
 * once the gateway is ready. Nothing else in a link is read.
 */

export type QuickAction = 'new-chat' | 'needs-you' | 'new-chat-voice';

export const QUICK_ACTIONS: readonly { action: QuickAction; title: string; url: string }[] = [
  { action: 'new-chat', title: 'New chat', url: 'pocketgate://quick?a=new-chat' },
  { action: 'needs-you', title: 'Needs you', url: 'pocketgate://quick?a=needs-you' },
];

/**
 * Android 13 and later (D136): the same two plus New chat by voice, since
 * dictation needs Android 13 (D65). Like New chat it starts nothing by itself:
 * a link any app can open must never create a chat or turn the microphone on.
 * It opens the Chats list with a "New chat by voice" button; that tap starts
 * the chat and dictation together.
 */
export const ANDROID_V33_ACTIONS: readonly { action: QuickAction; title: string; url: string }[] = [
  ...QUICK_ACTIONS,
  { action: 'new-chat-voice', title: 'New chat by voice', url: 'pocketgate://quick?a=new-chat-voice' },
];

/** The action a quick-action link asks for, or null for anything else: an unknown action, extra fields, or a list. */
export function quickActionTarget(params: Record<string, string | string[] | undefined>): QuickAction | null {
  const keys = Object.keys(params).filter((k) => params[k] !== undefined);
  if (keys.length !== 1 || keys[0] !== 'a') return null;
  const a = params.a;
  return a === 'new-chat' || a === 'needs-you' || a === 'new-chat-voice' ? a : null;
}

/** iOS shortcut item types (Info.plist UIApplicationShortcutItemType) and the action each stands for. */
export const SHORTCUT_TYPES: Readonly<Record<string, QuickAction>> = {
  'com.chrisbrockllc.pocketgate.new-chat': 'new-chat',
  'com.chrisbrockllc.pocketgate.needs-you': 'needs-you',
};

/** The action for a shortcut type the native side reports, or null for one this build never declared. */
export function shortcutAction(type: unknown): QuickAction | null {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(SHORTCUT_TYPES, type) ? SHORTCUT_TYPES[type]! : null;
}

/**
 * The hand-over from src/app/quick.tsx to the Chats list, held in memory rather
 * than in a route param. A param would be part of a link, and any app can open
 * `pocketgate://sessions?…`; a value only quick.tsx can put here is not. Taken
 * once: a second take, or a take with nothing given, is null.
 */
export interface QuickHandoff {
  give(action: QuickAction): void;
  take(): QuickAction | null;
  /**
   * Drop an action not yet taken. Called when the gateway changes (D102): an
   * action chosen while one gateway was open is not carried to another.
   */
  clear(): void;
  /** Called after each give, so a Chats list already on screen can take it. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export function createQuickHandoff(): QuickHandoff {
  let held: QuickAction | null = null;
  const listeners = new Set<() => void>();
  return {
    give(action) {
      held = action;
      for (const l of [...listeners]) l();
    },
    take() {
      const a = held;
      held = null;
      return a;
    },
    clear() {
      held = null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
