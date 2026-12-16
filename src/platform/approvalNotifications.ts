import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { AppState, Platform } from 'react-native';

import { alertButtonPlan } from '../core/alertButtons';
import { alertTapTarget, ApprovalAlerts, type ApprovalAlert, type AlertSink } from '../core/approvalAlerts';
import type { ChatStore } from '../core/chatStore';
import { clearNeedsYouSnapshot, setNeedsYouSnapshot } from '../../modules/pocketgate-android';
import { isLocked } from './privacy';

/**
 * Buttons need Android 12 (API 31) or later: there expo-notifications makes a button that opens the app an
 * activity launch, which a locked phone must unlock for. Before that it is a broadcast the Lock Screen can
 * fire without unlocking, which D73 rules out, so older phones get the alert without buttons.
 */
const BUTTONS_OFFERED = Platform.OS === 'android' && typeof Platform.Version === 'number' && Platform.Version >= 31;

// The Needs-you widget's figure (D138): the badge's count and when it was last true. Written on every change and
// again as the app leaves the foreground, so its "as of" time is the last moment the app knew.
let widgetCount: number | null = null;
function writeWidget(count: number | null): void {
  if (Platform.OS !== 'android') return;
  widgetCount = count;
  if (count === null) clearNeedsYouSnapshot();
  else setNeedsYouSnapshot(count, new Date());
}

/**
 * Android channels, one per kind of alert (D132), so each can be silenced or
 * hidden from the Lock Screen in the system's settings on its own. Only Needs
 * you exists today; Reply finished and Jobs get their own channels when the
 * app itself raises those alerts (they come from ntfy or Pushover now, D59).
 * 1.3 and earlier posted to one channel named Approvals: it is removed, so the
 * list in Settings matches what the app sends.
 */
const CHANNEL = 'needs-you';
const OLD_CHANNELS = ['approvals'];

async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Needs you',
    description: 'An approval or a question your agent is waiting on.',
    importance: Notifications.AndroidImportance.HIGH,
    // The alert names no command (D12, D74); a device set to hide sensitive content shows only that something waits.
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
  for (const id of OLD_CHANNELS) await Notifications.deleteNotificationChannelAsync(id).catch(() => undefined);
}

/** One category per alert carrying buttons (Android, D132): its answers are its own. */
const categoryFor = (key: string) => `pg.${key.replace(/[^A-Za-z0-9_.-]/g, '_')}`;

async function setButtons(alert: ApprovalAlert): Promise<string | undefined> {
  if (!BUTTONS_OFFERED || alert.buttons.length === 0) return undefined;
  const id = categoryFor(alert.key);
  await Notifications.setNotificationCategoryAsync(
    id,
    alert.buttons.map((b) => ({
      identifier: b.id,
      buttonTitle: b.title,
      ...(b.reply ? { textInput: { submitButtonTitle: 'Send', placeholder: 'Reply to your agent' } } : {}),
      // Every button opens the app, so a locked phone asks to be unlocked first, and the action runs on the open gateway.
      options: { opensAppToForeground: true },
    })),
  );
  return id;
}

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
    await ensureChannels();
    await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } });
  } catch {
    // No permission means no alerts; the app still works.
  }
}

const sink: AlertSink = {
  show(alert) {
    void setButtons(alert)
      .catch(() => undefined)
      .then((categoryIdentifier) =>
        Notifications.scheduleNotificationAsync({
          identifier: alert.key,
          // threadIdentifier stacks one chat's alerts: an iOS thread, an Android group.
          content: {
            title: alert.title,
            body: alert.body,
            data: { sessionId: alert.sessionId, gatewayId: alert.gatewayId, itemId: alert.itemId, ...(alert.choices ? { choices: alert.choices } : {}) },
            sound: true,
            threadIdentifier: alert.thread,
            ...(categoryIdentifier ? { categoryIdentifier } : {}),
          },
          trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
        }),
      )
      .catch(() => undefined);
  },
  clear(key) {
    void Notifications.dismissNotificationAsync(key).catch(() => undefined);
    if (Platform.OS === 'android') void Notifications.deleteNotificationCategoryAsync(categoryFor(key)).catch(() => undefined);
  },
  badge(count) {
    void Notifications.setBadgeCountAsync(count).catch(() => undefined);
    writeWidget(count);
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
  chats?: ChatStore,
) {
  // A button (D132): Deny or an answer, sent only for what still waits on this gateway, never past the app lock;
  // then the chat opens as for a tap.
  const action = response?.actionIdentifier;
  if (chats && response && action && action !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
    const plan = alertButtonPlan({
      data: response.notification.request.content.data,
      action,
      text: response.userText,
      openGatewayId,
      pending: [...chats.pendingApprovals(), ...chats.pendingPrompts()],
      locked: isLocked(),
    });
    if (plan.kind === 'deny') void chats.resolve(plan.sessionId, plan.itemId, 'deny').catch(() => undefined);
    else if (plan.kind === 'answer') void chats.answer(plan.sessionId, plan.itemId, plan.answer).catch(() => undefined);
    void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
  }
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
    if (next === 'background' && widgetCount !== null) writeWidget(widgetCount);
    // Back in front, the chat itself shows what is waiting.
    if (next === 'active') void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
  });
  void ensureChannels().catch(() => undefined);
  const tapped = Notifications.addNotificationResponseReceivedListener((response) => {
    // Handled here: a later start (a switch, a sign-in) must not replay it, button and reply text included.
    try {
      Notifications.clearLastNotificationResponse();
    } catch {
      // Not on this platform.
    }
    openChat(response, gatewayId, savedIds, currentPath, chats);
  });
  let coldWait = () => undefined as void;
  // A tap that launched the app arrived before this listener existed. Take it once.
  try {
    const first = Notifications.getLastNotificationResponse();
    if (first) {
      Notifications.clearLastNotificationResponse();
      const pressed = first.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER;
      if (pressed && chats.pendingApprovals().length + chats.pendingPrompts().length === 0) {
        // A button that started the app: what waits is not read back yet. Wait for the chats to report, up to
        // 15 seconds, then act on it as if pressed now; past that, only the chat opens.
        let done = false;
        const go = () => {
          if (done) return;
          done = true;
          off();
          clearTimeout(timer);
          openChat(first, gatewayId, savedIds, currentPath, chats);
        };
        const off = chats.subscribe(() => {
          if (chats.pendingApprovals().length + chats.pendingPrompts().length > 0) go();
        });
        const timer = setTimeout(go, 15_000);
        coldWait = () => {
          done = true;
          off();
          clearTimeout(timer);
        };
      } else openChat(first, gatewayId, savedIds, currentPath, chats);
    }
  } catch {
    // Not available on this platform; the chat list still shows what is waiting.
  }

  return () => {
    coldWait();
    alerts.stop();
    // Signed out or switched gateways: nothing from this one waits any more, so its delivered
    // alerts come down too; a new open alerts again for anything still waiting once in the background.
    alerts.takeDown();
    void Notifications.setBadgeCountAsync(0).catch(() => undefined);
    // Signed out or switched: the widget says to open the app rather than show a figure from a closed gateway.
    writeWidget(null);
    appState.remove();
    tapped.remove();
  };
}
