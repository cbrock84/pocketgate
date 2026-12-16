/**
 * HTTP client for a Hermes Agent gateway's API server.
 *
 * Endpoints (Hermes docs, user-guide/features/api-server):
 *   GET  /health, /v1/capabilities
 *   GET|POST /api/sessions, PATCH|DELETE /api/sessions/{id}
 *   GET  /api/sessions/{id}/messages?inline_images=false
 *   POST /v1/runs, GET /v1/runs/{run_id}/events    (chat, D9; SSE with seq ids)
 *   POST /api/sessions/{id}/chat/stream            (SSE, fallback for older gateways)
 *   GET  /v1/runs/{run_id}                         (status, pending_controls)
 *   POST /v1/runs/{run_id}/approval | /stop
 *
 * `fetch` is injected: the app passes `expo/fetch`, whose response body is a
 * readable stream on iOS and Android; tests pass a fake.
 */

import { shownTitle } from './agents';
import { toChatEvent, type ApprovalChoice, type ApprovalRequest, type ChatEvent, type TerminalStatus } from './events';
import { tailnetUnreachable } from './tailnet';
import { usableFolder } from './chatFiles';
import {
  REQUIRED_FEATURES,
  type ConnectionReport,
  type Gateway,
  type HistoryMessage,
  type SessionSummary,
  type StreamHandle,
} from './gateway';
import { SseParser, type SseFrame } from './sse';

interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(reason?: unknown): Promise<void>;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  body: { getReader(): ByteReader } | null;
  headers?: { get(name: string): string | null };
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  /** Dashboard sign-in only: its first step answers with a redirect the app does not follow. */
  redirect?: 'manual' | 'follow' | 'error';
  /** Dashboard sign-in only: lets the system cookie store carry the sign-in flow's cookie. */
  credentials?: 'include' | 'omit';
}

export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

export class HermesError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'HermesError';
  }
}

export interface HermesClientOptions {
  baseUrl: string;
  apiKey: string;
  fetch: FetchLike;
  /** Waits between reconnect attempts; the last value repeats. Tests pass [0]. */
  retryDelaysMs?: readonly number[];
  /** How often to poll run status once its event stream has expired. */
  pollIntervalMs?: number;
}

const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const;
/** Consecutive failed reconnects before giving up (about ten minutes at the default pace). */
const MAX_RECONNECT_FAILURES = 45;
const POLL_INTERVAL_MS = 3000;
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled', 'interrupted'] as const;

/** A sleep that `wake()` cuts short, so returning to the app reconnects at once. */
export class Waker {
  private pending: (() => void) | null = null;
  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(done, ms);
      const self = this;
      function done() {
        clearTimeout(t);
        if (self.pending === done) self.pending = null;
        resolve();
      }
      this.pending = done;
    });
  }
  wake(): void {
    this.pending?.();
  }
}

function idempotencyKey(): string {
  return `pg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function toSessionSummary(raw: unknown): SessionSummary | null {
  const o = asObject(raw);
  const id = str(o.id) ?? str(o.session_id);
  if (!id) return null;
  const summary: SessionSummary = {
    id,
    // An agent's ongoing chat shows as the agent's name, never its wire title (D150).
    title: shownTitle(str(o.title)),
    preview: str(o.preview),
    lastActive: num(o.last_active) ?? num(o.started_at),
    messageCount: num(o.message_count),
  };
  // Hermes 1.0 rows carry every stored column but the system prompt and model config (D117); 0.23 rows do not.
  // Each is kept only when it is what it should be, so an older or odd gateway leaves today's row.
  const toolCalls = num(o.tool_call_count);
  if (toolCalls !== null && Number.isInteger(toolCalls) && toolCalls >= 0) summary.toolCalls = toolCalls;
  const folder = usableFolder(str(o.cwd));
  if (folder) summary.folder = folder;
  const source = str(o.source)?.trim().toLowerCase();
  if (source && /^[a-z][a-z0-9_-]{0,31}$/.test(source)) summary.source = source;
  return summary;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const p = asObject(part);
        if (typeof p.text === 'string') return p.text;
        if (p.type === 'image_url' || p.type === 'input_image') return '[image]';
        return '';
      })
      .filter((s) => s !== '')
      .join('\n');
  }
  return '';
}

export function toHistoryMessage(raw: unknown, index: number): HistoryMessage | null {
  const o = asObject(raw);
  const role = o.role;
  if (role !== 'user' && role !== 'assistant' && role !== 'tool' && role !== 'system') return null;
  const id = str(o.id) ?? (typeof o.id === 'number' ? String(o.id) : `m${index}`);
  const message: HistoryMessage = { id, role, content: contentText(o.content) };
  const toolName = str(o.tool_name);
  if (toolName) message.toolName = toolName;
  if (o.display_kind === 'failed_turn') message.failedCode = failedTurnCode(o.display_metadata);
  return message;
}

/** The `error_surface` code a stored failed turn carries in its `display_metadata` (an object, or JSON text). */
function failedTurnCode(raw: unknown): string {
  let metadata = raw;
  if (typeof raw === 'string') {
    try {
      metadata = JSON.parse(raw);
    } catch {
      return '';
    }
  }
  return str(asObject(asObject(metadata).error_surface).code) ?? '';
}

async function errorFrom(res: FetchResponseLike, fallback: string): Promise<HermesError> {
  let message = fallback;
  let code: string | undefined;
  try {
    const body = asObject(JSON.parse(await res.text()));
    const err = asObject(body.error);
    message = str(err.message) ?? str(body.message) ?? str(body.error) ?? message;
    code = str(err.code) ?? str(body.code) ?? undefined;
  } catch {
    // Non-JSON error body: keep the fallback.
  }
  if (res.status === 401 || res.status === 403) {
    message = 'The gateway rejected the API key. Check API_SERVER_KEY in ~/.hermes/.env on the gateway.';
  } else if (res.status === 429) {
    message = 'The gateway is at its concurrent-run limit. Wait for a run to finish, then try again.';
  }
  return new HermesError(message, res.status, code);
}

class RetryableError extends HermesError {}

function refusal(err: HermesError): HermesError {
  if (err.code === 'permission_denied') {
    err.message =
      'This conversation belongs to another Hermes surface (CLI, desktop, or messaging). Start a new chat to talk from here.';
  }
  return err;
}

/**
 * The gateway answered the request with a client error: a refusal (D147). A 408 or any 5xx, often from a proxy in
 * front of the gateway, may come after the run started, so it is not called a refusal.
 */
function refusedBy(e: unknown): boolean {
  return e instanceof HermesError && e.status !== undefined && e.status >= 400 && e.status < 500 && e.status !== 408;
}

function messageOf(e: unknown): string {
  return e instanceof HermesError ? e.message : `Connection lost: ${(e as Error).message}`;
}

function safeJson(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return {};
  }
}

export class HermesClient implements Gateway {
  readonly kind = 'hermes' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly retryDelays: readonly number[];
  private readonly pollInterval: number;

  constructor(options: HermesClientOptions) {
    // D4: the bearer key never travels over plain HTTP, even from an old saved profile.
    if (!/^https:\/\//i.test(options.baseUrl)) throw new HermesError('Pocketgate only connects to https:// addresses.');
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch;
    this.retryDelays = options.retryDelaysMs?.length ? options.retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
    this.pollInterval = options.pollIntervalMs ?? POLL_INTERVAL_MS;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json', ...extra };
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: FetchResponseLike;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(body === undefined ? undefined : { 'Content-Type': 'application/json' }),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (cause) {
      throw new HermesError(
        tailnetUnreachable(this.baseUrl, false) ??
          `Could not reach ${this.baseUrl}. Check that the gateway is running and that this device can reach it (for example, over Tailscale).`,
      );
    }
    if (!res.ok) throw await errorFrom(res, `${method} ${path} failed with HTTP ${res.status}.`);
    const text = await res.text();
    if (text === '') return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new HermesError(`${method} ${path} returned a response that is not JSON. Is this address a Hermes gateway?`);
    }
  }

  async testConnection(): Promise<ConnectionReport> {
    try {
      await this.request('GET', '/health');
    } catch (e) {
      return { ok: false, features: {}, missing: [], message: (e as Error).message };
    }
    let caps: Json;
    try {
      caps = asObject(await this.request('GET', '/v1/capabilities'));
    } catch (e) {
      return { ok: false, features: {}, missing: [], message: (e as Error).message };
    }
    this.noteCapabilities(caps);
    const features: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(asObject(caps.features))) {
      if (typeof v === 'boolean') features[k] = v;
    }
    const endpoints = asObject(caps.endpoints);
    for (const k of Object.keys(endpoints)) features[k] ??= true;
    const missing = REQUIRED_FEATURES.filter((f) => !features[f]);
    return {
      ok: missing.length === 0,
      features,
      missing,
      message:
        missing.length === 0
          ? 'Connected.'
          : `Connected, but this Hermes version does not offer: ${missing.join(', ')}. Update Hermes on the gateway.`,
    };
  }

  async listSessions(): Promise<SessionSummary[]> {
    // `source=api_server` would hide CLI sessions the API cannot attach to; Hermes
    // refuses chat on those with 409 permission_denied. List all and let the
    // chat screen report that case, so a person still sees their history.
    const body = asObject(await this.request('GET', '/api/sessions?limit=100'));
    const data = Array.isArray(body.data) ? body.data : [];
    return data.map(toSessionSummary).filter((s): s is SessionSummary => s !== null);
  }

  async createSession(title?: string): Promise<SessionSummary> {
    const body = await this.request('POST', '/api/sessions', title ? { title } : {});
    const o = asObject(body);
    const summary = toSessionSummary(o.session ?? o);
    if (!summary) throw new HermesError('The gateway created a session but did not return its id.');
    return summary;
  }

  async renameSession(id: string, title: string): Promise<void> {
    await this.request('PATCH', `/api/sessions/${encodeURIComponent(id)}`, { title });
  }

  async deleteSession(id: string): Promise<void> {
    await this.request('DELETE', `/api/sessions/${encodeURIComponent(id)}`);
  }

  async getMessages(sessionId: string): Promise<HistoryMessage[]> {
    // inline_images=false keeps the transcript in kilobytes over cellular.
    const body = asObject(
      await this.request('GET', `/api/sessions/${encodeURIComponent(sessionId)}/messages?inline_images=false`),
    );
    const data = Array.isArray(body.data) ? body.data : [];
    return data.map(toHistoryMessage).filter((m): m is HistoryMessage => m !== null);
  }

  /** Whether this gateway's API server takes `POST /v1/runs` (D147); null until a send says. */
  private runsRoute: boolean | null = null;
  /**
   * Whether `GET /v1/capabilities` reports `features.runs_idempotency.supported` (D147): Hermes 1.0's
   * API server keeps a run's `Idempotency-Key` and answers a repeat with the run it already made
   * (gateway/platforms/api_server.py `_handle_capabilities`, api_server_runs.py `_idempotency_capabilities`).
   * A server with `/v1/runs` and no such report may start a second run. Null until read.
   */
  private runsIdempotent: boolean | null = null;
  private probingIdempotency: Promise<void> | null = null;

  private noteCapabilities(caps: Json): void {
    this.runsIdempotent = asObject(asObject(caps.features).runs_idempotency).supported === true;
  }

  /** Read the capabilities once, after the first run this client starts. Never throws. */
  private probeIdempotency(): void {
    if (this.runsIdempotent !== null || this.probingIdempotency) return;
    this.probingIdempotency = this.request('GET', '/v1/capabilities').then(
      (caps) => this.noteCapabilities(asObject(caps)),
      () => {
        // Unknown: a resend is not called safe, and a later run asks again.
        this.probingIdempotency = null;
      },
    );
  }

  sendMessage(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    _attachments?: readonly unknown[],
    options?: { submissionId?: string; instruction?: string },
  ): StreamHandle {
    const controller = new AbortController();
    const waker = new Waker();
    const instruction = options?.instruction || undefined;
    // D148: both routes take an ephemeral system prompt per request, so every message of the chat carries it.
    if (instruction) onEvent({ type: 'instruction.carried', carried: true });
    const done = this.runTurn(sessionId, text, onEvent, controller.signal, waker, options?.submissionId, instruction).finally(() => {
      // Asked after the turn, so it never holds up the reply: whether a resend here is safe (D147).
      if (this.runsRoute === true) this.probeIdempotency();
    });
    return {
      done,
      abort: () => {
        controller.abort();
        waker.wake();
      },
      wake: () => waker.wake(),
    };
  }

  /** A resend goes to `POST /v1/runs` with the same `Idempotency-Key`; the session stream keeps none. */
  repeatSafe(): boolean {
    return this.runsRoute === true && this.runsIdempotent === true;
  }

  private delay(failures: number): number {
    return this.retryDelays[Math.min(failures, this.retryDelays.length) - 1] ?? 0;
  }

  /**
   * D9: a turn is a detached run. Its events stream from `/v1/runs/{id}/events`,
   * and a dropped connection (a locked phone, a tunnel blip) reconnects from the
   * last sequence number instead of interrupting the run, which is what the
   * session stream does on disconnect.
   */
  private async runTurn(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    signal: AbortSignal,
    waker: Waker,
    submissionId?: string,
    instruction?: string,
  ): Promise<void> {
    let runId: string;
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/v1/runs`, {
        method: 'POST',
        // D147: the prompt's own id, the same on a resend, so the API server answers a repeat with the run it already made.
        headers: this.headers({ 'Content-Type': 'application/json', 'Idempotency-Key': submissionId ?? idempotencyKey() }),
        // D148: Hermes's `instructions`, the run's ephemeral system prompt (api_server_runs.py), never stored with the message.
        body: JSON.stringify({ input: text, session_id: sessionId, ...(instruction ? { instructions: instruction } : {}) }),
        signal,
      });
      if (res.status === 404 || res.status === 405) {
        this.runsRoute = false;
        return this.stream(sessionId, text, onEvent, signal, instruction);
      }
      this.runsRoute = true;
      if (!res.ok) throw refusal(await errorFrom(res, `The gateway refused the message (HTTP ${res.status}).`));
      const id = str(asObject(JSON.parse((await res.text()) || '{}')).run_id);
      if (!id) throw new HermesError('The gateway accepted the message but did not return a run id.');
      runId = id;
      onEvent({ type: 'prompt.accepted' });
    } catch (e) {
      if (!signal.aborted) onEvent({ type: 'error', message: messageOf(e), ...(refusedBy(e) ? { refused: true as const } : {}) });
      onEvent({ type: 'done' });
      return;
    }
    onEvent({ type: 'run.started', runId, sessionId });

    let lastSeq = -1;
    let failures = 0;
    let ended = false;
    let stale = false;
    let reconnecting = false;
    const handle = (frame: SseFrame) => {
      if (frame.id !== undefined && /^\d+$/.test(frame.id)) lastSeq = Number(frame.id);
      const payload = asObject(safeJson(frame.data));
      if (payload.event === 'replay.truncated') {
        stale = true;
        return;
      }
      const event = toChatEvent(frame);
      if (event.type === 'run.terminal' && typeof payload.output === 'string' && payload.output.trim() !== '') {
        onEvent({ type: 'assistant.completed', runId, content: payload.output });
      }
      onEvent(event);
      if (event.type === 'run.terminal') ended = true;
    };

    while (!ended && !signal.aborted) {
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/v1/runs/${encodeURIComponent(runId)}/events`, {
          method: 'GET',
          headers: this.headers({ Accept: 'text/event-stream', ...(lastSeq >= 0 ? { 'Last-Event-ID': String(lastSeq) } : {}) }),
          signal,
        });
        if (res.status === 404) {
          // The gateway expires an unwatched event buffer after a few minutes; the
          // run itself may still be going, so follow its status instead.
          await this.followStatus(runId, onEvent, signal, waker);
          ended = true;
          stale = true;
          break;
        }
        if (!res.ok) {
          const err = await errorFrom(res, `The gateway refused the run's events (HTTP ${res.status}).`);
          if (res.status === 401 || res.status === 403) throw err;
          throw new RetryableError(err.message);
        }
        if (!res.body) throw new RetryableError('The gateway response has no stream body.');
        if (reconnecting) {
          reconnecting = false;
          onEvent({ type: 'connection', state: 'live' });
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseParser();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            for (const frame of parser.feed(decoder.decode(value, { stream: true }))) {
              failures = 0;
              handle(frame);
            }
          }
        }
        for (const frame of [...parser.feed(decoder.decode()), ...parser.end()]) handle(frame);
        if (ended) break;
        failures += 1;
      } catch (e) {
        if (signal.aborted) break;
        if (e instanceof HermesError && !(e instanceof RetryableError)) {
          onEvent({ type: 'error', message: e.message });
          break;
        }
        failures += 1;
      }
      if (failures >= MAX_RECONNECT_FAILURES) {
        onEvent({ type: 'error', message: 'Lost the connection to the gateway. The run may still finish there; reopen this chat to see its result.' });
        stale = true;
        break;
      }
      if (!reconnecting && !signal.aborted) {
        reconnecting = true;
        onEvent({ type: 'connection', state: 'reconnecting' });
      }
      await waker.sleep(this.delay(failures));
    }
    if (stale && !signal.aborted) onEvent({ type: 'history.reload' });
    onEvent({ type: 'done' });
  }

  /** Poll `GET /v1/runs/{id}` until the run ends, surfacing an approval it waits on. */
  private async followStatus(runId: string, onEvent: (event: ChatEvent) => void, signal: AbortSignal, waker: Waker) {
    const shown = new Set<string>();
    while (!signal.aborted) {
      let status: Json | null = null;
      try {
        status = asObject(await this.request('GET', `/v1/runs/${encodeURIComponent(runId)}`));
      } catch (e) {
        if (e instanceof HermesError && e.status === 404) return; // forgotten: the transcript is the record
      }
      const state = status ? str(status.status) : null;
      if (status && state && (TERMINAL_RUN_STATUSES as readonly string[]).includes(state)) {
        const output = str(status.output);
        if (output && output.trim() !== '') onEvent({ type: 'assistant.completed', runId, content: output });
        onEvent({ type: 'run.terminal', runId, status: state as TerminalStatus, error: str(status.error) ?? undefined });
        return;
      }
      if (status && state === 'waiting_for_approval') {
        const approval = asObject(status.approval);
        const event = toChatEvent({ event: 'approval.request', data: JSON.stringify({ run_id: runId, ...approval }) });
        if (event.type === 'approval.request') {
          const key = event.approval.requestId ?? event.approval.command ?? 'approval';
          if (!shown.has(key)) {
            shown.add(key);
            onEvent(event);
          }
        }
      }
      await waker.sleep(this.pollInterval);
    }
  }

  private async stream(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    signal: AbortSignal,
    instruction?: string,
  ): Promise<void> {
    let sawTerminal = false;
    const emit = (event: ChatEvent) => {
      if (event.type === 'run.terminal' || event.type === 'error') sawTerminal = true;
      onEvent(event);
    };
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/api/sessions/${encodeURIComponent(sessionId)}/chat/stream`, {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' }),
        // D148: the session stream's `system_message`, the same ephemeral system prompt (api_server.py _prepare_session_chat).
        body: JSON.stringify({ message: text, ...(instruction ? { system_message: instruction } : {}) }),
        signal,
      });
      if (!res.ok) {
        throw refusal(await errorFrom(res, `The gateway refused the message (HTTP ${res.status}).`));
      }
      emit({ type: 'prompt.accepted' });
      if (!res.body) throw new HermesError('The gateway response has no stream body.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) for (const frame of parser.feed(decoder.decode(value, { stream: true }))) emit(toChatEvent(frame));
      }
      for (const frame of parser.feed(decoder.decode())) emit(toChatEvent(frame));
      for (const frame of parser.end()) emit(toChatEvent(frame));
      if (!sawTerminal) emit({ type: 'error', message: 'The connection closed before the run finished.' });
      emit({ type: 'done' });
    } catch (e) {
      if (signal.aborted) {
        emit({ type: 'done' });
        return;
      }
      emit({
        type: 'error',
        message: e instanceof HermesError ? e.message : `Connection lost: ${(e as Error).message}`,
        ...(refusedBy(e) ? { refused: true as const } : {}),
      });
    }
  }

  async stopRun(runId: string): Promise<void> {
    await this.request('POST', `/v1/runs/${encodeURIComponent(runId)}/stop`, {});
  }

  /**
   * Two server modes take different bodies:
   * - canonical session authority: exactly `{request_id, execution_generation, choice}`,
   *   with the identity read from `GET /v1/runs/{id}` `pending_controls`;
   * - legacy: `{choice}` plus `request_id` when the event carried one.
   */
  async resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void> {
    const path = `/v1/runs/${encodeURIComponent(approval.runId)}`;
    const status = asObject(await this.request('GET', path));
    const pending = Array.isArray(status.pending_controls) ? status.pending_controls.map(asObject) : null;
    const generation = num(status.execution_generation);
    if (pending && generation !== null) {
      // An event that named its prompt must match exactly: falling back to another
      // pending approval would apply this choice to a command the person never saw.
      const prompt =
        approval.requestId !== undefined
          ? pending.find((p) => p.kind === 'approval' && p.prompt_id === approval.requestId)
          : pending.find((p) => p.kind === 'approval');
      const promptId = prompt ? str(prompt.prompt_id) : null;
      if (!promptId) throw new HermesError('This approval is no longer pending.');
      await this.request('POST', `${path}/approval`, { request_id: promptId, execution_generation: generation, choice });
      return;
    }
    await this.request('POST', `${path}/approval`, {
      choice,
      ...(approval.requestId ? { request_id: approval.requestId } : {}),
    });
  }
}
