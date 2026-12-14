import { describe, expect, it } from 'vitest';

import { ChatSeen, MAX_MARKS, readSavedSeen, writeSavedSeen, type SavedSeen, type SeenStore } from '../chatSeen';
import type { SessionSummary } from '../gateway';

const chat = (id: string, lastActive: number, messageCount = 4): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });

/** A store that keeps what was saved, as the phone's storage does across launches. */
function memoryStore(initial: Record<string, string> | null = null, reading: string[] = []) {
  const saved: SavedSeen[] = [];
  let current: SavedSeen | null = initial ? { marks: Object.entries(initial), reading } : null;
  const store: SeenStore = {
    load: async () => current,
    save: (seen) => {
      current = { marks: seen.marks.map(([id, m]) => [id, m]), reading: [...seen.reading] };
      saved.push(current);
    },
  };
  const marks = () => Object.fromEntries(current?.marks ?? []);
  return { store, saved, marks, current: () => current };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe('unread (1.3): what the phone counts as unread', () => {
  it('counts nothing as unread the first time a gateway is listed on this phone', async () => {
    const { store, marks } = memoryStore(null);
    const seen = new ChatSeen(() => undefined, store);
    await settle();
    seen.noteList([chat('a', 100), chat('b', 200)]);
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    expect(seen.isUnread(chat('b', 200))).toBe(false);
    expect(marks()).toEqual({ a: '100:4', b: '200:4' });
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
    // With no Chats list to ask, the next listing takes the chat as it ended up.
    seen.noteList([chat('a', 230, 10)]);
    expect(seen.isUnread(chat('a', 230, 10))).toBe(false);
    // Anything after that is new.
    seen.noteList([chat('a', 400, 12)]);
    expect(seen.isUnread(chat('a', 400, 12))).toBe(true);
  });

  it('closing a chat lists again, and that listing takes it as it ended up', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    let listings = 0;
    seen.listWith(async () => {
      listings++;
      seen.noteList([chat('a', 200, 8)]);
      return true;
    });
    const close = seen.opened('a');
    expect(listings).toBe(0);
    close();
    await settle();
    expect(listings).toBe(1);
    expect(seen.isUnread(chat('a', 200, 8))).toBe(false);
    seen.noteList([chat('a', 300, 9)]);
    expect(seen.isUnread(chat('a', 300, 9))).toBe(true);
  });

  it('a chat that closes while its listing fails keeps what was seen, so a later outside reply is unread', async () => {
    for (const lister of [async () => false, async () => Promise.reject(new Error('offline'))]) {
      const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
      await settle();
      seen.listWith(lister);
      seen.noteList([chat('a', 100)]);
      const close = seen.opened('a');
      seen.noteList([chat('a', 150, 6)]); // Two panes: the list follows the open chat.
      close();
      await settle();
      // A reply from elsewhere lands before the next listing that works.
      seen.noteList([chat('a', 200, 8)]);
      expect(seen.isUnread(chat('a', 200, 8))).toBe(true);
    }
  });

  it('a chat opened from the list and closed while listing fails stays read as it was seen', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.listWith(async () => false);
    seen.noteList([chat('a', 150, 6)]);
    expect(seen.isUnread(chat('a', 150, 6))).toBe(true);
    seen.opened('a')();
    await settle();
    seen.noteList([chat('a', 150, 6)]);
    expect(seen.isUnread(chat('a', 150, 6))).toBe(false);
  });

  it('a chat on screen is never shown unread, even before a listing has it', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('b', 100)]);
    const close = seen.opened('a');
    expect(seen.isUnread(chat('a', 200, 8))).toBe(false);
    close();
  });

  it('a chat on screen when the app is killed is not unread on the next launch', async () => {
    const disk = memoryStore({ a: '100:4' });
    const first = new ChatSeen(() => undefined, disk.store);
    await settle();
    first.noteList([chat('a', 100)]);
    first.opened('a');
    // The person sends, reads the reply, and the app is killed with the chat on screen. Nothing listed meanwhile.
    const second = new ChatSeen(() => undefined, disk.store);
    await settle();
    second.noteList([chat('a', 200, 8)]);
    expect(second.isUnread(chat('a', 200, 8))).toBe(false);
    // Only the first listing after launch takes it as read.
    second.noteList([chat('a', 300, 9)]);
    expect(second.isUnread(chat('a', 300, 9))).toBe(true);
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
    let release: (v: SavedSeen | null) => void = () => undefined;
    const store: SeenStore = { load: () => new Promise((r) => (release = r)), save: () => undefined };
    let changes = 0;
    const seen = new ChatSeen(() => changes++, store);
    seen.noteList([chat('a', 100), chat('b', 500, 9)]);
    // Nothing known yet: nothing is called unread.
    expect(seen.isUnread(chat('b', 500, 9))).toBe(false);
    release({ marks: [['a', '100:4'], ['b', '200:4']], reading: [] });
    await settle();
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    expect(seen.isUnread(chat('b', 500, 9))).toBe(true);
    expect(changes).toBeGreaterThan(0);
  });

  it('saves nothing before what was saved is known, and a mark made meanwhile wins over the saved one', async () => {
    let release: (v: SavedSeen | null) => void = () => undefined;
    const saved: SavedSeen[] = [];
    const store: SeenStore = { load: () => new Promise((r) => (release = r)), save: (s) => saved.push(s) };
    const seen = new ChatSeen(() => undefined, store);
    seen.markRead(chat('a', 200, 8)); // Done, before the saved marks arrive.
    // Saving now would write over every saved mark with this one.
    expect(saved).toEqual([]);
    release({ marks: [['a', '100:4'], ['b', '50:1']], reading: [] });
    await settle();
    expect(seen.isUnread(chat('a', 200, 8))).toBe(false);
    expect(Object.fromEntries(saved.at(-1)?.marks ?? [])).toEqual({ a: '200:8', b: '50:1' });
  });

  it('an empty listing changes nothing: no mark is dropped and a first listing is still to come', async () => {
    const kept = memoryStore({ a: '100:4', b: '200:4' });
    const seen = new ChatSeen(() => undefined, kept.store);
    await settle();
    const writes = kept.saved.length;
    seen.noteList([]);
    expect(kept.saved.length).toBe(writes);
    seen.noteList([chat('a', 100), chat('b', 200)]);
    expect(seen.isUnread(chat('b', 200))).toBe(false);

    const fresh = new ChatSeen(() => undefined, memoryStore(null).store);
    await settle();
    fresh.noteList([]);
    fresh.noteList([chat('a', 100)]);
    expect(fresh.isUnread(chat('a', 100))).toBe(false);
  });

  it('a read chat that leaves the listing and comes back unchanged is still read', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4', old: '50:1' }).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    seen.noteList([chat('old', 50, 1), chat('a', 100)]);
    expect(seen.isUnread(chat('old', 50, 1))).toBe(false);
  });

  it(`keeps at most ${MAX_MARKS} marks, dropping the least recently listed or read`, async () => {
    const initial: Record<string, string> = {};
    for (let i = 0; i < MAX_MARKS; i++) initial[`x${i}`] = '1:1';
    const disk = memoryStore(initial);
    const seen = new ChatSeen(() => undefined, disk.store);
    await settle();
    for (let i = 0; i < 3; i++) seen.markRead(chat(`done${i}`, 10));
    expect(disk.current()?.marks.length).toBe(MAX_MARKS);
    expect(disk.marks()).not.toHaveProperty('x0');
    expect(disk.marks()).toHaveProperty('x3');
    // A listing that adds marks is held to the bound too, and listed chats are the last to go.
    seen.opened('n1');
    seen.opened('n2');
    seen.noteList([chat('n1', 5), chat('n2', 5), chat('x3', 1, 1)]);
    expect(disk.current()?.marks.length).toBe(MAX_MARKS);
    expect(disk.marks()).toHaveProperty('x3');
    expect(disk.marks()).toHaveProperty('n1');
    expect(disk.marks()).not.toHaveProperty('x4');
  });

  it('writes to storage only when something changed', async () => {
    const disk = memoryStore({ a: '100:4' });
    const seen = new ChatSeen(() => undefined, disk.store);
    await settle();
    seen.noteList([chat('a', 100)]);
    seen.noteList([chat('a', 100)]);
    expect(disk.saved.length).toBe(0);
    seen.noteList([chat('a', 100), chat('b', 300)]);
    seen.noteList([chat('a', 100), chat('b', 300)]);
    expect(disk.saved.length).toBe(0); // b is unread: it holds no mark, so nothing changed.
    seen.markRead(chat('b', 300));
    expect(disk.saved.length).toBe(1);
    seen.noteList([chat('a', 100), chat('b', 300)]); // May reorder by recency once.
    const after = disk.saved.length;
    seen.noteList([chat('a', 100), chat('b', 300)]);
    seen.noteList([chat('a', 100), chat('b', 300)]);
    expect(disk.saved.length).toBe(after);
  });

  it('a store that cannot be read starts as a first listing, and then counts unread as usual', async () => {
    const store: SeenStore = { load: async () => Promise.reject(new Error('disk')), save: () => undefined };
    const seen = new ChatSeen(() => undefined, store);
    await settle();
    seen.noteList([chat('a', 100)]);
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    seen.noteList([chat('a', 200, 5)]);
    expect(seen.isUnread(chat('a', 200, 5))).toBe(true);
  });

  it('without a store (demo mode), it still works in memory', () => {
    const seen = new ChatSeen(() => undefined);
    seen.noteList([chat('a', 100)]);
    seen.noteList([chat('a', 200, 5)]);
    expect(seen.isUnread(chat('a', 200, 5))).toBe(true);
  });
});

describe('what a seen store holds', () => {
  it('reads back what it writes, the first 1.3 build\'s plain record, and nothing else', () => {
    const saved: SavedSeen = { marks: [['b', '2:2'], ['a', '1:1']], reading: ['a'] };
    expect(readSavedSeen(JSON.parse(writeSavedSeen(saved)))).toEqual(saved);
    expect(readSavedSeen({ a: '1:1', bad: 3 })).toEqual({ marks: [['a', '1:1']], reading: [] });
    expect(readSavedSeen({ v: 2, marks: [['a', '1:1'], ['b'], 'c'], reading: ['a', 4] })).toEqual({ marks: [['a', '1:1']], reading: ['a'] });
    expect(readSavedSeen(null)).toBeNull();
    expect(readSavedSeen([['a', '1:1']])).toBeNull();
  });
});

describe('the chat store keeps read marks per chat on screen', () => {
  it('a chat shown on screen is read until it leaves the screen, and Done marks it read too', async () => {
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
    store.seen.noteList([chat('a', 200, 5), chat('b', 200, 5)]);
    // Off screen now: a reply after that is unread.
    store.seen.noteList([chat('a', 300, 6), chat('b', 200, 5)]);
    expect(store.seen.isUnread(chat('a', 300, 6))).toBe(true);
    store.markDone(chat('b', 200, 5));
    expect(store.seen.isUnread(chat('b', 200, 5))).toBe(false);
    expect(store.marks.isDone(chat('b', 200, 5), false)).toBe(true);
  });

  it('demo mode keeps no marks between launches, so its chats, made anew each launch, are not all unread', async () => {
    const { ChatStore } = await import('../chatStore');
    const { DemoGateway } = await import('../demoGateway');
    const launch = async (now: number, seenStore?: SeenStore) => {
      const gateway = new DemoGateway({ now: () => now });
      const store = new ChatStore(gateway, undefined, undefined, seenStore);
      await settle();
      const list = await gateway.listSessions();
      store.seen.noteList(list);
      return list.filter((s) => store.seen.isUnread(s)).length;
    };
    // In memory, as demo mode runs: nothing unread on either launch.
    expect(await launch(1_000_000)).toBe(0);
    expect(await launch(1_090_000)).toBe(0);
    // Why demo keeps none: saved marks call every reseeded chat unread on the second launch.
    const disk = memoryStore(null);
    expect(await launch(1_000_000, disk.store)).toBe(0);
    expect(await launch(1_090_000, disk.store)).toBeGreaterThan(0);
  });
});
