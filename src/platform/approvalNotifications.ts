import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { AppState, Platform } from 'react-native';

import { alertTapTarget, ApprovalAlerts, type AlertSink } from '../core/approvalAlerts';
import type { ChatStore } from '../core/chatStore';

const CHANNEL = 'approvals';

// Alerts are only ever sent from the background, so one that lands while the
// app is in front has nothing to add to what is already on screen.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

let asked = false;

/**
 * Ask for notification permission once, the first time an approval is on screen,
 * so the prompt arrives with its reason in view. Local alerts only: no push token.
 */
export async function askForAlertsOnce(): Promise<void> {
  if (asked) return;
  asked = true;
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status !== 'undetermined') return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'Approvals',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } });
  } catch {
    // No permission means no alerts; the app still works.
  }
}

const sink: AlertSink = {
  show(alert) {
    void Notifications.scheduleNotificationAsync({
      identifier: alert.key,
      // threadIdentifier stacks one chat's alerts: an iOS thread, an Android group.
      content: { title: alert.title, body: alert.body, data: { sessionId: alert.sessionId, gatewayId: alert.gatewayId }, sound: true, threadIdentifier: alert.thread },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    }).catch(() => undefined);
  },
  clear(key) {
    void Notifications.dismissNotificationAsync(key).catch(() => undefined);
  },
  badge(count) {
    void Notifications.setBadgeCountAsync(count).catch(() => undefined);
  },
};

/**
 * Where a tapped alert goes (D121, `alertTapTarget`). An alert from another saved gateway goes
 * through the alert screen, which asks before switching and then opens the chat there: its chat id
 * is never opened on the gateway that happens to be open. One from a gateway no longer saved, or a
 * demo alert outside the demo, leaves the app where it opens (the Chats list).
 */
function openChat(
  response: Notifications.NotificationResponse | null,
  openGatewayId: string,
  savedIds: () => readonly string[],
  currentPath: () => string,
) {
  const target = alertTapTarget(response?.notification.request.content.data, openGatewayId, savedIds());
  if (target.kind === 'ignore') return;
  if (target.kind === 'switch') {
    router.push({ pathname: '/alert', params: { gateway: target.gatewayId, s: target.sessionId } });
    return;
  }
  const { sessionId } = target;
  const path = `/chat/${encodeURIComponent(sessionId)}`;
  // Already looking at that chat: a second copy on the stack would only add a Back that goes nowhere new.
  const here = currentPath();
  if (here === path || here === `/chat/${sessionId}`) return;
  router.push(path);
}

/**
 * Wire local approval alerts to a gateway's chats (D12). `gatewayId` is the
 * gateway they belong to (its saved id, or 'demo'), named in every alert key
 * (D121). Returns a teardown.
 */
export function startApprovalAlerts(
  chats: ChatStore,
  gatewayId: string,
  currentPath: () => string = () => '',
  savedIds: () => readonly string[] = () => [],
): () => void {
  const alerts = new ApprovalAlerts(chats, sink, gatewayId);
  alerts.start();
  alerts.setForeground(AppState.currentState === 'active');

  const appState = AppState.addEventListener('change', (next) => {
    alerts.setForeground(next === 'active');
    // Back in front, the chat itself shows what is waiting.
    if (next === 'active') void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
  });
  const tapped = Notifications.addNotificationResponseReceivedListener((response) => openChat(response, gatewayId, savedIds, currentPath));
  // A tap that launched the app arrived before this listener existed. Take it once.
  try {
    const first = Notifications.getLastNotificationResponse();
    if (first) {
      Notifications.clearLastNotificationResponse();
      openChat(first, gatewayId, savedIds, currentPath);
    }
  } catch {
    // Not available on this platform; the chat list still shows what is waiting.
  }

  return () => {
    alerts.stop();
    // Signed out or switched gateways: nothing from this one waits any more, so its delivered
    // alerts come down too; a new open alerts again for anything still waiting once in the background.
    alerts.takeDown();
    void Notifications.setBadgeCountAsync(0).catch(() => undefined);
    appState.remove();
    tapped.remove();
  };
}
