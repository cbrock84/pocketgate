/**
 * Every open conversation's state, kept above the screens.
 *
 * Hermes interrupts a run whose stream disconnects, so the stream must outlive
 * the chat screen: a person who backs out to the Chats list while the agent
 * waits on an approval should see that chat under "Needs you", not lose the run.
 * The store owns the streams and folds their events through `chatReducer`.
 */

import type { ApprovalChoice, ApprovalRequest } from './events';
import type { Gateway, StreamHandle } from './gateway';
import { chatReducer, historyToItems, initialChatState, type ChatAction, type ChatState } from './transcript';

export interface PendingApproval {
  sessionId: string;
  itemId: string;
  approval: ApprovalRequest;
}

export class ChatStore {
  private readonly chats = new Map<string, ChatState>();
  private readonly loadErrors = new Map<string, string>();
  private readonly streams = new Map<string, StreamHandle>();
  private readonly drafts = new Map<string, string>();
  private readonly loaded = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private disposed = false;

  constructor(private readonly gateway: Gateway) {}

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
    if (text === '') this.drafts.delete(sessionId);
    else this.drafts.set(sessionId, text);
  }

  /** True once the transcript has been read, or a message sent: before that an empty chat may just be loading. */
  isLoaded(sessionId: string): boolean {
    return this.loaded.has(sessionId) || this.streams.has(sessionId);
  }

  isLive(sessionId: string): boolean {
    return this.streams.has(sessionId);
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

  dispatch(sessionId: string, action: ChatAction): void {
    if (this.disposed) return;
    this.chats.set(sessionId, chatReducer(this.get(sessionId), action));
    this.emit();
  }

  /** Read the stored transcript, unless a live run already owns this chat's state. */
  async load(sessionId: string): Promise<void> {
    if (this.streams.has(sessionId)) return;
    try {
      const messages = await this.gateway.getMessages(sessionId);
      // A message sent while the history was loading wins over the older history.
      if (this.streams.has(sessionId) || this.get(sessionId).busy) return;
      this.loadErrors.delete(sessionId);
      this.loaded.add(sessionId);
      this.dispatch(sessionId, { type: 'local.history', items: historyToItems(messages) });
    } catch (e) {
      this.loadErrors.set(sessionId, (e as Error).message);
      this.emit();
    }
  }

  send(sessionId: string, text: string): boolean {
    const trimmed = text.trim();
    if (trimmed === '' || this.get(sessionId).busy || this.disposed) return false;
    this.drafts.delete(sessionId);
    this.loaded.add(sessionId);
    this.dispatch(sessionId, { type: 'local.send', text: trimmed });
    let reload = false;
    const handle = this.gateway.sendMessage(sessionId, trimmed, (event) => {
      if (event.type === 'history.reload') reload = true;
      this.dispatch(sessionId, event);
    });
    this.streams.set(sessionId, handle);
    // A stream can fail without a "done" event (an HTTP refusal, a dropped read),
    // so ownership ends when its promise settles. A newer stream is left alone.
    const release = () => {
      if (this.streams.get(sessionId) !== handle) return;
      this.streams.delete(sessionId);
      if (this.disposed) return;
      this.emit();
      // Events were missed while away: the stored transcript has what happened.
      if (reload) void this.load(sessionId);
    };
    handle.done.then(release, release);
    return true;
  }

  async stop(sessionId: string): Promise<void> {
    const runId = this.get(sessionId).runId;
    if (!runId) return this.streams.get(sessionId)?.abort();
    try {
      await this.gateway.stopRun(runId);
    } catch {
      this.streams.get(sessionId)?.abort();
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
