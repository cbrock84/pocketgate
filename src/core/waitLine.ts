/**
 * The wait line: one short sentence under a running turn that says why the
 * agent is quiet (rate limited, retrying, compacting, thinking), from the
 * gateway's `status.update` and `thinking.delta` events.
 *
 * Hermes writes these lines for a terminal, with a leading emoji or kaomoji.
 * The app keeps the words and drops the decoration. Kinds that are not about
 * this turn (heartbeat, background process notices) are not shown.
 */

/** Kinds that end the wait: the agent is ready again or compaction finished. */
const CLEARS = new Set(['ready', 'compacted']);
/** Kinds unrelated to why this turn is quiet. */
const IGNORED = new Set(['heartbeat', 'process', 'goal', 'loop', 'tip']);
const MAX_LENGTH = 120;

/** Drop leading emoji, symbols and kaomoji, then trailing ellipses, keeping the words. */
export function plainStatus(text: string): string {
  let out = text.trim();
  // A kaomoji face in brackets, like "(◕‿◕)", before the words.
  out = out.replace(/^[([][^)\]]{0,12}[)\]]\s*/u, '');
  // Leading emoji, pictographs and punctuation-like symbols.
  out = out.replace(/^[^\p{L}\p{N}]+/u, '');
  out = out.replace(/(\.\.\.|…)+$/u, '').trim();
  if (out === '') return '';
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out.length > MAX_LENGTH ? `${out.slice(0, MAX_LENGTH - 1).trimEnd()}…` : out;
}

/**
 * The line to show for one status event: a sentence, '' to clear the line,
 * or null when the event should change nothing.
 */
export function waitLineFor(kind: string, text: string): string | null {
  if (CLEARS.has(kind)) return '';
  if (IGNORED.has(kind)) return null;
  if (kind === 'thinking') return text.trim() === '' ? '' : 'Thinking';
  if (kind === 'compacting' || kind === 'compressing') return plainStatus(text) || 'Compacting the conversation';
  const plain = plainStatus(text);
  return plain === '' ? null : plain;
}
