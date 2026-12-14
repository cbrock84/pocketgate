/**
 * What a Chats row says beside the preview when the gateway's list carries it (D117):
 * where the chat came from, for messaging platforms only, and how many steps (tool
 * calls) it took. A gateway that sends neither (Hermes 0.23) shows today's row.
 */

import type { SessionSummary } from './gateway';

/**
 * Messaging platforms, by Hermes's `source` word (`Platform`, `gateway/config.py`, Hermes v1.0.0).
 * The gateway's own surfaces (`cli`, `tui`, `gui`, `desktop`, `local`, `acp`, `api_server`) are
 * left out on purpose: a gateway-mode `session.create` with no source stores `cli`
 * (`gateway/session_policy.py`), the dashboard socket stores `tui`, and Basic stores
 * `api_server`, so each of them can be a chat started in Pocketgate. Anything not listed shows nothing.
 */
const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  telegram: 'Telegram',
  discord: 'Discord',
  slack: 'Slack',
  whatsapp: 'WhatsApp',
  whatsapp_cloud: 'WhatsApp',
  signal: 'Signal',
  mattermost: 'Mattermost',
  matrix: 'Matrix',
  email: 'Email',
  sms: 'SMS',
  bluebubbles: 'BlueBubbles',
  webhook: 'Webhook',
  msgraph_webhook: 'Webhook',
};

/** The platform a chat came from, or null when it is not a messaging platform this app names. */
export function sourceLabel(source: string | undefined): string | null {
  if (!source || !Object.prototype.hasOwnProperty.call(PLATFORM_LABELS, source)) return null;
  return PLATFORM_LABELS[source] ?? null;
}

const STEP_CAP = 9999;

function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "12 steps", the chat's own word for a tool call; null when none or not reported. */
export function stepCountLabel(count: number | undefined): string | null {
  if (count === undefined || !Number.isInteger(count) || count <= 0) return null;
  if (count > STEP_CAP) return `${grouped(STEP_CAP)}+ steps`;
  return `${grouped(count)} ${count === 1 ? 'step' : 'steps'}`;
}

/** The row's facts in reading order: the platform, then the step count. Empty when there are none. */
export function rowFacts(s: Pick<SessionSummary, 'toolCalls' | 'source'>): string[] {
  return [sourceLabel(s.source), stepCountLabel(s.toolCalls)].filter((part): part is string => part !== null);
}
