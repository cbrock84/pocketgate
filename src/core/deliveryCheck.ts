/**
 * Delivery check (1.4, D147): a prompt the gateway never showed it took.
 *
 * A send counts as taken once the gateway answers the submit (`prompt.accepted`) or
 * sends anything only a run of that prompt could (agent text, a step, an approval, a
 * question, the run's end). A send whose stream ends without any of them has **no
 * reply**: the message may or may not be on the gateway. The chat then offers Check
 * (read the chat back; sends nothing), Resend (after a confirm that warns it may
 * arrive twice) and Edit (back into the message box; sends nothing).
 *
 * **Nothing here resends by itself.** A resend happens only from `ChatStore.resendUnconfirmed`,
 * which the Resend confirm calls; no timer, reconnect, reload or Check reaches it.
 */

import type { ChatEvent } from './events';
import type { Attachment, HistoryMessage } from './gateway';

/**
 * How long a send may go without a sign the gateway took it before the chat says so.
 * The same 30 seconds the dashboard socket waits for any call's answer (rpcSocket's
 * CALL_TIMEOUT_MS) before it calls the call failed, so `prompt.submit` itself never
 * waits longer than this to be answered once it is sent.
 */
export const NO_REPLY_MS = 30_000;

/**
 * Events only the gateway sends once it has the prompt. `run.started` is not one:
 * the dashboard client says it before `prompt.submit` goes out. Nor is a to-do
 * snapshot, which the resume before the submit carries.
 */
export const TOOK_IT: ReadonlySet<ChatEvent['type']> = new Set<ChatEvent['type']>([
  'prompt.accepted',
  'assistant.delta',
  'assistant.reasoning',
  'assistant.commentary',
  'assistant.completed',
  'tool.started',
  'tool.completed',
  'approval.request',
  'prompt.request',
  'run.terminal',
]);

export interface SentPrompt {
  /** The transcript row it shows as. */
  itemId: string;
  /** Exactly what was sent, so Resend sends the same, and what Check looks for in the stored chat. */
  text: string;
  /** What the person typed (a /command, not its expansion): the notice quotes it and Edit gives it back. */
  shown: string;
  files: readonly Attachment[];
  /** Sent with the prompt and again with a resend, so a gateway that keeps it drops a copy it already has. */
  submissionId: string;
  /**
   * The chat's starting instruction as this prompt first carried it (D148), kept so a resend sends exactly the same
   * payload even if the chat's copy was since evicted or settled.
   */
  instruction?: string;
  sentAt: number;
  /** The gateway showed it took this prompt. */
  took: boolean;
  /** The send's stream has closed. */
  ended: boolean;
  /** How it closed, when that is known: the gateway turned it down, or the person stopped it. */
  endedBy?: 'refused' | 'stopped';
  /** The chat showed a run after the send ended: the gateway had something to run, which reads as this prompt. */
  ranAfter?: boolean;
  /** What the last Check found, while its notice still shows. */
  check?: 'checking' | 'missing' | 'failed';
  checkError?: string;
}

/**
 * - `none`: nothing to say (taken, or still inside the threshold).
 * - `quiet`: still sending, and nothing back for `NO_REPLY_MS`. Only Check is offered:
 *   the first send may still land, so Resend and Edit wait for it to end.
 * - `no-reply`: the send ended and the gateway never showed it took the prompt.
 */
export type DeliveryState = 'none' | 'quiet' | 'no-reply';

/**
 * `replied`: the transcript shows the agent's reply or a step after the prompt's row, which only a
 * run of it could put there. A send that ended while the chat is busy, or after which the chat ran,
 * is never no-reply: that run is watched, and it is the gateway's answer.
 */
export function deliveryState(sent: SentPrompt | undefined, busy: boolean, now: number, replied = false): DeliveryState {
  if (!sent || sent.took || replied) return 'none';
  if (sent.ended) return busy || sent.ranAfter ? 'none' : 'no-reply';
  // Files can take up to two minutes to upload before the prompt goes out: wait for the send to end.
  if (sent.files.length === 0 && now - sent.sentAt >= NO_REPLY_MS) return 'quiet';
  return 'none';
}

export interface DeliveryActions {
  check: boolean;
  resend: boolean;
  edit: boolean;
}

/** Which of Check, Resend and Edit the notice offers. A Check in flight holds the other two. */
export function deliveryActions(state: DeliveryState, sent: SentPrompt | undefined): DeliveryActions {
  const checking = sent?.check === 'checking';
  if (state === 'no-reply') return { check: !checking, resend: !checking, edit: !checking };
  if (state === 'quiet') return { check: !checking, resend: false, edit: false };
  return { check: false, resend: false, edit: false };
}

function same(stored: string, sent: string, withFiles: boolean): boolean {
  const a = stored.replace(/\r\n/g, '\n').trim();
  const b = sent.replace(/\r\n/g, '\n').trim();
  // The dashboard adds a staged file's reference after the text.
  return withFiles ? a === b || a.startsWith(`${b}\n`) : a === b;
}

export interface Arrival {
  arrived: boolean;
  /** The agent has answered it: a reply or a step after it in the stored chat. */
  replied: boolean;
}

/**
 * Whether the stored chat holds the prompt: the newest stored message of the person's
 * that has the same text. It errs toward "arrived" (an earlier identical message
 * matches too), the side that does not invite a second copy. A prompt of files with
 * no text cannot be matched by text and never reads as arrived.
 */
export function arrivedIn(messages: readonly HistoryMessage[], sent: Pick<SentPrompt, 'text' | 'files'>): Arrival {
  if (sent.text.trim() === '') return { arrived: false, replied: false };
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== 'user' || !same(m.content, sent.text, sent.files.length > 0)) continue;
    const replied = messages.slice(i + 1).some((r) => (r.role === 'assistant' && r.content.trim() !== '') || r.role === 'tool');
    return { arrived: true, replied };
  }
  return { arrived: false, replied: false };
}

/** The notice's words. Plain, and never a claim the app cannot back. */
export function deliveryLine(state: DeliveryState, sent: SentPrompt | undefined): string {
  if (state === 'none' || !sent) return '';
  if (sent.check === 'checking') return 'Checking your gateway…';
  if (sent.check === 'missing') return 'Your gateway’s copy of this chat doesn’t have this message yet.';
  if (sent.check === 'failed') return `Couldn’t check: ${sent.checkError ?? 'your gateway didn’t answer.'}`;
  if (state === 'quiet') return 'No answer from your gateway yet.';
  // A refusal is an answer, and a Stop is the person's own: neither is a message that may be lost.
  if (sent.endedBy === 'refused') return 'Your gateway didn’t accept this message.';
  if (sent.endedBy === 'stopped') return 'You stopped this before your gateway confirmed it.';
  return 'No reply. This message may not have reached your gateway.';
}

/** The Resend confirm's message: it may arrive twice, unless the gateway drops a copy it already has. */
export function resendWarning(repeatSafe: boolean): string {
  return repeatSafe
    ? 'If the first one did arrive, your gateway should drop this copy, so the agent gets it once.'
    : 'If the first one did arrive, the agent will get this message twice.';
}

/** A fresh id for one prompt; a resend reuses it. */
export function newSubmissionId(): string {
  return `pg-prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
