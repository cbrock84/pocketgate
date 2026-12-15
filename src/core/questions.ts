/**
 * Questions the agent asks with Hermes's clarify tool (D125).
 *
 * Read from hermes-agent v1.0.0 (tag v1.0.0, 2e0157d), not run. The agent's run is paused while a
 * question waits: the tool call blocks on the answer (`wait_for_response`,
 * approval/clarify_gateway.py:65) until it comes, the gateway gives up (`agent.clarify_timeout`,
 * 90 seconds by default, `get_clarify_timeout`, line 294), or the run is stopped. A multi-select
 * answer is read as a JSON array of labels; any other string is one answer (`_clean_answer`,
 * tools/clarify_tool.py:36).
 */

import type { ClarifyQuestion, PromptRequest } from './events';
import type { ChatItem } from './transcript';

/**
 * The answer one question sends. Typed text wins and goes as typed. Picks on a multi-select
 * question go as a JSON array, the form Hermes reads as separate answers; joined with commas they
 * would reach the agent as one answer. A single-choice pick goes as its label. Null when nothing
 * was picked or typed.
 */
export function clarifyValue(q: ClarifyQuestion, picked: readonly string[], typed: string): string | null {
  const text = typed.trim();
  if (text) return text;
  if (picked.length === 0) return null;
  return q.multi ? JSON.stringify(picked) : (picked[0] ?? null);
}

/** A multi-select answer read back as words, for an answer that carries several questions as text. */
export function readableAnswer(q: ClarifyQuestion, value: string): string {
  if (!q.multi) return value;
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) return parsed.join(', ');
  } catch {
    // Typed text.
  }
  return value;
}

/** A gateway's wait, in plain words. */
export function waitWords(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 120 && s % 60 !== 0) return `${s} seconds`;
  if (s < 3600) {
    const m = Math.round(s / 60);
    const words = `${m} minute${m === 1 ? '' : 's'}`;
    return s % 60 === 0 ? words : `about ${words}`;
  }
  const h = Math.round(s / 3600);
  const words = `${h} hour${h === 1 ? '' : 's'}`;
  return s % 3600 === 0 ? words : `about ${words}`;
}

/**
 * What a waiting question card says about the run. Hermes pauses the agent on a question; nothing on
 * the wire lets it carry on meanwhile, so the line never says it does. The wait is named only when
 * the gateway sent it. Only a question has this wait (`agent.clarify_timeout`); a secret, sudo or
 * unknown request gets no line rather than one that describes a different wait. null then.
 */
export function promptWaitLine(prompt: PromptRequest): string | null {
  if (prompt.kind !== 'clarify') return null;
  const wait = prompt.waitSeconds;
  if (typeof wait === 'number' && Number.isFinite(wait) && wait > 0) {
    return `Your agent is paused until you answer. Your gateway waits up to ${waitWords(wait)}, then the agent carries on without an answer.`;
  }
  return 'Your agent is paused until you answer, or until your gateway stops waiting.';
}

/**
 * Which question of its turn this card is, counting question cards since the person's last message.
 * A Hermes 1.0 gateway asks several questions one at a time, each after the last is answered, and
 * never says how many remain, so the card can say "question 2" but not "2 of 3". 0 when not found.
 */
export function questionNumber(items: readonly ChatItem[], itemId: string): number {
  let n = 0;
  for (const item of items) {
    if (item.kind === 'user') n = 0;
    else if (item.kind === 'prompt' && item.prompt.kind === 'clarify') n += 1;
    if (item.id === itemId) return item.kind === 'prompt' ? n : 0;
  }
  return 0;
}
