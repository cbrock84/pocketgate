/**
 * Shrinking an approval or question card to a pill (1.4, D146).
 *
 * A waiting approval or question can be shrunk to a pill so the person can read the chat behind it. The pill
 * only names what waits and brings the card back: it never allows, denies or answers (`PILL`, `mayAnswer`).
 * What the person picked and typed on a question card is kept, per chat and run, while the card is shrunk and
 * restored, and dropped once the request is answered, skipped, denied, allowed or expires (`observe`).
 *
 * A new approval or question arriving in a chat while something there is shrunk brings every card in that chat
 * back to full size, rather than counting it on the pill: the agent is paused on it, a question's wait may be
 * running out (D125), and a pill would hide that a different request is now waiting behind the one the person
 * shrank.
 *
 * Kept in memory only. Secret and administrator-password prompts are never shrunk, so nothing typed into them
 * is ever kept here.
 */

export type ShrinkKind = 'approval' | 'question';

/** What the person picked and typed on a question card, by question id. */
export interface QuestionDraft {
  readonly picked: Readonly<Record<string, readonly string[]>>;
  readonly typed: Readonly<Record<string, string>>;
}

export interface ShrinkState {
  /** Cards shrunk to a pill, by card key. */
  readonly shrunk: Readonly<Record<string, ShrinkKind>>;
  /** Question drafts, by card key. */
  readonly drafts: Readonly<Record<string, QuestionDraft>>;
  /** Cards already seen waiting, by card key, so a new arrival can be told apart. */
  readonly seen: Readonly<Record<string, true>>;
}

export const EMPTY_SHRINK: ShrinkState = { shrunk: {}, drafts: {}, seen: {} };

/** The key every card in one chat on one gateway starts with. */
export function chatPrefix(scope: string, chatId: string): string {
  return `${JSON.stringify([scope, chatId])}\u0000`;
}

/**
 * One waiting card, per gateway, chat and run. The request id when the server sent one, else the transcript
 * row, so two requests in one run are two cards.
 */
export function cardKey(scope: string, chatId: string, runId: string, request: string): string {
  return `${chatPrefix(scope, chatId)}${JSON.stringify([runId, request])}`;
}

/** What the pill says and the one thing it does. It has no allow, deny or answer: only restore. */
export interface Pill {
  readonly label: string;
  readonly a11yLabel: string;
  readonly action: 'restore';
}

export const PILL: Readonly<Record<ShrinkKind, Pill>> = {
  approval: { label: 'Approval waiting', a11yLabel: 'Approval waiting. Show the approval', action: 'restore' },
  question: { label: 'Question waiting', a11yLabel: 'Question waiting. Show the question', action: 'restore' },
};

export function isShrunk(state: ShrinkState, key: string): boolean {
  return state.shrunk[key] !== undefined;
}

/** Shrink a waiting card to a pill. */
export function shrink(state: ShrinkState, key: string, kind: ShrinkKind): ShrinkState {
  if (state.shrunk[key] === kind) return state;
  return { ...state, shrunk: { ...state.shrunk, [key]: kind }, seen: { ...state.seen, [key]: true } };
}

/** Bring a shrunk card back to full size. Its draft stays. */
export function restore(state: ShrinkState, key: string): ShrinkState {
  if (state.shrunk[key] === undefined) return state;
  const { [key]: _gone, ...shrunk } = state.shrunk;
  return { ...state, shrunk };
}

/**
 * Whether an answer to this card may be sent: only from the full card. A shrunk card, or a hold that
 * completes on a card as it shrinks away, sends nothing; Allow still needs the full card, its hold and,
 * with the setting on, the device check (D53).
 */
export function mayAnswer(state: ShrinkState, key: string): boolean {
  return state.shrunk[key] === undefined;
}

export function draftFor(state: ShrinkState, key: string): QuestionDraft | undefined {
  return state.drafts[key];
}

/** Keep what the person picked and typed on a question card. An empty draft is dropped. */
export function saveDraft(state: ShrinkState, key: string, draft: QuestionDraft): ShrinkState {
  const empty =
    Object.values(draft.picked).every((p) => p.length === 0) && Object.values(draft.typed).every((t) => t === '');
  const has = state.drafts[key] !== undefined;
  if (empty) {
    if (!has) return state;
    const { [key]: _gone, ...drafts } = state.drafts;
    return { ...state, drafts };
  }
  return { ...state, drafts: { ...state.drafts, [key]: draft } };
}

function without<T>(rec: Readonly<Record<string, T>>, drop: (key: string) => boolean): Record<string, T> | null {
  let changed = false;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (drop(k)) changed = true;
    else out[k] = v;
  }
  return changed ? out : null;
}

/**
 * Called with every card still waiting in one chat (`prefix`, from `chatPrefix`), each time that chat's
 * transcript changes. A card no longer waiting there (answered, skipped, allowed, denied or expired) loses
 * its pill and its draft. A card not seen before restores every shrunk card in the chat. Other chats are
 * left alone. Returns the same state when nothing changed.
 */
export function observe(state: ShrinkState, prefix: string, waiting: Iterable<string>): ShrinkState {
  const live = new Set<string>();
  for (const k of waiting) if (k.startsWith(prefix)) live.add(k);
  const settled = (k: string) => k.startsWith(prefix) && !live.has(k);
  const arrived = [...live].some((k) => state.seen[k] === undefined);

  const drafts = without(state.drafts, settled);
  const shrunk = without(state.shrunk, (k) => settled(k) || (arrived && k.startsWith(prefix)));
  let seen = without(state.seen, settled);
  if (arrived) {
    seen = { ...(seen ?? state.seen) };
    for (const k of live) seen[k] = true;
  }
  if (!drafts && !shrunk && !seen) return state;
  return { shrunk: shrunk ?? state.shrunk, drafts: drafts ?? state.drafts, seen: seen ?? state.seen };
}
