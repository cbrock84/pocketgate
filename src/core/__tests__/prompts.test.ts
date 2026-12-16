import { describe, expect, it } from 'vitest';

import type { ChatEvent, PromptRequest } from '../events';
import { promptOf, singleAnswer } from '../dashboardClient';
import { client, collect, FakeServer, tick } from './fakeDashboard';

function promptIn(events: ChatEvent[]): PromptRequest {
  const e = events.find((x) => x.type === 'prompt.request');
  if (!e || e.type !== 'prompt.request') throw new Error('no prompt');
  return e.prompt;
}

describe('server prompts other than approvals', () => {
  it('reads a question set with choices and multi-select', () => {
    const prompt = promptOf({
      id: 'srq-1',
      method: 'clarify',
      params: {
        session_id: 'rt-1',
        questions: [
          { qid: 'a', question: 'Which branch?', choices: ['main', 'dev'], multi_select: false },
          { qid: 'b', question: 'Which checks?', choices: ['lint', 'test'], multi_select: true },
          { qid: 'c', question: 'Anything else?' },
        ],
      },
    });
    expect(prompt).toEqual({
      runId: 'rt-1',
      requestId: 'srq-1',
      kind: 'clarify',
      questions: [
        { qid: 'a', question: 'Which branch?', choices: ['main', 'dev'], multi: false },
        { qid: 'b', question: 'Which checks?', choices: ['lint', 'test'], multi: true },
        { qid: 'c', question: 'Anything else?', choices: [], multi: false },
      ],
    });
  });

  it('turns a prompt it cannot draw into the fallback, never into nothing', () => {
    expect(promptOf({ id: 'srq-2', method: 'vault.unlock_prompt', params: { session_id: 'rt-1' } })).toEqual({
      runId: 'rt-1',
      requestId: 'srq-2',
      kind: 'unsupported',
      label: 'vault.unlock_prompt',
    });
    // A question frame with no question in it is the same case.
    expect(promptOf({ id: 'srq-3', method: 'clarify', params: { session_id: 'rt-1', questions: [] } }).kind).toBe('unsupported');
  });

  it('answers a question, a secret and a sudo request with the result each one expects', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      queueMicrotask(() => {
        sock.push({ jsonrpc: '2.0', id: 'srq-1', method: 'clarify', params: { session_id: 'rt-1', questions: [{ qid: 'a', question: 'Which?', choices: ['x', 'y'] }] } });
        sock.push({ jsonrpc: '2.0', id: 'srq-2', method: 'secret', params: { session_id: 'rt-1', env_var: 'API_TOKEN', prompt: 'Token for the build' } });
        sock.push({ jsonrpc: '2.0', id: 'srq-3', method: 'sudo', params: { session_id: 'rt-1', command: 'apt upgrade' } });
        sock.push({ jsonrpc: '2.0', id: 'srq-4', method: 'setup_choose', params: { session_id: 'rt-1' } });
      });
      return { status: 'streaming' };
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('stored-1', 'go', on);
    await tick();
    const prompts = events.filter((e) => e.type === 'prompt.request').map((e) => (e.type === 'prompt.request' ? e.prompt : null)!);
    expect(prompts.map((p) => p.kind)).toEqual(['clarify', 'secret', 'sudo', 'unsupported']);
    expect(prompts[1]).toMatchObject({ envVar: 'API_TOKEN', label: 'Token for the build' });
    expect(prompts[2]).toMatchObject({ label: 'apt upgrade' });

    await c.answerPrompt(prompts[0]!, { kind: 'clarify', answers: { a: 'y' } });
    await c.answerPrompt(prompts[1]!, { kind: 'value', value: 's3cret' });
    await c.answerPrompt(prompts[2]!, { kind: 'skip' });
    await c.answerPrompt(prompts[3]!, { kind: 'skip' });
    const sent = server.last.sent;
    expect(sent).toContainEqual({ jsonrpc: '2.0', id: 'srq-1', result: { answers: { a: 'y' } } });
    expect(sent).toContainEqual({ jsonrpc: '2.0', id: 'srq-2', result: { value: 's3cret' } });
    // Skipping sudo answers with an empty value; skipping an unknown prompt declines it.
    expect(sent).toContainEqual({ jsonrpc: '2.0', id: 'srq-3', result: { value: '' } });
    expect(sent).toContainEqual(expect.objectContaining({ id: 'srq-4', error: expect.anything() }));

    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('withdraws a prompt the server cancelled', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('request.cancel', 'rt-1', 1, { id: 'srq-1', method: 'clarify', reason: 'timeout' });
      sock.event('approval.cancelled', 'rt-1', 2, { request_ids: ['ap-1', 'ap-2'], cancelled_count: 2, reason: 'interrupt' });
      sock.event('message.complete', 'rt-1', 3, { text: '', status: 'complete' });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('stored-1', 'go', on).done;
    expect(events.filter((e) => e.type === 'prompt.cancelled')).toEqual([
      { type: 'prompt.cancelled', requestIds: ['srq-1'] },
      { type: 'prompt.cancelled', requestIds: ['ap-1', 'ap-2'] },
    ]);
  });

  it('answers a prompt that an older server sent as an event with the paired respond call', async () => {
    const server = new FakeServer();
    const responded: Record<string, unknown>[] = [];
    server.handlers['clarify.respond'] = (p) => (responded.push(p), {});
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('clarify.request', 'rt-1', 1, { request_id: 'c-1', question: 'Proceed?', choices: ['yes', 'no'] });
      return {};
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('stored-1', 'go', on);
    await tick();
    const prompt = promptIn(events);
    expect(prompt.questions).toEqual([{ qid: 'q1', question: 'Proceed?', choices: ['yes', 'no'], multi: false }]);
    await c.answerPrompt(prompt, { kind: 'clarify', answers: { q1: 'yes' } });
    expect(responded).toEqual([{ session_id: 'rt-1', request_id: 'c-1', answer: 'yes' }]);
    expect(server.last.sent.some((f) => f.id === 'c-1')).toBe(false);
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('sends every answer when an older server’s question event asks several questions', async () => {
    const server = new FakeServer();
    const responded: Record<string, unknown>[] = [];
    server.handlers['clarify.respond'] = (p) => (responded.push(p), {});
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('clarify.request', 'rt-1', 1, {
        request_id: 'c-2',
        questions: [
          { qid: 'a', question: 'Which branch?', choices: ['main', 'dev'] },
          { qid: 'b', question: 'Which checks?', choices: ['lint', 'test'], multi_select: true },
        ],
      });
      return {};
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('stored-1', 'go', on);
    await tick();
    await c.answerPrompt(promptIn(events), { kind: 'clarify', answers: { a: 'dev', b: 'lint, test' } });
    expect(responded).toEqual([{ session_id: 'rt-1', request_id: 'c-2', answer: 'Which branch?\ndev\n\nWhich checks?\nlint, test' }]);
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('ends the turn when the server reports an error instead of completing', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('error', 'rt-1', 1, { message: 'Another client owns this session.' });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('stored-1', 'go', on).done;
    expect(events).toContainEqual({ type: 'error', message: 'Another client owns this session.' });
    expect(events[events.length - 1]).toEqual({ type: 'done' });
  });
});

describe('attaching to a run the app did not start', () => {
  it('ends at once when nothing is running', async () => {
    const server = new FakeServer();
    const { events, on } = collect();
    await client(server).attach('stored-1', on).done;
    expect(events).toEqual([{ type: 'done' }]);
    expect(server.last.sent.some((f) => f.method === 'prompt.submit')).toBe(false);
  });

  it('shows the reply so far and every open prompt, then reloads the transcript when the run ends', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({
      session_id: 'rt-7',
      status: 'waiting',
      running: true,
      inflight: { assistant: 'Checking the disk', streaming: true },
      open_requests: [
        { id: 'srq-9', method: 'approval', params: { command: 'rm -rf /tmp/x', description: 'Delete', choices: ['once', 'deny'] } },
        { id: 'srq-10', method: 'clarify', params: { questions: [{ qid: 'a', question: 'Sure?' }] } },
      ],
    });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.attach('stored-1', on);
    await tick();
    expect(events).toEqual([
      { type: 'run.started', runId: 'rt-7', sessionId: 'stored-1' },
      { type: 'assistant.delta', runId: 'rt-7', delta: 'Checking the disk' },
      { type: 'approval.request', approval: { runId: 'rt-7', requestId: 'srq-9', command: 'rm -rf /tmp/x', description: 'Delete', choices: ['once', 'deny'] } },
      { type: 'prompt.request', prompt: { runId: 'rt-7', requestId: 'srq-10', kind: 'clarify', questions: [{ qid: 'a', question: 'Sure?', choices: [], multi: false }] } },
    ]);
    server.last.event('message.complete', 'rt-7', 4, { text: 'Done', status: 'complete' });
    await handle.done;
    expect(events.slice(-3).map((e) => e.type)).toEqual(['run.terminal', 'history.reload', 'done']);
  });

  it('restores an approval an older server reports as pending', async () => {
    const server = new FakeServer();
    const responded: Record<string, unknown>[] = [];
    server.handlers['approval.respond'] = (p) => (responded.push(p), { resolved: 1 });
    server.handlers['session.resume'] = () => ({ session_id: 'rt-7', running: true, pending_approval: { request_id: 'ap-3', command: 'reboot', choices: ['once', 'deny'] } });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.attach('stored-1', on);
    await tick();
    const e = events.find((x) => x.type === 'approval.request');
    if (!e || e.type !== 'approval.request') throw new Error('no approval');
    expect(e.approval).toMatchObject({ runId: 'rt-7', requestId: 'ap-3', command: 'reboot' });
    await c.resolveApproval(e.approval, 'once');
    expect(responded).toEqual([{ session_id: 'rt-7', choice: 'once', request_id: 'ap-3' }]);
    handle.abort();
    await handle.done;
  });

  it('lists what the server is running, by stored id, and skips idle sessions', async () => {
    const server = new FakeServer();
    server.handlers['session.active_list'] = () => ({
      sessions: [
        { id: 'rt-1', session_key: 's1', status: 'waiting' },
        { id: 'rt-2', session_key: 's2', status: 'working' },
        { id: 'rt-3', session_key: 's3', status: 'idle' },
      ],
    });
    expect(await client(server).liveSessions()).toEqual([
      { sessionId: 's1', waiting: true },
      { sessionId: 's2', waiting: false },
    ]);
  });

  it('reports nothing running on a dashboard without the live list', async () => {
    expect(await client(new FakeServer()).liveSessions()).toEqual([]);
  });
});

describe('models and files', () => {
  it('lists the models of signed-in providers and marks the one in use', async () => {
    const server = new FakeServer();
    server.handlers['model.options'] = () => ({
      model: 'grok-5',
      provider: 'xai',
      providers: [
        { slug: 'xai', name: 'xAI', models: ['grok-5', 'grok-5-mini', 'grok-old'], unavailable_models: ['grok-old'], pricing: { 'grok-5': { input: '$3', output: '$15', free: false }, 'grok-5-mini': { input: '', output: '', free: true } } },
        { slug: 'openai', name: 'OpenAI', models: ['gpt-x'], authenticated: false },
      ],
    });
    expect(await client(server).listModels('stored-1')).toEqual({
      model: 'grok-5',
      provider: 'xai',
      forChat: false,
      choices: [
        { model: 'grok-5', provider: 'xai', providerName: 'xAI', current: true, price: '$3 in · $15 out' },
        { model: 'grok-5-mini', provider: 'xai', providerName: 'xAI', current: false, price: 'Free' },
      ],
    });
  });

  it('switches the model for this chat only, and asks before an expensive one', async () => {
    const server = new FakeServer();
    const sets: Record<string, unknown>[] = [];
    server.handlers['config.set'] = (p) => {
      sets.push(p);
      return p.confirm_expensive_model ? { key: 'model', value: 'big' } : { key: 'model', value: '', confirm_required: true, confirm_message: 'big costs $75 per million tokens.' };
    };
    const c = client(server);
    expect(await c.setModel('stored-1', { model: 'big', provider: 'xai' })).toEqual({ needsConfirm: 'big costs $75 per million tokens.' });
    expect(await c.setModel('stored-1', { model: 'big', provider: 'xai' }, true)).toEqual({});
    expect(sets[0]).toEqual({ key: 'model', value: 'big --provider xai --session', session_id: 'rt-1', confirm_expensive_model: false });
    // Never the server-wide default.
    expect(sets.every((s) => String(s.value).includes('--session') && !String(s.value).includes('--global'))).toBe(true);
  });

  it('uploads files before the message and adds a staged file reference to it', async () => {
    const server = new FakeServer();
    const calls: [string, Record<string, unknown>][] = [];
    server.handlers['image.attach_bytes'] = (p) => (calls.push(['image', p]), { attached: true });
    server.handlers['pdf.attach'] = (p) => (calls.push(['pdf', p]), { attached: true });
    server.handlers['file.attach'] = (p) => (calls.push(['file', p]), { attached: true, ref_text: '@file:notes.txt' });
    server.handlers['prompt.submit'] = (p, sock) => {
      calls.push(['submit', p]);
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return {};
    };
    const { on } = collect();
    await client(server).sendMessage('stored-1', 'look', on, [
      { kind: 'image', name: 'a.jpg', mime: 'image/jpeg', base64: 'AAAA', bytes: 3 },
      { kind: 'pdf', name: 'b.pdf', mime: 'application/pdf', base64: 'BBBB', bytes: 3 },
      { kind: 'file', name: 'notes.txt', mime: 'text/plain', base64: 'Q0ND', bytes: 3 },
    ]).done;
    expect(calls).toEqual([
      ['image', { session_id: 'rt-1', content_base64: 'AAAA', filename: 'a.jpg' }],
      ['pdf', { session_id: 'rt-1', content_base64: 'BBBB', filename: 'b.pdf' }],
      ['file', { session_id: 'rt-1', data_url: 'data:text/plain;base64,Q0ND', name: 'notes.txt' }],
      ['submit', { session_id: 'rt-1', text: 'look\n@file:notes.txt' }],
    ]);
  });

  it('does not send the message when an upload fails', async () => {
    const server = new FakeServer();
    server.handlers['image.attach_bytes'] = () => {
      throw new Error('image too large');
    };
    let submitted = false;
    server.handlers['prompt.submit'] = () => ((submitted = true), {});
    const { events, on } = collect();
    await client(server).sendMessage('stored-1', 'look', on, [{ kind: 'image', name: 'a.jpg', mime: 'image/jpeg', base64: 'AAAA', bytes: 3 }]).done;
    expect(submitted).toBe(false);
    expect(events).toContainEqual({ type: 'error', message: 'image too large', refused: true });
  });

  it('keeps each tool call’s arguments and output, cut when very long', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('reasoning.delta', 'rt-1', 1, { text: 'Thinking about disks' });
      sock.event('tool.start', 'rt-1', 2, { tool_id: 't1', name: 'terminal', preview: 'df -h', args: { command: 'df -h' } });
      sock.event('tool.complete', 'rt-1', 3, { tool_id: 't1', name: 'terminal', summary: 'ok', result_text: 'x'.repeat(20500), duration_s: 1.5 });
      sock.event('session.title', 'rt-1', 4, { session_id: 'stored-1', title: 'Disk check' });
      sock.event('message.complete', 'rt-1', 5, { text: 'ok', status: 'complete' });
      return {};
    };
    const { events, on } = collect();
    await client(server).sendMessage('stored-1', 'go', on).done;
    expect(events).toContainEqual({ type: 'assistant.reasoning', runId: 'rt-1', delta: 'Thinking about disks' });
    expect(events).toContainEqual({ type: 'session.title', title: 'Disk check' });
    const started = events.find((e) => e.type === 'tool.started');
    expect(started).toMatchObject({ toolId: 't1', input: '{\n  "command": "df -h"\n}' });
    const done = events.find((e) => e.type === 'tool.completed');
    if (!done || done.type !== 'tool.completed') throw new Error('no completion');
    expect(done.seconds).toBe(1.5);
    expect(done.output!.startsWith('x'.repeat(20000))).toBe(true);
    expect(done.output!.endsWith('500 more characters on your gateway')).toBe(true);
  });
});

describe('the single answer a one-answer prompt carries', () => {
  const prompt = (qs: [string, string][]): PromptRequest => ({
    runId: 'rt-1',
    requestId: 'p',
    kind: 'clarify',
    questions: qs.map(([qid, question]) => ({ qid, question, choices: [], multi: false })),
  });

  it('is the answer itself for one question', () => {
    expect(singleAnswer(prompt([['q1', 'Proceed?']]), { kind: 'clarify', answers: { q1: 'yes' } })).toBe('yes');
  });

  it('carries every question’s answer, in order, and says which were left blank', () => {
    const p = prompt([['a', 'Which branch?'], ['b', 'Anything else?'], ['c', 'Which checks?']]);
    expect(singleAnswer(p, { kind: 'clarify', answers: { c: 'lint', a: 'main', b: null } })).toBe(
      'Which branch?\nmain\n\nAnything else?\n(no answer)\n\nWhich checks?\nlint',
    );
  });

  it('writes a multi-select part as its picks in words, not as the list it sends alone', () => {
    const p: PromptRequest = {
      runId: 'rt-1',
      requestId: 'p',
      kind: 'clarify',
      questions: [
        { qid: 'a', question: 'Which branch?', choices: ['main', 'dev'], multi: false },
        { qid: 'b', question: 'Which checks?', choices: ['lint', 'test'], multi: true },
      ],
    };
    expect(singleAnswer(p, { kind: 'clarify', answers: { a: 'main', b: '["lint","test"]' } })).toBe('Which branch?\nmain\n\nWhich checks?\nlint, test');
  });

  it('is empty, the documented skip, when nothing was answered or the card was skipped', () => {
    const p = prompt([['a', 'One?'], ['b', 'Two?']]);
    expect(singleAnswer(p, { kind: 'clarify', answers: { a: null, b: '  ' } })).toBe('');
    expect(singleAnswer(p, { kind: 'skip' })).toBe('');
  });
});
