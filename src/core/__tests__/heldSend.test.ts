/**
 * Type while reconnecting (1.2.x, D90): one message held while a run's connection
 * is down, sent only once the connection is back and the chat is idle.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatStore, HELD_SETTLE_MS } from '../chatStore';
import type { ChatEvent } from '../events';
import type { Gateway, StreamHandle } from '../gateway';

interface Turn {
  text: string;
  files: string[];
  emit(e: ChatEvent): void;
  end(): void;
}

function scripted() {
  const turns: Turn[] = [];
  const gateway = {
    kind: 'hermes',
    getMessages: async () => [],
    sendMessage(_id: string, text: string, on: (e: ChatEvent) => void, files: { name: string }[] = []): StreamHandle {
      let end!: () => void;
      const done = new Promise<void>((r) => (end = r));
      turns.push({ text, files: files.map((f) => f.name), emit: on, end });
      return { done, abort: () => end() };
    },
    stopRun: async () => undefined,
    resolveApproval: async () => undefined,
  } as unknown as Gateway;
  return { gateway, turns };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A turn under way whose connection has just dropped. */
async function reconnecting() {
  const { gateway, turns } = scripted();
  const store = new ChatStore(gateway);
  store.send('c', 'first');
  const turn = turns[0]!;
  turn.emit({ type: 'run.started', runId: 'r1' });
  // The gateway took the first message before the connection dropped (D147).
  turn.emit({ type: 'prompt.accepted' });
  turn.emit({ type: 'connection', state: 'reconnecting' });
  return { store, turns, turn };
}

const sentTexts = (turns: Turn[]) => turns.map((t) => t.text);

afterEach(() => {
  vi.useRealTimers();
});

describe('a message held for the reconnect', () => {
  it('is refused unless the connection is down, and only one is held', async () => {
    const { gateway } = scripted();
    const store = new ChatStore(gateway);
    expect(store.holdUntilReconnected('c', 'hi')).toBe(false);
    const r = await reconnecting();
    expect(r.store.holdUntilReconnected('c', '  ')).toBe(false);
    expect(r.store.holdUntilReconnected('c', 'next')).toBe(true);
    expect(r.store.holdUntilReconnected('c', 'another')).toBe(false);
    expect(r.store.heldMessage('c')).toBe('next');
  });

  it('keeps the draft out of the box while held, and ✕ hands it back', async () => {
    const { store } = await reconnecting();
    store.setDraft('c', 'next');
    store.holdUntilReconnected('c', 'next');
    expect(store.draft('c')).toBe('');
    expect(store.takeBackHeld('c')).toBe('next');
    expect(store.heldMessage('c')).toBeUndefined();
  });

  it('sends once the connection is back and the run then finishes', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'assistant.delta', delta: 'caught up' });
    turn.emit({ type: 'run.terminal', status: 'completed' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first', 'next']);
    expect(store.heldMessage('c')).toBeUndefined();
  });

  it('keeps what was typed after it in the box when it sends', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    store.setDraft('c', 'still typing');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first', 'next']);
    expect(store.draft('c')).toBe('still typing');
  });

  it('never sends when the connection gave up; it goes back to the box', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'error', message: 'Lost the connection.' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('goes back to the box when the person stops waiting', async () => {
    const { store, turns } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    store.setDraft('c', 'more');
    store.release('c');
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next\n\nmore');
  });

  it('goes back to the box when the reconnected run waits on the person', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'approval.request', approval: { runId: 'r1', requestId: 'a1', command: 'rm x', choices: ['once', 'deny'] } });
    expect(store.heldMessage('c')).toBeUndefined();
    expect(store.draft('c')).toBe('next');
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
  });

  it('goes back to the box when the reconnected run is still going', async () => {
    vi.useFakeTimers();
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    vi.advanceTimersByTime(HELD_SETTLE_MS - 1);
    expect(store.heldMessage('c')).toBe('next');
    vi.advanceTimersByTime(1);
    expect(store.heldMessage('c')).toBeUndefined();
    expect(store.draft('c')).toBe('next');
    expect(sentTexts(turns)).toEqual(['first']);
  });

  it('is never kept anywhere that outlives the app: a new store starts without it', async () => {
    const saved: Record<string, string>[] = [];
    const { gateway, turns } = scripted();
    const store = new ChatStore(gateway, { load: async () => ({}), save: (d) => saved.push(d) });
    store.send('c', 'first');
    turns[0]!.emit({ type: 'connection', state: 'reconnecting' });
    store.holdUntilReconnected('c', 'next');
    expect(saved.some((d) => Object.values(d).includes('next'))).toBe(false);
    store.dispose();
    expect(store.heldMessage('c')).toBeUndefined();
  });

  it('sends only its own text: files picked after it was held stay for the next message', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    store.addFile('c', { kind: 'image', name: 'later.png', mime: 'image/png', base64: '', bytes: 0 });
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first', 'next']);
    expect(turns[1]!.files).toEqual([]);
    expect(store.files('c').map((f) => f.name)).toEqual(['later.png']);
  });

  it('is refused while messages are queued, so it can never jump ahead of them', async () => {
    const { store, turns, turn } = await reconnecting();
    expect(store.queue('c', 'queued first')).toBe(true);
    expect(store.holdUntilReconnected('c', 'typed later')).toBe(false);
    expect(store.heldMessage('c')).toBeUndefined();
    // The screen adds it to the queue instead: order is kept.
    expect(store.queue('c', 'typed later')).toBe(true);
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first', 'queued first']);
    turns[1]!.emit({ type: 'prompt.accepted' });
    turns[1]!.emit({ type: 'done' });
    turns[1]!.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first', 'queued first', 'typed later']);
  });

  it('goes back to the box when the reconnected run then fails', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'error', message: 'The model refused.' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('goes back to the box when the run ends while still reconnecting', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('is never sent after the person presses Stop, even when the run then reports it completed', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    await store.stop('c');
    turn.emit({ type: 'run.terminal', status: 'completed' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('goes back to the box when an approval is still waiting as the stream closes', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'done' });
    // A late approval after the run said it was done, before the stream closed.
    turn.emit({ type: 'approval.request', approval: { runId: 'r1', requestId: 'a2', command: 'rm y', choices: ['once', 'deny'] } });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('goes back to the box at once when the connection returns to an approval that arrived while it was down', async () => {
    const { store, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'approval.request', approval: { runId: 'r1', requestId: 'a3', command: 'rm z', choices: ['once', 'deny'] } });
    expect(store.heldMessage('c')).toBe('next');
    turn.emit({ type: 'connection', state: 'live' });
    expect(store.heldMessage('c')).toBeUndefined();
    expect(store.draft('c')).toBe('next');
  });

  it('takes the queue back with it: a message queued after the reconnect never sends on its own', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'A');
    turn.emit({ type: 'connection', state: 'live' });
    expect(store.queue('c', 'B')).toBe(true);
    store.setDraft('c', 'typing');
    turn.emit({ type: 'error', message: 'The model refused.' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.queued('c')).toEqual([]);
    expect(store.draft('c')).toBe('A\n\nB\n\ntyping');
  });

  it('takes the queue back with it when the reconnected run is still going', async () => {
    vi.useFakeTimers();
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'A');
    turn.emit({ type: 'connection', state: 'live' });
    expect(store.queue('c', 'B')).toBe(true);
    vi.advanceTimersByTime(HELD_SETTLE_MS);
    expect(store.queued('c')).toEqual([]);
    expect(store.draft('c')).toBe('A\n\nB');
    turn.emit({ type: 'done' });
    turn.end();
    await vi.runAllTimersAsync();
    expect(sentTexts(turns)).toEqual(['first']);
  });

  it('is refused while files are attached: it would send without them', async () => {
    const { store } = await reconnecting();
    store.addFile('c', { kind: 'image', name: 'shot.png', mime: 'image/png', base64: '', bytes: 0 });
    expect(store.holdUntilReconnected('c', 'look at this')).toBe(false);
    expect(store.heldMessage('c')).toBeUndefined();
    store.removeFile('c', 0);
    expect(store.holdUntilReconnected('c', 'look at this')).toBe(true);
  });

  it('goes back to the box when the connection drops again after coming back, even if the run then finishes', async () => {
    const { store, turns, turn } = await reconnecting();
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    turn.emit({ type: 'connection', state: 'reconnecting' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('goes back to the box when the server says the chat waits on the person while the transcript reloads', async () => {
    const turns: Turn[] = [];
    let answer!: (m: never[]) => void;
    const gateway = {
      kind: 'hermes',
      getMessages: () => new Promise<never[]>((r) => (answer = r)),
      sendMessage(_id: string, text: string, on: (e: ChatEvent) => void): StreamHandle {
        let end!: () => void;
        const done = new Promise<void>((r) => (end = r));
        turns.push({ text, files: [], emit: on, end });
        return { done, abort: () => end() };
      },
      liveSessions: async () => [{ sessionId: 'c', waiting: true }],
      attach: (): StreamHandle => ({ done: new Promise<void>(() => undefined), abort: () => undefined }),
      stopRun: async () => undefined,
      resolveApproval: async () => undefined,
    } as unknown as Gateway;
    const store = new ChatStore(gateway);
    store.send('c', 'first');
    const turn = turns[0]!;
    turn.emit({ type: 'run.started', runId: 'r1' });
    turn.emit({ type: 'connection', state: 'reconnecting' });
    store.holdUntilReconnected('c', 'next');
    turn.emit({ type: 'connection', state: 'live' });
    // A reload after the terminal event marks the run 'other' (never sends); this order reaches the check after the reload.
    turn.emit({ type: 'history.reload' });
    turn.emit({ type: 'run.terminal', status: 'completed' });
    turn.emit({ type: 'done' });
    turn.end();
    await flush();
    // The reload is in flight; meanwhile the server reports an approval waiting in this chat.
    await store.resync();
    answer([]);
    await flush();
    expect(sentTexts(turns)).toEqual(['first']);
    expect(store.draft('c')).toBe('next');
  });

  it('keeps its chat in memory however many other chats are opened', async () => {
    const { gateway } = scripted();
    const store = new ChatStore(gateway);
    store.dispatch('c', { type: 'connection', state: 'reconnecting' });
    expect(store.holdUntilReconnected('c', 'next')).toBe(true);
    for (let i = 0; i < 20; i++) await store.load(`other${i}`);
    expect(store.cachedChats()).toContain('c');
    expect(store.get('c').reconnecting).toBe(true);
  });
});
