/**
 * The chat screen's state, as a pure reducer over stream events and local actions.
 *
 * Kept free of React so every rule here is tested in Node, the same way
 * apps-v1 keeps its core testable without a simulator.
 */

import type { ContextUsage } from './contextUsage';
import type { TodoState } from './todos';
import type { ApprovalChoice, ApprovalRequest, ChatEvent, PromptRequest } from './events';
import type { HistoryMessage } from './gateway';
import { JOB_READ_ONLY_CODE, JOB_REFUSED_NOTE } from './jobInbox';

/** The notice left when an answer reached the gateway after it had stopped waiting for one. */
export const PROMPT_EXPIRED_NOTICE = 'Your gateway stopped waiting before your answer arrived, so the agent carried on without it.';

/** The notice a run ends with when the person stopped it. */
export const STOPPED_NOTICE = 'Stopped.';

export type ToolStatus = 'running' | 'done' | 'failed';
export type ApprovalStatus = 'pending' | 'sending' | 'approved' | 'denied' | 'expired';

export type PromptStatus = 'pending' | 'sending' | 'answered' | 'skipped' | 'expired';

export type ChatItem =
  | { kind: 'user'; id: string; text: string; attachments?: string[]; /** Sent into a running turn (steer), not as a new message. */ steer?: true }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean; runId?: string; /** A "/" command's printed output, not a reply. */ command?: true }
  /** The model's reasoning before a reply, shown folded. */
  | { kind: 'reasoning'; id: string; text: string; streaming: boolean }
  | {
      kind: 'tool';
      id: string;
      tool: string;
      /** The server's id for the call, when it sends one; pairs a result with its call. */
      toolId?: string;
      /** One-line summary of the call, for the chip. */
      args?: string;
      /** One-line summary of the result. */
      result?: string;
      /** Full arguments and output, shown when the step is opened. */
      input?: string;
      output?: string;
      seconds?: number;
      status: ToolStatus;
    }
  | { kind: 'approval'; id: string; approval: ApprovalRequest; status: ApprovalStatus }
  | { kind: 'prompt'; id: string; prompt: PromptRequest; status: PromptStatus }
  | { kind: 'notice'; id: string; text: string; tone: 'info' | 'error' };

export interface ChatState {
  items: ChatItem[];
  /** Run the stop and approval controls address; set by `run.started`. */
  runId?: string;
  busy: boolean;
  /** The run's stream dropped and is retrying. */
  reconnecting: boolean;
  /** The server's title for the chat, when it renamed it during a run. */
  title?: string;
  /**
   * How the last run ended: `finished` when the server said it was done,
   * `other` when it was stopped, failed, released by the app, or cut short by a
   * transcript reload. Unset until a run ends.
   */
  ended?: 'finished' | 'other';
  /** How full the model's context is, when the gateway reports it (D81). */
  usage?: ContextUsage;
  /** The agent's task list, when it keeps one (1.2). */
  todos?: TodoState;
  /** Why a running turn is quiet: "Rate limited, retrying in 30s". Cleared when output resumes. */
  waitLine?: string;
  nextId: number;
}

export type LocalAction =
  | { type: 'local.send'; text: string; attachments?: string[] }
  /** Resend a message already shown (D147): the run starts again under its existing row, which is not added twice. */
  | { type: 'local.resend' }
  | { type: 'local.steered'; text: string }
  | { type: 'local.note'; text: string; tone?: 'info' | 'error' }
  | { type: 'local.command'; text: string }
  | { type: 'local.commandOutput'; text: string }
  | { type: 'local.promptSending'; itemId: string }
  | { type: 'local.promptResolved'; itemId: string; outcome: 'answered' | 'skipped' | 'expired' }
  | { type: 'local.promptFailed'; itemId: string; message: string }
  | { type: 'local.history'; items: ChatItem[] }
  /** Replace from here: drop this item and everything after it, before the edit is sent. */
  | { type: 'local.truncate'; itemId: string }
  | { type: 'local.approvalSending'; itemId: string }
  | { type: 'local.approvalResolved'; itemId: string; choice: ApprovalChoice }
  | { type: 'local.approvalFailed'; itemId: string; message: string }
  | { type: 'local.failed'; message: string }
  /** The app stopped watching the run without the server saying how it ended. */
  | { type: 'local.released' };

export type ChatAction = ChatEvent | LocalAction;

export const initialChatState: ChatState = { items: [], busy: false, reconnecting: false, nextId: 1 };

function withItem(state: ChatState, make: (id: string) => ChatItem): ChatState {
  const id = `i${state.nextId}`;
  return { ...state, items: [...state.items, make(id)], nextId: state.nextId + 1 };
}

function replaceAt(items: ChatItem[], index: number, item: ChatItem): ChatItem[] {
  const next = items.slice();
  next[index] = item;
  return next;
}

function findLastIndex(items: ChatItem[], pred: (item: ChatItem) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item && pred(item)) return i;
  }
  return -1;
}

function endRun(state: ChatState, ended: 'finished' | 'other' = 'other'): ChatState {
  return {
    ...state,
    ended,
    busy: false,
    reconnecting: false,
    runId: undefined,
    waitLine: undefined,
    items: state.items.map((item) => {
      if ((item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming) return { ...item, streaming: false };
      if (item.kind === 'prompt' && (item.status === 'pending' || item.status === 'sending')) {
        return { ...item, status: 'expired' };
      }
      if (item.kind === 'approval' && (item.status === 'pending' || item.status === 'sending')) {
        return { ...item, status: 'expired' };
      }
      if (item.kind === 'tool' && item.status === 'running') return { ...item, status: 'failed' };
      return item;
    }),
  };
}

/** Output resumed: the reason it was quiet no longer holds. */
function clearWait(state: ChatState): ChatState {
  return state.waitLine === undefined ? state : { ...state, waitLine: undefined };
}

function notice(state: ChatState, text: string, tone: 'info' | 'error'): ChatState {
  return withItem(state, (id) => ({ kind: 'notice', id, text, tone }));
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'local.truncate': {
      const at = state.items.findIndex((i) => i.id === action.itemId);
      return at < 0 ? state : { ...state, items: state.items.slice(0, at) };
    }

    case 'local.send':
      return {
        ...withItem(state, (id) => ({
          kind: 'user',
          id,
          text: action.text,
          ...(action.attachments && action.attachments.length > 0 ? { attachments: action.attachments } : {}),
        })),
        busy: true,
      };

    case 'local.resend':
      return { ...state, busy: true };

    case 'local.steered':
      // A note into the running turn: shown where it was sent, and the run carries on.
      return withItem(state, (id) => ({ kind: 'user', id, text: action.text, steer: true }));

    case 'local.note':
      return withItem(state, (id) => ({ kind: 'notice', id, text: action.text, tone: action.tone ?? 'info' }));

    case 'local.command':
      // A "/" command as typed; it starts no run, so the composer stays free.
      return withItem(state, (id) => ({ kind: 'user', id, text: action.text }));

    case 'local.commandOutput':
      // What the gateway printed. Shown on this phone only; Hermes keeps no transcript row for it.
      return withItem(state, (id) => ({ kind: 'assistant', id, text: action.text, streaming: false, command: true }));

    case 'local.history':
      // Ids never go back: the approval sheet keys its folder reading and its "decide later" set by
      // item id, so a reload that handed out an earlier id again could show an old folder or hide a new approval.
      return {
        ...initialChatState,
        title: state.title,
        usage: state.usage,
        todos: state.todos,
        items: action.items,
        nextId: Math.max(state.nextId, action.items.length + 1),
      };

    case 'run.started':
      return { ...state, runId: action.runId, busy: true };

    case 'assistant.reasoning': {
      if (action.delta === '') return state;
      state = clearWait(state);
      const last = state.items[state.items.length - 1];
      if (last && last.kind === 'reasoning' && last.streaming) {
        return { ...state, items: replaceAt(state.items, state.items.length - 1, { ...last, text: last.text + action.delta }) };
      }
      return withItem(state, (id) => ({ kind: 'reasoning', id, text: action.delta, streaming: true }));
    }

    case 'assistant.delta': {
      if (action.delta === '') return state;
      state = clearWait(state);
      const last = state.items[state.items.length - 1];
      if (last && last.kind === 'reasoning' && last.streaming) {
        const settled = replaceAt(state.items, state.items.length - 1, { ...last, streaming: false });
        return chatReducer({ ...state, items: settled }, action);
      }
      if (last && last.kind === 'assistant' && last.streaming) {
        return { ...state, items: replaceAt(state.items, state.items.length - 1, { ...last, text: last.text + action.delta }) };
      }
      return withItem(state, (id) => ({
        kind: 'assistant',
        id,
        text: action.delta,
        streaming: true,
        runId: action.runId ?? state.runId,
      }));
    }

    case 'assistant.commentary':
      if (action.alreadyStreamed || action.text.trim() === '') return state;
      return withItem(state, (id) => ({ kind: 'assistant', id, text: action.text, streaming: false, runId: state.runId }));

    case 'tool.started': {
      state = clearWait(state);
      // A tool call ends the text segment before it; the next delta starts a new bubble.
      const items = state.items.map((item) =>
        (item.kind === 'assistant' || item.kind === 'reasoning') && item.streaming ? { ...item, streaming: false } : item,
      );
      // A replayed start for a call already shown (reconnect overlap) changes nothing.
      if (action.toolId && items.some((i) => i.kind === 'tool' && i.toolId === action.toolId)) return { ...state, items };
      return withItem({ ...state, items }, (id) => ({
        kind: 'tool',
        id,
        tool: action.tool,
        args: action.preview,
        ...(action.toolId ? { toolId: action.toolId } : {}),
        ...(action.input ? { input: action.input } : {}),
        status: 'running',
      }));
    }

    case 'tool.completed': {
      const detail = {
        result: action.preview,
        ...(action.output ? { output: action.output } : {}),
        ...(action.seconds !== undefined ? { seconds: action.seconds } : {}),
        status: action.failed ? ('failed' as const) : ('done' as const),
      };
      // The server's call id pairs a result with its call; without one, the latest running call of that tool.
      const byId = action.toolId ? findLastIndex(state.items, (i) => i.kind === 'tool' && i.toolId === action.toolId) : -1;
      const index =
        byId >= 0 ? byId : findLastIndex(state.items, (i) => i.kind === 'tool' && i.status === 'running' && i.tool === action.tool);
      const item = state.items[index];
      if (!item || item.kind !== 'tool') {
        return withItem(state, (id) => ({
          kind: 'tool',
          id,
          tool: action.tool,
          ...(action.toolId ? { toolId: action.toolId } : {}),
          ...detail,
        }));
      }
      return { ...state, items: replaceAt(state.items, index, { ...item, ...detail }) };
    }

    case 'approval.request': {
      state = clearWait(state);
      // The same approval can arrive twice: live, then replayed after a reconnect or a reopen.
      const requestId = action.approval.requestId;
      if (requestId && state.items.some((i) => i.kind === 'approval' && i.approval.requestId === requestId)) return state;
      return withItem(state, (id) => ({ kind: 'approval', id, approval: action.approval, status: 'pending' }));
    }

    case 'prompt.request': {
      const requestId = action.prompt.requestId;
      if (state.items.some((i) => i.kind === 'prompt' && i.prompt.requestId === requestId)) return state;
      return withItem(state, (id) => ({ kind: 'prompt', id, prompt: action.prompt, status: 'pending' }));
    }

    case 'prompt.cancelled': {
      const ids = new Set(action.requestIds);
      let changed = false;
      const items = state.items.map((item) => {
        const open = (item.kind === 'approval' || item.kind === 'prompt') && (item.status === 'pending' || item.status === 'sending');
        if (!open) return item;
        const requestId = item.kind === 'approval' ? item.approval.requestId : item.prompt.requestId;
        if (!requestId || !ids.has(requestId)) return item;
        changed = true;
        return { ...item, status: 'expired' as const };
      });
      return changed ? { ...state, items } : state;
    }

    case 'session.usage':
      return { ...state, usage: action.usage };

    case 'todo.updated':
      if (!action.snapshot && state.todos && action.revision < state.todos.revision) return state;
      return { ...state, todos: { revision: action.revision, items: action.todos } };
    case 'status':
      // Only a running turn has a reason to wait; a late line after the end changes nothing.
      if (!state.busy) return state;
      if (action.line === '') return clearWait(state);
      return action.line === state.waitLine ? state : { ...state, waitLine: action.line };

    case 'session.title':
      return action.title.trim() === '' || action.title === state.title ? state : { ...state, title: action.title };

    case 'local.promptSending':
    case 'local.promptResolved':
    case 'local.promptFailed': {
      const index = state.items.findIndex((i) => i.id === action.itemId);
      const item = state.items[index];
      if (!item || item.kind !== 'prompt') return state;
      if (action.type === 'local.promptSending') {
        return { ...state, items: replaceAt(state.items, index, { ...item, status: 'sending' }) };
      }
      if (action.type === 'local.promptFailed') {
        const reverted = { ...state, items: replaceAt(state.items, index, { ...item, status: 'pending' as const }) };
        return notice(reverted, action.message, 'error');
      }
      const resolved = { ...state, items: replaceAt(state.items, index, { ...item, status: action.outcome }) };
      return action.outcome === 'expired' ? notice(resolved, PROMPT_EXPIRED_NOTICE, 'info') : resolved;
    }

    case 'local.approvalSending':
    case 'local.approvalResolved':
    case 'local.approvalFailed': {
      const index = state.items.findIndex((i) => i.id === action.itemId);
      const item = state.items[index];
      if (!item || item.kind !== 'approval') return state;
      if (action.type === 'local.approvalSending') {
        return { ...state, items: replaceAt(state.items, index, { ...item, status: 'sending' }) };
      }
      if (action.type === 'local.approvalFailed') {
        const reverted = { ...state, items: replaceAt(state.items, index, { ...item, status: 'pending' as const }) };
        return notice(reverted, action.message, 'error');
      }
      const status: ApprovalStatus = action.choice === 'deny' ? 'denied' : 'approved';
      return { ...state, items: replaceAt(state.items, index, { ...item, status }) };
    }

    case 'assistant.completed': {
      const content = action.content;
      if (content.trim() === '') return state;
      const runId = action.runId ?? state.runId;
      const index = findLastIndex(state.items, (i) => i.kind === 'assistant' && (runId === undefined || i.runId === runId));
      const isLast = index === state.items.length - 1;
      const item = state.items[index];
      // The final answer is authoritative: it replaces the bubble that streamed it.
      if (item && item.kind === 'assistant' && isLast) {
        return { ...state, items: replaceAt(state.items, index, { ...item, text: content, streaming: false }) };
      }
      return withItem(state, (id) => ({ kind: 'assistant', id, text: content, streaming: false, runId }));
    }

    case 'history.reload':
      // The store reloads the transcript once the stream closes.
      return endRun(state);

    case 'run.terminal': {
      const ended = endRun(state, action.status === 'completed' ? 'finished' : 'other');
      switch (action.status) {
        case 'completed':
          return ended;
        case 'cancelled':
          return notice(ended, STOPPED_NOTICE, 'info');
        case 'interrupted':
          return notice(ended, 'The gateway restarted and interrupted this run.', 'error');
        case 'failed':
          // A message typed into a scheduled job's run: said calmly, with the way on (D145).
          if (action.code === JOB_READ_ONLY_CODE) return notice(ended, JOB_REFUSED_NOTE, 'info');
          return notice(ended, action.error ?? action.reason ?? 'The run failed.', 'error');
      }
      return ended;
    }

    case 'error':
      return notice(endRun(state), action.message, 'error');

    case 'local.failed':
      return notice(endRun(state), action.message, 'error');

    case 'done':
      return state.busy ? endRun(state, 'finished') : state.reconnecting ? { ...state, reconnecting: false } : state;

    case 'local.released':
      return state.busy ? endRun(state) : state.reconnecting ? { ...state, reconnecting: false } : state;

    case 'connection': {
      const reconnecting = action.state === 'reconnecting';
      return state.reconnecting === reconnecting ? state : { ...state, reconnecting };
    }

    case 'prompt.accepted':
    case 'instruction.carried':
    case 'unknown':
      return state;
  }
}

const PREVIEW_LIMIT = 500;

/** Map a stored transcript to chat items. Tool results show as finished tool cards. */
export function historyToItems(messages: readonly HistoryMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  for (const m of messages) {
    const id = `h${m.id}`;
    if (m.role === 'user' && m.content.trim() !== '') items.push({ kind: 'user', id, text: m.content });
    // A message typed into a scheduled job's run, refused: shown as the live refusal is, never as the agent's reply (D145).
    else if (m.role === 'assistant' && m.failedCode === JOB_READ_ONLY_CODE) items.push({ kind: 'notice', id, text: JOB_REFUSED_NOTE, tone: 'info' });
    else if (m.role === 'assistant' && m.content.trim() !== '') {
      items.push({ kind: 'assistant', id, text: m.content, streaming: false });
    } else if (m.role === 'tool') {
      const result = m.content.length > PREVIEW_LIMIT ? `${m.content.slice(0, PREVIEW_LIMIT)}…` : m.content;
      items.push({ kind: 'tool', id, tool: m.toolName ?? 'tool', result, status: 'done' });
    }
  }
  return items;
}
