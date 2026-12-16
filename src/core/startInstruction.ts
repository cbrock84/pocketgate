/**
 * A starting instruction per gateway (1.4, D148).
 *
 * The person writes one instruction for a saved gateway ("Answer in British
 * English", "Keep replies short"). Every new chat they start from Pocketgate on
 * that gateway is told it; chats that already exist never are. Each chat keeps
 * its own copy, as it was when the chat started, and whether it went to the
 * gateway, so editing the instruction later never rewrites what an older chat
 * shows or sends.
 *
 * How it reaches the agent (D148), never anywhere but the chat's own gateway:
 * - API server: Hermes's per-request `instructions` (`POST /v1/runs`) or
 *   `system_message` (the session chat stream), an ephemeral system prompt,
 *   sent with every message of the chat.
 * - Hermes 1.0 gateway sessions: `prompt.submit` `api_text`, the model-facing
 *   text of that one turn while the stored message stays as typed, sent with
 *   every message of the chat, except a message that stages an image or PDF,
 *   or one that starts with "/": Hermes puts `api_text` in place of the text
 *   its inbound step built (an image's description for a model without vision,
 *   a PDF's pages, a /skill or /queue command's rewrite), so such a message
 *   goes without the instruction, and the chat says so.
 * - A legacy dashboard session has neither, so the instruction is not sent and
 *   the chat says so. It is never added to the person's visible message.
 *
 * Pure data and rules. `src/platform/startStore.ts` keeps them in plain
 * storage per gateway, next to drafts, Done marks and pins (`gatewayDataKeys`).
 */

/** The longest instruction kept, in characters. It goes with every message of a chat, so it stays short. */
export const MAX_INSTRUCTION = 1000;

/** Chats whose copy is kept per gateway; the oldest go first past this. */
export const MAX_START_CHATS = 300;

/**
 * Where a chat's instruction stands.
 * - `waiting`: the chat was started with one and no message has gone yet.
 * - `sent`: it went to the gateway with the chat's first message, and goes with each one after.
 * - `not-sent`: the gateway has no way to take it (a legacy dashboard session), so it was never sent.
 */
export type StartStatus = 'waiting' | 'sent' | 'not-sent';

/** Why one message went without the instruction on a gateway session (D148). */
export type SkipReason = 'attachment' | 'command';

export interface ChatStart {
  /** The instruction exactly as it was when the chat started. */
  text: string;
  status: StartStatus;
  /**
   * The newest message the gateway took went without it, and why: it staged an image or PDF, or it was a "/"
   * command (a gateway session's `api_text` would replace what Hermes built from either). Cleared by the next
   * message that carries it.
   */
  skipped?: SkipReason;
}

export interface SavedStarts {
  /** The gateway's current instruction; '' when there is none. */
  instruction: string;
  /** Chats started with one, oldest first. */
  chats: [string, ChatStart][];
}

export const emptyStarts: SavedStarts = { instruction: '', chats: [] };

/** An instruction as it is kept: line endings made plain, outer space trimmed, cut to MAX_INSTRUCTION characters. */
export function cleanInstruction(text: string): string {
  const plain = text.replace(/\r\n?/g, '\n').trim();
  const chars = Array.from(plain);
  return chars.length <= MAX_INSTRUCTION ? plain : chars.slice(0, MAX_INSTRUCTION).join('').trimEnd();
}

/** Characters an instruction uses, as the editor counts them. */
export function instructionLength(text: string): number {
  return Array.from(text.replace(/\r\n?/g, '\n').trim()).length;
}

/** Set the gateway's instruction. Chats already started keep the copy they have. */
export function setInstruction(saved: SavedStarts, text: string): SavedStarts {
  return { ...saved, instruction: cleanInstruction(text) };
}

export function startOf(saved: SavedStarts, chatId: string): ChatStart | null {
  return saved.chats.find(([id]) => id === chatId)?.[1] ?? null;
}

function withChat(saved: SavedStarts, chatId: string, start: ChatStart): SavedStarts {
  const chats = saved.chats.filter(([id]) => id !== chatId);
  chats.push([chatId, start]);
  return { ...saved, chats: chats.slice(-MAX_START_CHATS) };
}

/**
 * A new chat started from Pocketgate: it takes the gateway's instruction as it is now. Nothing changes when
 * there is no instruction, or when the chat already has a copy (a chat is told once, at its start).
 */
export function beginChat(saved: SavedStarts, chatId: string): SavedStarts {
  if (saved.instruction === '' || startOf(saved, chatId)) return saved;
  return withChat(saved, chatId, { text: saved.instruction, status: 'waiting' });
}

/**
 * A chat made from another (Branch, Regenerate or Edit as a new chat) continues that chat, so it carries the
 * same copy, never the gateway's current instruction. A chat started with none carries none.
 */
export function carryStart(saved: SavedStarts, fromChatId: string, toChatId: string): SavedStarts {
  const from = startOf(saved, fromChatId);
  if (!from || startOf(saved, toChatId)) return saved;
  return withChat(saved, toChatId, { ...from });
}

/**
 * What a message to this chat carries: the chat's own copy, unless the gateway was found unable to take it.
 * A chat with no copy carries nothing, whatever the gateway's instruction is now.
 */
export function instructionFor(saved: SavedStarts, chatId: string): string | undefined {
  const start = startOf(saved, chatId);
  return start && start.status !== 'not-sent' ? start.text : undefined;
}

/**
 * The gateway took a message that carried the instruction (`carried`), or told the app it could not carry it.
 * The status changes only while `waiting`: once settled, the first answer stands. A carried message also clears
 * a skip left by an earlier message with an image or PDF.
 */
export function settleStart(saved: SavedStarts, chatId: string, carried: boolean): SavedStarts {
  const start = startOf(saved, chatId);
  if (!start || start.status === 'not-sent') return saved;
  if (start.status === 'sent' && (!carried || !start.skipped)) return saved;
  const { skipped: _skipped, ...rest } = start;
  return withChat(saved, chatId, carried ? { ...rest, status: 'sent' } : { ...rest, status: 'not-sent' });
}

/**
 * The gateway took a message that went without the instruction because it staged an image or PDF, or was a "/"
 * command (D148). The chat's status stays as it was; the note says this message went without it, and why.
 */
export function skipStart(saved: SavedStarts, chatId: string, reason: SkipReason): SavedStarts {
  const start = startOf(saved, chatId);
  if (!start || start.status === 'not-sent' || start.skipped === reason) return saved;
  return withChat(saved, chatId, { ...start, skipped: reason });
}

/** A chat deleted from the app: its copy goes with it. */
export function forgetChat(saved: SavedStarts, chatId: string): SavedStarts {
  if (!startOf(saved, chatId)) return saved;
  return { ...saved, chats: saved.chats.filter(([id]) => id !== chatId) };
}

/**
 * The model-facing text of a gateway-session turn (`api_text`): the instruction, marked as the person's, then
 * the message as sent. The stored message stays as the person typed it.
 */
export function withInstruction(instruction: string, text: string): string {
  return `[Starting instruction for this chat, from the user:]\n${instruction}\n[End of starting instruction.]\n\n${text}`;
}

/** What the note at the top of a chat says under its heading. */
export function startLine(status: StartStatus): string {
  switch (status) {
    case 'waiting':
      return 'Goes to your agent with your next message.';
    case 'sent':
      return 'Told to your agent with each message in this chat.';
    case 'not-sent':
      return 'Not sent. This gateway’s Hermes has no way to take it, so your agent wasn’t told.';
  }
}

/**
 * Whether Hermes's inbound step reads this typed text as a "/" command (`gateway/platforms/event.py` `_command_text`):
 * leading whitespace (Python's, which takes \x1c-\x1f and \x85 too) and leading `@image:`, `@file:` or `@url:` lines
 * are dropped first. Errs toward a command: Hermes may still refuse the name, and withholding is the safe side.
 */
export function startsAsCommand(text: string): boolean {
  const strip = (s: string) => s.replace(/^[\s\x1c-\x1f\x85]+/, '');
  return strip(strip(text).replace(/^(?:@(?:image|file|url):[^\n]*(?:\n|$))+/i, '')).startsWith('/');
}

/** The note's extra line while the newest message went without the instruction (D148). */
export function skippedLine(reason: SkipReason): string {
  return reason === 'command'
    ? 'Not sent with your last message: it started with “/”.'
    : 'Not sent with your last message: it had an image or PDF attached.';
}

const STATUSES: readonly StartStatus[] = ['waiting', 'sent', 'not-sent'];

/**
 * Read a stored record. Anything unreadable is nothing saved; a bad chat entry is left out. Each distinct text
 * is stored once (`texts`) and chats name it by its place (`t`); the record the first build of D148 wrote,
 * with each chat's text inline, still reads.
 */
export function readSavedStarts(raw: unknown): SavedStarts {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyStarts;
  const o = raw as Record<string, unknown>;
  const instruction = typeof o.instruction === 'string' ? cleanInstruction(o.instruction) : '';
  const texts = Array.isArray(o.texts) ? o.texts.map((t) => (typeof t === 'string' ? cleanInstruction(t) : '')) : [];
  const chats: [string, ChatStart][] = [];
  for (const entry of Array.isArray(o.chats) ? o.chats : []) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || entry[0] === '') continue;
    const s = entry[1] as Record<string, unknown> | null;
    if (!s || !STATUSES.includes(s.status as StartStatus)) continue;
    const text = typeof s.t === 'number' ? texts[s.t] : typeof s.text === 'string' ? cleanInstruction(s.text) : undefined;
    if (!text) continue;
    const start: ChatStart = { text, status: s.status as StartStatus };
    // `true` is what the first build of D148 wrote, when an image or PDF was the only reason.
    const skipped = s.skipped === true ? 'attachment' : s.skipped === 'attachment' || s.skipped === 'command' ? s.skipped : undefined;
    if (skipped && start.status !== 'not-sent') start.skipped = skipped;
    chats.push([entry[0], start]);
  }
  return { instruction, chats: chats.slice(-MAX_START_CHATS) };
}

/** The stored record: each distinct text once, every chat naming its own by place. */
export function writeSavedStarts(saved: SavedStarts): string {
  const texts: string[] = [];
  const place = new Map<string, number>();
  const chats = saved.chats.map(([id, start]) => {
    let t = place.get(start.text);
    if (t === undefined) {
      t = texts.push(start.text) - 1;
      place.set(start.text, t);
    }
    return [id, { t, status: start.status, ...(start.skipped ? { skipped: start.skipped } : {}) }];
  });
  return JSON.stringify({ v: 2, instruction: saved.instruction, texts, chats });
}

/** Where a gateway's starting instruction and its chats' copies are kept between launches. Never a secret store. */
export interface StartStore {
  load(): Promise<SavedStarts>;
  save(saved: SavedStarts): void;
}

/**
 * One gateway's starting instruction and its chats' copies, held by that gateway's chat store. Changes made
 * before the saved record arrives are applied on top of it, so a chat started at launch keeps its copy.
 */
export class ChatStarts {
  private saved: SavedStarts = emptyStarts;
  /** Changes made before the saved record was read, applied over it once it is. */
  private early: ((s: SavedStarts) => SavedStarts)[] | null = [];
  private disposed = false;
  readonly ready: Promise<void>;

  /** Whether the saved record has been read (or there is none to read), so `for` answers from it. */
  get isLoaded(): boolean {
    return this.early === null;
  }

  constructor(
    private readonly onChange: () => void,
    private readonly store?: StartStore,
  ) {
    if (!store) {
      this.early = null;
      this.ready = Promise.resolve();
      return;
    }
    this.ready = store.load().then(
      (loaded) => this.arrive(loaded),
      () => this.arrive(emptyStarts),
    );
  }

  private arrive(loaded: SavedStarts): void {
    const early = this.early ?? [];
    this.early = null;
    if (this.disposed) return;
    this.saved = early.reduce((s, change) => change(s), loaded);
    if (early.length > 0) this.store?.save(this.saved);
    this.onChange();
  }

  private change(change: (s: SavedStarts) => SavedStarts): void {
    if (this.disposed) return;
    const next = change(this.saved);
    if (this.early) this.early.push(change);
    if (next === this.saved) return;
    this.saved = next;
    if (!this.early) this.store?.save(next);
    this.onChange();
  }

  get instruction(): string {
    return this.saved.instruction;
  }

  setInstruction(text: string): void {
    this.change((s) => setInstruction(s, text));
  }

  begin(chatId: string): void {
    this.change((s) => beginChat(s, chatId));
  }

  carry(fromChatId: string, toChatId: string): void {
    this.change((s) => carryStart(s, fromChatId, toChatId));
  }

  settle(chatId: string, carried: boolean): void {
    this.change((s) => settleStart(s, chatId, carried));
  }

  skip(chatId: string, reason: SkipReason): void {
    this.change((s) => skipStart(s, chatId, reason));
  }

  /** The chat was deleted: its copy goes too. */
  drop(chatId: string): void {
    this.change((s) => forgetChat(s, chatId));
  }

  of(chatId: string): ChatStart | null {
    return startOf(this.saved, chatId);
  }

  for(chatId: string): string | undefined {
    return instructionFor(this.saved, chatId);
  }

  /** Forget gateway and a gateway switch: nothing is written after this, so a forgotten gateway's record stays gone. */
  dispose(): void {
    this.disposed = true;
  }
}
