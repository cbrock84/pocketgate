import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import type { ChatEvent } from '../events';
import { client, collect, FakeServer, okFetch, tick } from './fakeDashboard';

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

  it('lists each chat’s folder, step count and source when the rows carry them, and drops an unusable folder (D117, D118)', async () => {
    const server = new FakeServer();
    const rows = [
      { id: 's1', title: 'A', last_active: 5, message_count: 2, tool_call_count: 7, cwd: '/home/chris/app', source: 'telegram', system_prompt: 'never read' },
      { id: 's2', title: 'B', last_active: 4, message_count: 1, tool_call_count: 0, cwd: '/', source: 'cli' },
    ];
    const c = client(server, okFetch({ '/api/sessions': { sessions: rows } }));
    expect(await c.listSessions()).toEqual([
      { id: 's1', title: 'A', preview: null, lastActive: 5, messageCount: 2, toolCalls: 7, folder: '/home/chris/app', source: 'telegram' },
      { id: 's2', title: 'B', preview: null, lastActive: 4, messageCount: 1, toolCalls: 0, source: 'cli' },
    ]);
  });

  it('leaves scheduled jobs’ runs out of the chat listing with exclude_sources=cron (D145)', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const server = new FakeServer();
    const c = client(server, okFetch({ '/api/sessions': { sessions: [] } }, seen));
    await c.listSessions();
    const url = new URL(seen.find((s) => s.url.includes('/api/sessions'))!.url);
    expect(url.searchParams.get('exclude_sources')).toBe('cron');
    expect(url.searchParams.get('source')).toBeNull();
  });

  it('carries the gateway’s refusal code from error_surface, and never shows the refusal as the agent’s reply (D145)', async () => {
    // Hermes's own shape (gateway/session_cron.py, session_settlement_recovery.completion_payload): the refusal
    // sentence is the turn's text, the descriptor is error_surface, and there is no `error` key.
    const refusal = '⚠️ This chat belongs to a scheduled job and only runs that job, so your message was not run. Start a new chat to send it.';
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, {
        text: refusal,
        content: refusal,
        admission_id: 'adm-1',
        outcome: 'failed',
        status: 'error',
        error_surface: { layer: 'gateway', code: 'cron_session_read_only', retryable: false },
      });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'x', on).done;
    expect(events).toContainEqual({ type: 'run.terminal', runId: 'rt-1', status: 'failed', code: 'cron_session_read_only' });
    expect(events.some((e) => e.type === 'assistant.completed')).toBe(false);
  });

  it('asks for scheduled jobs’ runs as the desktop app does, with source=cron (D145)', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const server = new FakeServer();
    const rows = [{ id: 'r1', title: 'Backup · Dec 16 02:00', started_at: 7, message_count: 2, source: 'cron', cwd: '/srv/backup' }];
    const c = client(server, okFetch({ '/api/sessions': { sessions: rows } }, seen));
    expect(await c.listJobResults()).toEqual([{ id: 'r1', title: 'Backup · Dec 16 02:00', preview: null, lastActive: 7, messageCount: 2, folder: '/srv/backup', source: 'cron' }]);
    expect(seen[0]!.url).toContain('/api/sessions?');
    expect(new URL(seen[0]!.url).searchParams.get('source')).toBe('cron');
  });

  it('reads a chat it just created as empty: the server has no row for it until the first message', async () => {
    const server = new FakeServer();
    server.handlers['session.create'] = () => ({ session_id: 'rt-9', stored_session_id: 'new-1' });
    const notFound: Parameters<typeof client>[1] = async () => ({
      ok: false,
      status: 404,
      text: async () => JSON.stringify({ detail: 'Session not found' }),
      body: null,
    });
    const c = client(server, notFound);
    const created = await c.createSession();
    expect(await c.getMessages(created.id)).toEqual([]);
    // A chat this client did not create still reports the server's answer.
    await expect(c.getMessages('gone')).rejects.toThrow(/Session not found/);
  });

  it('closes a socket that finishes opening after dispose, and opens none afterwards (D102)', async () => {
    const server = new FakeServer();
    server.handlers['config.get'] = () => ({ value: 'manual' });
    const c = client(server);
    // A call starts the socket; the gateway is switched away before it is ready.
    const inFlight = c.getApprovalPolicy();
    // Step microtasks only until the socket exists, so it is still waiting for gateway.ready.
    for (let i = 0; i < 20 && server.sockets.length === 0; i++) await Promise.resolve();
    expect(server.sockets).toHaveLength(1);
    c.dispose();
    await expect(inFlight).rejects.toThrow(/closed/);
    expect(server.last.open).toBe(false);
    // A later call on the old client never reopens it.
    await expect(c.getApprovalPolicy()).rejects.toThrow(/closed/);
    expect(server.sockets).toHaveLength(1);
  });

  it('opens no socket when disposed before the socket address is known', async () => {
    const server = new FakeServer();
    const c = client(server);
    const inFlight = c.getApprovalPolicy();
    c.dispose();
    await expect(inFlight).rejects.toThrow(/closed/);
    expect(server.sockets).toHaveLength(0);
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
      { type: 'tool.started', runId: 'rt-1', tool: 'terminal', preview: 'ls', toolId: 't' },
      { type: 'tool.completed', runId: 'rt-1', tool: 'terminal', preview: '3 files', failed: false, toolId: 't' },
      { type: 'assistant.delta', runId: 'rt-1', delta: 'there' },
      { type: 'assistant.completed', runId: 'rt-1', content: 'Hi there' },
      { type: 'run.terminal', runId: 'rt-1', status: 'completed' },
      // D147: the submit's own answer; this fake server sends the turn's events before it.
      { type: 'prompt.accepted' },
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

  it('refuses desktop-only requests at once, and leaves an unwatched prompt open for whoever opens the chat', async () => {
    const server = new FakeServer();
    const c = client(server);
    await c.testConnection();
    server.last.push({ jsonrpc: '2.0', id: 'srq-1', method: 'terminal.read', params: { session_id: 'x' } });
    server.last.push({ jsonrpc: '2.0', id: 'srq-2', method: 'approval', params: { session_id: 'x' } });
    server.last.push({ jsonrpc: '2.0', id: 'srq-3', method: 'clarify', params: { session_id: 'x' } });
    expect(server.last.sent).toContainEqual(expect.objectContaining({ id: 'srq-1', error: expect.anything() }));
    expect(server.last.sent.some((f) => f.id === 'srq-2' || f.id === 'srq-3')).toBe(false);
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
    expect(events).toContainEqual({ type: 'error', message: expect.stringMatching(/session token/), refused: true });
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
