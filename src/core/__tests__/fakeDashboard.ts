/** A scripted dashboard for client tests: a fake socket server and REST fetch. */

import type { ChatEvent } from '../events';
import { DashboardClient } from '../dashboardClient';
import type { FetchLike } from '../hermesClient';
import type { SocketLike } from '../rpcSocket';

/** A handler's result that sends no answer: the call reached the server and its reply was lost. */
export const NO_ANSWER = Symbol('no answer');

type Handler = (params: Record<string, unknown>, sock: FakeSocket) => unknown;

export class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code?: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: Record<string, unknown>[] = [];
  open = true;
  constructor(
    readonly url: string,
    private readonly server: FakeServer,
  ) {
    queueMicrotask(() => {
      if (server.refuseWith) return this.serverClose(server.refuseWith);
      this.push({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: {} } });
    });
  }
  send(data: string) {
    if (!this.open) throw new Error('closed');
    const frame = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(frame);
    if (typeof frame.method === 'string' && typeof frame.id === 'number') {
      const handler = this.server.handlers[frame.method];
      const id = frame.id;
      queueMicrotask(() => {
        if (!this.open) return;
        if (!handler) return this.push({ jsonrpc: '2.0', id, error: { code: -32601, message: 'unknown' } });
        // Gateway-mode params models forbid unknown keys (Hermes answers 4001 before any handler).
        const allowed = this.server.strictKeys[frame.method as string];
        const extra = allowed && Object.keys((frame.params ?? {}) as object).filter((k) => !allowed.has(k));
        if (extra && extra.length) return this.push({ jsonrpc: '2.0', id, error: { code: 4001, message: `unknown keys: ${extra.join(', ')}` } });
        try {
          const result = handler((frame.params ?? {}) as Record<string, unknown>, this);
          // The call reached the server, whose answer never comes back (a lost reply).
          if (result === NO_ANSWER) return;
          this.push({ jsonrpc: '2.0', id, result });
        } catch (e) {
          const data = (e as { data?: Record<string, unknown> }).data;
          this.push({ jsonrpc: '2.0', id, error: { code: (e as { code?: number }).code ?? -32000, message: (e as Error).message, ...(data ? { data } : {}) } });
        }
      });
    }
  }
  close() {
    this.open = false;
  }
  push(frame: unknown) {
    if (this.open) this.onmessage?.({ data: JSON.stringify(frame) });
  }
  event(type: string, sessionId: string, seq: number, payload: Record<string, unknown> = {}) {
    queueMicrotask(() =>
      this.push({ jsonrpc: '2.0', method: 'event', params: { type, session_id: sessionId, seq, payload } }),
    );
  }
  serverClose(code = 1006) {
    this.open = false;
    this.onclose?.({ code });
  }
}

export class FakeServer {
  sockets: FakeSocket[] = [];
  handlers: Record<string, Handler> = {
    'client.capabilities': () => ({ requests: ['approval'] }),
    'session.resume': () => ({ session_id: 'rt-1', running: false }),
    'session.interrupt': () => ({ status: 'interrupted' }),
  };
  refuseWith: number | null = null;
  /** Keys each method accepts, from tui_gateway/contracts/canonical_sessions.py (extra="forbid"). */
  strictKeys: Record<string, Set<string>> = {
    'session.resume': new Set(['profile', 'session_id', 'title', 'latest', 'workspace', 'source', 'editor', 'api_key', 'defer_history', 'omit_messages', 'cols', 'display_projection']),
  };
  open = (url: string) => {
    const s = new FakeSocket(url, this);
    this.sockets.push(s);
    return s;
  };
  get last() {
    return this.sockets[this.sockets.length - 1]!;
  }
}

export const okFetch =
  (bodies: Record<string, unknown> = {}, seen: { url: string; headers: Record<string, string> }[] = []): FetchLike =>
  async (url, init) => {
    seen.push({ url, headers: init.headers });
    const path = url.replace('https://dash.example.com', '').split('?')[0]!;
    // Every chat is stored and unchanged unless the test says otherwise (Hermes 1.0's edit snapshot).
    const body = bodies[path] ?? (path.endsWith('/mutation-snapshot') ? { exists: true, runtime_revision: 0, runtime_generation: 0 } : {});
    return { ok: true, status: 200, text: async () => JSON.stringify(body), body: null };
  };

export function client(server: FakeServer, fetch: FetchLike = okFetch()) {
  return new DashboardClient({
    baseUrl: 'https://dash.example.com/',
    token: 'tok en',
    fetch,
    openSocket: server.open,
    retryDelaysMs: [0],
    timers: { readyMs: 200, callMs: 200 },
  });
}

export function collect() {
  const events: ChatEvent[] = [];
  return { events, on: (e: ChatEvent) => events.push(e) };
}

export const tick = () => new Promise((r) => setTimeout(r, 0));

