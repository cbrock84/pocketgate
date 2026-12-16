import { chatReducer, initialChatState } from '../transcript';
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

  it('reads the step count and source an API server row carries; it carries no folder (D117)', async () => {
    const { client } = fake(() =>
      jsonRes(200, { object: 'list', data: [{ id: 's1', title: 'T', last_active: 5, message_count: 2, tool_call_count: 3, source: 'api_server' }] }),
    );
    expect(await client.listSessions()).toEqual([
      { id: 's1', title: 'T', preview: null, lastActive: 5, messageCount: 2, toolCalls: 3, source: 'api_server' },
    ]);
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
    const { calls, client } = fake(({ url }) => (url.endsWith('/v1/runs') ? jsonRes(404, {}) : streamRes(chunks)));
    const events: ChatEvent[] = [];
    await client.sendMessage('s 1', 'hello', (e) => events.push(e)).done;
    expect(calls[1]?.url).toBe('https://h:8642/api/sessions/s%201/chat/stream');
    expect(JSON.parse(calls[1]?.init.body ?? '{}')).toEqual({ message: 'hello' });
    expect(events.map((e) => e.type)).toEqual(['prompt.accepted', 'run.started', 'assistant.delta', 'run.terminal', 'done', 'done']);
  });

  it('reports a stream that closed before a terminal event', async () => {
    const { client } = fake(({ url }) =>
      url.endsWith('/v1/runs') ? jsonRes(404, {}) : streamRes(['event: run.started\ndata: {"run_id":"r1"}\n\n']),
    );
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

describe('HermesClient runs transport (D9)', () => {
  const frame = (seq: number, body: object) => `id: ${seq}\ndata: ${JSON.stringify(body)}\n\n`;

  function runsFake(eventResponses: Array<() => FetchResponseLike>, extra?: (call: Call) => FetchResponseLike | undefined) {
    let n = 0;
    const calls: Call[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      const custom = extra?.({ url, init });
      if (custom) return custom;
      if (url.endsWith('/v1/runs') && init.method === 'POST') return jsonRes(202, { run_id: 'r1', status: 'queued' });
      if (url.includes('/v1/runs/r1/events')) {
        const next = eventResponses[n++];
        if (!next) throw new Error('unexpected events call');
        return next();
      }
      throw new Error(`unexpected ${init.method} ${url}`);
    };
    const client = new HermesClient({ baseUrl: 'https://h:8642', apiKey: 'k', fetch, retryDelaysMs: [0], pollIntervalMs: 0 });
    return { calls, client };
  }

  const caps = (runsIdempotency: unknown) => (call: Call) =>
    call.url.endsWith('/v1/capabilities') ? jsonRes(200, { features: { runs_idempotency: runsIdempotency } }) : undefined;

  it('sends a prompt id as its Idempotency-Key, the same on a resend, and calls a resend safe once the server says it keeps the key (D147)', async () => {
    const done = () => streamRes([frame(0, { event: 'run.completed', run_id: 'r1' })]);
    const { calls, client } = runsFake([done, done], caps({ supported: true, durable: true, retention_seconds: 86400 }));
    expect(client.repeatSafe()).toBe(false);
    await client.sendMessage('s', 'x', () => undefined, [], { submissionId: 'pg-prompt-7' }).done;
    await client.sendMessage('s', 'x', () => undefined, [], { submissionId: 'pg-prompt-7' }).done;
    const posts = calls.filter((c) => c.init.method === 'POST');
    expect(posts.map((c) => c.init.headers['Idempotency-Key'])).toEqual(['pg-prompt-7', 'pg-prompt-7']);
    await new Promise((r) => setTimeout(r, 0));
    expect(client.repeatSafe()).toBe(true);
  });

  it('never calls a resend safe on a server with /v1/runs that does not report runs_idempotency (QC 3)', async () => {
    const done = () => streamRes([frame(0, { event: 'run.completed', run_id: 'r1' })]);
    for (const extra of [caps(undefined), caps({ supported: false }), caps(true), undefined]) {
      const { client } = runsFake([done], extra);
      await client.sendMessage('s', 'x', () => undefined, [], { submissionId: 'pg-prompt-7' }).done;
      await new Promise((r) => setTimeout(r, 0));
      expect(client.repeatSafe()).toBe(false);
    }
  });

  it('marks an HTTP refusal of the message as refused, and a dropped connection not (QC 7)', async () => {
    const refused = runsFake([], (call) => (call.url.endsWith('/v1/runs') ? jsonRes(400, { error: { message: 'bad input' } }) : undefined));
    const a: ChatEvent[] = [];
    await refused.client.sendMessage('s', 'x', (e) => a.push(e)).done;
    expect(a.find((e) => e.type === 'error')).toMatchObject({ refused: true });
    const dropped = runsFake([], (call) => {
      if (call.url.endsWith('/v1/runs')) throw new Error('network down');
      return undefined;
    });
    const b: ChatEvent[] = [];
    await dropped.client.sendMessage('s', 'x', (e) => b.push(e)).done;
    expect(b.find((e) => e.type === 'error')).not.toHaveProperty('refused');
  });

  it('does not call a proxy timeout or server error a refusal (QC round 2)', async () => {
    for (const status of [408, 502, 504]) {
      const proxied = runsFake([], (call) => (call.url.endsWith('/v1/runs') ? jsonRes(status, { error: { message: 'upstream' } }) : undefined));
      const events: ChatEvent[] = [];
      await proxied.client.sendMessage('s', 'x', (e) => events.push(e)).done;
      expect(events.find((e) => e.type === 'error')).not.toHaveProperty('refused');
    }
  });

  it('starts a run with the session id and an idempotency key, then streams its events', async () => {
    const { calls, client } = runsFake([
      () =>
        streamRes([
          ': open\n\n',
          frame(0, { event: 'message.delta', run_id: 'r1', delta: 'Hi' }),
          frame(1, { event: 'run.completed', run_id: 'r1', output: 'Hi there' }),
          ': stream closed\n\n',
        ]),
    ]);
    const events: ChatEvent[] = [];
    await client.sendMessage('s 1', 'hello', (e) => events.push(e)).done;
    expect(calls[0]?.url).toBe('https://h:8642/v1/runs');
    expect(JSON.parse(calls[0]?.init.body ?? '{}')).toEqual({ input: 'hello', session_id: 's 1' });
    expect(calls[0]?.init.headers['Idempotency-Key']).toMatch(/\S{8,}/);
    expect(calls[1]?.url).toBe('https://h:8642/v1/runs/r1/events');
    expect(events.map((e) => e.type)).toEqual(['prompt.accepted', 'run.started', 'assistant.delta', 'assistant.completed', 'run.terminal', 'done']);
    expect(events[3]).toMatchObject({ content: 'Hi there' });
  });

  it('carries the server error of a failed run to the transcript instead of an empty reply', async () => {
    const { client } = runsFake([
      () =>
        streamRes([
          frame(0, {
            event: 'run.failed',
            run_id: 'r1',
            completed: false,
            partial: false,
            interrupted: false,
            error: 'xAI sign-in expired. Run hermes auth login xai.',
          }),
        ]),
    ]);
    const events: ChatEvent[] = [];
    await client.sendMessage('s1', 'hello', (e) => events.push(e)).done;
    expect(events).toContainEqual(expect.objectContaining({ type: 'run.terminal', status: 'failed', error: 'xAI sign-in expired. Run hermes auth login xai.' }));
    const state = events.reduce(chatReducer, chatReducer(initialChatState, { type: 'local.send', text: 'hello' }));
    expect(state.items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error', text: 'xAI sign-in expired. Run hermes auth login xai.' });
    expect(state.items.some((i) => i.kind === 'assistant')).toBe(false);
  });

  it('reconnects after a dropped stream from the last sequence number, without repeating events', async () => {
    const { calls, client } = runsFake([
      () => streamRes([frame(0, { event: 'message.delta', run_id: 'r1', delta: 'A' })]),
      () => streamRes([frame(1, { event: 'message.delta', run_id: 'r1', delta: 'B' }), frame(2, { event: 'run.completed', run_id: 'r1' })]),
    ]);
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(calls[2]?.init.headers['Last-Event-ID']).toBe('0');
    const deltas = events.filter((e) => e.type === 'assistant.delta').map((e) => (e as { delta: string }).delta);
    expect(deltas).toEqual(['A', 'B']);
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('keeps retrying through network errors until the run ends', async () => {
    const { client } = runsFake([
      () => {
        throw new Error('offline');
      },
      () => streamRes([frame(0, { event: 'run.completed', run_id: 'r1' })]),
    ]);
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(events.map((e) => (e.type === 'connection' ? `connection:${e.state}` : e.type))).toEqual([
      'prompt.accepted',
      'run.started',
      'connection:reconnecting',
      'connection:live',
      'run.terminal',
      'done',
    ]);
  });

  it('asks for the stored transcript when the event backlog was truncated', async () => {
    const { client } = runsFake([
      () => streamRes([`data: ${JSON.stringify({ event: 'replay.truncated', run_id: 'r1', oldest_retained_seq: 40 })}\n\n`, frame(41, { event: 'run.completed', run_id: 'r1' })]),
    ]);
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(events.map((e) => e.type)).toContain('history.reload');
  });

  it('polls run status when the event stream has expired, then reloads history', async () => {
    let polls = 0;
    const { client } = runsFake([() => jsonRes(404, { error: { message: 'not found' } })], ({ url, init }) => {
      if (init.method === 'GET' && url.endsWith('/v1/runs/r1')) {
        polls += 1;
        return polls === 1
          ? jsonRes(200, { status: 'running' })
          : jsonRes(200, { status: 'completed', output: 'Done.' });
      }
      return undefined;
    });
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(polls).toBe(2);
    expect(events.map((e) => e.type)).toEqual(['prompt.accepted', 'run.started', 'assistant.completed', 'run.terminal', 'history.reload', 'done']);
  });

  it('surfaces a waiting approval from run status while polling', async () => {
    let polls = 0;
    const { client } = runsFake([() => jsonRes(404, {})], ({ url, init }) => {
      if (init.method === 'GET' && url.endsWith('/v1/runs/r1')) {
        polls += 1;
        if (polls <= 2) {
          return jsonRes(200, {
            status: 'waiting_for_approval',
            approval: { event: 'approval.request', run_id: 'r1', request_id: 'p1', command: 'rm -rf x' },
          });
        }
        return jsonRes(200, { status: 'cancelled' });
      }
      return undefined;
    });
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    const approvals = events.filter((e) => e.type === 'approval.request');
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ approval: { requestId: 'p1', command: 'rm -rf x' } });
  });

  it('falls back to the session stream on a gateway without /v1/runs', async () => {
    const { calls, client } = runsFake([], ({ url, init }) => {
      if (url.endsWith('/v1/runs') && init.method === 'POST') return jsonRes(404, {});
      if (url.endsWith('/chat/stream')) return streamRes(['event: run.completed\ndata: {"run_id":"r9"}\n\n']);
      return undefined;
    });
    const events: ChatEvent[] = [];
    await client.sendMessage('s', 'x', (e) => events.push(e)).done;
    expect(calls[1]?.url).toBe('https://h:8642/api/sessions/s/chat/stream');
    expect(events.map((e) => e.type)).toContain('run.terminal');
  });

  it('stops watching on abort without stopping the run', async () => {
    let release: () => void = () => {};
    const { calls, client } = runsFake([
      () => ({
        ok: true,
        status: 200,
        text: async () => '',
        body: {
          getReader: () => ({
            read: () => new Promise((_, reject) => (release = () => reject(new Error('aborted')))),
            cancel: async () => {},
          }),
        },
      }),
    ]);
    const handle = client.sendMessage('s', 'x', () => {});
    await new Promise((r) => setTimeout(r, 0));
    handle.abort();
    release();
    await handle.done;
    expect(calls.some((c) => c.url.endsWith('/stop'))).toBe(false);
  });
});
