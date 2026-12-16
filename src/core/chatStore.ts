/**
 * Every open conversation's state, kept above the screens.
 *
 * Hermes interrupts a run whose stream disconnects, so the stream must outlive
 * the chat screen: a person who backs out to the Chats list while the agent
 * waits on an approval should see that chat under "Needs you", not lose the run.
 * The store owns the streams and folds their events through `chatReducer`.
 */

import { editTarget, newestReplyId, replyTarget, type ReplyAddress, type TurnAddress } from './editResend';
import { BLOCKED_COMMANDS, splitCommand, type SlashCommand } from './slashCommands';
import { ChatMarks, type MarksStore } from './chatMarks';
import { ChatSeen, type SeenStore } from './chatSeen';
import { JOB_READ_ONLY_CODE, JobRows } from './jobInbox';
import type { ApprovalChoice, ApprovalRequest, ChatEvent, PromptAnswer, PromptRequest } from './events';
import type { Attachment, CompressResult, Gateway, HistoryMessage, SessionSummary, StreamHandle } from './gateway';
import { chatReducer, historyToItems, initialChatState, type ChatAction, type ChatState } from './transcript';
import { MAX_ATTACHMENTS } from './attachmentRules';
import {
  arrivedIn,
  deliveryActions,
  deliveryLine,
  deliveryState,
  newSubmissionId,
  NO_REPLY_MS,
  TOOK_IT,
  type DeliveryActions,
  type DeliveryState,
  type SentPrompt,
} from './deliveryCheck';
import { MAX_CACHED_CHATS, REFRESH_HINT_MS, reconcileItems } from './transcriptCache';
import { ChatStarts, type SkipReason, type StartStore } from './startInstruction';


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

/** What the chat says about its last sent prompt (D147). */
export interface Delivery {
  state: DeliveryState;
  line: string;
  actions: DeliveryActions;
  /** The prompt's text, for the notice and the Resend confirm. */
  text: string;
  /** The gateway is known to drop a resent copy it already has. */
  repeatSafe: boolean;
}

/** What Check found (D147). It never sends anything. */
export type CheckOutcome = 'arrived' | 'replied' | 'missing' | 'failed' | 'none';

/** A few messages may wait behind a turn; more than that is a new plan, not a queue. */
export const MAX_QUEUED = 5;

/**
 * After the connection comes back, how long a run may keep going before a message
 * held for the reconnect goes back to the message box instead of waiting longer.
 */
export const HELD_SETTLE_MS = 3000;

export class ChatStore {
  private readonly chats = new Map<string, ChatState>();
  private readonly loadErrors = new Map<string, string>();
  private readonly streams = new Map<string, StreamHandle>();
  private readonly drafts = new Map<string, string>();
  private readonly jobRows = new JobRows();
  private readonly pendingFiles = new Map<string, Attachment[]>();
  /** Messages typed during a run, sent one at a time as each turn ends. */
  private readonly queues = new Map<string, string[]>();
  /** The text of the message each chat's stream is sending, until that stream closes. */
  private readonly sending = new Map<string, string>();
  private readonly loaded = new Set<string>();
  /** Chats holding a transcript, least recently opened first (D90: memory only, at most MAX_CACHED_CHATS). */
  private readonly recent = new Map<string, true>();
  /** Transcript reads in flight, so an open joins a read ahead instead of starting a second one. */
  private readonly reads = new Map<string, Promise<void>>();
  /** Background refreshes of an already shown chat that have taken longer than REFRESH_HINT_MS. */
  private readonly slowReads = new Set<string>();
  /** One message typed while the connection was down, sent once it is back and the chat is idle. Never saved. */
  private readonly held = new Map<string, string>();
  /** Chats whose held message has seen the connection come back. */
  private readonly heldReconnected = new Set<string>();
  private readonly heldTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Each chat's last sent prompt, until the gateway shows it took it (D147). Memory only. Nothing here resends by itself. */
  private readonly sent = new Map<string, SentPrompt>();
  /** The stream each of those prompts went out on, so its end is told from another stream's. */
  private readonly sentHandles = new Map<string, StreamHandle>();
  private readonly quietTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Chats on screen now, counted per pane: never forgotten from memory while shown. */
  private readonly onScreen = new Map<string, number>();
  /** Bumped whenever a chat gains rows here, so a transcript read started before then is dropped. */
  private readonly generations = new Map<string, number>();
  /** Chats the server says are waiting on the person, before this app has attached to them. */
  private waitingElsewhere = new Set<string>();
  private resyncing: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private disposed = false;

  /** Done and muted chats (D87). Changes to them notify this store's listeners. */
  readonly marks: ChatMarks;
  /** What the person has read, for Unread (1.3, D109). Changes notify this store's listeners. */
  readonly seen: ChatSeen;
  /** This gateway's starting instruction and each new chat's copy of it (1.4, D148). Changes notify this store's listeners. */
  readonly starts: ChatStarts;

  constructor(
    private readonly gateway: Gateway,
    private readonly draftStore?: DraftStore,
    marksStore?: MarksStore,
    seenStore?: SeenStore,
    startStore?: StartStore,
  ) {
    this.marks = new ChatMarks(() => this.emit(), marksStore);
    this.seen = new ChatSeen(() => this.emit(), seenStore);
    this.starts = new ChatStarts(() => this.emit(), startStore);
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
   * Start a new chat from the app (1.4, D148): it takes this gateway's starting instruction as it is now, kept
   * with the chat. Every place the app starts a fresh chat comes through here; a chat made from another one
   * (Branch, Regenerate, Edit as a new chat) carries that chat's copy instead (`carryStart`).
   */
  async createChat(): Promise<SessionSummary> {
    const made = await this.gateway.createSession();
    await this.starts.ready;
    this.starts.begin(made.id);
    return made;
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

  /** Mark Done (D87); refused (false) for a pinned chat. Tidying a chat away also counts as reading it. */
  markDone = (s: SessionSummary): boolean => {
    if (!this.marks.markDone(s)) return false;
    this.seen.markRead(s);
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

  /**
   * Scheduled jobs' runs (D145), by chat id. A run takes no messages on the gateway, so its chat shows Reply in
   * place of the message box. `replaceJobResults` takes a full job listing (and forgets runs it no longer has);
   * `noteJobResults` takes rows from any other listing (search, the Active chats sheet). Memory only.
   */
  replaceJobResults(rows: readonly SessionSummary[]): void {
    if (this.jobRows.replaceListed(rows)) this.emit();
  }

  noteJobResults(rows: readonly SessionSummary[]): void {
    if (this.jobRows.note(rows)) this.emit();
  }

  /** The listed run this chat is, or undefined for an ordinary chat (or one never seen as a run). */
  jobResult(sessionId: string): SessionSummary | undefined {
    return this.jobRows.get(sessionId);
  }

  /**
   * The gateway refused a message as a job's run (`cron_session_read_only`): from now on the chat shows Reply.
   * Nothing typed is lost: the refused message, those queued after it and the draft wait in this chat's draft,
   * in that order, and Reply carries them into the new chat (`startJobReply`).
   */
  private markJobResult(sessionId: string): void {
    const kept = [this.sending.get(sessionId) ?? '', ...this.queued(sessionId), this.draft(sessionId)].filter((t) => t.trim() !== '');
    this.sending.delete(sessionId);
    this.queues.delete(sessionId);
    this.setDraft(sessionId, kept.join('\n\n'));
    this.jobRows.mark(sessionId, this.get(sessionId).title ?? null);
  }

  /**
   * Reply to a job's run (D145): the new chat's message box gets `seed` (the quote) and, under it, whatever was
   * typed in the run and refused or never sent. The run's own draft is then cleared. Nothing is sent.
   */
  startJobReply(runId: string, newId: string, seed: string): void {
    this.setDraft(newId, seed + this.draft(runId));
    this.setDraft(runId, '');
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

  /** True while a chat already on screen is re-read in the background and that has taken over a second. */
  isRefreshing(sessionId: string): boolean {
    return this.slowReads.has(sessionId);
  }

  /** Chats whose transcript this store keeps in memory, least recently opened first. */
  cachedChats(): string[] {
    return [...this.recent.keys()];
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
    this.bump(sessionId);
    let reload = false;
    const handle = this.gateway.attach(sessionId, (event) => {
      if (event.type === 'history.reload') reload = true;
      // D147: a run here that shows the gateway took a prompt answers the one with no reply (its submit's answer was lost).
      if (TOOK_IT.has(event.type) && this.sent.has(sessionId)) this.forgetSent(sessionId);
      this.dispatch(sessionId, event);
    });
    this.own(sessionId, handle, () => reload);
    this.touch(sessionId);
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
      this.sending.delete(sessionId);
      this.waitingElsewhere.delete(sessionId);
      if (this.disposed) return;
      // D147: the prompt this stream carried, if the gateway never showed it took it, now has no reply.
      const unconfirmed = this.endSent(sessionId, handle);
      this.emit();
      // Decided now, before a reload resets how the run ended.
      const heldMayGo = this.heldMayGo(sessionId);
      // The stream is finished, so nothing late from it can land on the next turn.
      const next = () => {
        if (this.disposed) return;
        if (this.held.has(sessionId)) {
          // Not after a prompt the gateway never showed it took: the held one would go behind a message that may be lost.
          if (heldMayGo && !this.waitingOn(sessionId) && !unconfirmed) this.sendHeld(sessionId);
          else this.returnHeld(sessionId);
        }
        // Messages queued behind a prompt that may not have arrived don't go after it: they wait in the message box.
        if (unconfirmed) this.returnQueued(sessionId);
        else if (!this.get(sessionId).busy) this.sendQueued(sessionId);
      };
      // Events were missed while away: the stored transcript has what happened. Queued messages go after it.
      if (needsReload()) void this.load(sessionId).then(next);
      else next();
    };
    handle.done.then(release, release);
  }

  dispatch(sessionId: string, action: ChatAction): void {
    if (this.disposed) return;
    // Reached outside the Inbox (a link, an alert, an old listing): the gateway's refusal says it is a job's run.
    if (action.type === 'run.terminal' && action.code === JOB_READ_ONLY_CODE) this.markJobResult(sessionId);
    const before = this.get(sessionId);
    const wasBusy = before.busy;
    this.chats.set(sessionId, chatReducer(before, action));
    // D147: the chat runs again after a send with no reply ended: the gateway had something to run.
    const unanswered = this.sent.get(sessionId);
    if (unanswered?.ended && this.get(sessionId).busy) unanswered.ranAfter = true;
    // A read that started before these rows arrived must not replace them.
    if (action.type !== 'local.history' && this.get(sessionId).items !== before.items) this.bump(sessionId);
    if (!this.recent.has(sessionId)) this.touch(sessionId);
    if (this.held.has(sessionId)) this.watchHeld(sessionId, action);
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

  /** The message waiting for the connection to come back, if any. */
  heldMessage(sessionId: string): string | undefined {
    return this.held.get(sessionId);
  }

  /**
   * Type while reconnecting (1.2.x, D90): keep one message to send once the
   * connection is back and the chat is idle. Refused unless the run's connection
   * is down, nothing is held yet, nothing is queued and no file is picked. Memory only: an app restart drops it, and it
   * goes back to the message box instead of sending if the run is still going or
   * waits on the person once reconnected.
   */
  holdUntilReconnected(sessionId: string, text: string): boolean {
    const trimmed = text.trim();
    if (trimmed === '' || this.disposed || this.held.has(sessionId) || !this.get(sessionId).reconnecting) return false;
    // Messages queued earlier go first: a held one would jump them. Add it to the queue instead.
    if (this.queued(sessionId).length > 0) return false;
    // It sends only its own text, so picked files would be left behind: the person sends them once the connection is back.
    if (this.files(sessionId).length > 0) return false;
    this.held.set(sessionId, trimmed);
    this.heldReconnected.delete(sessionId);
    this.setDraft(sessionId, '');
    this.emit();
    return true;
  }

  /** Take the held message back; the caller puts it in the message box. */
  takeBackHeld(sessionId: string): string | undefined {
    const text = this.held.get(sessionId);
    if (text === undefined) return undefined;
    this.clearHeld(sessionId);
    this.emit();
    return text;
  }

  private clearHeld(sessionId: string): void {
    this.held.delete(sessionId);
    this.heldReconnected.delete(sessionId);
    const timer = this.heldTimers.get(sessionId);
    if (timer !== undefined) clearTimeout(timer);
    this.heldTimers.delete(sessionId);
  }

  /**
   * The held message goes back in front of whatever is in the message box. Never lost, never sent.
   * Messages queued after it come back with it, in order: they were typed after it, so none sends on its own.
   */
  private returnHeld(sessionId: string): void {
    const text = this.held.get(sessionId);
    if (text === undefined) return;
    this.clearHeld(sessionId);
    const queued = this.queued(sessionId);
    this.queues.delete(sessionId);
    this.setDraft(sessionId, [text, ...queued, this.draft(sessionId)].filter((t) => t !== '').join('\n\n'));
    this.emit();
  }

  /** Only a run that reconnected and then finished on its own lets the held message go. */
  private heldMayGo(sessionId: string): boolean {
    const state = this.get(sessionId);
    return this.held.has(sessionId) && this.heldReconnected.has(sessionId) && !state.busy && !state.reconnecting && state.ended === 'finished';
  }

  private sendHeld(sessionId: string): void {
    const text = this.held.get(sessionId);
    if (text === undefined) return;
    this.clearHeld(sessionId);
    // send() clears the box and takes the picked files; whatever was typed or picked since stays for the next message.
    const draft = this.draft(sessionId);
    const files = this.pendingFiles.get(sessionId);
    this.pendingFiles.delete(sessionId);
    const sent = this.send(sessionId, text);
    if (files) this.pendingFiles.set(sessionId, files);
    if (!sent) {
      this.setDraft(sessionId, [text, draft].filter((t) => t !== '').join('\n\n'));
      this.emit();
      return;
    }
    if (draft !== '') this.setDraft(sessionId, draft);
    if (files) this.emit();
  }

  /** Follow the connection for a held message: back, still running a while, or waiting on the person. */
  private watchHeld(sessionId: string, action: ChatAction): void {
    const state = this.get(sessionId);
    if (action.type === 'connection') {
      const timer = this.heldTimers.get(sessionId);
      if (timer !== undefined) clearTimeout(timer);
      this.heldTimers.delete(sessionId);
      if (action.state === 'reconnecting') {
        this.heldReconnected.delete(sessionId);
        return;
      }
      this.heldReconnected.add(sessionId);
      // Back, and the run already waits on the person: they decide, so the message goes back now.
      if (this.waitingOn(sessionId)) {
        this.returnHeld(sessionId);
        return;
      }
      // Back, but the run is still going: the person decides what to do with the message.
      this.heldTimers.set(
        sessionId,
        setTimeout(() => {
          this.heldTimers.delete(sessionId);
          if (!this.disposed && this.held.has(sessionId) && this.get(sessionId).busy) this.returnHeld(sessionId);
        }, HELD_SETTLE_MS),
      );
      return;
    }
    if (!state.reconnecting && this.waitingOn(sessionId)) this.returnHeld(sessionId);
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

  /**
   * Open a chat: a transcript read earlier this app session shows at once, and a
   * fresh read runs behind it and is folded in without redrawing unchanged rows.
   * Skipped while a live run owns this chat's state.
   */
  async load(sessionId: string): Promise<void> {
    if (this.streams.has(sessionId)) return;
    this.touch(sessionId);
    await this.readFresh(sessionId, false);
    // A read ahead that failed says nothing; an open does, so read once more and show why.
    if (!this.loaded.has(sessionId) && !this.loadErrors.has(sessionId) && !this.streams.has(sessionId) && !this.get(sessionId).busy) {
      await this.readHistory(sessionId, false);
    }
  }

  /**
   * Read ahead the transcripts of chats the person is likely to open next (the top
   * of the Chats list), by the same read an open uses. Only `getMessages`: never
   * attaches, resumes or sends, so it cannot wake or continue a run. Kept in memory
   * only, and a failure is silent: opening the chat reads it again.
   */
  prefetch(sessionIds: readonly string[]): void {
    for (const id of sessionIds) {
      if (this.disposed) return;
      if (this.loaded.has(id) || this.streams.has(id) || this.reads.has(id) || this.get(id).busy) continue;
      // A guess never pushes out a chat the person actually opened.
      if (!this.recent.has(id) && this.recent.size >= MAX_CACHED_CHATS) continue;
      if (!this.recent.has(id)) this.touch(id);
      void this.readFresh(id, true);
    }
  }

  /** One transcript read per chat at a time; a slow re-read of a chat already shown says so after a second. */
  private readFresh(sessionId: string, quiet: boolean): Promise<void> {
    const running = this.reads.get(sessionId);
    if (running) return running;
    const shown = this.loaded.has(sessionId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = this.readHistory(sessionId, false, quiet).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
      if (this.reads.get(sessionId) === read) this.reads.delete(sessionId);
      if (this.slowReads.delete(sessionId) && !this.disposed) this.emit();
    });
    this.reads.set(sessionId, read);
    if (shown && !quiet) {
      timer = setTimeout(() => {
        if (this.disposed || this.reads.get(sessionId) !== read) return;
        this.slowReads.add(sessionId);
        this.emit();
      }, REFRESH_HINT_MS);
    }
    return read;
  }

  /** Mark a chat as just used; past MAX_CACHED_CHATS the least recently used idle ones forget their transcript. */
  private touch(sessionId: string): void {
    this.recent.delete(sessionId);
    this.recent.set(sessionId, true);
    if (this.recent.size <= MAX_CACHED_CHATS) return;
    for (const id of this.recent.keys()) {
      if (this.recent.size <= MAX_CACHED_CHATS) break;
      if (id === sessionId || !this.evictable(id)) continue;
      this.recent.delete(id);
      this.chats.delete(id);
      this.loaded.delete(id);
      this.loadErrors.delete(id);
    }
  }

  /** Only a quiet chat forgets its transcript: never one on screen, running, waiting on the person, or holding messages. */
  private evictable(sessionId: string): boolean {
    return (
      !this.onScreen.has(sessionId) &&
      !this.streams.has(sessionId) &&
      !this.reads.has(sessionId) &&
      !this.get(sessionId).busy &&
      !this.waitingOn(sessionId) &&
      this.queued(sessionId).length === 0 &&
      !this.held.has(sessionId)
    );
  }

  /**
   * The chat screen calls this while a chat is shown; the returned function ends it.
   * A shown chat is never forgotten to make room for another.
   */
  showing(sessionId: string): () => void {
    this.onScreen.set(sessionId, (this.onScreen.get(sessionId) ?? 0) + 1);
    const read = this.seen.opened(sessionId);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      read();
      const count = (this.onScreen.get(sessionId) ?? 1) - 1;
      if (count <= 0) this.onScreen.delete(sessionId);
      else this.onScreen.set(sessionId, count);
    };
  }

  private bump(sessionId: string): void {
    this.generations.set(sessionId, (this.generations.get(sessionId) ?? 0) + 1);
  }

  /** True when this chat has an approval or question waiting on the person. */
  private waitingOn(sessionId: string): boolean {
    if (this.waitingElsewhere.has(sessionId)) return true;
    return this.get(sessionId).items.some(
      (i) => (i.kind === 'approval' || i.kind === 'prompt') && (i.status === 'pending' || i.status === 'sending'),
    );
  }

  /**
   * Read the stored transcript. `underLive` keeps what a watched run has shown
   * since: the history goes in front of it instead of replacing it.
   */
  private async readHistory(sessionId: string, underLive: boolean, quiet = false): Promise<void> {
    const generation = this.generations.get(sessionId) ?? 0;
    try {
      const messages = await this.gateway.getMessages(sessionId);
      if (this.disposed) return;
      this.noteArrival(sessionId, messages);
      const hadError = this.loadErrors.delete(sessionId);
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
      // Checked first, so nothing reads again while a turn streams: its end reloads.
      if (this.streams.has(sessionId) || this.get(sessionId).busy) return;
      // A turn started and finished during this read, so what came back is older than the chat:
      // read again rather than drop it, or a reload that joined this read keeps a partial reply.
      if ((this.generations.get(sessionId) ?? 0) !== generation) return this.readHistory(sessionId, underLive, quiet);
      const wasLoaded = this.loaded.has(sessionId);
      this.loaded.add(sessionId);
      // Rows that did not change keep their objects: no flicker, no duplicates, the scroll position holds.
      const prev = this.get(sessionId).items;
      const items = reconcileItems(prev, historyToItems(messages));
      if (items === prev && wasLoaded && this.chats.has(sessionId)) {
        if (hadError) this.emit();
        return;
      }
      this.dispatch(sessionId, { type: 'local.history', items });
    } catch (e) {
      if (this.disposed) return;
      if (quiet) {
        // A read ahead that failed leaves nothing behind to count against the memory bound.
        if (!this.loaded.has(sessionId) && !this.chats.has(sessionId)) this.recent.delete(sessionId);
        return;
      }
      this.loadErrors.set(sessionId, (e as Error).message);
      this.emit();
    }
  }

  /** Pull-to-refresh for one chat: the stored transcript, and any run the server has for it. */
  async refresh(sessionId: string): Promise<void> {
    if (this.streams.has(sessionId)) return this.streams.get(sessionId)?.wake?.();
    await this.readFresh(sessionId, false);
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
    // A scheduled job's run takes no messages (D145): its chat offers Reply instead.
    if (this.jobRows.has(sessionId)) return false;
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
    this.touch(sessionId);
    this.bump(sessionId);
    this.dispatch(sessionId, { type: 'local.send', text: display ?? trimmed, attachments: files.map((f) => f.name) });
    const itemId = this.get(sessionId).items.at(-1)?.id ?? '';
    const shown = display ?? trimmed;
    const go = () => {
      // D148: the chat's own copy of its starting instruction, kept on the record so a resend carries the same.
      const instruction = this.starts.for(sessionId);
      this.transmit(sessionId, {
        itemId,
        text: trimmed,
        shown,
        files,
        submissionId: newSubmissionId(),
        ...(instruction ? { instruction } : {}),
        sentAt: Date.now(),
        took: false,
        ended: false,
      });
    };
    // Right after launch or a gateway switch the saved instructions may not be read yet: the message waits for
    // them, so a chat that has one never sends without it (Codex on PR 57). The read settles either way.
    if (this.starts.isLoaded) go();
    else
      void this.starts.ready.then(() => {
        if (!this.disposed) go();
      });
    return true;
  }

  /** Send one prompt, and follow whether the gateway takes it (D147). The only place a prompt record goes out. */
  private transmit(sessionId: string, record: SentPrompt): void {
    this.clearQuiet(sessionId);
    this.sent.set(sessionId, record);
    this.sending.set(sessionId, record.text);
    let reload = false;
    // D148: the record's starting instruction, with every message; settled once the gateway takes one.
    const instruction = record.instruction;
    const carried = this.followStart(sessionId);
    const handle = this.gateway.sendMessage(
      sessionId,
      record.text,
      (event) => {
        if (event.type === 'history.reload') reload = true;
        carried(event);
        if (TOOK_IT.has(event.type) && this.sent.get(sessionId) === record) this.forgetSent(sessionId);
        // The gateway answered and turned it down: said as such, never as a message that may be lost.
        if (event.type === 'error' && event.refused && this.sent.get(sessionId) === record) record.endedBy = 'refused';
        this.dispatch(sessionId, event);
      },
      record.files,
      { submissionId: record.submissionId, ...(instruction ? { instruction } : {}) },
    );
    // A gateway that answered at once (demo mode) has already settled it.
    if (this.sent.get(sessionId) === record) {
      this.sentHandles.set(sessionId, handle);
      // Past the threshold with nothing back, the chat says so (and offers Check only, while the send may still land).
      this.quietTimers.set(
        sessionId,
        setTimeout(() => {
          this.quietTimers.delete(sessionId);
          if (!this.disposed && this.sent.get(sessionId) === record) this.emit();
        }, NO_REPLY_MS),
      );
    }
    this.own(sessionId, handle, () => reload);
  }

  /**
   * Follows one send's word on the starting instruction (D148): settled `sent` once the gateway takes a message
   * that carried it, `not-sent` as soon as the gateway is found unable to take it, and noted as skipped when the
   * gateway took a message that went without it for its image or PDF, or for being a "/" command.
   */
  private followStart(sessionId: string): (event: ChatEvent) => void {
    let carried: boolean | SkipReason | null = null;
    return (event) => {
      if (event.type === 'instruction.carried') {
        carried = event.withheld ?? event.carried;
        if (carried === false) this.starts.settle(sessionId, false);
      }
      if (event.type !== 'prompt.accepted') return;
      if (carried === true) this.starts.settle(sessionId, true);
      else if (typeof carried === 'string') this.starts.skip(sessionId, carried);
    };
  }

  private clearQuiet(sessionId: string): void {
    const timer = this.quietTimers.get(sessionId);
    if (timer !== undefined) clearTimeout(timer);
    this.quietTimers.delete(sessionId);
  }

  private forgetSent(sessionId: string): void {
    this.sent.delete(sessionId);
    this.sentHandles.delete(sessionId);
    this.clearQuiet(sessionId);
  }

  /**
   * A read of the stored chat (an open, a reload after missed events, a refresh) that holds a prompt with
   * no reply: it arrived, so the notice goes (D147). Errs toward arrived, as Check does. Sends nothing.
   */
  private noteArrival(sessionId: string, messages: readonly HistoryMessage[]): void {
    const record = this.sent.get(sessionId);
    if (!record || !record.ended || record.check === 'checking') return;
    if (!arrivedIn(messages, record).arrived) return;
    this.forgetSent(sessionId);
    this.emit();
  }

  /** The agent answered after the prompt's row: a reply or a step, which only a run of it puts there. */
  private repliedAfter(sessionId: string, record: SentPrompt): boolean {
    const items = this.get(sessionId).items;
    const at = items.findIndex((i) => i.id === record.itemId);
    if (at < 0) return false;
    // A "/" command's printed output is this phone's, not the agent's: it says nothing about the prompt (Codex P2).
    return items.slice(at + 1).some((i) => (i.kind === 'assistant' && !i.command && i.text.trim() !== '') || i.kind === 'tool');
  }

  /** The stream a prompt went out on closed: true when the gateway never showed it took that prompt. */
  private endSent(sessionId: string, handle: StreamHandle): boolean {
    if (this.sentHandles.get(sessionId) !== handle) return false;
    this.sentHandles.delete(sessionId);
    this.clearQuiet(sessionId);
    const record = this.sent.get(sessionId);
    if (!record || record.took) return false;
    record.ended = true;
    return true;
  }

  /** Queued messages back into the message box, in front of what is typed there. Never sent. */
  private returnQueued(sessionId: string): void {
    const waiting = this.queued(sessionId);
    if (waiting.length === 0) return;
    this.queues.delete(sessionId);
    this.setDraft(sessionId, [...waiting, this.draft(sessionId)].filter((t) => t !== '').join('\n\n'));
    this.emit();
  }

  /** What the chat says about its last sent prompt (D147). */
  delivery(sessionId: string, now: number = Date.now()): Delivery {
    const record = this.sent.get(sessionId);
    const state = this.stateOf(sessionId, record, now);
    return {
      state,
      line: deliveryLine(state, record),
      actions: deliveryActions(state, record),
      text: record?.shown ?? '',
      repeatSafe: this.gateway.repeatSafe?.(sessionId, record?.submissionId) === true,
    };
  }

  private stateOf(sessionId: string, record: SentPrompt | undefined, now: number = Date.now()): DeliveryState {
    return deliveryState(record, this.get(sessionId).busy, now, record !== undefined && this.repliedAfter(sessionId, record));
  }

  /**
   * Check (D147): read the chat back from the gateway and look for the prompt. **Sends nothing**: only
   * `getMessages`, then, when it arrived with no reply yet, `resync` to watch a run the gateway has for it.
   * Arrived: the notice goes, and the chat shows what the gateway has (the reply, if there is one).
   */
  async checkDelivery(sessionId: string): Promise<CheckOutcome> {
    const record = this.sent.get(sessionId);
    if (!record || this.disposed) return 'none';
    if (!deliveryActions(this.stateOf(sessionId, record), record).check) return 'none';
    record.check = 'checking';
    record.checkError = undefined;
    this.emit();
    let messages;
    try {
      messages = await this.gateway.getMessages(sessionId);
    } catch (e) {
      if (this.disposed || this.sent.get(sessionId) !== record) return 'none';
      record.check = 'failed';
      record.checkError = (e as Error).message;
      this.emit();
      return 'failed';
    }
    if (this.disposed || this.sent.get(sessionId) !== record) return 'none';
    const found = arrivedIn(messages, record);
    if (!found.arrived) {
      record.check = 'missing';
      this.emit();
      return 'missing';
    }
    this.forgetSent(sessionId);
    // Nothing running here: show the stored chat, the prompt and any reply with it.
    if (!this.streams.has(sessionId) && !this.get(sessionId).busy) {
      this.loaded.add(sessionId);
      this.dispatch(sessionId, { type: 'local.history', items: reconcileItems(this.get(sessionId).items, historyToItems(messages)) });
    } else this.emit();
    // It arrived and the agent hasn't answered yet: watch its run, if the gateway has one.
    if (!found.replied) void this.resync();
    return found.replied ? 'replied' : 'arrived';
  }

  /**
   * Resend (D147), only from the person's confirm: the same text, files and prompt id, once. Refused unless
   * the send ended with no reply and nothing runs in the chat. The message keeps its one row.
   */
  resendUnconfirmed(sessionId: string): boolean {
    const record = this.sent.get(sessionId);
    if (!record || this.disposed || this.streams.has(sessionId) || this.jobRows.has(sessionId)) return false;
    if (!deliveryActions(this.stateOf(sessionId, record), record).resend) return false;
    this.loaded.add(sessionId);
    this.touch(sessionId);
    this.bump(sessionId);
    let itemId = record.itemId;
    if (this.get(sessionId).items.some((i) => i.id === itemId)) this.dispatch(sessionId, { type: 'local.resend' });
    else {
      // The chat was read again since and the row went with it: show the message once more.
      this.dispatch(sessionId, { type: 'local.send', text: record.text, attachments: record.files.map((f) => f.name) });
      itemId = this.get(sessionId).items.at(-1)?.id ?? itemId;
    }
    this.transmit(sessionId, {
      ...record,
      itemId,
      sentAt: Date.now(),
      took: false,
      ended: false,
      endedBy: undefined,
      ranAfter: undefined,
      check: undefined,
      checkError: undefined,
    });
    // A replayed first copy may be queued or still running where this stream can't see it (an
    // admission_conflict, an unknown status): once it ends, ask the gateway for a run to watch. Only attaches.
    const handle = this.streams.get(sessionId);
    const watch = () => {
      if (!this.disposed) void this.resync();
    };
    handle?.done.then(watch, watch);
    return true;
  }

  /**
   * Edit (D147): what the person typed (a /command as typed, not its expansion) back to the caller for the
   * message box, and its files back with the picked ones, up to the limit; a note names any left out.
   * Nothing is sent, and the notice goes.
   */
  takeBackUnconfirmed(sessionId: string): string | undefined {
    const record = this.sent.get(sessionId);
    if (!record || !deliveryActions(this.stateOf(sessionId, record), record).edit) return undefined;
    this.forgetSent(sessionId);
    const all = [...record.files, ...this.files(sessionId)];
    const files = all.slice(0, MAX_ATTACHMENTS);
    if (files.length > 0) this.pendingFiles.set(sessionId, files);
    const left = all.slice(MAX_ATTACHMENTS).map((f) => f.name);
    if (left.length > 0) {
      // Never dropped silently: the person hears which files did not come back.
      const names = left.length === 1 ? left[0] : `${left.slice(0, -1).join(', ')} and ${left.at(-1)}`;
      this.dispatch(sessionId, { type: 'local.note', text: `Left out ${names}: a message takes up to four files.` });
    }
    this.emit();
    return record.shown;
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
  /**
   * Whether a new chat may be made from this one (Branch, Edit as a new chat, Regenerate as a new chat) and
   * whether it may be renamed: not in a chat with an agent other than the gateway's own (D150). Chats lists
   * only that agent's chats, so a copy could not be found again, and Hermes finds the agent's ongoing chat
   * by its title. Edits in place (Replace from here) stay.
   */
  canCopyOrRename(sessionId: string): boolean {
    return !this.gateway.agentOf?.(sessionId);
  }

  private refuseAgentCopy(sessionId: string): void {
    if (!this.canCopyOrRename(sessionId)) {
      throw new Error('A chat with this agent can’t be copied into a new chat: Chats lists only your gateway’s own agent’s chats, so you couldn’t find the copy again. Send it as a new message in this chat instead.');
    }
  }

  async editAsNewChat(sessionId: string, itemId: string, text: string): Promise<{ sessionId: string; title: string }> {
    const trimmed = text.trim();
    if (trimmed === '') throw new Error('Type the edited message first.');
    if (!this.gateway.forkChat) throw new Error('This gateway can’t make an edited copy of a chat.');
    const address = await this.locateEdit(sessionId, itemId);
    // Read after the gateway answered, so a binding saved before a restart is known by now.
    this.refuseAgentCopy(sessionId);
    // The chat's saved instruction must be read before the edit goes (D148).
    await this.starts.ready;
    // As the reply menu hides Branch (replyChoices): a chat whose gateway refused a copy for good.
    if (address.count > 0 && this.gateway.canFork && !this.gateway.canFork(sessionId)) {
      throw new Error('Your gateway can’t copy this chat, so the edit can’t go to a new chat with what came before. Copy your edited message into a new chat instead.');
    }
    // The first message has nothing before it to keep: the edit simply starts a new chat.
    const fork =
      address.count > 0
        ? await this.gateway.forkChat(sessionId, address.count, address.beforeRowId)
        : await this.gateway.createSession(undefined, sessionId).then((s) => ({ sessionId: s.id, title: s.title ?? 'New chat' }));
    // The copy continues this chat: it carries this chat's starting instruction, never the gateway's current one (D148).
    this.starts.carry(sessionId, fork.sessionId);
    await this.load(fork.sessionId).catch(() => undefined);
    this.send(fork.sessionId, trimmed);
    return fork;
  }

  /**
   * Branch from here and Regenerate as a new chat (1.2.x, D96): which of the two
   * a reply's menu offers. Neither while a turn runs, on a gateway or session
   * that can't fork, or on a turn whose message carried files.
   */
  replyChoices(sessionId: string, itemId: string): { branch: boolean; regenerate: boolean } {
    const state = this.get(sessionId);
    const none = { branch: false, regenerate: false };
    // A copy of a job's run keeps its policy and refuses messages too (D145).
    if (this.jobRows.has(sessionId)) return none;
    if (state.busy || !this.gateway.forkChat || !this.gateway.locateReply) return none;
    if (this.gateway.canFork && !this.gateway.canFork(sessionId)) return none;
    if (!this.canCopyOrRename(sessionId)) return none;
    if (!replyTarget(state.items, itemId)) return none;
    return { branch: true, regenerate: newestReplyId(state.items) === itemId };
  }

  private async locateReply(sessionId: string, itemId: string): Promise<ReplyAddress> {
    const state = this.get(sessionId);
    const target = replyTarget(state.items, itemId);
    if (!target || !this.gateway.locateReply || !this.gateway.forkChat) {
      throw new Error('This reply can’t start a new chat. Replies to messages with files stay where they are.');
    }
    if (state.busy) throw new Error('Wait for the reply to finish, or stop it, then try again.');
    const address = await this.gateway.locateReply(sessionId, target);
    if (!address) throw new Error('This chat changed on the gateway. Pull down to reload it, then try again.');
    return address;
  }

  /** A new chat with everything up to and including this reply. The original is untouched. */
  async branchFrom(sessionId: string, itemId: string): Promise<{ sessionId: string; title: string }> {
    const address = await this.locateReply(sessionId, itemId);
    this.refuseAgentCopy(sessionId);
    const fork = await this.gateway.forkChat!(sessionId, address.through, address.throughRowId);
    this.starts.carry(sessionId, fork.sessionId);
    await this.load(fork.sessionId).catch(() => undefined);
    return fork;
  }

  /**
   * A new chat with everything before the message that produced this reply,
   * then that message sent again there for a fresh answer. Newest reply only.
   */
  async regenerateAsNewChat(sessionId: string, itemId: string): Promise<{ sessionId: string; title: string }> {
    if (newestReplyId(this.get(sessionId).items) !== itemId) throw new Error('Only the newest reply can be asked again.');
    const address = await this.locateReply(sessionId, itemId);
    this.refuseAgentCopy(sessionId);
    // The chat's first message has nothing before it to keep: it simply starts a new chat, with the same agent (D150).
    const fork =
      address.before > 0
        ? await this.gateway.forkChat!(sessionId, address.before, address.beforeRowId)
        : await this.gateway.createSession(undefined, sessionId).then((s) => ({ sessionId: s.id, title: s.title ?? 'New chat' }));
    this.starts.carry(sessionId, fork.sessionId);
    await this.load(fork.sessionId).catch(() => undefined);
    this.send(fork.sessionId, address.promptText);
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
    // D148: the edit carries the chat's copy as any message does, and the gateway's word on it is recorded the same way.
    const instruction = this.starts.for(sessionId);
    const carried = this.followStart(sessionId);
    const handle = this.gateway.sendMessage(
      sessionId,
      trimmed,
      (event) => {
        carried(event);
        if (event.type === 'error') settle?.fail(new Error(event.message));
        else if (ANSWERING.has(event.type)) settle?.ok();
        this.dispatch(sessionId, event);
      },
      [],
      { truncateBeforeRowId: address.rowId, ...(instruction ? { instruction } : {}) },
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
    // Stop means stop: a message held for the reconnect and queued ones go back to the message box.
    this.returnHeld(sessionId);
    const held = this.queued(sessionId);
    if (held.length > 0) {
      this.queues.delete(sessionId);
      this.setDraft(sessionId, [...held, this.draft(sessionId)].filter((t) => t !== '').join('\n\n'));
      this.emit();
    }
    // D147: the person's own Stop, before the gateway confirmed the prompt, is said as such.
    const record = this.sent.get(sessionId);
    if (record && !record.ended) record.endedBy = 'stopped';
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
      const result = await this.gateway.answerPrompt(item.prompt, answer);
      const outcome = result === 'expired' ? 'expired' : answer.kind === 'skip' ? 'skipped' : 'answered';
      this.dispatch(sessionId, { type: 'local.promptResolved', itemId, outcome });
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
    // Closing a chat after this must not write pocketgate.seen.<id> back after Forget removed it, nor list.
    this.seen.dispose();
    // Nor a starting instruction or a chat's copy of it (D148).
    this.starts.dispose();
    for (const handle of this.streams.values()) handle.abort();
    this.streams.clear();
    this.listeners.clear();
    // Forget gateway and a gateway switch drop every transcript held in memory.
    for (const timer of this.heldTimers.values()) clearTimeout(timer);
    this.heldTimers.clear();
    for (const timer of this.quietTimers.values()) clearTimeout(timer);
    this.quietTimers.clear();
    this.sent.clear();
    this.sentHandles.clear();
    this.held.clear();
    this.heldReconnected.clear();
    this.chats.clear();
    this.loaded.clear();
    this.loadErrors.clear();
    this.recent.clear();
    this.reads.clear();
    this.slowReads.clear();
    this.queues.clear();
    this.onScreen.clear();
    this.generations.clear();
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
