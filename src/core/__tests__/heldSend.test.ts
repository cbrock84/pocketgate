/**
 * Type while reconnecting (1.2.x, D92): one message held while a run's connection
 * is down, sent only once the connection is back and the chat is idle.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatStore, HELD_SETTLE_MS } from '../chatStore';
import type { ChatEvent } from '../events';
import type { Gateway, StreamHandle } from '../gateway';

interface Turn {
  text: string;
  emit(e: ChatEvent): void;
  end(): void;
}

function scripted() {
  const turns: Turn[] = [];
  const gateway = {
    kind: 'hermes',
    getMessages: async () => [],
    sendMessage(_id: string, text: string, on: (e: ChatEvent) => void): StreamHandle {
      let end!: () => void;
      const done = new Promise<void>((r) => (end = r));
      turns.push({ text, emit: on, end });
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
});
