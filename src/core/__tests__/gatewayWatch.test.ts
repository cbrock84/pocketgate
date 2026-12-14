import { describe, expect, it } from 'vitest';

import { approvalHost } from '../approvalHost';
import { SignInExpired } from '../dashboardAuth';
import type { LiveSession, SessionSummary } from '../gateway';
import { chatScope, emptyBook, enterDemo, leave, saveGateway, switchGateway, type GatewayBook } from '../gatewayBook';
import { GatewaySwitch, type OpenGateway } from '../gatewaySwitch';
import {
  GatewayWatcher,
  WATCH_EVERY_MS,
  WATCH_MAX_FAILURES,
  watchedNeeds,
  watchedOpen,
  watchPlan,
  type WatchClient,
  type WatchReport,
} from '../gatewayWatch';
import { HermesError } from '../hermesClient';

/**
 * Watch (1.3, D122, owner card D119 pending): one gateway is in use; up to
 * three others are watched while the app is in front, for their chat list and
 * whether anything waits on the person. Never an attached stream, never an
 * approval shown in place.
 */

const chat = (id: string, lastActive: number | null, title: string | null = id): SessionSummary => ({ id, title, preview: 'secret preview', lastActive, messageCount: 3 });

/** A watched gateway's client. Anything but listing, the live list and resting fails the test. */
function fakeClient(o: { list?: () => Promise<SessionSummary[]>; live?: (() => Promise<LiveSession[]>) | null; rest?: boolean } = {}) {
  const calls: string[] = [];
  const forbidden = (name: string) => () => {
    throw new Error(`a watcher must never call ${name}`);
  };
  const client: WatchClient & Record<string, unknown> = {
    listSessions: () => {
      calls.push('list');
      return o.list ? o.list() : Promise.resolve([chat('s1', 100), chat('s2', 200)]);
    },
    attach: forbidden('attach'),
    sendMessage: forbidden('sendMessage'),
    resolveApproval: forbidden('resolveApproval'),
    answerPrompt: forbidden('answerPrompt'),
    getMessages: forbidden('getMessages'),
  };
  if (o.live !== null) {
    client.liveSessions = () => {
      calls.push('live');
      return o.live ? o.live() : Promise.resolve([{ sessionId: 's2', waiting: true }, { sessionId: 's1', waiting: false }]);
    };
  }
  if (o.rest !== false) client.rest = () => void calls.push('rest');
  return { client, calls };
}

function fakeTimers() {
  const pending: { fn: () => void; ms: number; id: number }[] = [];
  let next = 1;
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = next++;
        pending.push({ fn, ms, id });
        return id;
      },
      clearTimeout: (h: unknown) => {
        const i = pending.findIndex((p) => p.id === h);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    pending,
    /** Fire the one timer waiting. */
    fire: () => {
      const p = pending.shift();
      if (!p) throw new Error('no timer');
      p.fn();
      return p.ms;
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function watch(client: WatchClient, opts: { active?: () => boolean } = {}) {
  const t = fakeTimers();
  const reports: WatchReport[] = [];
  const w = new GatewayWatcher({ client, timers: t.timers, isActive: opts.active ?? (() => true), onReport: (r) => reports.push(r) });
  return { w, t, reports, last: () => reports[reports.length - 1] };
}

describe('GatewayWatcher: a gateway watched beside the one in use', () => {
  it('checks once on start, then every minute, never two at once', async () => {
    const { client, calls } = fakeClient();
    const { w, t, last } = watch(client);
    w.start();
    expect(last()?.state).toBe('checking');
    // No timer while a check is out: the next is set only once this one ends.
    expect(t.pending).toHaveLength(0);
    await settle();
    expect(last()?.state).toBe('ready');
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS]);
    expect(WATCH_EVERY_MS).toBeGreaterThanOrEqual(60_000);
    t.fire();
    await settle();
    expect(calls.filter((c) => c === 'list')).toHaveLength(2);
    w.stop();
    expect(t.pending).toHaveLength(0);
  });

  it('reports only the chat, that it waits, and its title: nothing of an approval, no preview', async () => {
    const { client } = fakeClient();
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(last()?.waiting).toEqual([{ sessionId: 's2', itemId: 'waiting', kind: 'waiting', title: 's2', lastActive: 200 }]);
    for (const item of last()?.waiting ?? []) expect(Object.keys(item).sort()).toEqual(['itemId', 'kind', 'lastActive', 'sessionId', 'title']);
  });

  it('a chat waiting that the list does not carry is still reported, untitled', async () => {
    const { client } = fakeClient({ live: () => Promise.resolve([{ sessionId: 'far', waiting: true }]) });
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(last()?.waiting).toEqual([{ sessionId: 'far', itemId: 'waiting', kind: 'waiting', title: null, lastActive: null }]);
  });

  it('on a gateway with no live list (Basic), lists only: whether anything waits is not known', async () => {
    const { client, calls } = fakeClient({ live: null });
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['list', 'rest']);
    expect(last()).toEqual({ state: 'ready', waiting: null, stopped: false });
  });

  it('lists before it opens the socket, and closes the socket after every check', async () => {
    const { client, calls } = fakeClient();
    const { w, t } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['list', 'live', 'rest']);
    t.fire();
    await settle();
    expect(calls).toEqual(['list', 'live', 'rest', 'list', 'live', 'rest']);
  });

  it('a sign-in that expired stops the watch: no retry, no sign-in screen, the socket closed', async () => {
    const { client, calls } = fakeClient({ list: () => Promise.reject(new SignInExpired()) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
    expect(t.pending).toHaveLength(0);
    expect(calls).toEqual(['list', 'rest']);
  });

  it('a refused API key reads as signed out too', async () => {
    const { client } = fakeClient({ list: () => Promise.reject(new HermesError('The gateway rejected the API key.', 401)) });
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(last()?.state).toBe('signedOut');
  });

  it('an unreachable gateway backs off, then gives up quietly after a few tries', async () => {
    const { client, calls } = fakeClient({ list: () => Promise.reject(new HermesError('Could not reach the gateway.')) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    const delays: number[] = [];
    // Bounded, so a watch that never gives up fails here rather than spinning.
    for (let i = 0; i < 10 && t.pending.length > 0; i++) {
      delays.push(t.fire());
      await settle();
    }
    expect(delays).toEqual([2 * WATCH_EVERY_MS, 4 * WATCH_EVERY_MS]);
    expect(calls.filter((c) => c === 'list')).toHaveLength(WATCH_MAX_FAILURES);
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: true });
  });

  it('a check that works again after a failure is ready, and back to every minute', async () => {
    let fail = true;
    const { client } = fakeClient({ list: () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    fail = false;
    t.fire();
    await settle();
    expect(last()?.state).toBe('ready');
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS]);
  });

  it('never checks in the background: a timer that fires there asks nothing and sets no other', async () => {
    let active = true;
    const { client, calls } = fakeClient();
    const { w, t } = watch(client, { active: () => active });
    w.start();
    await settle();
    active = false;
    t.fire();
    await settle();
    expect(calls).toEqual(['list', 'live', 'rest']);
    expect(t.pending).toHaveLength(0);
  });

  it('stopped mid-check (the gateway opened): reports nothing more and leaves its socket alone', async () => {
    let release!: (v: SessionSummary[]) => void;
    const { client, calls } = fakeClient({ list: () => new Promise((r) => (release = r)) });
    const { w, t, reports } = watch(client);
    w.start();
    const before = reports.length;
    w.stop();
    release([chat('s1', 1)]);
    await settle();
    expect(reports.length).toBe(before);
    expect(calls).toEqual(['list']);
    expect(t.pending).toHaveLength(0);
  });
});

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' as const };
const vps = { name: 'VPS', baseUrl: 'https://vps.example.com', secret: 'k2', transport: 'dashboard' as const };
const lab = { name: 'Lab', baseUrl: 'https://lab.example.com', secret: 'k3', transport: 'api' as const };
const nas = { name: 'NAS', baseUrl: 'https://nas.example.com', secret: 'k4', transport: 'api' as const };
const four = [home, vps, lab, nas].reduce<GatewayBook>((b, g) => saveGateway(b, g), emptyBook);
const ids = four.gateways.map((g) => g.id);
const [homeId, vpsId, labId] = ids as [string, string, string, string];
const onHome = switchGateway(four, homeId);

describe('watchPlan: which gateways are watched (battery)', () => {
  it('every saved gateway but the one in use, in saved order, up to three', () => {
    expect(watchPlan({ book: onHome, loaded: true, foreground: true })).toEqual(ids.slice(1));
  });

  it('a book saved before the cap with five: still three watched, four connected', () => {
    const five: GatewayBook = {
      ...onHome,
      gateways: [...four.gateways, { id: 'gw-five', name: 'Five', baseUrl: 'https://five.example.com', secret: 'k5', transport: 'api' }],
    };
    expect(watchPlan({ book: five, loaded: true, foreground: true })).toEqual(ids.slice(1));
  });

  it('none with one gateway saved', () => {
    const one = saveGateway(emptyBook, home);
    expect(watchPlan({ book: one, loaded: true, foreground: true })).toEqual([]);
  });

  it('none in the background', () => {
    expect(watchPlan({ book: onHome, loaded: true, foreground: false })).toEqual([]);
  });

  it('none while locked (the saved gateways not read)', () => {
    expect(watchPlan({ book: onHome, loaded: false, foreground: true })).toEqual([]);
  });

  it('none signed out or in the demo', () => {
    expect(watchPlan({ book: leave(onHome), loaded: true, foreground: true })).toEqual([]);
    expect(watchPlan({ book: enterDemo(onHome), loaded: true, foreground: true })).toEqual([]);
  });

  it('leaves out a gateway the watch gave up on', () => {
    expect(watchPlan({ book: onHome, loaded: true, foreground: true, skip: (id) => id === vpsId })).toEqual([labId, ids[3]]);
  });
});

const ready = (waiting: WatchReport['waiting']): WatchReport => ({ state: 'ready', waiting, stopped: false });
const waits = (sessionId: string, lastActive: number | null, title: string | null = sessionId) => ({ sessionId, itemId: 'waiting', kind: 'waiting' as const, title, lastActive });

describe('watchedNeeds: the watched gateways’ part of Needs you', () => {
  const g = four.gateways;

  it('nothing with one gateway saved', () => {
    const one = saveGateway(emptyBook, home);
    expect(watchedNeeds(one.gateways, one.activeId, new Map())).toEqual({ rows: [], lines: [] });
  });

  it('rows from watched gateways, each marked with its gateway, never the open gateway’s', () => {
    const reports = new Map([
      [vpsId, ready([waits('a', 10)])],
      [labId, ready([waits('b', 30)])],
      // The open gateway's own report is never used: its rows are the chat store's, as today.
      [homeId, ready([waits('mine', 99)])],
    ]);
    const { rows, lines } = watchedNeeds(g, homeId, reports);
    expect(rows.map((r) => `${r.host.text}:${r.sessionId}`)).toEqual(['Lab:b', 'VPS:a']);
    expect(lines).toEqual([]);
    expect(rows[0]?.item).toEqual(waits('b', 30));
  });

  it('the open gateway never gets a quiet line, whatever an old report says', () => {
    const reports = new Map<string, WatchReport>([[homeId, { state: 'signedOut', waiting: null, stopped: true }]]);
    expect(watchedNeeds(g, homeId, reports)).toEqual({ rows: [], lines: [] });
  });

  it('nothing signed out or in the demo (no gateway in use)', () => {
    expect(watchedNeeds(g, null, new Map([[labId, ready([waits('b', 1)])]]))).toEqual({ rows: [], lines: [] });
  });

  it('a gateway still checking, or whose waiting is unknown (Basic), adds no rows and no line', () => {
    const reports = new Map<string, WatchReport>([
      [vpsId, { state: 'checking', waiting: null, stopped: false }],
      [labId, ready(null)],
    ]);
    expect(watchedNeeds(g, homeId, reports)).toEqual({ rows: [], lines: [] });
  });

  it('a quiet line for a watched gateway signed out or out of reach', () => {
    const reports = new Map<string, WatchReport>([
      [vpsId, { state: 'signedOut', waiting: null, stopped: true }],
      [labId, { state: 'unreachable', waiting: null, stopped: false }],
    ]);
    expect(watchedNeeds(g, homeId, reports).lines).toEqual([
      { gatewayId: vpsId, state: 'signedOut', text: 'VPS: sign in again' },
      { gatewayId: labId, state: 'unreachable', text: 'Lab: can’t reach' },
    ]);
  });

  it('marks are worked out over every saved gateway, so two unnamed ones are told apart', () => {
    const bare = [{ ...home, name: '' }, { ...lab, name: '' }, vps].reduce<GatewayBook>((b, x) => saveGateway(b, x), emptyBook);
    const [b1, b2] = bare.gateways.map((x) => x.id) as [string, string];
    const { rows } = watchedNeeds(bare.gateways, b1, new Map([[b2, ready([waits('x', 1)])]]));
    expect(rows[0]?.host.text).toBe('Unnamed gateway 2');
  });
});

describe('watchedOpen: a tap on a watched row', () => {
  it('names the gateway to switch to, the chat to open, and the scope it will open under', () => {
    expect(watchedOpen(onHome, labId, 's9')).toEqual({ gatewayId: labId, sessionId: 's9', scope: chatScope(switchGateway(onHome, labId)) });
  });

  it('nothing for a gateway no longer saved', () => {
    expect(watchedOpen(onHome, 'gw-gone', 's9')).toBeNull();
  });
});

/** Approvals still appear only for the open gateway's store (D111): a watched row never brings up a sheet. */
describe('approval safety', () => {
  interface Opened extends OpenGateway {
    label: string;
  }
  const rig = () => {
    const sw = new GatewaySwitch<Opened>(
      {
        save: () => Promise.resolve(),
        clearCookies: () => undefined,
        clearPendingQuick: () => undefined,
        open: (book) => {
          const gw = book.gateways.find((x) => x.id === book.activeId);
          if (!gw || book.demo) return null;
          return { target: gw, label: gw.name, chats: { dispose: () => undefined }, gateway: { dispose: () => undefined } };
        },
        publish: () => undefined,
      },
      emptyBook,
    );
    sw.load(onHome);
    return sw;
  };

  it('a watched gateway’s store is named after no one, so its waiting row never produces an approval sheet', async () => {
    const sw = rig();
    const labClient = await sw.hold(labId, { untilOpened: true });
    expect(labClient).not.toBeNull();
    // What Needs you gets from the watch: no approval in it to show.
    const { rows } = watchedNeeds(sw.saved.gateways, homeId, new Map([[labId, ready([waits('s1', 1)])]]));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.item).not.toHaveProperty('approval');
    // And the only store an approval could come from on that gateway is not the open one's.
    expect(approvalHost(labClient!.chats, sw.open)).toBeNull();
    expect(approvalHost(sw.open!.chats, sw.open)).toEqual({ text: 'Home', neutral: false });
  });

  it('once the tap has switched, the approval appears as today: from the store now open', async () => {
    const sw = rig();
    const labClient = await sw.hold(labId, { untilOpened: true });
    await sw.commit((b) => switchGateway(b, labId));
    expect(sw.open?.chats).toBe(labClient?.chats);
    expect(approvalHost(labClient!.chats, sw.open)).toEqual({ text: 'Lab', neutral: false });
  });
});
