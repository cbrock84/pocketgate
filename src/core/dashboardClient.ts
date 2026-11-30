/**
 * Client for the Hermes dashboard (D11): bearer REST for lists and transcripts,
 * JSON-RPC over `wss://…/api/ws` for chat, approvals and stop.
 *
 * Wire shapes are read from Hermes source (tui_gateway/contracts, hermes_cli/
 * web_routers) at commit 254349e4; see docs/dashboard-plan.md. Not yet run
 * against a live dashboard.
 *
 * A chat turn: `session.resume` (stored id → runtime id), `prompt.submit`, then
 * events for that runtime id until `message.complete`. Approvals arrive as
 * server requests and are answered with a JSON-RPC response. When the socket
 * drops, the client reconnects and asks `session.events.since` for what it
 * missed; when the server no longer has those events, it re-attaches and the
 * stored transcript is reloaded when the turn ends (as D9 does).
 */

import type { ApprovalChoice, ApprovalRequest, ChatEvent, TerminalStatus } from './events';
import type { ConnectionReport, Gateway, HistoryMessage, SessionSummary, StreamHandle } from './gateway';
import { SignInExpired, type DashboardLogin } from './dashboardAuth';
import { HermesError, Waker, toHistoryMessage, toSessionSummary, type FetchLike } from './hermesClient';
import {
  parseCronJobs,
  parseStatus,
  parseSystemStats,
  parseUsage,
  type ServerSource,
} from './serverStats';
import { RpcRefused, RpcSocket, type OpenSocket, type RpcEvent, type ServerRequest } from './rpcSocket';

export interface DashboardClientOptions {
  baseUrl: string;
  /**
   * The dashboard's deployment session token, for a dashboard bound to loopback
   * (behind `tailscale serve`). Sent only to `baseUrl`.
   */
  token?: string;
  /** A signed-in session, for a gated dashboard (D13). Takes the place of `token`. */
  login?: DashboardLogin;
  fetch: FetchLike;
  openSocket: OpenSocket;
  retryDelaysMs?: readonly number[];
  timers?: { readyMs: number; callMs: number };
}

const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const;
const MAX_RECONNECT_FAILURES = 45;
const APPROVAL_CHOICES: readonly ApprovalChoice[] = ['once', 'session', 'always', 'deny'];

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function terminalOf(status: unknown): TerminalStatus {
  if (status === 'error') return 'failed';
  if (status === 'interrupted') return 'interrupted';
  return 'completed';
}

function approvalOf(request: ServerRequest): ApprovalRequest {
  const p = request.params;
  const offered = Array.isArray(p.choices)
    ? p.choices.filter((c): c is ApprovalChoice => APPROVAL_CHOICES.includes(c as ApprovalChoice))
    : [];
  const approval: ApprovalRequest = {
    runId: str(p.session_id) ?? '',
    requestId: request.id,
    choices: offered.length > 0 ? offered : ['once', 'deny'],
  };
  const command = str(p.command);
  const description = str(p.description);
  if (command) approval.command = command;
  if (description) approval.description = description;
  return approval;
}

/** Map one dashboard event for the turn being watched. `null` means not shown. */
export function toTurnEvent(event: RpcEvent): ChatEvent | null {
  const p = event.payload;
  switch (event.type) {
    case 'message.delta': {
      const text = str(p.text);
      return text ? { type: 'assistant.delta', runId: event.sessionId, delta: text } : null;
    }
    case 'tool.start':
      return { type: 'tool.started', runId: event.sessionId, tool: str(p.name) ?? 'tool', preview: str(p.preview) ?? str(p.context) };
    case 'tool.complete':
      return {
        type: 'tool.completed',
        runId: event.sessionId,
        tool: str(p.name) ?? 'tool',
        preview: str(p.summary),
        failed: false,
      };
    default:
      return null;
  }
}

export class DashboardClient implements Gateway {
  readonly kind = 'hermes' as const;
  private readonly baseUrl: string;
  private readonly wsBase: string;
  private readonly retryDelays: readonly number[];
  private socket: RpcSocket | null = null;
  private connecting: Promise<RpcSocket> | null = null;
  /**
   * Approvals that arrived as `approval.request` events (Hermes 0.21), by request id, with the
   * runtime session they belong to. They are answered with `approval.respond`, not a JSON-RPC response.
   */
  private readonly eventApprovals = new Map<string, string>();

  constructor(private readonly options: DashboardClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    if (!/^https:\/\//i.test(this.baseUrl)) throw new HermesError('Pocketgate only connects over https:// (D4).');
    if (!options.login && !options.token) throw new HermesError('A dashboard needs a session token or a sign-in.');
    this.wsBase = `${this.baseUrl.replace(/^https:/i, 'wss:')}/api/ws`;
    this.retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  }

  // ── REST ───────────────────────────────────────────────────────────────────

  private bearer(): string {
    return this.options.login ? this.options.login.accessToken : (this.options.token ?? '');
  }

  private async send(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.bearer()}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await this.options.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new HermesError(`Could not reach ${this.baseUrl}. Check that the dashboard is running and reachable from this phone.`);
    }
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res = await this.send(method, path, body);
    // A signed-in session renews its expired access token once, then retries.
    if (res.status === 401 && this.options.login) {
      await this.options.login.renew();
      res = await this.send(method, path, body);
    }
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) {
        throw this.options.login ? new SignInExpired() : new HermesError('The dashboard refused the session token.', 401);
      }
      let detail: string | undefined;
      try {
        const b = obj(JSON.parse(text));
        detail = str(b.detail) ?? str(obj(b.error).message);
      } catch {
        // Not JSON.
      }
      throw new HermesError(detail ?? `${method} ${path} failed with HTTP ${res.status}.`, res.status);
    }
    if (text === '') return {};
    try {
      return JSON.parse(text);
    } catch {
      throw new HermesError(`${method} ${path} returned a response that is not JSON. Is this a Hermes dashboard?`);
    }
  }

  /**
   * Where the socket connects. A gated dashboard takes a single-use, 30-second
   * ticket, so no lasting credential is written into a URL; a loopback one takes
   * its session token.
   */
  private async socketUrl(): Promise<string> {
    if (!this.options.login) return `${this.wsBase}?token=${encodeURIComponent(this.options.token ?? '')}`;
    const ticket = str(obj(await this.request('POST', '/api/auth/ws-ticket', {})).ticket);
    if (!ticket) throw new HermesError('The dashboard did not issue a connection ticket.');
    return `${this.wsBase}?ticket=${encodeURIComponent(ticket)}`;
  }

  /**
   * GET-only reads for the Server tab (D18). A 404 means this Hermes, or the proxy in
   * front of it, does not serve that path: the card is hidden rather than shown as an error.
   */
  private async optional<T>(path: string, parse: (body: unknown) => T): Promise<T | null> {
    try {
      return parse(await this.request('GET', path));
    } catch (e) {
      if (e instanceof HermesError && e.status === 404) return null;
      throw e;
    }
  }

  readonly server: ServerSource = {
    getSystemStats: () => this.optional('/api/system/stats', parseSystemStats),
    getUsage: (days) =>
      this.optional(`/api/analytics/usage?days=${Math.min(365, Math.max(1, Math.round(days)))}`, parseUsage),
    getCronJobs: () => this.optional('/api/cron/jobs', parseCronJobs),
    getStatus: () => this.optional('/api/status', parseStatus),
  };

  async testConnection(): Promise<ConnectionReport> {
    try {
      await this.request('GET', '/api/health');
      await this.request('GET', '/api/sessions?limit=1');
      const socket = await this.connection();
      void socket;
    } catch (e) {
      return { ok: false, features: {}, missing: [], message: (e as Error).message };
    }
    return { ok: true, features: { dashboard: true }, missing: [], message: 'Connected to the dashboard.' };
  }

  async listSessions(): Promise<SessionSummary[]> {
    const body = obj(await this.request('GET', '/api/sessions?order=recent&limit=100&exclude_sources=cron'));
    const rows = Array.isArray(body.sessions) ? body.sessions : [];
    return rows.map(toSessionSummary).filter((s): s is SessionSummary => s !== null);
  }

  /** Full-text search across stored sessions (titles, ids, message text). */
  async searchSessions(query: string): Promise<SessionSummary[]> {
    const q = query.trim();
    if (q === '') return [];
    const body = obj(await this.request('GET', `/api/sessions/search?q=${encodeURIComponent(q)}&limit=30`));
    const rows = Array.isArray(body.results) ? body.results : [];
    return rows
      .map((r) => {
        const o = obj(r);
        return toSessionSummary({ ...o, id: o.id ?? o.session_id, preview: o.preview ?? o.snippet });
      })
      .filter((s): s is SessionSummary => s !== null);
  }

  async createSession(title?: string): Promise<SessionSummary> {
    const socket = await this.connection();
    const result = obj(await socket.call('session.create', title ? { title } : {}));
    const id = str(result.stored_session_id) ?? str(result.session_id);
    if (!id) throw new HermesError('The dashboard created a session but did not return its id.');
    return { id, title: title ?? null, preview: null, lastActive: Date.now() / 1000, messageCount: 0 };
  }

  async renameSession(id: string, title: string): Promise<void> {
    await this.request('PATCH', `/api/sessions/${encodeURIComponent(id)}`, { title });
  }

  async deleteSession(id: string): Promise<void> {
    await this.request('DELETE', `/api/sessions/${encodeURIComponent(id)}`);
  }

  async getMessages(sessionId: string): Promise<HistoryMessage[]> {
    const body = obj(await this.request('GET', `/api/sessions/${encodeURIComponent(sessionId)}/messages?inline_images=false`));
    const rows = Array.isArray(body.messages) ? body.messages : [];
    return rows
      .map((r, i) => {
        const o = obj(r);
        // Projected rows carry `text`; stored rows carry `content`.
        return toHistoryMessage({ ...o, content: o.content ?? o.text, tool_name: o.tool_name ?? o.name }, i);
      })
      .filter((m): m is HistoryMessage => m !== null);
  }

  // ── WebSocket ──────────────────────────────────────────────────────────────

  /** The shared socket, opened (or reopened) on demand. */
  private connection(): Promise<RpcSocket> {
    if (this.socket && !this.socket.closed) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    this.connecting = this.socketUrl().then(
      (url) => {
        const socket = new RpcSocket(this.options.openSocket(url), this.options.timers);
        return socket.ready.then(
          () => {
            this.socket = socket;
            this.connecting = null;
            return socket;
          },
          (e: Error) => {
            this.connecting = null;
            socket.close();
            throw e;
          },
        );
      },
      (e: Error) => {
        this.connecting = null;
        throw e;
      },
    );
    return this.connecting;
  }

  /** Close the socket. Called when the person switches gateways or signs out. */
  dispose(): void {
    this.socket?.close();
    this.socket = null;
  }

  async stopRun(runId: string): Promise<void> {
    const socket = await this.connection();
    await socket.call('session.interrupt', { session_id: runId });
  }

  async resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void> {
    if (!approval.requestId) throw new HermesError('This approval has no request id to answer.');
    const socket = await this.connection();
    const sessionId = this.eventApprovals.get(approval.requestId);
    if (sessionId !== undefined) {
      await socket.call('approval.respond', { session_id: sessionId, choice, request_id: approval.requestId });
      this.eventApprovals.delete(approval.requestId);
      return;
    }
    socket.respond(approval.requestId, { choice });
  }

  sendMessage(sessionId: string, text: string, onEvent: (event: ChatEvent) => void): StreamHandle {
    let stopped = false;
    const waker = new Waker();
    let detach: (() => void) | null = null;
    const done = this.runTurn(sessionId, text, onEvent, waker, () => stopped, (d) => (detach = d));
    return {
      done,
      abort: () => {
        stopped = true;
        detach?.();
        waker.wake();
      },
      wake: () => waker.wake(),
    };
  }

  private delay(failures: number): number {
    return this.retryDelays[Math.min(failures, this.retryDelays.length) - 1] ?? 0;
  }

  private async runTurn(
    storedId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    waker: Waker,
    isStopped: () => boolean,
    setDetach: (d: () => void) => void,
  ): Promise<void> {
    const surfaced = new Set<string>();
    let lastSeq = 0;
    let stale = false;
    let finished = false;
    let runtimeId = '';

    try {
      let socket = await this.connection();
      const resumed = obj(await socket.call('session.resume', { session_id: storedId, omit_messages: true, inline_images: false }));
      runtimeId = str(resumed.session_id) ?? storedId;
      onEvent({ type: 'run.started', runId: runtimeId, sessionId: storedId });

      // Settled by message.complete, or by the socket closing.
      const watch = (s: RpcSocket) =>
        new Promise<'complete' | 'closed'>((resolve) => {
          const offEvent = s.onEvent((e) => {
            if (e.sessionId !== runtimeId) return;
            if (e.seq !== null) {
              if (e.seq <= lastSeq) return; // already applied (replay overlap)
              lastSeq = e.seq;
            }
            if (this.applyEvent(e, onEvent)) {
              finished = true;
              cleanup();
              resolve('complete');
            }
          });
          const offRequest = s.onRequest((r) => {
            if (r.method !== 'approval' || str(r.params.session_id) !== runtimeId) return false;
            if (!surfaced.has(r.id)) {
              surfaced.add(r.id);
              onEvent({ type: 'approval.request', approval: approvalOf(r) });
            }
            return true;
          });
          const offClose = s.onClose(() => {
            cleanup();
            resolve('closed');
          });
          const cleanup = () => {
            offEvent();
            offRequest();
            offClose();
          };
          setDetach(() => {
            cleanup();
            resolve('closed');
          });
        });

      const firstWatch = watch(socket);
      await socket.call('prompt.submit', { session_id: runtimeId, text });
      let outcome = await firstWatch;

      let failures = 0;
      let reconnecting = false;
      while (outcome === 'closed' && !finished && !isStopped()) {
        if (!reconnecting) {
          reconnecting = true;
          onEvent({ type: 'connection', state: 'reconnecting' });
        }
        failures += 1;
        if (failures > MAX_RECONNECT_FAILURES) {
          onEvent({ type: 'error', message: 'Lost the connection to the dashboard. The agent may still be working; pull to refresh later.' });
          stale = true;
          break;
        }
        await waker.sleep(this.delay(failures));
        if (isStopped()) break;
        try {
          socket = await this.connection();
        } catch (e) {
          if (e instanceof RpcRefused || e instanceof SignInExpired) throw e;
          continue;
        }
        failures = 0;
        reconnecting = false;
        onEvent({ type: 'connection', state: 'live' });
        const next = watch(socket);
        const caughtUp = await this.catchUp(socket, runtimeId, storedId, lastSeq, onEvent, surfaced);
        if (caughtUp.runtimeId !== runtimeId) {
          // Re-attached under a new runtime id: events before it are lost, so the transcript is the record.
          runtimeId = caughtUp.runtimeId;
          lastSeq = 0;
          stale = true;
        }
        if (caughtUp.lastSeq > lastSeq) lastSeq = caughtUp.lastSeq;
        if (caughtUp.stale) stale = true;
        if (caughtUp.finished) {
          finished = true;
          break;
        }
        outcome = await next;
      }
    } catch (e) {
      if (!isStopped()) onEvent({ type: 'error', message: (e as Error).message });
    }
    if (stale) onEvent({ type: 'history.reload' });
    onEvent({ type: 'done' });
  }

  /** Apply one event; true when it ended the turn. */
  private applyEvent(e: RpcEvent, onEvent: (event: ChatEvent) => void): boolean {
    if (e.type === 'message.complete') {
      const p = e.payload;
      const content = typeof p.text === 'string' ? p.text : '';
      if (content && p.response_reused !== true) onEvent({ type: 'assistant.completed', runId: e.sessionId, content });
      const status = terminalOf(p.status);
      const error = str(p.error) ?? str(p.failure_reason);
      onEvent({ type: 'run.terminal', runId: e.sessionId, status, ...(error ? { error } : {}) });
      return true;
    }
    if (e.type === 'approval.request') {
      // Hermes 0.21 sends the approval as an event; newer builds send an `approval` server request.
      const requestId = str(e.payload.request_id);
      if (requestId && !this.eventApprovals.has(requestId)) {
        this.eventApprovals.set(requestId, e.sessionId);
        onEvent({ type: 'approval.request', approval: { ...approvalOf({ id: requestId, method: 'approval', params: e.payload }), runId: e.sessionId } });
      }
      return false;
    }
    const mapped = toTurnEvent(e);
    if (mapped) onEvent(mapped);
    return false;
  }

  /** After a reconnect: replay missed events, or re-attach when the server no longer has them. */
  private async catchUp(
    socket: RpcSocket,
    runtimeId: string,
    storedId: string,
    lastSeq: number,
    onEvent: (event: ChatEvent) => void,
    surfaced: Set<string>,
  ): Promise<{ runtimeId: string; lastSeq: number; stale: boolean; finished: boolean }> {
    let seq = lastSeq;
    const reopen = (requests: unknown) => {
      for (const r of Array.isArray(requests) ? requests : []) {
        const o = obj(r);
        const id = str(o.id);
        if (!id || o.method !== 'approval' || surfaced.has(id)) continue;
        surfaced.add(id);
        onEvent({ type: 'approval.request', approval: approvalOf({ id, method: 'approval', params: obj(o.params) }) });
      }
    };
    try {
      const since = obj(await socket.call('session.events.since', { session_id: runtimeId, last_seen: lastSeq }));
      if (since.truncated !== true) {
        for (const raw of Array.isArray(since.events) ? since.events : []) {
          const p = obj(raw);
          const s = typeof p.seq === 'number' ? p.seq : null;
          if (s !== null && s <= seq) continue;
          if (s !== null) seq = s;
          const event: RpcEvent = { type: str(p.type) ?? '', sessionId: runtimeId, seq: s, payload: obj(p.payload) };
          if (this.applyEvent(event, onEvent)) return { runtimeId, lastSeq: seq, stale: false, finished: true };
        }
        reopen(since.open_requests);
        return { runtimeId, lastSeq: seq, stale: false, finished: false };
      }
    } catch {
      // Unknown runtime id after a server restart: fall through to re-attach.
    }
    const resumed = obj(await socket.call('session.resume', { session_id: storedId, omit_messages: true, inline_images: false }));
    const nextId = str(resumed.session_id) ?? storedId;
    reopen(resumed.open_requests);
    const running = resumed.running === true || obj(resumed.inflight).streaming === true;
    if (!running) {
      onEvent({ type: 'run.terminal', runId: nextId, status: 'completed' });
      return { runtimeId: nextId, lastSeq: 0, stale: true, finished: true };
    }
    return { runtimeId: nextId, lastSeq: 0, stale: true, finished: false };
  }
}
