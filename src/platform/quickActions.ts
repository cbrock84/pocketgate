/**
 * Home Screen quick actions (1.2.x, D96). On Android they are static
 * shortcuts that open `pocketgate://quick?a=…` links, which the router
 * handles like any link. On iOS the static items come to the app as a
 * shortcut type through the local module; this turns that type into the same
 * route, so both platforms land on src/app/quick.tsx and its checks.
 */

import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { addQuickActionListener, takeQuickAction } from '../../modules/pocketgate-keys';
import { createQuickHandoff, type QuickAction, shortcutAction } from '../core/quickActions';

// One hand-over slot for the whole app: quick.tsx gives, the Chats list takes (D96).
const handoff = createQuickHandoff();
/** Called only by src/app/quick.tsx, after its checks, just before it opens the Chats list. */
export function setPendingQuick(action: QuickAction): void {
  handoff.give(action);
}
/** The action quick.tsx left for the Chats list, once; null when there is none. */
export function takePendingQuick(): QuickAction | null {
  return handoff.take();
}
/** Drop an action not yet taken, when the gateway changes (D102). */
export function clearPendingQuick(): void {
  handoff.clear();
}
/** Tells a Chats list already on screen that an action is waiting. Returns the unsubscribe. */
export function onPendingQuick(listener: () => void): () => void {
  return handoff.subscribe(listener);
}

// New chat by voice (D136): the Chats list arms the chat it just created, and that chat's pane starts dictation
// once, on opening. In memory only, and only from a tap in the app: a link can never turn the microphone on.
let voiceFor: string | null = null;
export function armVoiceFor(sessionId: string): void {
  voiceFor = sessionId;
}
/** True once for the chat armed, so its pane starts dictating; false for any other chat or a second call. */
export function takeVoiceFor(sessionId: string): boolean {
  if (voiceFor !== sessionId) return false;
  voiceFor = null;
  return true;
}

function handlePending(): void {
  const action = shortcutAction(takeQuickAction());
  if (action) router.navigate({ pathname: '/quick', params: { a: action } });
}

/** Call once the root navigator is mounted (`ready`), so a cold-start action has somewhere to go. */
export function useQuickActions(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    handlePending();
    const unlisten = addQuickActionListener(handlePending);
    // A chosen item can arrive just before the app becomes active; look again then.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') handlePending();
    });
    return () => {
      unlisten();
      sub.remove();
    };
  }, [ready]);
}
