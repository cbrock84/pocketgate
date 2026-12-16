/**
 * Normalized chat events from `GET /v1/runs/{id}/events` (D9) and, on older
 * gateways, `POST /api/sessions/{id}/chat/stream`.
 *
 * Event names and fields follow Hermes' `gateway/platforms/api_server.py`
 * (session stream) and `api_server_runs.py` (`_run_event` envelope). Every
 * payload carries `run_id`, which is what the approval and stop controls take.
 *
 * Unknown events map to `{ type: 'unknown' }` instead of throwing, so a newer
 * Hermes that adds events does not break an older app.
 */

import type { TodoItem } from './todos';
import type { ContextUsage } from './contextUsage';
import type { SseFrame } from './sse';

export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny';

export interface ApprovalRequest {
  runId: string;
  /** Present when the server identifies the prompt; sent back on resolve. */
  requestId?: string;
  command?: string;
  description?: string;
  choices: ApprovalChoice[];
}

/** A question from the agent with optional choices. `multi` lets several choices stand. */
export interface ClarifyQuestion {
  qid: string;
  question: string;
  choices: string[];
  multi: boolean;
}

/**
 * Anything other than a command approval that the agent waits on the person for.
 * `unsupported` is a prompt Pocketgate cannot draw: the card offers Skip and Stop.
 */
export type PromptKind = 'clarify' | 'secret' | 'sudo' | 'unsupported';

export interface PromptRequest {
  runId: string;
  requestId: string;
  kind: PromptKind;
  /** clarify */
  questions?: ClarifyQuestion[];
  /** secret: what the agent asks for. sudo: the command. unsupported: the server's method name. */
  label?: string;
  /** secret: the variable the value is saved as on the server. */
  envVar?: string;
  /**
   * Hermes 1.0 gateway sessions (`timeout_s`): how long the gateway waits for this answer before it
   * gives up and the agent carries on without one. Absent when the gateway did not say.
   */
  waitSeconds?: number;
}

export type PromptAnswer =
  | { kind: 'clarify'; answers: Record<string, string | null> }
  | { kind: 'value'; value: string }
  | { kind: 'skip' };

export type TerminalStatus = 'completed' | 'failed' | 'cancelled' | 'interrupted';

export type ChatEvent =
  | { type: 'run.started'; runId: string; sessionId?: string }
  /** The gateway answered the submit: it has the prompt (D147). Said by the client, never parsed from a frame. */
  | { type: 'prompt.accepted' }
  /**
   * Whether this send carried the chat's starting instruction (D148): said by the client just before it submits,
   * only when it was given one. `false`: the gateway has no way to take it (a legacy dashboard session).
   * `withheld: 'attachment'`: this message alone went without it, because it stages an image or PDF on a gateway
   * session, where `api_text` would replace Hermes's notes on those files; `withheld: 'command'`: likewise for a
   * message that starts with "/", whose command rewrite `api_text` would replace. The chat's later messages still carry it.
   */
  | { type: 'instruction.carried'; carried: boolean; withheld?: 'attachment' | 'command' }
  | { type: 'assistant.delta'; runId?: string; delta: string }
  | { type: 'assistant.commentary'; runId?: string; text: string; alreadyStreamed: boolean }
  | { type: 'assistant.reasoning'; runId?: string; delta: string }
  | { type: 'tool.started'; runId?: string; tool: string; preview?: string; toolId?: string; input?: string }
  | {
      type: 'tool.completed';
      runId?: string;
      tool: string;
      preview?: string;
      failed: boolean;
      toolId?: string;
      output?: string;
      seconds?: number;
    }
  | { type: 'approval.request'; approval: ApprovalRequest }
  | { type: 'prompt.request'; prompt: PromptRequest }
  /** The server withdrew open prompts or approvals (timeout, interrupt, answered elsewhere). */
  | { type: 'prompt.cancelled'; requestIds: string[] }
  | { type: 'session.title'; title: string }
  /** Why the agent is quiet (rate limited, retrying, compacting, thinking). '' clears the line. */
  | { type: 'status'; runId?: string; line: string }
  /** How full the model's context is after the turn (D81). Only newer gateways send it. */
  | { type: 'session.usage'; runId?: string; usage: ContextUsage }
  /** The agent's whole task list, newest revision wins (1.2). */
  /** `snapshot`: the server's whole current list (from a resume), kept whatever its revision: a rebuilt agent counts from 1 again. */
  | { type: 'todo.updated'; todos: TodoItem[]; revision: number; snapshot?: true }
  | { type: 'assistant.completed'; runId?: string; content: string }
  | {
      type: 'run.terminal';
      runId?: string;
      status: TerminalStatus;
      error?: string;
      reason?: string;
      /** The gateway's own refusal code (`error_surface.code`), e.g. `cron_session_read_only` (D145). */
      code?: string;
    }
  /** `refused`: the gateway answered and turned the request down (D147), not a connection that dropped. */
  | { type: 'error'; message: string; refused?: true }
  /** Events were missed (expired or truncated backlog): the stored transcript is the record. */
  | { type: 'history.reload' }
  /** The stream dropped and is retrying, or came back. Lets the screen say so instead of going quiet. */
  | { type: 'connection'; state: 'reconnecting' | 'live' }
  | { type: 'done' }
  | { type: 'unknown'; name: string };

const APPROVAL_CHOICES: readonly ApprovalChoice[] = ['once', 'session', 'always', 'deny'];
const TERMINAL: readonly TerminalStatus[] = ['completed', 'failed', 'cancelled', 'interrupted'];

type Payload = Record<string, unknown>;

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parsePayload(data: string): Payload {
  if (data === '') return {};
  try {
    const parsed: unknown = JSON.parse(data);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Payload) : {};
  } catch {
    return {};
  }
}

function approvalChoices(value: unknown): ApprovalChoice[] {
  if (!Array.isArray(value)) return ['once', 'deny'];
  const choices = value.filter((c): c is ApprovalChoice => APPROVAL_CHOICES.includes(c as ApprovalChoice));
  return choices.length > 0 ? choices : ['once', 'deny'];
}

export function toChatEvent(frame: SseFrame): ChatEvent {
  const p = parsePayload(frame.data);
  // The SSE `event:` line names the event; `_run_event` payloads also repeat it.
  const name = frame.event !== 'message' ? frame.event : (str(p.event) ?? 'message');
  const runId = str(p.run_id);

  if (name.startsWith('run.')) {
    const status = name.slice(4);
    if (status === 'started') {
      return runId ? { type: 'run.started', runId, sessionId: str(p.session_id) } : { type: 'unknown', name };
    }
    if ((TERMINAL as readonly string[]).includes(status)) {
      return {
        type: 'run.terminal',
        runId,
        status: status as TerminalStatus,
        error: str(p.error),
        reason: str(p.turn_exit_reason),
      };
    }
  }

  switch (name) {
    case 'assistant.delta':
    case 'message.delta': {
      const delta = str(p.delta) ?? '';
      return { type: 'assistant.delta', runId, delta };
    }
    case 'assistant.commentary':
    case 'message.interim':
      return {
        type: 'assistant.commentary',
        runId,
        text: str(p.text) ?? '',
        alreadyStreamed: p.already_streamed === true,
      };
    case 'tool.started':
      return { type: 'tool.started', runId, tool: str(p.tool_name) ?? str(p.tool) ?? 'tool', preview: str(p.preview) };
    case 'tool.completed':
    case 'tool.failed':
      return {
        type: 'tool.completed',
        runId,
        tool: str(p.tool_name) ?? str(p.tool) ?? 'tool',
        preview: str(p.preview),
        failed: name === 'tool.failed' || p.error === true,
      };
    case 'approval.request': {
      if (!runId) return { type: 'unknown', name };
      return {
        type: 'approval.request',
        approval: {
          runId,
          requestId: str(p.request_id) ?? str(p.prompt_id),
          command: str(p.command),
          description: str(p.description),
          choices: approvalChoices(p.choices),
        },
      };
    }
    case 'assistant.completed':
      return { type: 'assistant.completed', runId, content: str(p.content) ?? '' };
    case 'error':
      return { type: 'error', message: str(p.message) ?? 'Your gateway reported an error.' };
    case 'done':
      return { type: 'done' };
    default:
      return { type: 'unknown', name };
  }
}
