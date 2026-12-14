import { describe, expect, it } from 'vitest';

import { ChatSeen, type SeenStore } from '../chatSeen';
import type { SessionSummary } from '../gateway';

const chat = (id: string, lastActive: number, messageCount = 4): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });

function memoryStore(initial: Record<string, string> | null = null) {
  const saved: Record<string, string>[] = [];
  const store: SeenStore = { load: async () => initial, save: (seen) => saved.push({ ...seen }) };
  return { store, saved };
}

const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('unread (1.3): what the phone counts as unread', () => {
  it('counts nothing as unread the first time a gateway is listed on this phone', async () => {
    const { store, saved } = memoryStore(null);
    const seen = new ChatSeen(() => undefined, store);
    await settle();
    seen.noteList([chat('a', 100), chat('b', 200)]);
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    expect(seen.isUnread(chat('b', 200))).toBe(false);
    // Saved even with nothing in it, so the next launch does not start over.
    expect(saved.at(-1)).toEqual({ a: '100:4', b: '200:4' });
  });

  it('marks a chat unread when it moves after it was last seen', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    seen.noteList([chat('a', 160, 6)]);
    expect(seen.isUnread(chat('a', 160, 6))).toBe(true);
  });

  it('marks a chat that arrived from elsewhere since the first listing as unread', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 100), chat('new', 300, 2)]);
    expect(seen.isUnread(chat('new', 300, 2))).toBe(true);
  });

  it('opening a chat reads it, and the listing after it closes catches what happened while it was open', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 150, 6)]);
    expect(seen.isUnread(chat('a', 150, 6))).toBe(true);
    const close = seen.opened('a');
    expect(seen.isUnread(chat('a', 150, 6))).toBe(false);
    // A reply arrives while the chat is on screen: still read.
    seen.noteList([chat('a', 200, 8)]);
    expect(seen.isUnread(chat('a', 200, 8))).toBe(false);
    close();
    // The first listing after closing takes the chat as it ended up, even if the list on screen was older.
    seen.noteList([chat('a', 230, 10)]);
    expect(seen.isUnread(chat('a', 230, 10))).toBe(false);
    // Anything after that is new.
    seen.noteList([chat('a', 400, 12)]);
    expect(seen.isUnread(chat('a', 400, 12))).toBe(true);
  });

  it('a chat on screen in two places stays read until both close', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({}).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    const one = seen.opened('a');
    const two = seen.opened('a');
    one();
    seen.noteList([chat('a', 150, 5)]);
    seen.noteList([chat('a', 180, 6)]);
    expect(seen.isUnread(chat('a', 180, 6))).toBe(false);
    two();
    two(); // A second call does nothing.
    seen.noteList([chat('a', 150, 5)]);
    seen.noteList([chat('a', 300, 7)]);
    expect(seen.isUnread(chat('a', 300, 7))).toBe(true);
  });

  it('marking a chat read (Done does this) takes it as it is now', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 150, 6)]);
    seen.markRead(chat('a', 150, 6));
    expect(seen.isUnread(chat('a', 150, 6))).toBe(false);
  });

  it('waits for what was saved before deciding, so a slow read never marks everything read', async () => {
    let release: (v: Record<string, string> | null) => void = () => undefined;
    const store: SeenStore = { load: () => new Promise((r) => (release = r)), save: () => undefined };
    let changes = 0;
    const seen = new ChatSeen(() => changes++, store);
    seen.noteList([chat('a', 100), chat('b', 500, 9)]);
    // Nothing known yet: nothing is called unread.
    expect(seen.isUnread(chat('b', 500, 9))).toBe(false);
    release({ a: '100:4', b: '200:4' });
    await settle();
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    expect(seen.isUnread(chat('b', 500, 9))).toBe(true);
    expect(changes).toBeGreaterThan(0);
  });

  it('forgets chats the gateway no longer lists', async () => {
    const { store, saved } = memoryStore({ a: '100:4', gone: '50:1' });
    const seen = new ChatSeen(() => undefined, store);
    await settle();
    seen.noteList([chat('a', 100)]);
    expect(saved.at(-1)).toEqual({ a: '100:4' });
  });

  it('a store that cannot be read starts as a first listing', async () => {
    const store: SeenStore = { load: async () => Promise.reject(new Error('disk')), save: () => undefined };
    const seen = new ChatSeen(() => undefined, store);
    await settle();
    seen.noteList([chat('a', 100)]);
    expect(seen.isUnread(chat('a', 100))).toBe(false);
  });

  it('without a store (tests, demo before saving), it still works in memory', () => {
    const seen = new ChatSeen(() => undefined);
    seen.noteList([chat('a', 100)]);
    seen.noteList([chat('a', 200, 5)]);
    expect(seen.isUnread(chat('a', 200, 5))).toBe(true);
  });
});

describe('the chat store keeps read marks per chat on screen', () => {
  it('a chat shown on screen is read, and Done marks it read too', async () => {
    const { ChatStore } = await import('../chatStore');
    const { DemoGateway } = await import('../demoGateway');
    const store = new ChatStore(new DemoGateway(), undefined, undefined, memoryStore({}).store);
    await settle();
    store.seen.noteList([chat('a', 100), chat('b', 100)]);
    store.seen.noteList([chat('a', 200, 5), chat('b', 200, 5)]);
    expect(store.seen.isUnread(chat('a', 200, 5))).toBe(true);
    const hide = store.showing('a');
    expect(store.seen.isUnread(chat('a', 200, 5))).toBe(false);
    hide();
    store.markDone(chat('b', 200, 5));
    expect(store.seen.isUnread(chat('b', 200, 5))).toBe(false);
    expect(store.marks.isDone(chat('b', 200, 5), false)).toBe(true);
  });
});
