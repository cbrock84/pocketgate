/**
 * Decides when an approval deserves a system alert (D12).
 *
 * The person sees approvals on screen while the app is in front, so nothing is
 * sent then. When the app leaves the foreground, each approval still waiting
 * gets one alert, and so does each new one that arrives while the OS still
 * lets the app run. Alerts are local: no push token, no relay, no server.
 *
 * Alert text stays generic. The command can carry paths or secrets, and a
 * notification shows on the lock screen, so it is only shown inside the app.
 *
 * Every key and thread names the gateway as well as the chat (D121): two
 * gateways' chats can share an id. 1.2 keyed an alert on the chat and item
 * alone (`legacyAlertKey`); an alert it delivered is taken down when the same
 * approval alerts again under its new key, so it never shows twice.
 */

import { alertButtons, alertChoices, type AlertButton } from './alertButtons';
import type { PendingApproval, PendingPrompt } from './chatStore';
import { rowKey, waitingKey } from './multiGateway';

export interface ApprovalAlert {
  /** Stable per approval on its gateway, so the platform can replace or clear it. */
  key: string;
  /** The key 1.2 gave the same approval, taken down before this one shows. */
  replaces: string;
  /** The gateway the approval waits on (a saved gateway's id, or 'demo'). */
  gatewayId: string;
  sessionId: string;
  /** The approval or question the alert stands for, so a button acts on it and nothing else. */
  itemId: string;
  /** Deny, answers and a reply field (D73, D132); the platform shows them where it can. Never Allow. */
  buttons: AlertButton[];
  /** The answers the answer buttons stand for, checked again when one is pressed. */
  choices?: string[];
  /** Alerts from one chat stack together (iOS thread, Android group). */
  thread: string;
  title: string;
  body: string;
}

export interface AlertSink {
  show(alert: ApprovalAlert): void;
  /** The approval was answered or its run ended; take its alert down. */
  clear(key: string): void;
  /** The app icon's badge: how many things wait on the person. 0 clears it. */
  badge?(count: number): void;
}

export interface ApprovalSource {
  pendingApprovals(): PendingApproval[];
  /** Questions and input requests alert the same way: the run is just as stuck. */
  pendingPrompts?(): PendingPrompt[];
  subscribe(listener: () => void): () => void;
  /** Muted chats raise no alert, though they still count in the badge (D87). */
  isMuted?(sessionId: string): boolean;
}

/** One approval or question on one gateway: the Needs you row's key (`waitingKey`). */
export function alertKey(gatewayId: string, p: { sessionId: string; itemId: string }): string {
  return waitingKey(gatewayId, p.sessionId, p.itemId);
}

/** The key 1.2 and earlier gave an alert, with no gateway in it. Only ever taken down, never shown. */
export function legacyAlertKey(p: { sessionId: string; itemId: string }): string {
  return `${p.sessionId}:${p.itemId}`;
}

export function alertFor(gatewayId: string, p: PendingApproval | PendingPrompt): ApprovalAlert {
  return {
    key: alertKey(gatewayId, p),
    replaces: legacyAlertKey(p),
    gatewayId,
    sessionId: p.sessionId,
    itemId: p.itemId,
    buttons: alertButtons(p),
    ...(alertChoices(p) ? { choices: alertChoices(p) } : {}),
    thread: `chat:${rowKey(gatewayId, p.sessionId)}`,
    title: 'Your agent is waiting for you',
    body: 'approval' in p ? 'A command needs your approval before it runs.' : 'It has a question it cannot go on without.',
  };
}

/** What a tapped approval alert does (D121). */
export type AlertTap =
  | { kind: 'open'; sessionId: string }
  /** The alert's gateway is saved but not open: ask to switch (the `/alert` screen), then open the chat there. */
  | { kind: 'switch'; gatewayId: string; sessionId: string }
  | { kind: 'ignore' };

/**
 * Where a tapped approval alert goes. `data` is the alert's own data
 * (`{ sessionId, gatewayId }`); `openGatewayId` is the gateway open now (a saved
 * id, 'demo', or null); `savedIds` the gateways saved on this device.
 *
 * A chat id means nothing on another gateway, so it only ever opens on the
 * gateway that raised the alert. An alert with no gateway is from 1.2, which
 * only alerted for the gateway open, and opens there. A demo alert opens only
 * in the demo; one from a gateway no longer saved goes nowhere.
 */
export function alertTapTarget(data: unknown, openGatewayId: string | null, savedIds: readonly string[]): AlertTap {
  const ignore: AlertTap = { kind: 'ignore' };
  const { sessionId, gatewayId } = (data ?? {}) as { sessionId?: unknown; gatewayId?: unknown };
  if (typeof sessionId !== 'string' || sessionId === '') return ignore;
  if (gatewayId === undefined) return openGatewayId === null ? ignore : { kind: 'open', sessionId };
  // Not a gateway id: never matched against a null "nothing open".
  if (typeof gatewayId !== 'string') return ignore;
  if (gatewayId === openGatewayId) return { kind: 'open', sessionId };
  if (gatewayId === 'demo' || !savedIds.includes(gatewayId)) return ignore;
  return { kind: 'switch', gatewayId, sessionId };
}

export class ApprovalAlerts {
  private foreground = true;
  /** Approvals already alerted, so each one alerts at most once. */
  private readonly alerted = new Set<string>();
  private unsubscribe: (() => void) | null = null;
  /** The badge last set, so it is written only when the count changes. Null until the first sync. */
  private badgeCount: number | null = null;

  constructor(
    private readonly source: ApprovalSource,
    private readonly sink: AlertSink,
    /** The gateway `source` belongs to (a saved gateway's id, or 'demo'), named in every key (D121). */
    private readonly gatewayId: string,
  ) {}

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.source.subscribe(() => this.sync());
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /**
   * Take down every alert this has delivered and still shows: its gateway is
   * closing (signed out, switched or forgotten), so nothing from it waits here
   * any more, and a tap would only ask to switch back.
   */
  takeDown(): void {
    for (const key of this.alerted) this.sink.clear(key);
    this.alerted.clear();
  }

  setForeground(active: boolean): void {
    this.foreground = active;
    this.sync();
  }

  private sync(): void {
    const pending: (PendingApproval | PendingPrompt)[] = [...this.source.pendingApprovals(), ...(this.source.pendingPrompts?.() ?? [])];
    const live = new Set(pending.map((p) => alertKey(this.gatewayId, p)));
    // The badge counts what waits, in front or not: answering in the app takes it down at once.
    if (pending.length !== this.badgeCount) {
      this.badgeCount = pending.length;
      this.sink.badge?.(pending.length);
    }
    for (const key of [...this.alerted]) {
      if (!live.has(key)) {
        this.alerted.delete(key);
        this.sink.clear(key);
      }
    }
    if (this.foreground) return;
    for (const p of pending) {
      const key = alertKey(this.gatewayId, p);
      if (this.alerted.has(key)) continue;
      // Not marked as alerted: when the mute ends while it still waits, it alerts then.
      if (this.source.isMuted?.(p.sessionId)) continue;
      this.alerted.add(key);
      const alert = alertFor(this.gatewayId, p);
      // An alert 1.2 delivered for this approval would otherwise stay beside the new one.
      this.sink.clear(alert.replaces);
      this.sink.show(alert);
    }
  }
}
