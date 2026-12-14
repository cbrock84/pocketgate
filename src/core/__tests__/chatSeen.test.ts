import { describe, expect, it } from 'vitest';

import { ChatSeen, ListingQueue, MAX_MARKS, readSavedSeen, seenStoreUnlessDemo, writeSavedSeen, type SavedSeen, type SeenStore } from '../chatSeen';
import { activityMarker } from '../chatMarks';
import type { SessionSummary } from '../gateway';

const chat = (id: string, lastActive: number, messageCount = 4): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });

/** A store that keeps what was saved, as the phone's storage does across launches. */
function memoryStore(initial: Record<string, string> | null = null, reading: string[] = []) {
  const saved: SavedSeen[] = [];
  let current: SavedSeen | null = initial ? { marks: Object.entries(initial), reading, listed: true } : null;
  const store: SeenStore = {
    load: async () => current,
    save: (seen) => {
      current = { marks: seen.marks.map(([id, m]) => [id, m]), reading: [...seen.reading], listed: seen.listed };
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
    release({ marks: [['a', '100:4'], ['b', '200:4']], reading: [], listed: true });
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
    release({ marks: [['a', '100:4'], ['b', '50:1']], reading: [], listed: true });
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

describe('unread (1.3): QC round 2', () => {
  it('a first launch with nothing listed (offline, or an empty gateway) leaves the second launch a first listing', async () => {
    for (const firstLoad of ['empty', 'failed'] as const) {
      const disk = memoryStore(null);
      const failing: SeenStore = { load: async () => Promise.reject(new Error('disk')), save: disk.store.save };
      const first = new ChatSeen(() => undefined, firstLoad === 'failed' ? failing : disk.store);
      await settle();
      first.noteList([]); // Offline or a new gateway: nothing listed on this launch.
      const second = new ChatSeen(() => undefined, disk.store);
      await settle();
      second.noteList([chat('a', 100), chat('b', 200)]);
      expect(second.isUnread(chat('a', 100))).toBe(false);
      expect(second.isUnread(chat('b', 200))).toBe(false);
      // And from then on, it counts as usual, across launches too.
      const third = new ChatSeen(() => undefined, disk.store);
      await settle();
      third.noteList([chat('a', 300, 7), chat('b', 200)]);
      expect(third.isUnread(chat('a', 300, 7))).toBe(true);
      expect(third.isUnread(chat('b', 200))).toBe(false);
    }
  });

  it('a listing that arrives before what was saved is applied once it is known', async () => {
    let release: (v: SavedSeen | null) => void = () => undefined;
    const saved: SavedSeen[] = [];
    const store: SeenStore = { load: () => new Promise((r) => (release = r)), save: (s) => saved.push(s) };
    const seen = new ChatSeen(() => undefined, store);
    seen.noteList([chat('a', 100), chat('b', 200)]);
    release(null); // Never listed before: the waiting listing is the first, so every chat in it is read.
    await settle();
    expect(seen.isUnread(chat('a', 100))).toBe(false);
    expect(Object.fromEntries(saved.at(-1)?.marks ?? [])).toEqual({ a: '100:4', b: '200:4' });
    expect(saved.at(-1)?.listed).toBe(true);
  });

  it('a closing chat waits through a listing that started before it closed, for the one it asked for', async () => {
    // The gateway: each listing returns the chat as it is when the listing is answered.
    let row = chat('a', 100);
    const answers: Array<() => void> = [];
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    const queue = new ListingQueue(
      () =>
        new Promise<boolean>((resolve) => {
          const at = row;
          answers.push(() => {
            seen.noteList([at]);
            resolve(true);
          });
        }),
    );
    seen.listWith(() => queue.run(true));
    const close = seen.opened('a');
    void queue.run(); // The list refocuses and lists; the gateway reads the chat before the reply lands.
    row = chat('a', 200, 8); // The person's reply lands, then the chat closes.
    close();
    expect(answers.length).toBe(1); // The close-listing waits for the one in flight.
    answers.shift()!(); // The old row arrives.
    await settle();
    row = chat('a', 200, 8);
    expect(answers.length).toBe(1); // Now the close's own listing runs.
    answers.shift()!();
    await settle();
    expect(seen.isUnread(chat('a', 200, 8))).toBe(false);
    // Anything after that is new.
    seen.noteList([chat('a', 300, 9)]);
    expect(seen.isUnread(chat('a', 300, 9))).toBe(true);
  });

  it('after dispose, closing a chat writes nothing and lists nothing', async () => {
    const disk = memoryStore({ a: '100:4' });
    let changes = 0;
    let listings = 0;
    const seen = new ChatSeen(() => changes++, disk.store);
    await settle();
    seen.listWith(async () => {
      listings++;
      return true;
    });
    seen.noteList([chat('a', 100)]);
    const close = seen.opened('a');
    const writes = disk.saved.length;
    const before = changes;
    seen.dispose();
    close();
    seen.markRead(chat('b', 50));
    seen.noteList([chat('a', 300, 9)]);
    await settle();
    expect(disk.saved.length).toBe(writes);
    expect(listings).toBe(0);
    expect(changes).toBe(before);
  });

  it('after dispose, a close-listing still in flight writes nothing when it ends', async () => {
    const disk = memoryStore({ a: '100:4' });
    let finish: (ok: boolean) => void = () => undefined;
    const seen = new ChatSeen(() => undefined, disk.store);
    await settle();
    seen.listWith(() => new Promise<boolean>((r) => (finish = r)));
    seen.noteList([chat('a', 100)]);
    seen.opened('a')();
    const writes = disk.saved.length;
    seen.dispose();
    finish(false);
    await settle();
    expect(disk.saved.length).toBe(writes);
  });

  it('after dispose, saved marks that arrive late write nothing', async () => {
    let release: (v: SavedSeen | null) => void = () => undefined;
    const saved: SavedSeen[] = [];
    const seen = new ChatSeen(() => undefined, { load: () => new Promise((r) => (release = r)), save: (s) => saved.push(s) });
    seen.markRead(chat('a', 100));
    seen.dispose();
    release(null);
    await settle();
    expect(saved).toEqual([]);
  });

  it('a close-listing that works but lists nothing is treated as a failed one', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.listWith(async () => {
      seen.noteList([]);
      return true;
    });
    seen.noteList([chat('a', 100)]);
    const close = seen.opened('a');
    seen.noteList([chat('a', 150, 6)]);
    close();
    await settle();
    // A reply from elsewhere lands before the next listing with rows: it is unread.
    seen.noteList([chat('a', 200, 8)]);
    expect(seen.isUnread(chat('a', 200, 8))).toBe(true);
    // The newest row known while it was open stays read.
    seen.noteList([chat('a', 150, 6)]);
    expect(seen.isUnread(chat('a', 150, 6))).toBe(false);
  });

  it('a chat closed with no Chats list to ask is saved as waiting, so the first listing after a relaunch takes it', async () => {
    const disk = memoryStore({ a: '100:4' });
    const first = new ChatSeen(() => undefined, disk.store);
    await settle();
    first.noteList([chat('a', 100)]);
    first.opened('a')(); // Closed; no listing comes before the app is killed.
    expect(disk.current()?.reading).toEqual(['a']);
    const second = new ChatSeen(() => undefined, disk.store);
    await settle();
    second.noteList([chat('a', 200, 8)]);
    expect(second.isUnread(chat('a', 200, 8))).toBe(false);
  });

  it('a chat whose close-listing failed is saved as no longer waiting, so an outside reply before a relaunch is unread', async () => {
    const disk = memoryStore({ a: '100:4' });
    const first = new ChatSeen(() => undefined, disk.store);
    await settle();
    first.listWith(async () => false);
    first.noteList([chat('a', 100)]);
    first.opened('a')();
    await settle();
    expect(disk.current()?.reading).toEqual([]);
    const second = new ChatSeen(() => undefined, disk.store);
    await settle();
    second.noteList([chat('a', 200, 8)]);
    expect(second.isUnread(chat('a', 200, 8))).toBe(true);
  });

  it('closing a chat tells the list, which may now show it unread', async () => {
    let changes = 0;
    const seen = new ChatSeen(() => changes++, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    const close = seen.opened('a');
    const before = changes;
    close();
    expect(changes).toBeGreaterThan(before);
  });

  it('a Chats list that leaves does not unregister the one that replaced it', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    const used: string[] = [];
    const leaveOld = seen.listWith(async () => {
      used.push('old');
      return true;
    });
    seen.listWith(async () => {
      used.push('new');
      return true;
    });
    leaveOld();
    seen.opened('a')();
    await settle();
    expect(used).toEqual(['new']);
  });

  it('ending the same screen twice does not close a chat another screen still shows', async () => {
    const seen = new ChatSeen(() => undefined, memoryStore({ a: '100:4' }).store);
    await settle();
    seen.noteList([chat('a', 100)]);
    const one = seen.opened('a');
    seen.opened('a');
    one();
    one();
    expect(seen.isUnread(chat('a', 150, 5))).toBe(false);
  });

  it('a listing keeps the newest chat as the most recent mark', async () => {
    const disk = memoryStore(null);
    const seen = new ChatSeen(() => undefined, disk.store);
    await settle();
    seen.noteList([chat('new', 300), chat('mid', 200), chat('old', 100)]);
    expect(disk.current()?.marks.map(([id]) => id)).toEqual(['old', 'mid', 'new']);
  });
});

describe('one listing at a time, with a fresh one queued behind it', () => {
  function gateway() {
    const pending: Array<(ok: boolean) => void> = [];
    let started = 0;
    const queue = new ListingQueue(() => {
      started++;
      return new Promise<boolean>((r) => pending.push(r));
    });
    return { queue, pending, started: () => started };
  }

  it('shares a listing in flight with a caller that does not need a fresh one', async () => {
    const g = gateway();
    const one = g.queue.run();
    const two = g.queue.run();
    expect(g.started()).toBe(1);
    g.pending.shift()!(true);
    expect(await one).toBe(true);
    expect(await two).toBe(true);
  });

  it('queues one fresh listing behind the one in flight, shared by every caller that asks meanwhile', async () => {
    const g = gateway();
    void g.queue.run();
    const fresh1 = g.queue.run(true);
    const fresh2 = g.queue.run(true);
    expect(g.started()).toBe(1);
    g.pending.shift()!(true);
    await settle();
    expect(g.started()).toBe(2);
    g.pending.shift()!(false);
    expect(await fresh1).toBe(false);
    expect(await fresh2).toBe(false);
    // Nothing in flight now: the next call starts at once.
    void g.queue.run(true);
    expect(g.started()).toBe(3);
  });

  it('runs the queued listing even when the one in flight fails', async () => {
    let started = 0;
    const answers: Array<{ ok: (v: boolean) => void; fail: (e: Error) => void }> = [];
    const queue = new ListingQueue(() => {
      started++;
      return new Promise<boolean>((ok, fail) => answers.push({ ok, fail }));
    });
    const first = queue.run();
    const fresh = queue.run(true);
    answers.shift()!.fail(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    await settle();
    expect(started).toBe(2);
    answers.shift()!.ok(true);
    expect(await fresh).toBe(true);
  });
});

describe('demo mode keeps no read marks (D109)', () => {
  it('gives demo no store and never makes one, and gives a gateway its own', () => {
    const store: SeenStore = { load: async () => null, save: () => undefined };
    let made = 0;
    const make = () => {
      made++;
      return store;
    };
    expect(seenStoreUnlessDemo(true, make)).toBeUndefined();
    expect(made).toBe(0);
    expect(seenStoreUnlessDemo(false, make)).toBe(store);
  });
});

describe('what a seen store holds', () => {
  it('reads back what it writes, the first 1.3 build\'s plain record, and nothing else', () => {
    const saved: SavedSeen = { marks: [['b', '2:2'], ['a', '1:1']], reading: ['a'], listed: true };
    expect(readSavedSeen(JSON.parse(writeSavedSeen(saved)))).toEqual(saved);
    const unlisted: SavedSeen = { marks: [], reading: [], listed: false };
    expect(readSavedSeen(JSON.parse(writeSavedSeen(unlisted)))).toEqual(unlisted);
    expect(readSavedSeen({ a: '1:1', bad: 3 })).toEqual({ marks: [['a', '1:1']], reading: [], listed: true });
    expect(readSavedSeen({ v: 2, marks: [['a', '1:1'], ['b'], 'c'], reading: ['a', 4] })).toEqual({ marks: [['a', '1:1']], reading: ['a'], listed: true });
    // An earlier build saved an empty record when nothing had been listed: that is not a gateway listed before.
    expect(readSavedSeen({ v: 2, marks: [], reading: [] })).toEqual({ marks: [], reading: [], listed: false });
    expect(readSavedSeen({})).toEqual({ marks: [], reading: [], listed: false });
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

  it('disposing the chat store disposes its read marks: a chat closed after that writes and lists nothing', async () => {
    const { ChatStore } = await import('../chatStore');
    const { DemoGateway } = await import('../demoGateway');
    const disk = memoryStore({});
    const store = new ChatStore(new DemoGateway(), undefined, undefined, disk.store);
    await settle();
    let listings = 0;
    store.seen.listWith(async () => {
      listings++;
      return true;
    });
    store.seen.noteList([chat('a', 100)]);
    const hide = store.showing('a');
    const writes = disk.saved.length;
    store.dispose();
    hide();
    await settle();
    expect(disk.saved.length).toBe(writes);
    expect(listings).toBe(0);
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

/**
 * A watched gateway's rows in the merged Chats list (D123) read the marks of the chat store held for it (D121) and
 * never list it: Unread is read from what was saved and marked since, and only Done writes a mark, as Done does on
 * the gateway in use. The same `ChatSeen` serves the gateway once it opens, so nothing is read or written twice.
 */
describe('isUnreadWatched: Unread on a gateway that is watched, not open', () => {
  const row = (id: string, lastActive: number, messageCount = 2): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });
  const seenWith = async (initial: SavedSeen | null) => {
    let current = initial;
    const seen = new ChatSeen(() => undefined, { load: async () => current, save: (s) => (current = s) });
    await seen.loaded;
    return seen;
  };
  const saved = (marks: [string, string][], o: { reading?: string[]; listed?: boolean } = {}): SavedSeen => ({ marks, reading: o.reading ?? [], listed: o.listed ?? true });

  it('unread when the saved mark differs from the row, or the chat has none', async () => {
    const seen = await seenWith(saved([['a', activityMarker(row('a', 10))], ['b', activityMarker(row('b', 10))]]));
    expect(seen.isUnreadWatched(row('a', 10))).toBe(false);
    expect(seen.isUnreadWatched(row('b', 20))).toBe(true);
    expect(seen.isUnreadWatched(row('new', 5))).toBe(true);
  });

  it('nothing is unread on a gateway never listed on this phone (its first listing takes every chat as read)', async () => {
    expect((await seenWith(null)).isUnreadWatched(row('a', 1))).toBe(false);
    expect((await seenWith(saved([], { listed: false }))).isUnreadWatched(row('a', 1))).toBe(false);
  });

  it('a chat that was on screen when the marks were saved is read', async () => {
    expect((await seenWith(saved([], { reading: ['a'] }))).isUnreadWatched(row('a', 1))).toBe(false);
  });

  it('nothing is unread before what was saved is read', () => {
    const seen = new ChatSeen(() => undefined, { load: () => new Promise(() => undefined), save: () => undefined });
    expect(seen.isUnreadWatched(row('a', 1))).toBe(false);
  });

  it('`loaded` settles once what was saved is read, or could not be', async () => {
    let answer!: (s: SavedSeen | null) => void;
    const seen = new ChatSeen(() => undefined, { load: () => new Promise((r) => (answer = r)), save: () => undefined });
    let settled = false;
    void seen.loaded.then(() => (settled = true));
    await settle();
    expect(settled).toBe(false);
    answer(saved([['a', 'x']]));
    await settle();
    expect(settled).toBe(true);
    const failed = new ChatSeen(() => undefined, { load: () => Promise.reject(new Error('storage')), save: () => undefined });
    await expect(failed.loaded).resolves.toBeUndefined();
    expect(await new ChatSeen(() => undefined).loaded).toBeUndefined();
  });

  it('Done (markRead) takes the chat as read as it is now, and saves it', async () => {
    let current: SavedSeen | null = saved([['a', 'old'], ['b', 'x']]);
    const seen = new ChatSeen(() => undefined, { load: async () => current, save: (s) => (current = s) });
    await seen.loaded;
    expect(seen.isUnreadWatched(row('a', 30))).toBe(true);
    seen.markRead(row('a', 30));
    expect(seen.isUnreadWatched(row('a', 30))).toBe(false);
    expect(current?.marks).toEqual([['b', 'x'], ['a', activityMarker(row('a', 30))]]);
  });
});
