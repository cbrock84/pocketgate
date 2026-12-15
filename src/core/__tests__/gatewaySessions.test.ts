/**
 * Hermes 1.0's default `dashboard.sessions: gateway` (D86): prompts carry `prompt_id`,
 * are answered naming the execution generation, and a resume lists them as `prompts`.
 * Wire shapes from hermes-agent tui_gateway/contracts/canonical_sessions.py and
 * gateway/session_controls.py (main c8187f24), not a live gateway.
 */
import { describe, expect, it } from 'vitest';

import { checkDashboard } from '../diagnostics';
import type { ChatEvent } from '../events';
import { client, collect, FakeServer, okFetch, tick } from './fakeDashboard';

type Approval = Extract<ChatEvent, { type: 'approval.request' }>['approval'];

const waitingSnapshot = {
  session_id: 'rt-1',
  stored_session_id: 's',
  running: true,
  execution_generation: 7,
  prompts: [
    { kind: 'approval', prompt_id: 'pr-1', execution_generation: 7, command: 'rm -rf build', description: 'Delete', choices: ['once', 'deny', 'session'] },
  ],
  pending: [],
  messages: [],
};

describe('Hermes 1.0 gateway sessions', () => {
  it('opens a waiting chat without sending and shows its approval (the alert path)', async () => {
    const server = new FakeServer();
    const responded: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => waitingSnapshot;
    server.handlers['approval.respond'] = (p, sock) => {
      responded.push(p);
      sock.event('approval.settled', 'rt-1', 5, { prompt_id: 'pr-1', execution_generation: 7 });
      sock.event('message.complete', 'rt-1', 6, { text: 'done', status: 'complete' });
      return { status: 'resolved', prompt_id: 'pr-1' };
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.attach!('s', on);
    await tick();
    await tick();
    const requests = events.filter((e): e is Extract<ChatEvent, { type: 'approval.request' }> => e.type === 'approval.request');
    expect(requests).toHaveLength(1);
    const approval: Approval = requests[0]!.approval;
    expect(approval).toMatchObject({ runId: 'rt-1', requestId: 'pr-1', command: 'rm -rf build', choices: ['once', 'deny', 'session'] });
    await c.resolveApproval(approval, 'once');
    expect(responded).toEqual([{ session_id: 'rt-1', execution_generation: 7, prompt_id: 'pr-1', choice: 'once' }]);
    await handle.done;
    expect(events).toContainEqual({ type: 'prompt.cancelled', requestIds: ['pr-1'] });
  });

  it('reports a question the gateway stopped waiting on before the answer arrived as expired', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('clarify.request', 'rt-1', 1, { kind: 'clarify', prompt_id: 'pq-9', execution_generation: 4, question: 'Which?', choices: ['a', 'b'], multi_select: false });
      return { status: 'admitted' };
    };
    // session_pending_controls.py:104: the wait ran out (or another viewer answered) before this answer.
    server.handlers['clarify.respond'] = () => ({ status: 'already_resolved', prompt_id: 'pq-9' });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'go', on);
    for (let i = 0; i < 4; i++) await tick();
    const prompt = (events.find((e) => e.type === 'prompt.request') as Extract<ChatEvent, { type: 'prompt.request' }>).prompt;
    expect(await c.answerPrompt!(prompt, { kind: 'clarify', answers: { q1: 'b' } })).toBe('expired');
    server.handlers['clarify.respond'] = () => ({ status: 'resolved', prompt_id: 'pq-9' });
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('answers a live prompt_id approval and question with the generation the event carried', async () => {
    const server = new FakeServer();
    const calls: [string, Record<string, unknown>][] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('approval.request', 'rt-1', 1, { kind: 'approval', prompt_id: 'pr-2', execution_generation: 4, command: 'ls', choices: ['once', 'deny'] });
      sock.event('clarify.request', 'rt-1', 2, { kind: 'clarify', prompt_id: 'pq-1', execution_generation: 4, question: 'Which?', choices: ['a', 'b'], multi_select: false });
      return { status: 'admitted' };
    };
    server.handlers['approval.respond'] = (p) => (calls.push(['approval.respond', p]), { status: 'resolved' });
    server.handlers['clarify.respond'] = (p) => (calls.push(['clarify.respond', p]), { status: 'resolved' });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'go', on);
    for (let i = 0; i < 4; i++) await tick();
    const approval = (events.find((e) => e.type === 'approval.request') as Extract<ChatEvent, { type: 'approval.request' }>).approval;
    const prompt = (events.find((e) => e.type === 'prompt.request') as Extract<ChatEvent, { type: 'prompt.request' }>).prompt;
    expect(prompt).toMatchObject({ requestId: 'pq-1', kind: 'clarify', questions: [{ question: 'Which?', choices: ['a', 'b'] }] });
    await c.resolveApproval(approval, 'deny');
    await c.answerPrompt!(prompt, { kind: 'clarify', answers: { q1: 'b' } });
    expect(calls).toEqual([
      ['approval.respond', { session_id: 'rt-1', execution_generation: 4, prompt_id: 'pr-2', choice: 'deny' }],
      ['clarify.respond', { session_id: 'rt-1', execution_generation: 4, prompt_id: 'pq-1', answer: 'b' }],
    ]);
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  // Not a shape Hermes 1.0 sends (its gateway questions carry one \`question\` each); kept so a prompt that ever
  // carries several still sends every answer rather than the first.
  it('answers a gateway question with several parts, if one ever comes, with all of them in its one answer', async () => {
    const server = new FakeServer();
    const calls: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('clarify.request', 'rt-1', 1, {
        kind: 'clarify',
        prompt_id: 'pq-2',
        execution_generation: 4,
        questions: [
          { qid: 'a', question: 'Which branch?', choices: ['main', 'dev'] },
          { qid: 'b', question: 'Ship today?', choices: ['yes', 'no'] },
        ],
      });
      return { status: 'admitted' };
    };
    server.handlers['clarify.respond'] = (p) => (calls.push(p), { status: 'resolved' });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'go', on);
    for (let i = 0; i < 4; i++) await tick();
    const prompt = (events.find((e) => e.type === 'prompt.request') as Extract<ChatEvent, { type: 'prompt.request' }>).prompt;
    expect(prompt.questions).toHaveLength(2);
    await c.answerPrompt!(prompt, { kind: 'clarify', answers: { a: 'main', b: 'no' } });
    expect(calls).toEqual([{ session_id: 'rt-1', execution_generation: 4, prompt_id: 'pq-2', answer: 'Which branch?\nmain\n\nShip today?\nno' }]);
    server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  // Hermes 1.0 asks a clarify call's questions one card at a time, the next only after the last is
  // answered (`_clarify_callback_sync`, gateway/run_turn_runner.py:722), each with one `question`
  // (`register_clarify`, gateway/session_pending_controls.py:41) and, on a dashboard turn, the
  // gateway's wait as `timeout_s` (gateway/local_viewer_events.py:248).
  it('answers questions asked one after another, each by its own prompt_id, with the wait the gateway named', async () => {
    const server = new FakeServer();
    const calls: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('clarify.request', 'rt-1', 1, { kind: 'clarify', prompt_id: 'c1', execution_generation: 4, question: 'Which branch?', choices: ['main (Recommended)', 'dev'], multi_select: false, timeout_s: 90 });
      return { status: 'admitted' };
    };
    server.handlers['clarify.respond'] = (p, sock) => {
      calls.push(p);
      // Settled inside the respond call, before its result (PendingControls.respond → snapshot).
      sock.event('clarify.settled', 'rt-1', 10 + calls.length, { prompt_id: p.prompt_id, execution_generation: 4 });
      if (calls.length === 1) {
        sock.event('clarify.request', 'rt-1', 20, { kind: 'clarify', prompt_id: 'c2', execution_generation: 4, question: 'Which checks?', choices: ['lint', 'test', 'build'], multi_select: true, timeout_s: 90 });
      }
      return { status: 'resolved', prompt_id: p.prompt_id };
    };
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'go', on);
    for (let i = 0; i < 4; i++) await tick();
    const asked = () => events.filter((e): e is Extract<ChatEvent, { type: 'prompt.request' }> => e.type === 'prompt.request').map((e) => e.prompt);
    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toMatchObject({ requestId: 'c1', waitSeconds: 90, questions: [{ question: 'Which branch?', multi: false }] });
    await c.answerPrompt!(asked()[0]!, { kind: 'clarify', answers: { q1: 'main (Recommended)' } });
    for (let i = 0; i < 4; i++) await tick();
    expect(asked()).toHaveLength(2);
    expect(asked()[1]).toMatchObject({ requestId: 'c2', waitSeconds: 90, questions: [{ question: 'Which checks?', multi: true }] });
    await c.answerPrompt!(asked()[1]!, { kind: 'clarify', answers: { q1: '["lint","build"]' } });
    expect(calls).toEqual([
      { session_id: 'rt-1', execution_generation: 4, prompt_id: 'c1', answer: 'main (Recommended)' },
      { session_id: 'rt-1', execution_generation: 4, prompt_id: 'c2', answer: '["lint","build"]' },
    ]);
    server.last.event('message.complete', 'rt-1', 30, { text: 'ok', status: 'complete' });
    await handle.done;
  });

  it('keeps the wait a reopened chat’s waiting question carries, and drops one that is not a positive number', async () => {
    for (const [timeout, expected] of [
      [300, 300],
      [0, undefined],
      ['90', undefined],
      [null, undefined],
    ] as const) {
      const server = new FakeServer();
      server.handlers['session.resume'] = () => ({
        ...waitingSnapshot,
        prompts: [{ kind: 'clarify', prompt_id: 'pq-9', execution_generation: 7, question: 'Deploy now?', choices: ['yes', 'no'], multi_select: false, ...(timeout === null ? {} : { timeout_s: timeout }) }],
      });
      const c = client(server);
      const { events, on } = collect();
      const handle = c.attach!('s', on);
      await tick();
      await tick();
      const prompt = (events.find((e) => e.type === 'prompt.request') as Extract<ChatEvent, { type: 'prompt.request' }>).prompt;
      expect(prompt.requestId).toBe('pq-9');
      expect(prompt.waitSeconds).toBe(expected);
      handle.abort();
      await handle.done;
    }
  });

  it('shows a prompt once when it also arrives as a server request', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => waitingSnapshot;
    const c = client(server);
    const { events, on } = collect();
    const handle = c.attach!('s', on);
    await tick();
    await tick();
    server.last.push({ jsonrpc: '2.0', id: 'srq-1', method: 'approval', params: { session_id: 'rt-1', prompt_id: 'pr-1', command: 'rm -rf build' } });
    await tick();
    expect(events.filter((e) => e.type === 'approval.request')).toHaveLength(1);
    handle.abort();
    await handle.done;
  });

  it('stops a gateway run naming its generation, holding the queue only where the owner reports queue_held', async () => {
    for (const [snapshot, expected] of [
      [{ ...waitingSnapshot, prompts: [], queue_held: false }, { session_id: 'rt-1', execution_generation: 7, hold_queue: true }],
      [{ ...waitingSnapshot, prompts: [] }, { session_id: 'rt-1', execution_generation: 7 }],
    ] as const) {
      const server = new FakeServer();
      server.handlers['session.resume'] = () => snapshot;
      const c = client(server);
      const { on } = collect();
      const handle = c.attach!('s', on);
      await tick();
      await tick();
      await c.stopRun('rt-1');
      expect(server.last.sent).toContainEqual(expect.objectContaining({ method: 'session.interrupt', params: expected }));
      handle.abort();
      await handle.done;
    }
  });

  it('re-attaches when the replay says snapshot_required', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => {
      resumes += 1;
      return resumes === 1
        ? { session_id: 'rt-1', running: false, execution_generation: 1, prompts: [] }
        : { session_id: 'rt-1', running: true, execution_generation: 2, prompts: [{ kind: 'approval', prompt_id: 'pr-9', execution_generation: 2, choices: ['once', 'deny'] }] };
    };
    server.handlers['prompt.submit'] = (_p, sock) => {
      queueMicrotask(() => sock.serverClose(4514));
      return {};
    };
    server.handlers['session.events.since'] = () => ({ truncated: false, snapshot_required: true, events: [] });
    const c = client(server);
    const { events, on } = collect();
    const handle = c.sendMessage('s', 'x', on);
    for (let i = 0; i < 8; i++) await tick();
    expect(events).toContainEqual(expect.objectContaining({ type: 'approval.request', approval: expect.objectContaining({ requestId: 'pr-9' }) }));
    server.last.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
    await handle.done;
    expect(events).toContainEqual({ type: 'history.reload' });
  });

  it('names an unreachable Hermes gateway (close 4513) in the connection check', async () => {
    const server = new FakeServer();
    server.refuseWith = 4513;
    const c = client(server, okFetch());
    const steps = await c.diagnose!();
    const live = steps.find((s) => s.id === 'live')!;
    expect(live.status).toBe('failed');
    expect(live.detail).toMatch(/hermes gateway/);
    void checkDashboard;
  });

  it('steers a running turn, naming the generation on a gateway session', async () => {
    for (const [generation, reply, expected] of [
      [undefined, { status: 'queued', text: 'x' }, 'accepted'],
      [undefined, { status: 'rejected', text: 'x' }, 'ended'],
      [4, { status: 'queued', text: 'x' }, 'accepted'],
      [4, { status: 'rejected', text: 'x' }, 'unknown'],
      [4, { status: 'rejected', text: 'x', delivered: false }, 'ended'],
    ] as const) {
      const server = new FakeServer();
      const sent: Record<string, unknown>[] = [];
      server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, ...(generation === undefined ? {} : { execution_generation: generation }), prompts: [] });
      server.handlers['prompt.submit'] = () => ({ status: 'admitted' });
      server.handlers['session.steer'] = (p) => (sent.push(p), reply);
      const c = client(server);
      const { on } = collect();
      const handle = c.sendMessage('s', 'go', on);
      for (let i = 0; i < 4; i++) await tick();
      await expect(c.steer!('rt-1', 'use staging')).resolves.toBe(expected);
      expect(sent).toEqual([generation === undefined ? { session_id: 'rt-1', text: 'use staging' } : { session_id: 'rt-1', execution_generation: generation, text: 'use staging' }]);
      server.last.event('message.complete', 'rt-1', 9, { text: 'ok', status: 'complete' });
      await handle.done;
    }
  });

  it('says plainly when the agent cannot take a steer', async () => {
    const server = new FakeServer();
    server.handlers['session.steer'] = () => {
      throw Object.assign(new Error('agent does not support steer'), { code: 4010 });
    };
    await expect(client(server).steer!('rt-1', 'x')).rejects.toThrow(/Queue it/);
  });
});
