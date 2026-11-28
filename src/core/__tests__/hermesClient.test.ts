import { describe, expect, it } from 'vitest';
import type { ChatEvent } from '../events';
import { HermesClient, type FetchInitLike, type FetchLike, type FetchResponseLike } from '../hermesClient';

interface Call {
  url: string;
  init: FetchInitLike;
}

function jsonRes(status: number, body: unknown): FetchResponseLike {
  return { ok: status < 400, status, text: async () => JSON.stringify(body), body: null };
}

function streamRes(chunks: string[]): FetchResponseLike {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    text: async () => '',
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }),
        cancel: async () => {},
      }),
    },
  };
}

function fake(routes: (call: Call) => FetchResponseLike | Promise<FetchResponseLike>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, init };
    calls.push(call);
    return routes(call);
  };
  return { calls, client: new HermesClient({ baseUrl: 'https://h:8642/', apiKey: 'k', fetch }) };
}

describe('HermesClient', () => {
  it('refuses a plain-http base URL before any request', () => {
    const fetch: FetchLike = async () => jsonRes(200, {});
    expect(() => new HermesClient({ baseUrl: 'http://h:8642', apiKey: 'k', fetch })).toThrow(/https/);
  });

  it('sends the bearer key and lists sessions from {data: [...]}', async () => {
    const { calls, client } = fake(() =>
      jsonRes(200, { object: 'list', data: [{ id: 's1', title: 'T', preview: 'p', last_active: 5, message_count: 2 }, { nope: 1 }] }),
    );
    expect(await client.listSessions()).toEqual([{ id: 's1', title: 'T', preview: 'p', lastActive: 5, messageCount: 2 }]);
    expect(calls[0]?.url).toBe('https://h:8642/api/sessions?limit=100');
    expect(calls[0]?.init.headers.Authorization).toBe('Bearer k');
  });

  it('reads the created session from the {session: {...}} envelope', async () => {
    const { client } = fake(() => jsonRes(201, { object: 'hermes.session', session: { id: 'new' } }));
    expect((await client.createSession()).id).toBe('new');
  });

  it('explains a rejected key instead of showing a bare 401', async () => {
    const { client } = fake(() => jsonRes(401, { error: { message: 'unauthorized' } }));
    await expect(client.listSessions()).rejects.toThrow(/API_SERVER_KEY/);
  });

  it('reports missing endpoints from /v1/capabilities', async () => {
    const { client } = fake(({ url }) =>
      url.endsWith('/health')
        ? jsonRes(200, { status: 'ok' })
        : jsonRes(200, { features: { run_stop: true }, endpoints: { session_chat_stream: {} } }),
    );
    const report = await client.testConnection();
    expect(report.ok).toBe(false);
    expect(report.missing).toEqual(['run_approval']);
  });

  it('streams chat events from chunks split mid-frame, skipping keepalives', async () => {
    const wire =
      'event: run.started\ndata: {"run_id":"r1"}\n\n: keepalive\n\n' +
      'event: assistant.delta\ndata: {"delta":"Hi"}\n\n' +
      'event: run.completed\ndata: {"run_id":"r1"}\n\nevent: done\ndata: {}\n\n';
    const chunks = wire.match(/.{1,7}/gs) ?? [];
    const { calls, client } = fake(() => streamRes(chunks));
    const events: ChatEvent[] = [];
    await client.sendMessage('s 1', 'hello', (e) => events.push(e)).done;
    expect(calls[0]?.url).toBe('https://h:8642/api/sessions/s%201/chat/stream');
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({ message: 'hello' });
    expect(events.map((e) => e.type)).toEqual(['run.started', 'assistant.delta', 'run.terminal', 'done', 'done']);
  });

  it('reports a stream that closed before a terminal event', async () => {
    const { client } = fake(() => streamRes(['event: run.started\ndata: {"run_id":"r1"}\n\n']));
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(events.at(-2)).toMatchObject({ type: 'error', message: expect.stringMatching(/closed before/) });
  });

  it('turns a 409 permission_denied into a readable explanation', async () => {
    const { client } = fake(() => jsonRes(409, { error: { code: 'permission_denied', message: 'x' } }));
    const events: ChatEvent[] = [];
    await client.sendMessage('cli-session', 'x', (e) => events.push(e)).done;
    expect(events[0]).toMatchObject({ type: 'error', message: expect.stringMatching(/another Hermes surface/) });
  });

  it('answers a canonical approval with the exact prompt identity and generation', async () => {
    const { calls, client } = fake(({ init }) =>
      init.method === 'GET'
        ? jsonRes(200, { status: 'waiting_for_approval', execution_generation: 3, pending_controls: [{ kind: 'clarify', prompt_id: 'c' }, { kind: 'approval', prompt_id: 'p9' }] })
        : jsonRes(200, {}),
    );
    await client.resolveApproval({ runId: 'r1', choices: ['once', 'deny'] }, 'once');
    expect(calls[1]?.url).toBe('https://h:8642/v1/runs/r1/approval');
    expect(JSON.parse(calls[1]?.init.body ?? '')).toEqual({ request_id: 'p9', execution_generation: 3, choice: 'once' });
  });

  it('answers a legacy approval with choice and the event request_id', async () => {
    const { calls, client } = fake(({ init }) => (init.method === 'GET' ? jsonRes(200, { status: 'waiting_for_approval' }) : jsonRes(200, {})));
    await client.resolveApproval({ runId: 'r1', requestId: 'q1', choices: ['once', 'deny'] }, 'deny');
    expect(JSON.parse(calls[1]?.init.body ?? '')).toEqual({ choice: 'deny', request_id: 'q1' });
  });

  it('refuses a canonical approval whose named prompt is no longer pending', async () => {
    const { calls, client } = fake(({ init }) =>
      init.method === 'GET'
        ? jsonRes(200, { execution_generation: 4, pending_controls: [{ kind: 'approval', prompt_id: 'new-command' }] })
        : jsonRes(200, {}),
    );
    await expect(
      client.resolveApproval({ runId: 'r1', requestId: 'old-command', choices: ['once', 'deny'] }, 'once'),
    ).rejects.toThrow(/no longer pending/);
    expect(calls).toHaveLength(1);
  });
});
