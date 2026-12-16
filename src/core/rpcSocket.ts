/**
 * JSON-RPC 2.0 over one WebSocket, as the Hermes dashboard speaks it on `/api/ws` (D11).
 *
 * The server sends an `event` notification `gateway.ready` first. Events are
 * notifications (`method: "event"`), and questions for the person (approvals)
 * are requests from the server with a string id, answered by `respond`.
 * The socket is injected, so tests drive a fake and the app passes React
 * Native's WebSocket.
 */

export interface SocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type OpenSocket = (url: string) => SocketLike;

export interface RpcEvent {
  type: string;
  sessionId: string;
  seq: number | null;
  payload: Record<string, unknown>;
  /** Hermes 1.0 gateway sessions: the run this event belongs to. */
  generation?: number;
}

export interface ServerRequest {
  id: string;
  method: string;
  params: Record<string, unknown>;
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    /** The error's `data` object when the server sent one (Hermes puts a refusal's `reason` and fresh fences there). */
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

/** The dashboard refused the credential (close code 4401) or the request (4403). */
export class RpcRefused extends Error {
  constructor(readonly code: number) {
    super(
      code === 4401
        ? 'The dashboard refused the session token. Check HERMES_DASHBOARD_SESSION_TOKEN on the gateway.'
        : 'The dashboard refused this connection.',
    );
    this.name = 'RpcRefused';
  }
}

/**
 * Hermes 1.0 `dashboard.sessions: gateway` relays this socket to the Hermes
 * gateway. 4513: the dashboard could not reach the gateway, so nothing ran.
 * 4514: the gateway connection dropped mid-way (hermes_cli/web_server_session_relay.py).
 */
export const CLOSE_GATEWAY_UNAVAILABLE = 4513;
export const CLOSE_GATEWAY_LOST = 4514;

/** The dashboard is up but its Hermes gateway is not (close code 4513). Worth retrying: the gateway may be starting. */
export class GatewayUnavailable extends Error {
  constructor() {
    super(
      'Your dashboard answered, but it could not reach the Hermes gateway process that runs chats (close code 4513). Start it on your gateway with "hermes gateway", or set dashboard.sessions to legacy in its config. Pocketgate keeps retrying.',
    );
    this.name = 'GatewayUnavailable';
  }
}

/**
 * Requests only the desktop app can serve (its terminal, preview pane and window).
 * Refused at once so the agent does not wait on a phone that cannot answer.
 */
const DESKTOP_ONLY: ReadonlySet<string> = new Set(['terminal.read', 'preview.read', 'window.read', 'preview.act', 'tour']);

type Pending = { resolve(value: unknown): void; reject(error: Error): void };

const READY_TIMEOUT_MS = 15000;
const CALL_TIMEOUT_MS = 30000;

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export class RpcSocket {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly eventListeners = new Set<(e: RpcEvent) => void>();
  private readonly requestListeners = new Set<(r: ServerRequest) => boolean>();
  private readonly closeListeners = new Set<(error: Error) => void>();
  private closedWith: Error | null = null;
  /** Settles once the server has said `gateway.ready` and the client has declared what it answers. */
  readonly ready: Promise<void>;

  constructor(
    private readonly socket: SocketLike,
    private readonly timers: { readyMs: number; callMs: number } = { readyMs: READY_TIMEOUT_MS, callMs: CALL_TIMEOUT_MS },
    /** Adds what every frame for a chat must carry (its profile, D150) before it is sent. */
    private readonly scope?: (params: Record<string, unknown>) => Record<string, unknown>,
  ) {
    let markReady!: () => void;
    let failReady!: (e: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failReady = reject;
    });
    this.ready.catch(() => undefined);
    const readyTimer = setTimeout(() => this.fail(new Error('The dashboard did not answer in time.')), timers.readyMs);

    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      for (const line of event.data.split('\n')) {
        if (line.trim() === '') continue;
        let frame: Record<string, unknown>;
        try {
          frame = asRecord(JSON.parse(line));
        } catch {
          continue;
        }
        this.handle(frame, () => {
          clearTimeout(readyTimer);
          // Without this declaration the gateway refuses every approval for this client.
          this.call('client.capabilities', { server_requests: true }).then(
            () => markReady(),
            () => markReady(), // An older dashboard without the method still works.
          );
        });
      }
    };
    socket.onclose = (event) => {
      clearTimeout(readyTimer);
      const code = event.code ?? 1006;
      this.fail(
        code === 4401 || code === 4403
          ? new RpcRefused(code)
          : code === CLOSE_GATEWAY_UNAVAILABLE
            ? new GatewayUnavailable()
            : code === CLOSE_GATEWAY_LOST
              ? new Error('The dashboard lost its connection to the Hermes gateway (close code 4514). Reconnecting.')
              : new Error('The connection to the dashboard closed.'),
      );
    };
    socket.onerror = () => undefined; // onclose follows with the code.
    this.closeListeners.add((e) => failReady(e));
  }

  /** Calls sent and not yet answered: a socket with one out is not idle (D122, `DashboardClient.rest`). */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  get closed(): boolean {
    return this.closedWith !== null;
  }

  private handle(frame: Record<string, unknown>, onReady: () => void): void {
    if (frame.method === 'event') {
      const p = asRecord(frame.params);
      const type = typeof p.type === 'string' ? p.type : '';
      if (type === 'gateway.ready') return onReady();
      const event: RpcEvent = {
        type,
        sessionId: typeof p.session_id === 'string' ? p.session_id : '',
        seq: typeof p.seq === 'number' ? p.seq : null,
        payload: asRecord(p.payload),
      };
      if (typeof p.execution_generation === 'number') event.generation = p.execution_generation;
      for (const l of this.eventListeners) l(event);
      return;
    }
    if (typeof frame.id === 'string' && typeof frame.method === 'string') {
      const request: ServerRequest = { id: frame.id, method: frame.method, params: asRecord(frame.params) };
      let claimed = false;
      for (const l of this.requestListeners) claimed = l(request) || claimed;
      // An unclaimed prompt stays open on the server for whoever attaches next (open_requests):
      // the chat may be open on another client, or about to be opened here.
      if (!claimed && DESKTOP_ONLY.has(request.method)) this.respondError(request.id, -32601, 'Not handled by Pocketgate');
      return;
    }
    if (typeof frame.id === 'number') {
      const entry = this.pending.get(frame.id);
      if (!entry) return;
      this.pending.delete(frame.id);
      if (frame.error !== undefined) {
        const e = asRecord(frame.error);
        const data = e.data !== null && typeof e.data === 'object' && !Array.isArray(e.data) ? (e.data as Record<string, unknown>) : undefined;
        entry.reject(
          new RpcError(typeof e.message === 'string' ? e.message : 'The dashboard refused the request.', typeof e.code === 'number' ? e.code : undefined, data),
        );
      } else {
        entry.resolve(frame.result);
      }
    }
  }

  call(method: string, params: Record<string, unknown>, timeoutMs: number = this.timers.callMs): Promise<unknown> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    if (this.scope) params = this.scope(params);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`The dashboard did not answer ${method} in time.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      try {
        this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e as Error);
      }
    });
  }

  respond(id: string, result: Record<string, unknown>): void {
    if (this.closedWith) throw this.closedWith;
    this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, result }));
  }

  /** Decline a server request, so the agent moves on instead of waiting. */
  respondError(id: string, code: number, message: string): void {
    try {
      this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
    } catch {
      // Closing anyway.
    }
  }

  onEvent(listener: (e: RpcEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  /** `listener` returns true when it took the request. */
  onRequest(listener: (r: ServerRequest) => boolean): () => void {
    this.requestListeners.add(listener);
    return () => this.requestListeners.delete(listener);
  }

  onClose(listener: (error: Error) => void): () => void {
    if (this.closedWith) {
      listener(this.closedWith);
      return () => undefined;
    }
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(): void {
    this.fail(new Error('Closed.'));
    try {
      this.socket.close(1000);
    } catch {
      // Already closed.
    }
  }

  private fail(error: Error): void {
    if (this.closedWith) return;
    this.closedWith = error;
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
    for (const l of this.closeListeners) l(error);
    this.closeListeners.clear();
  }
}
