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
 * is ever kept here; they still count as arrivals (`waitingCardKeys`).
 *
 * The pill never answers. Native alert buttons (D73, D132) are a separate surface and answer as before: Deny or
 * an answer, never Allow.
 */

import type { ApprovalRequest } from './events';
import { choiceTarget } from './splitChats';
import type { ChatItem } from './transcript';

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

/** A waiting approval or question in a chat's transcript. */
export type CardItem = Extract<ChatItem, { kind: 'approval' | 'prompt' }>;

/** The card key for a transcript item: the request id when the gateway sent one, else the row. */
export function itemCardKey(scope: string, chatId: string, item: CardItem): string {
  return item.kind === 'approval'
    ? cardKey(scope, chatId, item.approval.runId, item.approval.requestId ?? item.id)
    : cardKey(scope, chatId, item.prompt.runId, item.prompt.requestId || item.id);
}

function waiting(item: ChatItem): item is CardItem {
  return (item.kind === 'approval' || item.kind === 'prompt') && (item.status === 'pending' || item.status === 'sending');
}

/**
 * Every card waiting in a chat: approvals and every kind of prompt. Secret, administrator-password and
 * unsupported prompts are never shrunk, but each one that arrives is still a new request the person must see,
 * so it brings shrunk cards back like any other (`observe`).
 */
export function waitingCardKeys(scope: string, chatId: string, items: readonly ChatItem[]): string[] {
  const out: string[] = [];
  for (const item of items) if (waiting(item)) out.push(itemCardKey(scope, chatId, item));
  return out;
}

const waitingCache = new WeakMap<readonly ChatItem[], { readonly scope: string; readonly chatId: string; readonly keys: readonly string[] }>();

/**
 * `waitingCardKeys`, kept per transcript items array: a chat's items are replaced, never changed in place, so a
 * streaming update to one chat does not rescan every other chat the store holds.
 */
export function cachedWaitingCardKeys(scope: string, chatId: string, items: readonly ChatItem[]): readonly string[] {
  const hit = waitingCache.get(items);
  if (hit && hit.scope === scope && hit.chatId === chatId) return hit.keys;
  const keys = waitingCardKeys(scope, chatId, items);
  waitingCache.set(items, { scope, chatId, keys });
  return keys;
}

/** What the pill says and the one thing it does. It has no allow, deny or answer: only restore. */
export interface Pill {
  readonly label: string;
  readonly a11yLabel: string;
  readonly a11yHint: string;
  readonly action: 'restore';
}

export const PILL: Readonly<Record<ShrinkKind, Pill>> = {
  approval: {
    label: 'Approval waiting',
    a11yLabel: 'Approval waiting. Show the approval',
    a11yHint: 'Your agent is paused until you answer.',
    action: 'restore',
  },
  question: {
    label: 'Question waiting',
    a11yLabel: 'Question waiting. Show the question',
    a11yHint: 'Your agent is paused until you answer. After a while the gateway stops waiting, and your agent carries on without an answer.',
    action: 'restore',
  },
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

/** `observe` for every chat given, each with the transcript items it holds now. */
export function observeChats(state: ShrinkState, scope: string, chats: Iterable<readonly [string, readonly ChatItem[]]>): ShrinkState {
  let next = state;
  for (const [chatId, items] of chats) next = observe(next, chatPrefix(scope, chatId), cachedWaitingCardKeys(scope, chatId, items));
  return next;
}

/** The scope (`chatScope`) a card key was made under. */
export function scopeOfKey(key: string): string | null {
  const end = key.indexOf('\u0000');
  if (end < 0) return null;
  try {
    const head: unknown = JSON.parse(key.slice(0, end));
    return Array.isArray(head) && typeof head[0] === 'string' ? head[0] : null;
  } catch {
    return null;
  }
}

/** Drop every pill, draft and seen mark whose scope `gone` says goes. Returns the same state when none does. */
export function dropScopes(state: ShrinkState, gone: (scope: string | null) => boolean): ShrinkState {
  const drop = (k: string) => gone(scopeOfKey(k));
  const shrunk = without(state.shrunk, drop);
  const drafts = without(state.drafts, drop);
  const seen = without(state.seen, drop);
  if (!shrunk && !drafts && !seen) return state;
  return { shrunk: shrunk ?? state.shrunk, drafts: drafts ?? state.drafts, seen: seen ?? state.seen };
}

/**
 * The approval choice the sheet may send: only for the request this pane's sheet shows, while it may show it
 * (`choiceTarget`, D114), and only while that card is not shrunk (`mayAnswer`).
 */
export function sheetChoiceTarget<I extends Extract<ChatItem, { kind: 'approval' }>>(
  displayed: ApprovalRequest | null,
  item: I | null,
  allowed: boolean,
  state: ShrinkState,
  keyOf: (item: I) => string,
): I | null {
  const target = choiceTarget(displayed, item, allowed);
  if (!target || !mayAnswer(state, keyOf(target))) return null;
  return target;
}

/**
 * Allow, once the device has confirmed who is holding it (D53). The card may have shrunk while the check was
 * up, so whether it may still answer is asked again after the check, and nothing is sent if it may not.
 */
export async function allowWhenConfirmed(o: {
  confirm(): Promise<boolean>;
  stillMayAnswer(): boolean;
  send(): unknown;
  refused(): void;
}): Promise<void> {
  const ok = await o.confirm();
  if (!ok) return o.refused();
  if (!o.stillMayAnswer()) return;
  await o.send();
}

/** What a pane says, as plain text and not a button, while its approval waits for the other pane's sheet (D114). */
export const QUEUED_APPROVAL = "Approval waiting. Answer the other chat's first.";

/**
 * Where a waiting approval shows in its pane: the sheet, the pill, a queued note, or nowhere (no gateway to name,
 * none waiting, put off with Decide later, or being sent). A shrunk approval shows its pill, which restores it.
 * One not shrunk while the other pane holds the one sheet (D114) is `queued`: a plain note that it waits its turn,
 * not a pill, since there is nothing to restore and a tap could do nothing; the sheet comes up once the turn is
 * its own.
 */
export function approvalPlace(o: {
  host: boolean;
  status: 'pending' | 'sending' | null;
  dismissed: boolean;
  shrunk: boolean;
  sheetAllowed: boolean;
}): 'sheet' | 'pill' | 'queued' | 'none' {
  if (!o.host || o.status === null || o.dismissed) return 'none';
  if (o.shrunk) return o.status === 'pending' ? 'pill' : 'none';
  if (!o.sheetAllowed) return o.status === 'pending' ? 'queued' : 'none';
  return 'sheet';
}

/**
 * The question the docked bar's Answer goes to: the first waiting one not shrunk, else the first waiting one
 * (which it restores). A shrunk question never goes ahead of one in full view.
 */
export function dockPrompt<I>(prompts: readonly I[], shrunk: (item: I) => boolean): I | null {
  return prompts.find((p) => !shrunk(p)) ?? prompts[0] ?? null;
}

/** Anything that holds chats' transcripts and says when they change: the chat store. */
export interface ChatsSource {
  subscribe(listener: () => void): () => void;
  sessionIds(): string[];
  isLoaded(sessionId: string): boolean;
  get(sessionId: string): { readonly items: readonly ChatItem[] };
}

/** The app-wide shrink state (D146), in memory only. */
export class ShrinkStore {
  private state: ShrinkState = EMPTY_SHRINK;
  private readonly listeners = new Set<() => void>();

  read = (): ShrinkState => this.state;

  update(change: (s: ShrinkState) => ShrinkState): void {
    const next = change(this.state);
    if (next === this.state) return;
    this.state = next;
    for (const l of this.listeners) l();
  }

  /** Every pill and draft goes: on Sign out. Forget gateway drops only that gateway's (`forgetScopes`). */
  reset(): void {
    this.update(() => EMPTY_SHRINK);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Drop the pills and drafts of one forgotten gateway (`gone` says which scopes are its), keeping the rest. */
  forgetScopes(gone: (scope: string | null) => boolean): void {
    this.update((s) => dropScopes(s, gone));
  }

  /**
   * Settle and restore from every chat the store holds, on every change, whether or not the chat is open: a
   * request answered from an alert, or expired while the person is elsewhere, drops its pill and draft then and
   * there. A chat whose transcript is not read yet is left as it is. Starting to follow a scope drops everything
   * kept under any other: what was picked and typed does not survive switching gateway away and back (D146).
   * Returns a teardown.
   */
  follow(chats: ChatsSource, scope: string): () => void {
    this.update((s) => dropScopes(s, (sc) => sc !== scope));
    const sync = () =>
      this.update((s) =>
        observeChats(
          s,
          scope,
          chats
            .sessionIds()
            .filter((id) => chats.isLoaded(id))
            .map((id) => [id, chats.get(id).items] as const),
        ),
      );
    sync();
    return chats.subscribe(sync);
  }
}
