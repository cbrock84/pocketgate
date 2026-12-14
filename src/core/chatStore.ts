/**
 * Every open conversation's state, kept above the screens.
 *
 * Hermes interrupts a run whose stream disconnects, so the stream must outlive
 * the chat screen: a person who backs out to the Chats list while the agent
 * waits on an approval should see that chat under "Needs you", not lose the run.
 * The store owns the streams and folds their events through `chatReducer`.
 */

import { editTarget, type TurnAddress } from './editResend';
import { BLOCKED_COMMANDS, splitCommand, type SlashCommand } from './slashCommands';
import { ChatMarks, type MarksStore } from './chatMarks';
import type { ApprovalChoice, ApprovalRequest, PromptAnswer, PromptRequest } from './events';
import type { Attachment, CompressResult, Gateway, StreamHandle } from './gateway';
import { chatReducer, historyToItems, initialChatState, type ChatAction, type ChatState } from './transcript';


/** Events that show the gateway took a submitted message and is answering it. */
const ANSWERING: ReadonlySet<string> = new Set(['assistant.delta', 'assistant.reasoning', 'assistant.completed', 'tool.started', 'approval.request', 'prompt.request']);

export interface PendingApproval {
  sessionId: string;
  itemId: string;
  approval: ApprovalRequest;
}

export interface PendingPrompt {
  sessionId: string;
  itemId: string;
  prompt: PromptRequest;
}

export type ChatStatus = 'needs' | 'working';

export interface ActiveChat {
  sessionId: string;
  status: ChatStatus;
}

/** Where unsent drafts are kept between launches. Text only; never a secret store. */
export interface DraftStore {
  load(): Promise<Record<string, string>>;
  save(drafts: Record<string, string>): void;
}

/** A few messages may wait behind a turn; more than that is a new plan, not a queue. */
export const MAX_QUEUED = 5;

export class ChatStore {
  private readonly chats = new Map<string, ChatState>();
  private readonly loadErrors = new Map<string, string>();
  private readonly streams = new Map<string, StreamHandle>();
  private readonly drafts = new Map<string, string>();
  private readonly pendingFiles = new Map<string, Attachment[]>();
  /** Messages typed during a run, sent one at a time as each turn ends. */
  private readonly queues = new Map<string, string[]>();
  private readonly loaded = new Set<string>();
  /** Chats the server says are waiting on the person, before this app has attached to them. */
  private waitingElsewhere = new Set<string>();
  private resyncing: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private disposed = false;

  /** Done and muted chats (D87). Changes to them notify this store's listeners. */
  readonly marks: ChatMarks;

  constructor(
    private readonly gateway: Gateway,
    private readonly draftStore?: DraftStore,
    marksStore?: MarksStore,
  ) {
    this.marks = new ChatMarks(() => this.emit(), marksStore);
    // A draft typed before the saved ones arrive wins over the saved copy.
    draftStore?.load().then(
      (saved) => {
        if (this.disposed) return;
        let restored = false;
        for (const [id, text] of Object.entries(saved)) {
          if (!this.drafts.has(id) && text !== '') {
            this.drafts.set(id, text);
            restored = true;
          }
        }
        if (restored) this.emit();
      },
      () => undefined,
    );
  }

  /**
   * Pin or unpin a chat from the Chats list (1.2.x); returns whether it is now
   * pinned. A pin is only a mark on the phone: this never calls the gateway,
   * so unpinning can never delete the chat.
   */
  togglePin = (sessionId: string): boolean => {
    if (this.marks.isPinned(sessionId)) {
      this.marks.unpin(sessionId);
      return false;
    }
    this.marks.pin(sessionId);
    return true;
  };

  /** A muted chat still counts in the badge and Needs you; it just raises no alert (D87). */
  isMuted = (sessionId: string): boolean => this.marks.isMuted(sessionId);

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Changes on every update; a cheap snapshot for `useSyncExternalStore`. */
  getVersion = (): number => this.version;

  get(sessionId: string): ChatState {
    return this.chats.get(sessionId) ?? initialChatState;
  }

  loadError(sessionId: string): string | undefined {
    return this.loadErrors.get(sessionId);
  }

  /**
   * The unsent text for a chat. Kept here, not in the screen, so folding a
   * phone or resizing a window (which can remount the chat) keeps it. Writing
   * it does not notify listeners: only the composer reads it.
   */
  draft(sessionId: string): string {
    return this.drafts.get(sessionId) ?? '';
  }

  setDraft(sessionId: string, text: string): void {
    if (text === this.draft(sessionId)) return;
    if (text === '') this.drafts.delete(sessionId);
    else this.drafts.set(sessionId, text);
    this.draftStore?.save(Object.fromEntries(this.drafts));
  }

  /** Chats with unsent text, for the "Draft" mark on the Chats list. */
  hasDraft(sessionId: string): boolean {
    return this.drafts.has(sessionId);
  }

  /** Files picked for the next message in this chat. */
  files(sessionId: string): readonly Attachment[] {
    return this.pendingFiles.get(sessionId) ?? [];
  }

  addFile(sessionId: string, file: Attachment): void {
    this.pendingFiles.set(sessionId, [...this.files(sessionId), file]);
    this.emit();
  }

  removeFile(sessionId: string, index: number): void {
    const next = this.files(sessionId).filter((_, i) => i !== index);
    if (next.length === 0) this.pendingFiles.delete(sessionId);
    else this.pendingFiles.set(sessionId, next);
    this.emit();
  }

  /** True once the transcript has been read, or a message sent: before that an empty chat may just be loading. */
  isLoaded(sessionId: string): boolean {
    return this.loaded.has(sessionId) || this.streams.has(sessionId);
  }

  isLive(sessionId: string): boolean {
    return this.streams.has(sessionId);
  }

  /** Every chat the store holds state for. */
  sessionIds(): string[] {
    return [...this.chats.keys()];
  }

  /**
   * True while a run is streaming in any chat, or while the app is attached to a
   * run the server reported live whose first event has not arrived yet.
   */
  anyBusy(): boolean {
    if (this.streams.size > 0) return true;
    for (const state of this.chats.values()) if (state.busy) return true;
    return false;
  }

  /** True while any open run's stream is dropped and retrying. */
  anyReconnecting(): boolean {
    for (const state of this.chats.values()) if (state.reconnecting) return true;
    return false;
  }

  /** Approvals waiting on the person, newest chat activity first is the caller's concern. */
  pendingApprovals(): PendingApproval[] {
    const out: PendingApproval[] = [];
    for (const [sessionId, state] of this.chats) {
      for (const item of state.items) {
        if (item.kind === 'approval' && (item.status === 'pending' || item.status === 'sending')) {
          out.push({ sessionId, itemId: item.id, approval: item.approval });
        }
      }
    }
    return out;
  }

  /** Questions and input requests waiting on the person. */
  pendingPrompts(): PendingPrompt[] {
    const out: PendingPrompt[] = [];
    for (const [sessionId, state] of this.chats) {
      for (const item of state.items) {
        if (item.kind === 'prompt' && (item.status === 'pending' || item.status === 'sending')) {
          out.push({ sessionId, itemId: item.id, prompt: item.prompt });
        }
      }
    }
    return out;
  }

  /** Every chat with something waiting on the person, whichever kind. */
  waitingChats(): Set<string> {
    const out = new Set(this.waitingElsewhere);
    for (const p of this.pendingApprovals()) out.add(p.sessionId);
    for (const p of this.pendingPrompts()) out.add(p.sessionId);
    return out;
  }

  /** What a chat row shows: waiting on the person, running, or nothing. */
  statusOf(sessionId: string): ChatStatus | null {
    if (this.waitingChats().has(sessionId)) return 'needs';
    if (this.streams.has(sessionId) || this.get(sessionId).busy) return 'working';
    return null;
  }

  /** Every chat that needs the person or is running, those that need the person first. */
  activeChats(): ActiveChat[] {
    const ids = new Set([...this.waitingChats(), ...this.streams.keys()]);
    for (const [id, state] of this.chats) if (state.busy) ids.add(id);
    const out: ActiveChat[] = [];
    for (const sessionId of ids) {
      const status = this.statusOf(sessionId);
      if (status) out.push({ sessionId, status });
    }
    return out.sort((x, y) => (x.status === y.status ? 0 : x.status === 'needs' ? -1 : 1));
  }

  /** Ask the gateway how full this chat's context is. Quietly does nothing on gateways without figures. */
  async refreshUsage(sessionId: string): Promise<void> {
    if (!this.gateway.contextUsage) return;
    try {
      const usage = await this.gateway.contextUsage(sessionId);
      if (usage) this.dispatch(sessionId, { type: 'session.usage', usage });
    } catch {
      // A dropped connection is reported elsewhere; the ring just stays as it was.
    }
  }

  async compress(sessionId: string): Promise<CompressResult> {
    if (!this.gateway.compress) return { ok: false, message: 'This gateway cannot compress chats.' };
    try {
      const result = await this.gateway.compress(sessionId);
      if (result.ok && result.usage) this.dispatch(sessionId, { type: 'session.usage', usage: result.usage });
      return result;
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /**
   * Ask the server what is running and attach to it. This is how a reopened app
   * finds the approval that was waiting when it was closed: the store starts
   * empty, and without this the chat would look idle until the run timed out.
   */
  /**
   * Resolves true once the store matches the server (or the gateway cannot
   * report live runs, so there is nothing more to learn), false when the server
   * could not be asked. Never rejects.
   */
  resync(): Promise<boolean> {
    if (this.resyncing) return this.resyncing;
    const { gateway } = this;
    if (!gateway.liveSessions || !gateway.attach) return Promise.resolve(true);
    this.resyncing = gateway.liveSessions().then(
      (live) => {
        this.resyncing = null;
        if (this.disposed) return false;
        this.waitingElsewhere = new Set(live.filter((l) => l.waiting).map((l) => l.sessionId));
        for (const l of live) this.attach(l.sessionId);
        this.emit();
        return true;
      },
      () => {
        this.resyncing = null;
        return false;
      },
    );
    return this.resyncing;
  }

  /** False once the store has been replaced (gateway switched or signed out). */
  get alive(): boolean {
    return !this.disposed;
  }

  /** Watch a run on the server that this app is not already watching. */
  private attach(sessionId: string): void {
    if (this.disposed || this.streams.has(sessionId) || !this.gateway.attach) return;
    let reload = false;
    const handle = this.gateway.attach(sessionId, (event) => {
      if (event.type === 'history.reload') reload = true;
      this.dispatch(sessionId, event);
    });
    this.own(sessionId, handle, () => reload);
    // The transcript so far, under the live events; skipped when already read.
    if (!this.loaded.has(sessionId)) void this.readHistory(sessionId, true);
  }

  private own(sessionId: string, handle: StreamHandle, needsReload: () => boolean): void {
    this.streams.set(sessionId, handle);
    // A stream can fail without a "done" event (an HTTP refusal, a dropped read),
    // so ownership ends when its promise settles. A newer stream is left alone.
    const release = () => {
      if (this.streams.get(sessionId) !== handle) return;
      this.streams.delete(sessionId);
      this.waitingElsewhere.delete(sessionId);
      if (this.disposed) return;
      this.emit();
      // The stream is finished, so nothing late from it can land on the next turn.
      const next = () => {
        if (!this.disposed && !this.get(sessionId).busy) this.sendQueued(sessionId);
      };
      // Events were missed while away: the stored transcript has what happened. Queued messages go after it.
      if (needsReload()) void this.load(sessionId).then(next);
      else next();
    };
    handle.done.then(release, release);
  }

  dispatch(sessionId: string, action: ChatAction): void {
    if (this.disposed) return;
    const wasBusy = this.get(sessionId).busy;
    this.chats.set(sessionId, chatReducer(this.get(sessionId), action));
    this.emit();
    // A turn this app was not streaming ended. One it streams sends its queue when the stream closes (own()).
    if (wasBusy && !this.get(sessionId).busy && !this.streams.has(sessionId) && this.queued(sessionId).length > 0) {
      setTimeout(() => this.sendQueued(sessionId), 0);
    }
  }

  /** What waits to be sent after the running turn, oldest first. */
  queued(sessionId: string): readonly string[] {
    return this.queues.get(sessionId) ?? [];
  }

  /** Hold a message until the running turn ends. Sends at once when nothing is running. */
  queue(sessionId: string, text: string): boolean {
    const trimmed = text.trim();
    if (trimmed === '' || this.disposed) return false;
    if (!this.get(sessionId).busy) return this.send(sessionId, trimmed);
    const list = this.queued(sessionId);
    if (list.length >= MAX_QUEUED) return false;
    this.queues.set(sessionId, [...list, trimmed]);
    this.setDraft(sessionId, '');
    this.emit();
    return true;
  }

  /** Take a queued message back; it returns to the message box when that is empty. */
  unqueue(sessionId: string, index: number): string | undefined {
    const list = [...this.queued(sessionId)];
    const [taken] = list.splice(index, 1);
    if (taken === undefined) return undefined;
    if (list.length === 0) this.queues.delete(sessionId);
    else this.queues.set(sessionId, list);
    this.emit();
    return taken;
  }

  private sendQueued(sessionId: string): void {
    const [next, ...rest] = this.queued(sessionId);
    if (next === undefined || this.get(sessionId).busy || this.disposed) return;
    if (rest.length === 0) this.queues.delete(sessionId);
    else this.queues.set(sessionId, rest);
    // send() keeps a draft typed meanwhile: it only clears the draft for a message from the box.
    const draft = this.draft(sessionId);
    const files = this.pendingFiles.get(sessionId);
    this.pendingFiles.delete(sessionId);
    if (!this.send(sessionId, next)) this.queues.set(sessionId, [next, ...rest]);
    if (draft !== '') this.setDraft(sessionId, draft);
    if (files) this.pendingFiles.set(sessionId, files);
  }

  get canSteer(): boolean {
    return typeof this.gateway.steer === 'function';
  }

  /**
   * Add a note to the running turn without stopping it. If the turn ended first, the note
   * goes as the next message. Throws a sentence to show when the gateway refuses.
   */
  async steer(sessionId: string, text: string): Promise<void> {
    const trimmed = text.trim();
    const state = this.get(sessionId);
    if (trimmed === '' || this.disposed) return;
    const blocked = this.blockedIn(trimmed);
    if (blocked) throw new Error(`Pocketgate doesn’t run /${blocked.name}. Approvals stay a press and hold.`);
    if (!state.busy || !state.runId || !this.gateway.steer) {
      this.queue(sessionId, trimmed);
      return;
    }
    const result = await this.gateway.steer(state.runId, trimmed);
    if (result === 'ended') {
      this.queue(sessionId, trimmed);
      return;
    }
    this.setDraft(sessionId, '');
    this.dispatch(sessionId, { type: 'local.steered', text: trimmed });
    if (result === 'unknown') {
      this.dispatch(sessionId, { type: 'local.note', text: 'Your gateway didn’t confirm the agent saw that note. It was not sent again.' });
    }
  }

  /** Read the stored transcript, unless a live run already owns this chat's state. */
  async load(sessionId: string): Promise<void> {
    if (this.streams.has(sessionId)) return;
    await this.readHistory(sessionId, false);
  }

  /**
   * Read the stored transcript. `underLive` keeps what a watched run has shown
   * since: the history goes in front of it instead of replacing it.
   */
  private async readHistory(sessionId: string, underLive: boolean): Promise<void> {
    try {
      const messages = await this.gateway.getMessages(sessionId);
      if (this.disposed) return;
      this.loadErrors.delete(sessionId);
      if (underLive) {
        if (this.loaded.has(sessionId)) return;
        this.loaded.add(sessionId);
        const history = historyToItems(messages);
        const state = this.get(sessionId);
        // The stored transcript already holds the message that started this run.
        this.chats.set(sessionId, { ...state, items: [...history, ...state.items] });
        this.emit();
        return;
      }
      // A message sent while the history was loading wins over the older history.
      if (this.streams.has(sessionId) || this.get(sessionId).busy) return;
      this.loaded.add(sessionId);
      this.dispatch(sessionId, { type: 'local.history', items: historyToItems(messages) });
    } catch (e) {
      this.loadErrors.set(sessionId, (e as Error).message);
      this.emit();
    }
  }

  /** Pull-to-refresh for one chat: the stored transcript, and any run the server has for it. */
  async refresh(sessionId: string): Promise<void> {
    if (this.streams.has(sessionId)) return this.streams.get(sessionId)?.wake?.();
    await this.readHistory(sessionId, false);
    await this.resync();
  }

  /** The gateway's "/" commands, read once per connection (null until read, [] when it has none). */
  private commandList: SlashCommand[] | null = null;
  private commandsLoading: Promise<void> | null = null;

  commands(): readonly SlashCommand[] {
    return this.commandList ?? [];
  }

  loadCommands(): Promise<void> {
    if (this.commandList !== null || !this.gateway.commands) return Promise.resolve();
    this.commandsLoading ??= this.gateway.commands().then(
      (list) => {
        this.commandList = list;
        this.emit();
      },
      () => {
        this.commandsLoading = null; // try again next time
      },
    );
    return this.commandsLoading;
  }

  /** A blocked command typed by hand, or null. */
  private blockedIn(text: string): { name: string; arg: string } | null {
    const cmd = splitCommand(text);
    return cmd && BLOCKED_COMMANDS.has(cmd.name) ? cmd : null;
  }

  /** A known command, or a blocked one typed by hand (refused, never sent as text). */
  private commandIn(text: string): { name: string; arg: string } | null {
    const cmd = splitCommand(text);
    if (!cmd || !this.gateway.runCommand) return null;
    if (BLOCKED_COMMANDS.has(cmd.name) || this.commands().some((c) => c.name === cmd.name)) return cmd;
    return null;
  }

  /** Run a "/" command: its output shows in the chat; one that becomes a prompt is sent. */
  async runCommand(sessionId: string, name: string, arg: string): Promise<void> {
    const typed = arg ? `/${name} ${arg}` : `/${name}`;
    this.setDraft(sessionId, '');
    this.loaded.add(sessionId);
    this.dispatch(sessionId, { type: 'local.command', text: typed });
    try {
      if (BLOCKED_COMMANDS.has(name)) throw new Error(`Pocketgate doesn’t run /${name}. Approvals stay a press and hold.`);
      const result = await this.gateway.runCommand!(sessionId, name, arg);
      if (result.kind === 'output') {
        // Command output is laid out for a terminal: keep its lines and columns.
        const text = result.text.includes('\n') ? '```\n' + result.text.replace(/```/g, 'ˋˋˋ') + '\n```' : result.text;
        this.dispatch(sessionId, { type: 'local.commandOutput', text });
      }
      else if (result.kind === 'prefill') {
        this.setDraft(sessionId, result.message);
        this.emit();
      } else if (result.kind === 'send') this.send(sessionId, result.message, result.display);
      else this.dispatch(sessionId, { type: 'local.note', text: `${typed} ran.` });
    } catch (e) {
      this.dispatch(sessionId, { type: 'local.note', text: (e as Error).message, tone: 'error' });
    }
  }

  send(sessionId: string, text: string, display?: string): boolean {
    const trimmed = text.trim();
    const files = this.files(sessionId);
    if ((trimmed === '' && files.length === 0) || this.get(sessionId).busy || this.disposed) return false;
    // A blocked command is refused even with a file attached: it must never reach the agent as text.
    const command = display !== undefined ? null : files.length === 0 ? this.commandIn(trimmed) : this.blockedIn(trimmed);
    if (command) {
      void this.runCommand(sessionId, command.name, command.arg);
      return true;
    }
    this.drafts.delete(sessionId);
    this.draftStore?.save(Object.fromEntries(this.drafts));
    this.pendingFiles.delete(sessionId);
    this.loaded.add(sessionId);
    this.dispatch(sessionId, { type: 'local.send', text: display ?? trimmed, attachments: files.map((f) => f.name) });
    let reload = false;
    const handle = this.gateway.sendMessage(
      sessionId,
      trimmed,
      (event) => {
        if (event.type === 'history.reload') reload = true;
        this.dispatch(sessionId, event);
      },
      files,
    );
    this.own(sessionId, handle, () => reload);
    return true;
  }

  /**
   * Edit and resend (D75): where the edited message sits in the stored chat.
   * Throws a plain sentence when it can't be found or reads differently there.
   */
  private async locateEdit(sessionId: string, itemId: string): Promise<TurnAddress> {
    const state = this.get(sessionId);
    const item = state.items.find((i) => i.id === itemId);
    const target = editTarget(state.items, itemId);
    if (!item || item.kind !== 'user' || target === null || !this.gateway.locateTurn) {
      throw new Error('This message can’t be edited. Messages with files and notes sent during a turn stay as they are.');
    }
    if (state.busy) throw new Error('Wait for the reply to finish, or stop it, then edit.');
    const address = await this.gateway.locateTurn(sessionId, target, item.text);
    if (!address) throw new Error('This chat changed on the gateway. Pull down to reload it, then edit again.');
    return address;
  }

  /** A new chat with everything before the edited message, then the edit sent there. The original is untouched. */
  async editAsNewChat(sessionId: string, itemId: string, text: string): Promise<{ sessionId: string; title: string }> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error('Type the edited message first.');
    if (!this.gateway.forkChat) throw new Error('This gateway can’t make an edited copy of a chat.');
    const address = await this.locateEdit(sessionId, itemId);
    // The first message has nothing before it to keep: the edit simply starts a new chat.
    const fork =
      address.count > 0
        ? await this.gateway.forkChat(sessionId, address.count)
        : await this.gateway.createSession().then((s) => ({ sessionId: s.id, title: s.title ?? 'New chat' }));
    await this.load(fork.sessionId).catch(() => undefined);
    this.send(fork.sessionId, trimmed);
    return fork;
  }

  /**
   * Replace from here: cut this chat at the edited message on the gateway, then
   * send the edit. Confirmed by the person first. Resolves once the gateway
   * starts answering; rejects with its refusal, so the sheet can keep the edit.
   */
  async replaceFrom(sessionId: string, itemId: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error('Type the edited message first.');
    if (!(await this.gateway.canReplace?.(sessionId))) {
      throw new Error('Replace from here needs Hermes 1.0 or later on your gateway. Send the edit as a new chat instead.');
    }
    const address = await this.locateEdit(sessionId, itemId);
    if (address.rowId === null) {
      throw new Error('This gateway didn’t say where the message is stored, so it can’t be replaced. Send the edit as a new chat instead.');
    }
    this.dispatch(sessionId, { type: 'local.truncate', itemId });
    this.loaded.add(sessionId);
    this.dispatch(sessionId, { type: 'local.send', text: trimmed });
    let settle: { ok: () => void; fail: (e: Error) => void } | null = null;
    const accepted = new Promise<void>((ok, fail) => (settle = { ok, fail }));
    const handle = this.gateway.sendMessage(
      sessionId,
      trimmed,
      (event) => {
        if (event.type === 'error') settle?.fail(new Error(event.message));
        else if (ANSWERING.has(event.type)) settle?.ok();
        this.dispatch(sessionId, event);
      },
      [],
      { truncateBeforeRowId: address.rowId },
    );
    // Whatever happens, read the chat back from the gateway after: the cut happened there, not only here.
    this.own(sessionId, handle, () => true);
    handle.done.then(
      () => settle?.ok(),
      (e: Error) => settle?.fail(e),
    );
    return accepted;
  }

  async stop(sessionId: string): Promise<void> {
    // Stop means stop: queued messages go back to the message box instead of starting the next turn.
    const held = this.queued(sessionId);
    if (held.length > 0) {
      this.queues.delete(sessionId);
      this.setDraft(sessionId, [...held, this.draft(sessionId)].filter((t) => t !== '').join('\n\n'));
      this.emit();
    }
    const state = this.get(sessionId);
    const runId = state.runId;
    // With the connection down there is nobody to ask: stop watching, so the composer unlocks now.
    // The run may go on; the stored transcript shows how it ended.
    if (!runId || state.reconnecting) return this.release(sessionId);
    try {
      await this.gateway.stopRun(runId);
    } catch {
      this.release(sessionId);
    }
  }

  /** Stop watching a run without waiting on the server. Always unlocks the composer. */
  release(sessionId: string): void {
    this.streams.get(sessionId)?.abort();
    if (this.get(sessionId).busy) this.dispatch(sessionId, { type: 'local.released' });
  }

  async answer(sessionId: string, itemId: string, answer: PromptAnswer): Promise<void> {
    const item = this.get(sessionId).items.find((i) => i.id === itemId);
    if (!item || item.kind !== 'prompt' || item.status !== 'pending') return;
    if (!this.gateway.answerPrompt) return;
    this.dispatch(sessionId, { type: 'local.promptSending', itemId });
    try {
      await this.gateway.answerPrompt(item.prompt, answer);
      this.dispatch(sessionId, { type: 'local.promptResolved', itemId, outcome: answer.kind === 'skip' ? 'skipped' : 'answered' });
    } catch (e) {
      this.dispatch(sessionId, { type: 'local.promptFailed', itemId, message: (e as Error).message });
    }
  }

  async resolve(sessionId: string, itemId: string, choice: ApprovalChoice): Promise<void> {
    const item = this.get(sessionId).items.find((i) => i.id === itemId);
    if (!item || item.kind !== 'approval' || item.status !== 'pending') return;
    this.dispatch(sessionId, { type: 'local.approvalSending', itemId });
    try {
      await this.gateway.resolveApproval(item.approval, choice);
      this.dispatch(sessionId, { type: 'local.approvalResolved', itemId, choice });
    } catch (e) {
      this.dispatch(sessionId, { type: 'local.approvalFailed', itemId, message: (e as Error).message });
    }
  }

  /** Reconnect every live stream now. Called when the app returns to the foreground. */
  wakeAll(): void {
    for (const handle of this.streams.values()) handle.wake?.();
  }

  /** Close every stream. Called when the person disconnects or switches gateways. */
  dispose(): void {
    this.disposed = true;
    for (const handle of this.streams.values()) handle.abort();
    this.streams.clear();
    this.listeners.clear();
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
