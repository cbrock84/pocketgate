import { describe, expect, it } from 'vitest';

import { ChatStore, type DraftStore } from '../chatStore';
import type { ChatEvent, PromptAnswer, PromptRequest } from '../events';
import type { Attachment, Gateway, HistoryMessage, LiveSession, StreamHandle } from '../gateway';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A gateway whose runs the test drives by hand. */
function fakeGateway(over: Partial<Gateway> = {}) {
  const streams: { sessionId: string; emit(e: ChatEvent): void; end(): void; aborted: boolean; attached: boolean; files?: readonly Attachment[] }[] = [];
  const open = (sessionId: string, onEvent: (e: ChatEvent) => void, attached: boolean, files?: readonly Attachment[]): StreamHandle => {
    let end!: () => void;
    const done = new Promise<void>((resolve) => (end = resolve));
    const entry = { sessionId, emit: onEvent, end, aborted: false, attached, files };
    streams.push(entry);
    return {
      done,
      abort: () => {
        entry.aborted = true;
        end();
      },
    };
  };
  const state = { live: [] as LiveSession[], history: [] as HistoryMessage[], answers: [] as [PromptRequest, PromptAnswer][], stopFails: false };
  const gateway: Gateway = {
    kind: 'hermes',
    testConnection: async () => ({ ok: true, features: {}, missing: [], message: '' }),
    listSessions: async () => [],
    createSession: async () => ({ id: 'new', title: null, preview: null, lastActive: null, messageCount: 0 }),
    renameSession: async () => undefined,
    deleteSession: async () => undefined,
    getMessages: async () => state.history,
    sendMessage: (id, _text, onEvent, files) => open(id, onEvent, false, files),
    stopRun: async () => {
      if (state.stopFails) throw new Error('offline');
    },
    resolveApproval: async () => undefined,
    answerPrompt: async (prompt, answer) => {
      state.answers.push([prompt, answer]);
    },
    liveSessions: async () => state.live,
    attach: (id, onEvent) => open(id, onEvent, true),
    ...over,
  };
  return { gateway, streams, state };
}

const approval = { runId: 'rt', requestId: 'ap-1', command: 'reboot', choices: ['once' as const, 'deny' as const] };

describe('finding runs after the app is reopened', () => {
  it('attaches to a waiting run and shows its approval under the stored transcript', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.live = [{ sessionId: 's1', waiting: true }];
    state.history = [{ id: '1', role: 'user', content: 'restart the box' }];
    const store = new ChatStore(gateway);
    expect(store.pendingApprovals()).toEqual([]);
    await store.resync();
    // Known to be waiting before the approval itself has arrived.
    expect(store.waitingChats().has('s1')).toBe(true);
    streams[0]!.emit({ type: 'run.started', runId: 'rt' });
    streams[0]!.emit({ type: 'approval.request', approval });
    await tick();
    expect(store.get('s1').items.map((i) => i.kind)).toEqual(['user', 'approval']);
    expect(store.pendingApprovals()).toMatchObject([{ sessionId: 's1', approval: { command: 'reboot' } }]);
    expect(store.get('s1').busy).toBe(true);
  });

  it('sends a queued message after an attached run ends with a transcript reload', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.live = [{ sessionId: 's1', waiting: false }];
    const store = new ChatStore(gateway);
    await store.resync();
    streams[0]!.emit({ type: 'run.started', runId: 'rt' });
    await tick();
    expect(store.queue('s1', 'after this')).toBe(true);
    // Attached runs end this way: the missed events are gone, so the transcript is read again.
    streams[0]!.emit({ type: 'history.reload' });
    streams[0]!.emit({ type: 'done' });
    streams[0]!.end();
    for (let i = 0; i < 20 && store.queued('s1').length > 0; i++) await tick();
    expect(store.queued('s1')).toEqual([]);
    expect(streams.filter((s) => s.sessionId === 's1' && !s.attached)).toHaveLength(1);
  });

  it('does not attach twice to a run it already watches', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.live = [{ sessionId: 's1', waiting: false }];
    const store = new ChatStore(gateway);
    await store.resync();
    await store.resync();
    expect(streams).toHaveLength(1);
    store.send('s2', 'hello');
    state.live = [{ sessionId: 's2', waiting: false }];
    await store.resync();
    expect(streams.filter((s) => s.sessionId === 's2')).toHaveLength(1);
  });

  it('stops listing a chat as waiting once its run ends', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.live = [{ sessionId: 's1', waiting: true }];
    const store = new ChatStore(gateway);
    await store.resync();
    streams[0]!.emit({ type: 'done' });
    streams[0]!.end();
    await tick();
    expect(store.waitingChats().size).toBe(0);
    expect(store.isLive('s1')).toBe(false);
  });

  it('does nothing on a gateway that cannot list running sessions', async () => {
    const { gateway, streams } = fakeGateway({ liveSessions: undefined });
    await new ChatStore(gateway).resync();
    expect(streams).toHaveLength(0);
  });
});

describe('the composer always has a way out', () => {
  it('unlocks at once when Stop is pressed while the connection is down', async () => {
    const { gateway, streams } = fakeGateway();
    const store = new ChatStore(gateway);
    store.send('s1', 'hello');
    streams[0]!.emit({ type: 'run.started', runId: 'rt' });
    streams[0]!.emit({ type: 'connection', state: 'reconnecting' });
    expect(store.get('s1').busy).toBe(true);
    await store.stop('s1');
    expect(store.get('s1').busy).toBe(false);
    expect(store.get('s1').reconnecting).toBe(false);
    expect(streams[0]!.aborted).toBe(true);
  });

  it('unlocks when the server cannot be told to stop', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.stopFails = true;
    const store = new ChatStore(gateway);
    store.send('s1', 'hello');
    streams[0]!.emit({ type: 'run.started', runId: 'rt' });
    await store.stop('s1');
    expect(store.get('s1').busy).toBe(false);
  });
});

describe('answering prompts and sending files', () => {
  const ask: PromptRequest = { runId: 'rt', requestId: 'srq-1', kind: 'secret', envVar: 'TOKEN' };

  it('lists a prompt as waiting and sends the answer to the gateway', async () => {
    const { gateway, streams, state } = fakeGateway();
    const store = new ChatStore(gateway);
    store.send('s1', 'deploy');
    streams[0]!.emit({ type: 'prompt.request', prompt: ask });
    const [pending] = store.pendingPrompts();
    expect(store.waitingChats().has('s1')).toBe(true);
    await store.answer('s1', pending!.itemId, { kind: 'value', value: 'abc' });
    expect(state.answers).toEqual([[ask, { kind: 'value', value: 'abc' }]]);
    expect(store.pendingPrompts()).toEqual([]);
    // The value is not kept in the transcript.
    expect(JSON.stringify(store.get('s1').items)).not.toContain('abc');
  });

  it('marks a question expired, with a notice, when the gateway had already stopped waiting', async () => {
    const { gateway, streams } = fakeGateway({ answerPrompt: async () => 'expired' });
    const store = new ChatStore(gateway);
    store.send('s1', 'deploy');
    const question: PromptRequest = { runId: 'rt', requestId: 'pq-1', kind: 'clarify', questions: [{ qid: 'q1', question: 'Which?', choices: [], multi: false }] };
    streams[0]!.emit({ type: 'prompt.request', prompt: question });
    const [pending] = store.pendingPrompts();
    await store.answer('s1', pending!.itemId, { kind: 'clarify', answers: { q1: 'main' } });
    const items = store.get('s1').items;
    expect(items.find((i) => i.kind === 'prompt')).toMatchObject({ status: 'expired' });
    expect(items.at(-1)).toMatchObject({ kind: 'notice', tone: 'info', text: expect.stringContaining('stopped waiting') });
    expect(store.pendingPrompts()).toEqual([]);
  });

  it('sends picked files with the next message only', async () => {
    const { gateway, streams } = fakeGateway();
    const store = new ChatStore(gateway);
    const file: Attachment = { kind: 'image', name: 'a.jpg', mime: 'image/jpeg', base64: 'AAAA', bytes: 3 };
    store.addFile('s1', file);
    store.addFile('s1', { ...file, name: 'b.jpg' });
    store.removeFile('s1', 0);
    expect(store.send('s1', '')).toBe(true); // a file alone is a message
    expect(streams[0]!.files).toEqual([{ ...file, name: 'b.jpg' }]);
    expect(store.files('s1')).toEqual([]);
    expect(store.get('s1').items[0]).toMatchObject({ kind: 'user', attachments: ['b.jpg'] });
  });
});

describe('saved drafts', () => {
  it('restores drafts from the last launch and saves each change', async () => {
    const saved: Record<string, string>[] = [];
    const drafts: DraftStore = { load: async () => ({ s1: 'half a thought', s2: 'older' }), save: (d) => saved.push(d) };
    const { gateway } = fakeGateway();
    const store = new ChatStore(gateway, drafts);
    store.setDraft('s2', 'typed before the load finished');
    await tick();
    expect(store.draft('s1')).toBe('half a thought');
    expect(store.draft('s2')).toBe('typed before the load finished');
    expect(store.hasDraft('s1')).toBe(true);
    store.send('s1', store.draft('s1'));
    expect(saved[saved.length - 1]).toEqual({ s2: 'typed before the load finished' });
  });
});

describe('what the rating prompt reads from the store', () => {
  it('counts a run it reattached to as busy before its first event arrives', async () => {
    const { gateway, state } = fakeGateway();
    state.live = [{ sessionId: 's1', waiting: false }];
    const store = new ChatStore(gateway);
    expect(store.anyBusy()).toBe(false);
    await store.resync();
    expect(store.get('s1').busy).toBe(false);
    expect(store.anyBusy()).toBe(true);
  });

  it('reports whether the server could be asked', async () => {
    const ok = fakeGateway();
    expect(await new ChatStore(ok.gateway).resync()).toBe(true);
    const down = fakeGateway({ liveSessions: async () => Promise.reject(new Error('offline')) });
    expect(await new ChatStore(down.gateway).resync()).toBe(false);
  });

  it('marks a run released after a failed stop as not finished', async () => {
    const { gateway, streams, state } = fakeGateway();
    state.stopFails = true;
    const store = new ChatStore(gateway);
    store.send('s1', 'hello');
    streams[0]!.emit({ type: 'run.started', runId: 'r1' });
    streams[0]!.emit({ type: 'assistant.delta', runId: 'r1', delta: 'Partial' });
    await store.stop('s1');
    await tick();
    expect(store.get('s1').busy).toBe(false);
    expect(store.get('s1').ended).toBe('other');
  });

  it('marks a run the server finished', async () => {
    const { gateway, streams } = fakeGateway();
    const store = new ChatStore(gateway);
    store.send('s1', 'hello');
    streams[0]!.emit({ type: 'done' });
    await tick();
    expect(store.get('s1').ended).toBe('finished');
  });
});
