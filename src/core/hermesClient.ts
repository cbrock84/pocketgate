/**
 * HTTP client for a Hermes Agent gateway's API server.
 *
 * Endpoints (Hermes docs, user-guide/features/api-server):
 *   GET  /health, /v1/capabilities
 *   GET|POST /api/sessions, PATCH|DELETE /api/sessions/{id}
 *   GET  /api/sessions/{id}/messages?inline_images=false
 *   POST /api/sessions/{id}/chat/stream            (SSE)
 *   GET  /v1/runs/{run_id}                         (pending_controls)
 *   POST /v1/runs/{run_id}/approval | /stop
 *
 * `fetch` is injected: the app passes `expo/fetch`, whose response body is a
 * readable stream on iOS and Android; tests pass a fake.
 */

import { toChatEvent, type ApprovalChoice, type ApprovalRequest, type ChatEvent } from './events';
import {
  REQUIRED_FEATURES,
  type ConnectionReport,
  type Gateway,
  type HistoryMessage,
  type SessionSummary,
  type StreamHandle,
} from './gateway';
import { SseParser } from './sse';

interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(reason?: unknown): Promise<void>;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  body: { getReader(): ByteReader } | null;
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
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
  return {
    id,
    title: str(o.title),
    preview: str(o.preview),
    lastActive: num(o.last_active) ?? num(o.started_at),
    messageCount: num(o.message_count),
  };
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
  return message;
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
    message = 'The gateway rejected the API key. Check API_SERVER_KEY in ~/.hermes/.env on the server.';
  } else if (res.status === 429) {
    message = 'The gateway is at its concurrent-run limit. Wait for a run to finish, then try again.';
  }
  return new HermesError(message, res.status, code);
}

export class HermesClient implements Gateway {
  readonly kind = 'hermes' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: HermesClientOptions) {
    // D4: the bearer key never travels over plain HTTP, even from an old saved profile.
    if (!/^https:\/\//i.test(options.baseUrl)) throw new HermesError('Pocketgate only connects to https:// addresses.');
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch;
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
        `Could not reach ${this.baseUrl}. Check that the gateway is running and that this phone can reach it (for example, over Tailscale).`,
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
          : `Connected, but this Hermes version does not offer: ${missing.join(', ')}. Update Hermes on the server.`,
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

  sendMessage(sessionId: string, text: string, onEvent: (event: ChatEvent) => void): StreamHandle {
    const controller = new AbortController();
    const done = this.stream(sessionId, text, onEvent, controller.signal);
    return { done, abort: () => controller.abort() };
  }

  private async stream(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    signal: AbortSignal,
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
        body: JSON.stringify({ message: text }),
        signal,
      });
      if (!res.ok) {
        const err = await errorFrom(res, `The gateway refused the message (HTTP ${res.status}).`);
        if (err.code === 'permission_denied') {
          err.message =
            'This conversation belongs to another Hermes surface (CLI, desktop, or messaging). Start a new chat to talk from your phone.';
        }
        throw err;
      }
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
      emit({ type: 'error', message: e instanceof HermesError ? e.message : `Connection lost: ${(e as Error).message}` });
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
