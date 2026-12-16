/**
 * Buttons on an Android Needs-you alert (At home on Android, D132, under D73).
 *
 * D73: an alert may offer Deny, the agent's own answers to a question, and a
 * reply field, and never Allow: Allow takes a hold (D7) and the alert cuts the
 * command short. Every button opens the app first, so the phone must be
 * unlocked, and the action then runs in the app on the open gateway, checked
 * against what is still waiting at that moment.
 *
 * Android shows three buttons at most. A question's answers are offered only
 * when all of them fit beside the reply field, so no answer is ever hidden
 * behind the ones shown; a pick-several question gets the reply field only.
 * Secrets and sudo passwords are never typed into an alert.
 *
 * D139 (owner, option B): answer buttons show only when the alert also shows
 * the question, which needs D74's opt-in question preview. Without it a
 * question gets the reply field only, so no one taps "Yes" to a question
 * they never read. Deny on approvals is unchanged.
 */

import type { PendingApproval, PendingPrompt } from './chatStore';
import type { PromptAnswer } from './events';
import { withoutHidden } from './hiddenText';
import { cutText } from './textCut';

export interface AlertButton {
  /** 'deny', 'choice:<n>' or 'reply'. */
  id: string;
  title: string;
  /** A text field: the system asks for the reply before the app opens. */
  reply?: true;
}

/** The longest answer label on a button. */
const MAX_LABEL = 30;
/** The longest reply taken from an alert's text field. */
export const MAX_ALERT_REPLY = 2000;
/** Android's limit is three; one is the reply field. */
const MAX_CHOICES = 2;

const REPLY: AlertButton = { id: 'reply', title: 'Reply', reply: true };

function oneQuestion(p: PendingPrompt) {
  const qs = p.prompt.kind === 'clarify' ? (p.prompt.questions ?? []) : [];
  return qs.length === 1 ? qs[0]! : null;
}

export interface AlertButtonOptions {
  /** D74's opt-in question preview is on, so the alert shows the question text. Off by default. */
  questionPreview?: boolean;
}

export function alertButtons(p: PendingApproval | PendingPrompt, opts: AlertButtonOptions = {}): AlertButton[] {
  if ('approval' in p) return p.approval.choices.includes('deny') ? [{ id: 'deny', title: 'Deny' }] : [];
  const q = oneQuestion(p);
  if (!q) return [];
  if (!opts.questionPreview || q.multi || q.choices.length === 0 || q.choices.length > MAX_CHOICES) return [REPLY];
  return [...q.choices.map((c, i) => ({ id: `choice:${i}`, title: cutText(withoutHidden(c).trim(), MAX_LABEL) || `Answer ${i + 1}` })), REPLY];
}

/** The answers an alert's buttons stand for, carried in its data and checked when one is pressed. */
export function alertChoices(p: PendingApproval | PendingPrompt, opts: AlertButtonOptions = {}): string[] | undefined {
  if ('approval' in p) return undefined;
  return alertButtons(p, opts).some((b) => b.id.startsWith('choice:')) ? [...(oneQuestion(p)?.choices ?? [])] : undefined;
}

export type AlertButtonPlan =
  | { kind: 'deny'; sessionId: string; itemId: string }
  | { kind: 'answer'; sessionId: string; itemId: string; answer: PromptAnswer }
  /** Nothing to send: open the chat, as a tap on the alert does. */
  | { kind: 'open' };

/**
 * What a pressed button does. Only an item still waiting on the gateway now
 * open, matching the alert it came from, is acted on; a stale or foreign
 * alert, an answer that no longer matches its question, or an empty reply only
 * opens the app. No action id becomes an Allow.
 */
export function alertButtonPlan(o: {
  data: unknown;
  action: string;
  text: string | undefined;
  openGatewayId: string | null;
  pending: readonly (PendingApproval | PendingPrompt)[];
  /** The app lock is up (D133): a button never gets past it. */
  locked: boolean;
  /** As when the alert was posted (D139). */
  questionPreview?: boolean;
}): AlertButtonPlan {
  const open: AlertButtonPlan = { kind: 'open' };
  if (o.locked) return open;
  const d = (o.data ?? {}) as Record<string, unknown>;
  if (typeof d.gatewayId !== 'string' || d.gatewayId !== o.openGatewayId) return open;
  if (typeof d.sessionId !== 'string' || typeof d.itemId !== 'string') return open;
  const item = o.pending.find((p) => p.sessionId === d.sessionId && p.itemId === d.itemId);
  if (!item) return open;
  const shown = alertButtons(item, { questionPreview: o.questionPreview });
  if (!shown.some((b) => b.id === o.action)) return open;
  const { sessionId, itemId } = item;
  if (o.action === 'deny') return 'approval' in item ? { kind: 'deny', sessionId, itemId } : open;
  if ('approval' in item) return open;
  const q = oneQuestion(item);
  if (!q) return open;
  let value: string;
  if (o.action === 'reply') {
    value = (o.text ?? '').trim().slice(0, MAX_ALERT_REPLY);
    if (value === '') return open;
  } else {
    const n = Number(o.action.slice('choice:'.length));
    const picked = q.choices[n];
    // The answers the alert was posted with (`alertChoices`) must be the question's answers now.
    const posted = Array.isArray(d.choices) ? d.choices : null;
    if (picked === undefined || !posted || posted.length !== q.choices.length || posted.some((c, i) => c !== q.choices[i])) return open;
    value = picked;
  }
  return { kind: 'answer', sessionId, itemId, answer: { kind: 'clarify', answers: { [q.qid]: value } } };
}
