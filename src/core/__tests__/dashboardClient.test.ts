import { describe, expect, it } from 'vitest';

import type { ChatEvent } from '../events';
import { DashboardClient } from '../dashboardClient';
import type { FetchLike } from '../hermesClient';
import type { SocketLike } from '../rpcSocket';

type Handler = (params: Record<string, unknown>, sock: FakeSocket) => unknown;

class FakeSocket implements SocketLike {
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
        try {
          const result = handler((frame.params ?? {}) as Record<string, unknown>, this);
          this.push({ jsonrpc: '2.0', id, result });
        } catch (e) {
          this.push({ jsonrpc: '2.0', id, error: { code: -32000, message: (e as Error).message } });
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

class FakeServer {
  sockets: FakeSocket[] = [];
  handlers: Record<string, Handler> = {
    'client.capabilities': () => ({ requests: ['approval'] }),
    'session.resume': () => ({ session_id: 'rt-1', running: false }),
    'session.interrupt': () => ({ status: 'interrupted' }),
  };
  refuseWith: number | null = null;
  open = (url: string) => {
    const s = new FakeSocket(url, this);
    this.sockets.push(s);
    return s;
  };
  get last() {
    return this.sockets[this.sockets.length - 1]!;
  }
}

const okFetch =
  (bodies: Record<string, unknown> = {}, seen: { url: string; headers: Record<string, string> }[] = []): FetchLike =>
  async (url, init) => {
    seen.push({ url, headers: init.headers });
    const path = url.replace('https://dash.example.com', '').split('?')[0]!;
    const body = bodies[path] ?? {};
    return { ok: true, status: 200, text: async () => JSON.stringify(body), body: null };
  };

function client(server: FakeServer, fetch: FetchLike = okFetch()) {
  return new DashboardClient({
    baseUrl: 'https://dash.example.com/',
    token: 'tok en',
    fetch,
    openSocket: server.open,
    retryDelaysMs: [0],
    timers: { readyMs: 200, callMs: 200 },
  });
}

function collect() {
  const events: ChatEvent[] = [];
  return { events, on: (e: ChatEvent) => events.push(e) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('dashboard client (D11)', () => {
  it('opens wss to the configured host with the token, and declares that it answers approvals', async () => {
    const server = new FakeServer();
    const report = await client(server).testConnection();
    expect(report.ok).toBe(true);
    expect(server.last.url).toBe('wss://dash.example.com/api/ws?token=tok%20en');
    expect(server.last.sent[0]).toMatchObject({ method: 'client.capabilities', params: { server_requests: true } });
  });

  it('sends the token only as a bearer header to the configured host on REST', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const server = new FakeServer();
    const c = client(
      server,
      okFetch({ '/api/sessions': { sessions: [{ id: 's1', title: 'Hi', preview: 'p', last_active: 5, message_count: 2 }] } }, seen),
    );
    const sessions = await c.listSessions();
    expect(sessions).toEqual([{ id: 's1', title: 'Hi', preview: 'p', lastActive: 5, messageCount: 2 }]);
    expect(seen.every((s) => s.url.startsWith('https://dash.example.com/'))).toBe(true);
    expect(seen[0]!.headers.Authorization).toBe('Bearer tok en');
  });

  it('refuses a plain-http address', () => {
    expect(
      () => new DashboardClient({ baseUrl: 'http://x', token: 't', fetch: okFetch(), openSocket: new FakeServer().open }),
    ).toThrow(/https/);
  });

  it('streams one turn: resume, submit, deltas, tools, complete', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (params, sock) => {
      expect(params).toEqual({ session_id: 'rt-1', text: 'hello' });
      sock.event('message.delta', 'other', 1, { text: 'not mine' });
      sock.event('message.delta', 'rt-1', 1, { text: 'Hi ' });
      sock.event('tool.start', 'rt-1', 2, { tool_id: 't', name: 'terminal', preview: 'ls' });
      sock.event('tool.complete', 'rt-1', 3, { tool_id: 't', name: 'terminal', summary: '3 files' });
      sock.event('message.delta', 'rt-1', 4, { text: 'there' });
      sock.event('message.complete', 'rt-1', 5, { text: 'Hi there', status: 'complete' });
      return { status: 'accepted' };
    };
    const { events, on } = collect();
    await client(server).sendMessage('stored-1', 'hello', on).done;
    expect(events).toEqual([
      { type: 'run.started', runId: 'rt-1', sessionId: 'stored-1' },
      { type: 'assistant.delta', runId: 'rt-1', delta: 'Hi ' },
      { type: 'tool.started', runId: 'rt-1', tool: 'terminal', preview: 'ls' },
      { type: 'tool.completed', runId: 'rt-1', tool: 'terminal', preview: '3 files', failed: false },
      { type: 'assistant.delta', runId: 'rt-1', delta: 'there' },
      { type: 'assistant.completed', runId: 'rt-1', content: 'Hi there' },
      { type: 'run.terminal', runId: 'rt-1', status: 'completed' },
      { type: 'done' },
    ]);
  });

  it('maps an error turn to a failed terminal with its message', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, { text: '', status: 'error', error: 'Provider down' });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(events).toContainEqual({ type: 'run.terminal', runId: 'rt-1', status: 'failed', error: 'Provider down' });
  });

  it('surfaces an approval once and answers it with a JSON-RPC response', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      const approval = {
        jsonrpc: '2.0',
        id: 'srq-7',
        method: 'approval',
        params: { session_id: 'rt-1', request_id: 'r', command: 'rm -rf build', description: 'Delete', choices: ['once', 'session', 'deny'] },
      };
      queueMicrotask(() => {
        sock.push(approval);
        sock.push(approval);
      });
      return {};
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'x', on);
    await tick();
    await tick();
    const requests = events.filter((e) => e.type === 'approval.request');
    expect(requests).toHaveLength(1);
    const approval = (requests[0] as Extract<ChatEvent, { type: 'approval.request' }>).approval;
    expect(approval).toEqual({ runId: 'rt-1', requestId: 'srq-7', command: 'rm -rf build', description: 'Delete', choices: ['once', 'session', 'deny'] });
    await c.resolveApproval(approval, 'once');
    expect(server.last.sent).toContainEqual({ jsonrpc: '2.0', id: 'srq-7', result: { choice: 'once' } });
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('surfaces an approval sent as an event (Hermes 0.21) and answers it with approval.respond', async () => {
    const server = new FakeServer();
    const responded: Record<string, unknown>[] = [];
    server.handlers['approval.respond'] = (p) => {
      responded.push(p);
      return { resolved: 1 };
    };
    server.handlers['prompt.submit'] = (_p, sock) => {
      const payload = { request_id: 'ap-1', command: 'rm -rf build', description: 'Delete', choices: ['once', 'deny'] };
      sock.event('tool.start', 'rt-1', 1, { name: 'terminal' });
      sock.event('approval.request', 'rt-1', 2, payload);
      sock.event('approval.request', 'rt-1', 3, payload);
      return {};
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'x', on);
    await tick();
    await tick();
    await tick();
    const requests = events.filter((e) => e.type === 'approval.request');
    expect(requests).toHaveLength(1);
    const approval = (requests[0] as Extract<ChatEvent, { type: 'approval.request' }>).approval;
    expect(approval).toEqual({ runId: 'rt-1', requestId: 'ap-1', command: 'rm -rf build', description: 'Delete', choices: ['once', 'deny'] });
    await c.resolveApproval(approval, 'deny');
    expect(responded).toEqual([{ session_id: 'rt-1', choice: 'deny', request_id: 'ap-1' }]);
    expect(server.last.sent.some((f) => f.id === 'ap-1' && 'result' in f)).toBe(false);
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('refuses questions it cannot answer, but leaves an unwatched approval open', async () => {
    const server = new FakeServer();
    const c = client(server);
    await c.testConnection();
    server.last.push({ jsonrpc: '2.0', id: 'srq-1', method: 'sudo', params: { session_id: 'x' } });
    server.last.push({ jsonrpc: '2.0', id: 'srq-2', method: 'approval', params: { session_id: 'x' } });
    expect(server.last.sent).toContainEqual(expect.objectContaining({ id: 'srq-1', error: expect.anything() }));
    expect(server.last.sent.some((f) => f.id === 'srq-2')).toBe(false);
  });

  it('reconnects after a drop and replays only the events it missed', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.delta', 'rt-1', 1, { text: 'A' });
      queueMicrotask(() => queueMicrotask(() => sock.serverClose()));
      return {};
    };
    server.handlers['session.events.since'] = (params) => {
      expect(params).toEqual({ session_id: 'rt-1', last_seen: 1 });
      return {
        truncated: false,
        events: [
          { type: 'message.delta', session_id: 'rt-1', seq: 1, payload: { text: 'A' } },
          { type: 'message.delta', session_id: 'rt-1', seq: 2, payload: { text: 'B' } },
          { type: 'message.complete', session_id: 'rt-1', seq: 3, payload: { text: 'AB', status: 'complete' } },
        ],
        open_requests: [],
      };
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(server.sockets).toHaveLength(2);
    expect(events.filter((e) => e.type === 'connection')).toEqual([
      { type: 'connection', state: 'reconnecting' },
      { type: 'connection', state: 'live' },
    ]);
    expect(events.filter((e) => e.type === 'assistant.delta').map((e) => (e as { delta: string }).delta)).toEqual(['A', 'B']);
    expect(events).toContainEqual({ type: 'run.terminal', runId: 'rt-1', status: 'completed' });
    expect(events.some((e) => e.type === 'history.reload')).toBe(false);
  });

  it('re-attaches and reloads the transcript when the missed events are gone', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => {
      resumes += 1;
      return resumes === 1
        ? { session_id: 'rt-1' }
        : {
            session_id: 'rt-2',
            running: false,
            open_requests: [{ id: 'srq-9', method: 'approval', params: { session_id: 'rt-2', command: 'x' } }],
          };
    };
    server.handlers['prompt.submit'] = (_p, sock) => {
      queueMicrotask(() => sock.serverClose());
      return {};
    };
    server.handlers['session.events.since'] = () => ({ truncated: true, events: [], open_requests: [] });
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(events).toContainEqual(expect.objectContaining({ type: 'approval.request', approval: expect.objectContaining({ requestId: 'srq-9' }) }));
    expect(events.slice(-2)).toEqual([{ type: 'history.reload' }, { type: 'done' }]);
  });

  it('applies a re-sent live frame once', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.delta', 'rt-1', 1, { text: 'A' });
      sock.event('message.delta', 'rt-1', 1, { text: 'A' });
      sock.event('message.complete', 'rt-1', 2, { text: 'A', status: 'complete' });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(events.filter((e) => e.type === 'assistant.delta')).toHaveLength(1);
  });

  it('stops reconnecting when the token is refused mid-turn', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      queueMicrotask(() => {
        server.refuseWith = 4401;
        sock.serverClose();
      });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(server.sockets).toHaveLength(2);
    expect(events).toContainEqual({ type: 'error', message: expect.stringMatching(/session token/) });
  });

  it('reports a refused token without retrying', async () => {
    const server = new FakeServer();
    server.refuseWith = 4401;
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(events[0]).toMatchObject({ type: 'error', message: expect.stringMatching(/session token/) });
    expect(server.sockets).toHaveLength(1);
  });

  it('stops the turn with session.interrupt on the runtime id', async () => {
    const server = new FakeServer();
    const c = client(server);
    await c.stopRun('rt-1');
    expect(server.last.sent).toContainEqual(expect.objectContaining({ method: 'session.interrupt', params: { session_id: 'rt-1' } }));
  });
});
