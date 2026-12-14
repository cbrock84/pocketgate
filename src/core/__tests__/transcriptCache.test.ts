import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatStore } from '../chatStore';
import type { ChatEvent } from '../events';
import type { Gateway, HistoryMessage, SessionSummary, StreamHandle } from '../gateway';
import type { ChatItem } from '../transcript';
import { client, FakeServer, okFetch } from './fakeDashboard';
import { MAX_CACHED_CHATS, PREFETCH_COUNT, REFRESH_HINT_MS, prefetchOrder, reconcileItems } from '../transcriptCache';

const user = (id: string, text: string): HistoryMessage => ({ id, role: 'user', content: text });
const reply = (id: string, text: string): HistoryMessage => ({ id, role: 'assistant', content: text });

/** A gateway whose transcript reads are counted and can be held open; every other call fails the test. */
function fakeGateway(history: Record<string, HistoryMessage[]> = {}) {
  const reads: string[] = [];
  const refused: string[] = [];
  let hold: Promise<void> | null = null;
  const refuse = (name: string) => () => {
    refused.push(name);
    throw new Error(`${name} must not be called`);
  };
  const gateway: Gateway & { reads: string[]; refused: string[]; history: typeof history; holdReads(p: Promise<void> | null): void } = {
    kind: 'hermes',
    reads,
    refused,
    history,
    holdReads(p) {
      hold = p;
    },
    testConnection: refuse('testConnection'),
    listSessions: refuse('listSessions'),
    createSession: refuse('createSession'),
    renameSession: refuse('renameSession'),
    deleteSession: refuse('deleteSession'),
    async getMessages(sessionId) {
      reads.push(sessionId);
      if (hold) await hold;
      const rows = history[sessionId];
      if (!rows) throw new Error('Not found');
      return rows.map((r) => ({ ...r }));
    },
    sendMessage: refuse('sendMessage') as unknown as Gateway['sendMessage'],
    stopRun: refuse('stopRun'),
    resolveApproval: refuse('resolveApproval'),
    // The resuming paths: a read ahead must never reach them.
    attach: refuse('attach') as unknown as Gateway['attach'],
    liveSessions: refuse('liveSessions'),
    getEffort: refuse('getEffort'),
    contextUsage: refuse('contextUsage'),
    listModels: refuse('listModels'),
  };
  return gateway;
}

const texts = (store: ChatStore, id: string) => store.get(id).items.map((i) => (i.kind === 'user' || i.kind === 'assistant' ? i.text : i.kind));

afterEach(() => {
  vi.useRealTimers();
});

describe('reconcileItems', () => {
  const a: ChatItem = { kind: 'user', id: 'h1', text: 'hi' };
  const b: ChatItem = { kind: 'assistant', id: 'h2', text: 'hello', streaming: false };

  it('returns the old list itself when nothing changed', () => {
    const prev = [a, b];
    expect(reconcileItems(prev, [{ ...a }, { ...b }])).toBe(prev);
  });

  it('keeps unchanged rows and adds the server’s new ones', () => {
    const c: ChatItem = { kind: 'user', id: 'h3', text: 'more' };
    const out = reconcileItems([a, b], [{ ...a }, { ...b }, c]);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(b);
    expect(out[2]).toBe(c);
  });

  it('drops rows the server no longer has, and never duplicates', () => {
    const out = reconcileItems([a, b], [{ ...a }]);
    expect(out).toEqual([a]);
    expect(out[0]).toBe(a);
  });

  it('takes the server’s version of an edited row', () => {
    const edited: ChatItem = { kind: 'assistant', id: 'h2', text: 'hello, edited', streaming: false };
    const out = reconcileItems([a, b], [{ ...a }, edited]);
    expect(out[0]).toBe(a);
    expect(out[1]).toBe(edited);
  });
});

describe('prefetchOrder', () => {
  const s = (id: string, lastActive: number): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount: 1 });
  const sessions = [s('old', 1), s('newest', 9), s('mid', 5), s('pinned', 2), s('newer', 7)];

  it('puts pinned chats first, then the most recently active, three in all', () => {
    expect(prefetchOrder(sessions, ['pinned'])).toEqual(['pinned', 'newest', 'newer']);
    expect(PREFETCH_COUNT).toBe(3);
  });

  it('skips a pin the gateway did not list', () => {
    expect(prefetchOrder(sessions, ['gone', 'mid'], 2)).toEqual(['mid', 'newest']);
  });
});

describe('saved chats open at once', () => {
  it('shows a chat read earlier at once, then folds in the fresh read without redrawing unchanged rows', async () => {
    const gw = fakeGateway({ c1: [user('1', 'hi'), reply('2', 'hello')] });
    const store = new ChatStore(gw);
    await store.load('c1');
    expect(gw.reads).toEqual(['c1']);
    const before = store.get('c1').items;

    // Reopen: the server has one more row.
    gw.history.c1 = [user('1', 'hi'), reply('2', 'hello'), user('3', 'and now?')];
    let release!: () => void;
    gw.holdReads(new Promise<void>((r) => (release = r)));
    const reopening = store.load('c1');
    // Cache hit: the transcript is on screen before the read returns.
    expect(store.isLoaded('c1')).toBe(true);
    expect(store.get('c1').items).toBe(before);
    release();
    await reopening;
    const after = store.get('c1').items;
    expect(texts(store, 'c1')).toEqual(['hi', 'hello', 'and now?']);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it('does not notify at all when the fresh read matches what is shown', async () => {
    const gw = fakeGateway({ c1: [user('1', 'hi')] });
    const store = new ChatStore(gw);
    await store.load('c1');
    const version = store.getVersion();
    const state = store.get('c1');
    await store.load('c1');
    expect(store.get('c1')).toBe(state);
    expect(store.getVersion()).toBe(version);
  });

  it('follows the server when it has fewer rows or an edited row', async () => {
    const gw = fakeGateway({ c1: [user('1', 'hi'), reply('2', 'first answer'), user('3', 'cut later')] });
    const store = new ChatStore(gw);
    await store.load('c1');
    const first = store.get('c1').items[0];
    gw.history.c1 = [user('1', 'hi'), reply('2', 'rewritten answer')];
    await store.load('c1');
    expect(texts(store, 'c1')).toEqual(['hi', 'rewritten answer']);
    expect(store.get('c1').items[0]).toBe(first);
  });

  it('a cache miss reads the chat with nothing shown first', async () => {
    const gw = fakeGateway({ c1: [user('1', 'hi')] });
    const store = new ChatStore(gw);
    expect(store.isLoaded('c1')).toBe(false);
    expect(store.cachedChats()).toEqual([]);
    const loading = store.load('c1');
    expect(store.isLoaded('c1')).toBe(false);
    await loading;
    expect(texts(store, 'c1')).toEqual(['hi']);
  });

  it('says it is refreshing only when the background read takes over a second', async () => {
    vi.useFakeTimers();
    const gw = fakeGateway({ c1: [user('1', 'hi')] });
    const store = new ChatStore(gw);
    await store.load('c1');
    let release!: () => void;
    gw.holdReads(new Promise<void>((r) => (release = r)));
    const reopening = store.load('c1');
    vi.advanceTimersByTime(REFRESH_HINT_MS - 1);
    expect(store.isRefreshing('c1')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(store.isRefreshing('c1')).toBe(true);
    release();
    await reopening;
    expect(store.isRefreshing('c1')).toBe(false);
  });

  it('never shows the hint on a first read, which has its own spinner', async () => {
    vi.useFakeTimers();
    const gw = fakeGateway({ c1: [user('1', 'hi')] });
    const store = new ChatStore(gw);
    let release!: () => void;
    gw.holdReads(new Promise<void>((r) => (release = r)));
    const loading = store.load('c1');
    vi.advanceTimersByTime(REFRESH_HINT_MS * 3);
    expect(store.isRefreshing('c1')).toBe(false);
    release();
    await loading;
  });

  it('keeps at most twenty chats in memory, forgetting the least recently opened', async () => {
    const history: Record<string, HistoryMessage[]> = {};
    for (let i = 0; i <= MAX_CACHED_CHATS; i++) history[`c${i}`] = [user('1', `chat ${i}`)];
    const gw = fakeGateway(history);
    const store = new ChatStore(gw);
    for (let i = 0; i < MAX_CACHED_CHATS; i++) await store.load(`c${i}`);
    // Reopening c0 makes c1 the oldest.
    await store.load('c0');
    await store.load(`c${MAX_CACHED_CHATS}`);
    expect(store.cachedChats()).toHaveLength(MAX_CACHED_CHATS);
    expect(store.isLoaded('c1')).toBe(false);
    expect(store.get('c1').items).toEqual([]);
    expect(store.isLoaded('c0')).toBe(true);
    expect(MAX_CACHED_CHATS).toBe(20);
  });

  it('never forgets a chat that is running or waiting on the person', async () => {
    const history: Record<string, HistoryMessage[]> = {};
    for (let i = 0; i <= MAX_CACHED_CHATS; i++) history[`c${i}`] = [user('1', `chat ${i}`)];
    const store = new ChatStore(fakeGateway(history));
    await store.load('c0');
    await store.load('c1');
    // Running: c0. Waiting on the person, with no run marked busy here (as after a reload): c1.
    store.dispatch('c0', { type: 'run.started', runId: 'r1' });
    store.dispatch('c1', { type: 'prompt.request', prompt: { runId: 'r2', requestId: 'q1', kind: 'clarify', questions: [{ qid: 'a', question: 'Which?', choices: [], multi: false }] } });
    expect(store.get('c1').busy).toBe(false);
    for (let i = 2; i <= MAX_CACHED_CHATS; i++) await store.load(`c${i}`);
    expect(store.isLoaded('c0')).toBe(true);
    expect(store.isLoaded('c1')).toBe(true);
    expect(store.pendingPrompts()).toHaveLength(1);
    expect(store.isLoaded('c2')).toBe(false);
  });

  it('drops every transcript when the gateway is forgotten or switched', async () => {
    const store = new ChatStore(fakeGateway({ c1: [user('1', 'hi')] }));
    await store.load('c1');
    store.dispose();
    expect(store.cachedChats()).toEqual([]);
    expect(store.get('c1').items).toEqual([]);
    expect(store.isLoaded('c1')).toBe(false);
  });
});

describe('reading ahead the top of the Chats list', () => {
  it('reads only the stored transcript, never a path that resumes or continues a run', async () => {
    const gw = fakeGateway({ a: [user('1', 'A')], b: [user('1', 'B')], c: [user('1', 'C')] });
    const store = new ChatStore(gw);
    store.prefetch(['a', 'b', 'c']);
    await vi.waitFor(() => expect(store.isLoaded('c')).toBe(true));
    expect(gw.reads.sort()).toEqual(['a', 'b', 'c']);
    expect(gw.refused).toEqual([]);
    // Opening a read-ahead chat shows it at once.
    expect(texts(store, 'b')).toEqual(['B']);
  });

  it('an open joins a read ahead in flight instead of reading twice', async () => {
    const gw = fakeGateway({ a: [user('1', 'A')] });
    const store = new ChatStore(gw);
    let release!: () => void;
    gw.holdReads(new Promise<void>((r) => (release = r)));
    store.prefetch(['a']);
    const opening = store.load('a');
    release();
    await opening;
    expect(gw.reads).toEqual(['a']);
    expect(texts(store, 'a')).toEqual(['A']);
  });

  it('skips chats already read, and fails quietly', async () => {
    const gw = fakeGateway({ a: [user('1', 'A')] });
    const store = new ChatStore(gw);
    await store.load('a');
    store.prefetch(['a', 'missing']);
    await vi.waitFor(() => expect(gw.reads).toEqual(['a', 'missing']));
    await new Promise((r) => setTimeout(r, 0));
    expect(store.loadError('missing')).toBeUndefined();
    // Opening it reads again and says why it failed.
    await store.load('missing');
    expect(store.loadError('missing')).toBe('Not found');
  });

  it('never reads ahead a chat this app is streaming', async () => {
    const gw = fakeGateway({ a: [user('1', 'A')] });
    const events: ((e: ChatEvent) => void)[] = [];
    gw.sendMessage = ((_id: string, _t: string, on: (e: ChatEvent) => void): StreamHandle => {
      events.push(on);
      return { done: new Promise<void>(() => undefined), abort: () => undefined };
    }) as Gateway['sendMessage'];
    const store = new ChatStore(gw);
    store.send('a', 'go');
    store.prefetch(['a']);
    expect(gw.reads).toEqual([]);
  });

  it('over the dashboard, reads ahead with the REST transcript read alone: no socket, no session.resume', async () => {
    const server = new FakeServer();
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetch = okFetch({ '/api/sessions/s1/messages': { messages: [{ id: 1, role: 'user', content: 'from the gateway' }] } }, seen);
    const store = new ChatStore(client(server, fetch));
    store.prefetch(['s1']);
    await vi.waitFor(() => expect(store.isLoaded('s1')).toBe(true));
    expect(texts(store, 's1')).toEqual(['from the gateway']);
    expect(seen.map((r) => r.url.split('?')[0])).toEqual(['https://dash.example.com/api/sessions/s1/messages']);
    expect(server.sockets).toEqual([]);
  });

  it('never pushes a chat out of a full memory to read ahead a guess', async () => {
    const history: Record<string, HistoryMessage[]> = { guess: [user('1', 'G')] };
    for (let i = 0; i < MAX_CACHED_CHATS; i++) history[`c${i}`] = [user('1', `chat ${i}`)];
    const gw = fakeGateway(history);
    const store = new ChatStore(gw);
    for (let i = 0; i < MAX_CACHED_CHATS; i++) await store.load(`c${i}`);
    gw.reads.length = 0;
    store.prefetch(['guess']);
    await new Promise((r) => setTimeout(r, 0));
    expect(gw.reads).toEqual([]);
    expect(store.isLoaded('c0')).toBe(true);
    expect(store.cachedChats()).toHaveLength(MAX_CACHED_CHATS);
  });
});

describe('the chat on screen', () => {
  it('is never forgotten to make room, however many chats open after it', async () => {
    const history: Record<string, HistoryMessage[]> = {};
    for (let i = 0; i <= MAX_CACHED_CHATS + 1; i++) history[`c${i}`] = [user('1', `chat ${i}`)];
    const store = new ChatStore(fakeGateway(history));
    await store.load('c0');
    const hide = store.showing('c0');
    for (let i = 1; i <= MAX_CACHED_CHATS + 1; i++) await store.load(`c${i}`);
    expect(store.isLoaded('c0')).toBe(true);
    hide();
    await store.load('c1');
    await store.load(`c${MAX_CACHED_CHATS + 1}`);
    await store.load('c2');
    await store.load('c3');
    expect(store.isLoaded('c0')).toBe(false);
  });

  it('keeps a turn that started and finished during a slow re-read', async () => {
    const gw = fakeGateway({ c1: [user('1', 'hi')] });
    let turn!: { emit: (e: ChatEvent) => void; end: () => void };
    gw.sendMessage = ((_id: string, _t: string, on: (e: ChatEvent) => void): StreamHandle => {
      let end!: () => void;
      const done = new Promise<void>((r) => (end = r));
      turn = { emit: on, end };
      return { done, abort: () => end() };
    }) as Gateway['sendMessage'];
    const store = new ChatStore(gw);
    await store.load('c1');
    let release!: () => void;
    gw.holdReads(new Promise<void>((r) => (release = r)));
    const reopening = store.load('c1');
    store.send('c1', 'more');
    turn.emit({ type: 'assistant.delta', delta: 'answer' });
    turn.emit({ type: 'done' });
    turn.end();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.get('c1').busy).toBe(false);
    // The read started before the turn answers with the older transcript: that must not replace the turn.
    // It reads again instead, and by then the gateway has stored the turn.
    gw.getMessages = async () => [user('1', 'hi'), user('2', 'more'), reply('3', 'answer')];
    release();
    await reopening;
    expect(texts(store, 'c1')).toEqual(['hi', 'more', 'answer']);
  });
});
