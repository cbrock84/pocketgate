import { describe, expect, it } from 'vitest';

import { activityMarker, type MarksStore } from '../chatMarks';
import type { SavedSeen, SeenStore } from '../chatSeen';
import { ChatStore } from '../chatStore';
import type { Gateway, SessionSummary } from '../gateway';
import { emptyBook, saveGateway, switchGateway, type GatewayBook } from '../gatewayBook';
import { GatewaySwitch, type OpenGateway } from '../gatewaySwitch';
import { WatchedMarks } from '../watchedMarks';

/**
 * A watched gateway's rows in the merged Chats list (D123) pin, unpin and mark Done through the chat store held for
 * that gateway (`GatewaySwitch.hold`, D121), never a second set of marks: opening the gateway promotes that very
 * store, so what was marked while it was watched is on its list, and no later write there drops it.
 */

const row = (id: string, lastActive: number, messageCount = 2): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });

/** The phone's storage, per gateway id, as `marksStoreFor` and `seenStoreFor` keep it. */
function disk() {
  const done = new Map<string, Record<string, string>>();
  const pins = new Map<string, string[]>();
  const seen = new Map<string, SavedSeen | null>();
  return {
    done,
    pins,
    seen,
    marks: (id: string): MarksStore => ({
      load: async () => ({ ...(done.get(id) ?? {}) }),
      save: (d) => void done.set(id, { ...d }),
      loadPins: async () => [...(pins.get(id) ?? [])],
      savePins: (p) => void pins.set(id, [...p]),
    }),
    seenStore: (id: string): SeenStore => ({
      load: async () => seen.get(id) ?? null,
      save: (s) => void seen.set(id, { marks: s.marks.map(([a, b]) => [a, b]), reading: [...s.reading], listed: s.listed }),
    }),
  };
}

interface Opened extends OpenGateway {
  chats: ChatStore;
}

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' as const };
const lab = { name: 'Lab', baseUrl: 'https://lab.example.com', secret: 'k3', transport: 'api' as const };
const two = saveGateway(saveGateway(emptyBook, home), lab);
const [homeId, labId] = two.gateways.map((g) => g.id) as [string, string];

function rig() {
  const d = disk();
  const sw = new GatewaySwitch<Opened>(
    {
      save: async () => undefined,
      clearCookies: () => undefined,
      clearPendingQuick: () => undefined,
      open: (book: GatewayBook) => {
        const g = book.gateways.find((x) => x.id === book.activeId);
        if (!g) return null;
        return { target: g, gateway: {}, chats: new ChatStore({} as Gateway, undefined, d.marks(g.id), d.seenStore(g.id)) };
      },
      publish: () => undefined,
    },
    emptyBook,
  );
  sw.load(switchGateway(two, homeId));
  return { sw, d };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('WatchedMarks: a watched gateway’s marks are its held store’s own (D123)', () => {
  it('pins and Done made on a watched row are on the list once that gateway opens, and a later write keeps them', async () => {
    const { sw, d } = rig();
    // Lab was listed on this phone before: chat 'r' was read as it was.
    d.seen.set(labId, { marks: [['r', activityMarker(row('r', 5))]], reading: [], listed: true });
    d.pins.set(labId, ['old']);
    const held = await sw.hold(labId, { untilOpened: true });
    let changes = 0;
    const wm = new WatchedMarks(() => (changes += 1));
    wm.track(new Map([[labId, held!.chats]]));
    await settle();
    expect(wm.get(labId)?.pinnedIds).toEqual(['old']);

    wm.togglePin(labId, 'p1');
    expect(wm.markDone(labId, row('d1', 10))).toBe(true);
    expect(changes).toBeGreaterThan(0);
    expect(wm.get(labId)?.pinnedIds).toEqual(['p1', 'old']);
    expect(wm.get(labId)?.isDone(row('d1', 10), false)).toBe(true);
    expect(wm.get(labId)?.isUnread(row('d1', 10))).toBe(false);

    // Lab opens: the held store is promoted, with what was marked while it was watched.
    await sw.commit((b) => switchGateway(b, labId));
    const open = sw.open!;
    expect(open.chats).toBe(held!.chats);
    expect(open.chats.marks.pinnedIds()).toEqual(['p1', 'old']);
    expect(open.chats.marks.isDone(row('d1', 10), false)).toBe(true);

    // A later write on the gateway in use keeps them, in memory and on the phone.
    open.chats.togglePin('p2');
    open.chats.markDone(row('d2', 20));
    expect(d.pins.get(labId)).toEqual(['p2', 'p1', 'old']);
    expect(d.done.get(labId)).toEqual({ d1: activityMarker(row('d1', 10)), d2: activityMarker(row('d2', 20)) });
    // Its first listing there keeps the read mark Done wrote.
    open.chats.seen.noteList([row('d1', 10), row('r', 5)]);
    expect(open.chats.seen.isUnread(row('d1', 10))).toBe(false);
    expect(new Map(d.seen.get(labId)!.marks).get('d1')).toBe(activityMarker(row('d1', 10)));
  });

  it('unpin and Not done write to the held store too', async () => {
    const { sw, d } = rig();
    d.pins.set(labId, ['a']);
    const held = await sw.hold(labId, { untilOpened: true });
    const wm = new WatchedMarks(() => undefined);
    wm.track(new Map([[labId, held!.chats]]));
    await settle();
    wm.togglePin(labId, 'a');
    wm.markDone(labId, row('b', 1));
    wm.undoDone(labId, 'b');
    expect(held!.chats.marks.pinnedIds()).toEqual([]);
    expect(held!.chats.marks.isDone(row('b', 1), false)).toBe(false);
    expect(d.pins.get(labId)).toEqual([]);
  });

  it('Done is refused on a pinned chat, as on the gateway in use', async () => {
    const { sw } = rig();
    const held = await sw.hold(labId, { untilOpened: true });
    const wm = new WatchedMarks(() => undefined);
    wm.track(new Map([[labId, held!.chats]]));
    await settle();
    wm.togglePin(labId, 'a');
    expect(wm.markDone(labId, row('a', 1))).toBe(false);
  });

  it('gives no marks until both the pins and Done marks and the read marks are read, so a Done chat never flashes', async () => {
    let answerSeen!: (s: SavedSeen | null) => void;
    const store = new ChatStore({} as Gateway, undefined, { load: async () => ({ d: activityMarker(row('d', 1)) }), save: () => undefined }, { load: () => new Promise((r) => (answerSeen = r)), save: () => undefined });
    const wm = new WatchedMarks(() => undefined);
    wm.track(new Map([['g', store]]));
    await settle();
    expect(wm.get('g')).toBeUndefined();
    answerSeen(null);
    await settle();
    expect(wm.get('g')?.isDone(row('d', 1), false)).toBe(true);
  });

  it('a read that never answers lets the rows through after the timeout, with no marks', async () => {
    const pending: (() => void)[] = [];
    const timers = { setTimeout: (fn: () => void) => pending.push(fn), clearTimeout: () => undefined };
    const store = new ChatStore({} as Gateway, undefined, { load: () => new Promise(() => undefined), save: () => undefined }, { load: () => new Promise(() => undefined), save: () => undefined });
    const wm = new WatchedMarks(() => undefined, timers);
    wm.track(new Map([['g', store]]));
    await settle();
    expect(wm.get('g')).toBeUndefined();
    for (const fn of pending.splice(0)) fn();
    await settle();
    expect(wm.get('g')?.pinnedIds).toEqual([]);
  });

  it('follows a new held store for the same gateway, and leaves a gateway no longer watched', async () => {
    const a = new ChatStore({} as Gateway, undefined, { load: async () => ({}), save: () => undefined }, { load: async () => null, save: () => undefined });
    const b = new ChatStore({} as Gateway, undefined, { load: async () => ({}), save: () => undefined }, { load: async () => null, save: () => undefined });
    let changes = 0;
    const wm = new WatchedMarks(() => (changes += 1));
    wm.track(new Map([['g', a]]));
    await settle();
    wm.track(new Map([['g', b]]));
    await settle();
    wm.togglePin('g', 'x');
    expect(b.marks.pinnedIds()).toEqual(['x']);
    expect(a.marks.pinnedIds()).toEqual([]);
    // The old store's changes no longer reach the list.
    const before = changes;
    a.togglePin('y');
    expect(changes).toBe(before);
    wm.track(new Map());
    expect(wm.get('g')).toBeUndefined();
    b.togglePin('z');
    expect(changes).toBe(before + 1);
  });

  it('a store left before its marks are read redraws nothing when they are', async () => {
    const pending: (() => void)[] = [];
    const timers = { setTimeout: (fn: () => void) => pending.push(fn), clearTimeout: () => undefined };
    const a = new ChatStore({} as Gateway, undefined, { load: () => new Promise(() => undefined), save: () => undefined }, { load: () => new Promise(() => undefined), save: () => undefined });
    let changes = 0;
    const wm = new WatchedMarks(() => (changes += 1), timers);
    wm.track(new Map([['g', a]]));
    wm.track(new Map());
    const before = changes;
    for (const fn of pending.splice(0)) fn();
    await settle();
    expect(changes).toBe(before);
    expect(wm.get('g')).toBeUndefined();
  });

  it('after dispose, a store’s changes reach nothing', async () => {
    const a = new ChatStore({} as Gateway, undefined, { load: async () => ({}), save: () => undefined }, { load: async () => null, save: () => undefined });
    let changes = 0;
    const wm = new WatchedMarks(() => (changes += 1));
    wm.track(new Map([['g', a]]));
    await settle();
    const before = changes;
    wm.dispose();
    a.togglePin('y');
    await settle();
    expect(changes).toBe(before);
    expect(wm.get('g')).toBeUndefined();
  });
});
