import { describe, expect, it } from 'vitest';

import { approvalHost, NEUTRAL_HOST_NAME } from '../approvalHost';
import { SignInExpired } from '../dashboardAuth';
import type { LiveSession, SessionSummary } from '../gateway';
import { chatScope, emptyBook, enterDemo, leave, saveGateway, switchGateway, updateTokens, type GatewayBook, type SavedGateway } from '../gatewayBook';
import { GatewaySwitch, type OpenGateway } from '../gatewaySwitch';
import {
  failedSwitchClears,
  GatewayWatcher,
  holdsReady,
  pruneWatched,
  releasesWatch,
  retryGivenUp,
  sameWatchedGateway,
  stoppedOn,
  WATCH_CHECK_TIMEOUT_MS,
  WATCH_EVERY_MS,
  WATCH_MAX_FAILURES,
  watchedNeeds,
  watchedOpen,
  watchedViews,
  watchPlan,
  watchedRecord,
  watchResume,
  type WatchClient,
  type WatchedRecord,
  type WatchReport,
} from '../gatewayWatch';
import { HermesError } from '../hermesClient';

/**
 * Watch (1.3, D122; owner card D119, closed under D153): one gateway is in use; up to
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
    /** Fire the timer waiting for `ms`. */
    fireMs: (ms: number) => {
      const i = pending.findIndex((p) => p.ms === ms);
      if (i < 0) throw new Error(`no timer for ${ms} ms`);
      const [p] = pending.splice(i, 1);
      p!.fn();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function watch(client: WatchClient, opts: { active?: () => boolean; now?: () => number; lastCheckAt?: number | null; previous?: WatchReport | null; maxFailures?: number } = {}) {
  const t = fakeTimers();
  const reports: WatchReport[] = [];
  const times: (number | null)[] = [];
  const w = new GatewayWatcher({
    client,
    timers: t.timers,
    isActive: opts.active ?? (() => true),
    onReport: (r, at) => {
      reports.push(r);
      times.push(at);
    },
    now: opts.now,
    lastCheckAt: opts.lastCheckAt,
    previous: opts.previous,
    maxFailures: opts.maxFailures,
  });
  return { w, t, reports, times, last: () => reports[reports.length - 1] };
}

describe('GatewayWatcher: a gateway watched beside the one in use', () => {
  it('checks once on start, then every minute, never two at once', async () => {
    const { client, calls } = fakeClient();
    const { w, t, last } = watch(client);
    w.start();
    expect(last()?.state).toBe('checking');
    // While a check is out, only its timeout: the next check is set only once this one ends.
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_CHECK_TIMEOUT_MS]);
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

  it('keeps each listed chat for the merged Chats list (D123): only what a row needs, the preview in memory', async () => {
    const full: SessionSummary = { id: 'f', title: 'Full', preview: 'first prompt', lastReply: 'newest reply', lastActive: 50, messageCount: 7, toolCalls: 4, folder: '/home/me/app', source: 'telegram' };
    const { client } = fakeClient({ list: () => Promise.resolve([full, chat('s2', 200)]) });
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(last()?.chats).toEqual([
      { id: 'f', title: 'Full', preview: 'first prompt', lastReply: 'newest reply', lastActive: 50, messageCount: 7 },
      { id: 's2', title: 's2', preview: 'secret preview', lastActive: 200, messageCount: 3 },
    ]);
    // No folder (Project stays on the gateway in use), no step count, no source.
    for (const c of last()?.chats ?? []) for (const k of Object.keys(c)) expect(['id', 'title', 'preview', 'lastReply', 'lastActive', 'messageCount']).toContain(k);
  });

  it('a live chat that is not waiting is working; on Basic, which chats work is not known', async () => {
    const { client } = fakeClient();
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(last()?.working).toEqual(['s1']);
    const basic = watch(fakeClient({ live: null }).client);
    basic.w.start();
    await settle();
    expect(basic.last()?.working).toBeNull();
    expect(basic.last()?.chats).toHaveLength(2);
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
    expect(last()).toMatchObject({ state: 'ready', waiting: null, working: null, stopped: false });
  });

  it('asks the live list first, then lists, then closes the socket: one of each per check', async () => {
    const { client, calls } = fakeClient();
    const { w, t } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest']);
    t.fire();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest', 'live', 'list', 'rest']);
  });

  it('lists while the socket is open, so a dashboard’s rows carry their newest reply (D123)', async () => {
    // As `DashboardClient`: the live list opens the socket, the listing asks it for the newest replies only when it
    // is already open, and rest closes it.
    let open = false;
    const calls: string[] = [];
    const client: WatchClient = {
      liveSessions: async () => {
        calls.push('live');
        open = true;
        return [{ sessionId: 's1', waiting: true }];
      },
      listSessions: async () => {
        calls.push(open ? 'list (socket open)' : 'list (socket closed)');
        const row = chat('s1', 100);
        return [open ? { ...row, lastReply: 'the newest reply' } : row];
      },
      rest: () => {
        calls.push('rest');
        open = false;
      },
    };
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'list (socket open)', 'rest']);
    expect(last()?.chats?.[0]?.lastReply).toBe('the newest reply');
    // The live list's titles still come from the listing.
    expect(last()?.waiting).toEqual([{ sessionId: 's1', itemId: 'waiting', kind: 'waiting', title: 's1', lastActive: 100 }]);
    // The next check opens the socket again before it lists.
    t.fire();
    await settle();
    expect(calls).toEqual(['live', 'list (socket open)', 'rest', 'live', 'list (socket open)', 'rest']);
    expect(last()?.chats?.[0]?.lastReply).toBe('the newest reply');
  });

  it('a sign-in that expired stops the watch: no retry, no sign-in screen, the socket closed', async () => {
    const { client, calls } = fakeClient({ list: () => Promise.reject(new SignInExpired()) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
    expect(t.pending).toHaveLength(0);
    expect(calls).toEqual(['live', 'list', 'rest']);
  });

  it('a live list that fails to open its socket still lets the listing decide: a refused key there is signed out', async () => {
    // A token-mode dashboard with a revoked key: the socket open fails with a plain Error, the listing answers 401.
    const { client, calls } = fakeClient({
      live: () => Promise.reject(new Error('The socket closed before it opened.')),
      list: () => Promise.reject(new HermesError('The gateway rejected the API key.', 401)),
    });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest']);
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
    expect(t.pending).toHaveLength(0);
  });

  it('a live list refused as signed out stops there: no listing after it', async () => {
    const { client, calls } = fakeClient({ live: () => Promise.reject(new HermesError('Forbidden.', 403)) });
    const { w, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'rest']);
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
  });

  it('a live list that fails is still a failed check when the listing answers (not "nothing waiting")', async () => {
    // Unlike an older dashboard without the call (its RpcError is a known answer, []), a failure here says nothing
    // about who is waiting, so the check is not ready with an empty Needs you.
    const { client, calls } = fakeClient({ live: () => Promise.reject(new Error('The socket closed before it opened.')) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest']);
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    expect(t.pending.map((p) => p.ms)).toEqual([2 * WATCH_EVERY_MS]);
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

  it('keeps the last ready list through one failed check, and drops it on the second in a row', async () => {
    let fail = false;
    const { client } = fakeClient({ list: () => (fail ? Promise.reject(new HermesError('Could not reach the gateway.')) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    const good = last()!;
    expect(good.state).toBe('ready');
    fail = true;
    t.fire();
    await settle();
    // One blip: the rows stay, and the next check backs off as any failure.
    expect(last()).toEqual(good);
    expect(t.pending.map((p) => p.ms)).toEqual([2 * WATCH_EVERY_MS]);
    t.fire();
    await settle();
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    // Working again, then one more blip: held again, since the count starts over.
    fail = false;
    t.fire();
    await settle();
    expect(last()?.state).toBe('ready');
    fail = true;
    t.fire();
    await settle();
    expect(last()?.state).toBe('ready');
  });

  it('a failure that stops the watch is never held, even the first (one try allowed): out of reach, stopped', async () => {
    let fail = false;
    const { client } = fakeClient({ list: () => (fail ? Promise.reject(new HermesError('Could not reach the gateway.')) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, last } = watch(client, { maxFailures: 1 });
    w.start();
    await settle();
    expect(last()?.state).toBe('ready');
    fail = true;
    t.fire();
    await settle();
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: true });
    expect(t.pending).toHaveLength(0);
  });

  it('holdsReady: only the first failure after a ready report this watch made itself, and never one that stops it', () => {
    const ready: WatchReport = { state: 'ready', waiting: [], chats: [], working: [], stopped: false };
    expect(holdsReady(ready, 1, false, true)).toBe(true);
    expect(holdsReady(ready, 2, false, true)).toBe(false);
    expect(holdsReady(ready, 1, true, true)).toBe(false);
    // Rows carried over from an earlier watch, not from a check this one made: never held.
    expect(holdsReady(ready, 1, false, false)).toBe(false);
    expect(holdsReady({ state: 'checking', waiting: null, stopped: false }, 1, false, true)).toBe(false);
  });

  it('a sign-in that expired is never held: signed out at once, with no list kept', async () => {
    let fail = false;
    const { client } = fakeClient({ list: () => (fail ? Promise.reject(new HermesError('Forbidden.', 401)) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    fail = true;
    t.fire();
    await settle();
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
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
    expect(calls).toEqual(['live', 'list', 'rest']);
    expect(t.pending).toHaveLength(0);
  });

  it('stopped mid-check (the gateway opened): reports nothing more and leaves its socket alone', async () => {
    let release!: (v: SessionSummary[]) => void;
    const { client, calls } = fakeClient({ list: () => new Promise((r) => (release = r)) });
    const { w, t, reports } = watch(client);
    w.start();
    await settle();
    const before = reports.length;
    w.stop();
    release([chat('s1', 1)]);
    await settle();
    expect(reports.length).toBe(before);
    expect(calls).toEqual(['live', 'list']);
    expect(t.pending).toHaveLength(0);
  });

  it('stopped while the live list is out: reports nothing more and leaves its socket alone', async () => {
    let release!: (v: LiveSession[]) => void;
    const { client, calls } = fakeClient({ live: () => new Promise((r) => (release = r)) });
    const { w, t, reports } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live']);
    const before = reports.length;
    w.stop();
    release([{ sessionId: 's2', waiting: true }]);
    await settle();
    expect(reports.length).toBe(before);
    expect(calls).toEqual(['live']);
    expect(t.pending).toHaveLength(0);
  });

  it('stopped while a check that then fails is out: reports nothing, leaves its socket alone, sets no timer', async () => {
    let fail!: (e: Error) => void;
    const { client, calls } = fakeClient({ list: () => new Promise((_, rej) => (fail = rej)) });
    const { w, t, reports } = watch(client);
    w.start();
    await settle();
    const before = reports.length;
    w.stop();
    fail(new HermesError('Could not reach the gateway.'));
    await settle();
    expect(reports.length).toBe(before);
    expect(calls).toEqual(['live', 'list']);
    expect(t.pending).toHaveLength(0);
  });

  it('a key refused as forbidden (403) reads as signed out too', async () => {
    const { client } = fakeClient({ list: () => Promise.reject(new HermesError('Forbidden.', 403)) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(last()).toEqual({ state: 'signedOut', waiting: null, stopped: true });
    expect(t.pending).toHaveLength(0);
  });

  it('gives the time of each check with its report, and none for the first report before any check', async () => {
    let clock = 5_000;
    const { client } = fakeClient();
    const { w, times, last } = watch(client, { now: () => clock });
    w.start();
    expect(times).toEqual([null]);
    clock = 6_000;
    await settle();
    expect(last()?.state).toBe('ready');
    expect(times).toEqual([null, 6_000]);
    expect(w.lastCheckAt).toBe(6_000);
  });
});

/**
 * A check that never answers (a dashboard request with no timeout of its own)
 * must not hold the watch forever: it times out as a failure, and resume
 * starts a check left out past its timeout (the app suspended from 'inactive'
 * with no 'background' event, so the timeout never fired).
 */
describe('a check that hangs', () => {
  it('times out after its limit: out of reach, the socket rested, backing off as any failure', async () => {
    let clock = 0;
    const { client, calls } = fakeClient({ list: () => new Promise(() => undefined) });
    const { w, t, last, times } = watch(client, { now: () => clock });
    w.start();
    await settle();
    expect(WATCH_CHECK_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    clock = WATCH_CHECK_TIMEOUT_MS;
    t.fireMs(WATCH_CHECK_TIMEOUT_MS);
    await settle();
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    expect(times[times.length - 1]).toBe(WATCH_CHECK_TIMEOUT_MS);
    expect(calls).toEqual(['live', 'list', 'rest']);
    expect(t.pending.map((p) => p.ms)).toEqual([2 * WATCH_EVERY_MS]);
  });

  it('times out while the live list is out too', async () => {
    const { client, calls } = fakeClient({ live: () => new Promise(() => undefined) });
    const { w, t, last } = watch(client);
    w.start();
    await settle();
    expect(calls).toEqual(['live']);
    t.fireMs(WATCH_CHECK_TIMEOUT_MS);
    await settle();
    expect(last()?.state).toBe('unreachable');
    expect(calls).toEqual(['live', 'rest']);
  });

  it('a timed-out check that answers late changes nothing: no report, no rest, no second timer', async () => {
    let release!: (v: SessionSummary[]) => void;
    const { client, calls } = fakeClient({ list: () => new Promise((r) => (release = r)) });
    const { w, t, reports } = watch(client);
    w.start();
    await settle();
    t.fireMs(WATCH_CHECK_TIMEOUT_MS);
    await settle();
    const before = reports.length;
    release([chat('s1', 1)]);
    await settle();
    expect(reports.length).toBe(before);
    expect(calls).toEqual(['live', 'list', 'rest']);
    expect(t.pending.map((p) => p.ms)).toEqual([2 * WATCH_EVERY_MS]);
  });

  it('a check that answers in time clears its timeout', async () => {
    const { client } = fakeClient();
    const { w, t } = watch(client);
    w.start();
    await settle();
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS]);
  });

  it('stopped while a check is out clears its timeout', () => {
    const { client } = fakeClient({ list: () => new Promise(() => undefined) });
    const { w, t } = watch(client);
    w.start();
    w.stop();
    expect(t.pending).toHaveLength(0);
  });

  it('resume starts again a check out past its timeout (its timer never fired), resting the socket first', async () => {
    let clock = 0;
    let n = 0;
    let releaseFirst!: (v: SessionSummary[]) => void;
    const { client, calls } = fakeClient({ list: () => (++n === 1 ? new Promise((r) => (releaseFirst = r)) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, reports, last } = watch(client, { now: () => clock });
    w.start();
    await settle();
    // Not yet past the limit: resume leaves the check out alone.
    clock = WATCH_CHECK_TIMEOUT_MS - 1;
    w.resume();
    expect(calls).toEqual(['live', 'list']);
    clock = WATCH_CHECK_TIMEOUT_MS;
    w.resume();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest', 'live', 'list', 'rest']);
    expect(last()?.state).toBe('ready');
    // The old check's timeout is gone; only the next check is set.
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS]);
    const before = reports.length;
    releaseFirst([]);
    await settle();
    expect(reports.length).toBe(before);
  });
});

/**
 * Back in front (D122). iOS goes 'inactive' for Control Center, Face ID and
 * alerts: that is not leaving the app, so the watched clients stay. Only
 * 'background' releases them. On return no gateway is checked sooner than a
 * minute after its last check, and the rows it had stay while it is checked
 * again, never replaced by "checking".
 */
describe('back in front: no check sooner than the interval, and the last rows kept', () => {
  it('only the background releases the watched clients; inactive (Control Center, Face ID, an alert) does not', () => {
    expect(releasesWatch('background')).toBe(true);
    for (const s of ['inactive', 'active', 'unknown', 'extension']) expect(releasesWatch(s), s).toBe(false);
  });

  it('a watch started again within the interval of its last check waits out the rest of it', async () => {
    const clock = 100_000;
    const { client, calls } = fakeClient();
    const { w, t } = watch(client, { now: () => clock, lastCheckAt: clock - 20_000 });
    w.start();
    await settle();
    expect(calls).toEqual([]);
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS - 20_000]);
    t.fire();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest']);
  });

  it('a watch started again after the interval checks at once', async () => {
    const clock = 500_000;
    const { client, calls } = fakeClient();
    const { w } = watch(client, { now: () => clock, lastCheckAt: clock - WATCH_EVERY_MS });
    w.start();
    await settle();
    expect(calls).toEqual(['live', 'list', 'rest']);
  });

  it('started again with its last rows: shows them, never "checking", while it checks again', async () => {
    const previous: WatchReport = { state: 'ready', waiting: [{ sessionId: 'old', itemId: 'waiting', kind: 'waiting', title: 'Old', lastActive: 1 }], stopped: false };
    let release!: (v: SessionSummary[]) => void;
    const { client } = fakeClient({ list: () => new Promise((r) => (release = r)) });
    const { w, reports } = watch(client, { previous });
    w.start();
    expect(reports).toEqual([previous]);
    await settle();
    expect(reports).toEqual([previous]);
    release([chat('s2', 200)]);
    await settle();
    expect(reports.map((r) => r.state)).toEqual(['ready', 'ready']);
    expect(reports.some((r) => r.state === 'checking')).toBe(false);
  });

  it('started again with its last rows, and its first check fails: out of reach at once, the old rows never held', async () => {
    const previous: WatchReport = { state: 'ready', waiting: [{ sessionId: 'old', itemId: 'waiting', kind: 'waiting', title: 'Old', lastActive: 1 }], chats: [chat('old', 1)], working: [], stopped: false };
    const { client } = fakeClient({ list: () => Promise.reject(new HermesError('Could not reach the gateway.')) });
    const { w, t, reports, last } = watch(client, { previous });
    w.start();
    await settle();
    expect(reports[0]).toEqual(previous);
    // Those rows were checked by the last watch, up to minutes ago: one failure here is not a blip after a good check.
    expect(last()).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    expect(t.pending.map((p) => p.ms)).toEqual([2 * WATCH_EVERY_MS]);
  });

  it('started again with its last rows: once its own check answers, one failure after it is held as any blip', async () => {
    const previous: WatchReport = { state: 'ready', waiting: [], chats: [chat('old', 1)], working: [], stopped: false };
    let fail = false;
    const { client } = fakeClient({ list: () => (fail ? Promise.reject(new HermesError('Could not reach the gateway.')) : Promise.resolve([chat('s1', 1)])) });
    const { w, t, last } = watch(client, { previous });
    w.start();
    await settle();
    const own = last()!;
    expect(own.chats?.map((c) => c.id)).toEqual(['s1']);
    fail = true;
    t.fire();
    await settle();
    expect(last()).toEqual(own);
  });

  it('only a ready report carries over: a watch started after a stop shows "checking" until it answers', () => {
    const { client } = fakeClient({ list: () => new Promise(() => undefined) });
    const { w, reports } = watch(client, { previous: { state: 'signedOut', waiting: null, stopped: true } });
    w.start();
    expect(reports).toEqual([{ state: 'checking', waiting: null, stopped: false }]);
  });

  it('resume after a timer that fired out of front: checks at once, since its time has passed', async () => {
    let active = true;
    const { client, calls } = fakeClient();
    let clock = 0;
    const { w, t } = watch(client, { active: () => active, now: () => clock });
    w.start();
    await settle();
    active = false;
    clock = WATCH_EVERY_MS;
    t.fire();
    await settle();
    expect(t.pending).toHaveLength(0);
    active = true;
    w.resume();
    await settle();
    expect(calls.filter((c) => c === 'list')).toHaveLength(2);
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS]);
  });

  it('a failed check counts as a check: resume after its retry timer fired out of front tries again, no sooner', async () => {
    let active = true;
    let clock = 1_000;
    const { client, calls } = fakeClient({ list: () => Promise.reject(new Error('offline')) });
    const { w, t, times } = watch(client, { active: () => active, now: () => clock });
    w.start();
    await settle();
    expect(times).toEqual([null, 1_000]);
    active = false;
    t.fire();
    await settle();
    active = true;
    // Not yet a minute since that check: resume waits out the rest.
    clock = 1_000 + WATCH_EVERY_MS / 2;
    w.resume();
    expect(calls.filter((c) => c === 'list')).toHaveLength(1);
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_EVERY_MS / 2]);
    clock = 1_000 + WATCH_EVERY_MS;
    t.fire();
    await settle();
    expect(calls.filter((c) => c === 'list')).toHaveLength(2);
  });

  it('resume while its next check is still due later does nothing: no second timer, no early check', async () => {
    const { client, calls } = fakeClient();
    const { w, t } = watch(client, { now: () => 0 });
    w.start();
    await settle();
    w.resume();
    expect(t.pending).toHaveLength(1);
    expect(calls.filter((c) => c === 'list')).toHaveLength(1);
  });

  it('resume while a check is out, or once stopped, does nothing', async () => {
    let release!: (v: SessionSummary[]) => void;
    const { client, calls } = fakeClient({ list: () => new Promise((r) => (release = r)) });
    const { w, t } = watch(client, { now: () => 0 });
    w.start();
    await settle();
    w.resume();
    expect(calls).toEqual(['live', 'list']);
    expect(t.pending.map((p) => p.ms)).toEqual([WATCH_CHECK_TIMEOUT_MS]);
    release([]);
    await settle();
    const signedOut = fakeClient({ list: () => Promise.reject(new SignInExpired()) });
    const s = watch(signedOut.client, { now: () => 10 * WATCH_EVERY_MS });
    s.w.start();
    await settle();
    s.w.resume();
    await settle();
    expect(signedOut.calls.filter((c) => c === 'list')).toHaveLength(1);
    expect(s.t.pending).toHaveLength(0);
    // A watch stopped from outside does not come back either.
    w.stop();
    w.resume();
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

const on = { loaded: true, foreground: true, openProblem: false };

describe('watchPlan: which gateways are watched (battery)', () => {
  it('every saved gateway but the one in use, in saved order, up to three', () => {
    expect(watchPlan({ ...on, book: onHome, openId: homeId })).toEqual(ids.slice(1));
  });

  it('a book saved before the cap with five: still three watched, four connected', () => {
    const five: GatewayBook = {
      ...onHome,
      gateways: [...four.gateways, { id: 'gw-five', name: 'Five', baseUrl: 'https://five.example.com', secret: 'k5', transport: 'api' }],
    };
    expect(watchPlan({ ...on, book: five, openId: homeId })).toEqual(ids.slice(1));
  });

  it('none with one gateway saved', () => {
    const one = saveGateway(emptyBook, home);
    expect(watchPlan({ ...on, book: one, openId: one.activeId })).toEqual([]);
  });

  it('none in the background', () => {
    expect(watchPlan({ ...on, book: onHome, openId: homeId, foreground: false })).toEqual([]);
  });

  it('none while locked (the saved gateways not read)', () => {
    expect(watchPlan({ ...on, book: onHome, openId: homeId, loaded: false })).toEqual([]);
  });

  it('none signed out or in the demo', () => {
    expect(watchPlan({ ...on, book: leave(onHome), openId: null })).toEqual([]);
    expect(watchPlan({ ...on, book: enterDemo(onHome), openId: null })).toEqual([]);
  });

  it('leaves out a gateway the watch gave up on', () => {
    expect(watchPlan({ ...on, book: onHome, openId: homeId, skip: (id) => id === vpsId })).toEqual([labId, ids[3]]);
  });

  it('none while the gateway in use did not open: nothing is held beside a gateway with a problem', () => {
    // The book names Home, but Home would not open: the app shows it signed out, with the problem.
    expect(watchPlan({ ...on, book: onHome, openId: null })).toEqual([]);
    expect(watchPlan({ ...on, book: onHome, openId: homeId, openProblem: true })).toEqual([]);
  });

  it('works from the gateway actually open, not only the one the book names', () => {
    // Mid-switch the book already names Lab while Home is still open: nothing is planned until they agree,
    // so Lab is never held as a watched gateway as it opens.
    const toLab = switchGateway(onHome, labId);
    expect(watchPlan({ ...on, book: toLab, openId: homeId })).toEqual([]);
    expect(watchPlan({ ...on, book: toLab, openId: labId })).toEqual([homeId, vpsId, ids[3]]);
  });
});

/**
 * A stopped watch stays stopped while its gateway's connection is the one it
 * stopped on (D122). Tokens a watched client renewed for itself are not a new
 * connection; a new address, key, kind, proxy sign-in or account is.
 */
describe('a stopped watch, and the saved entry it stopped on', () => {
  const lab0 = four.gateways[2]!;
  const signedIn: SavedGateway = { ...four.gateways[1]!, login: { refreshToken: 'r1', provider: 'basic', username: 'chris' } };

  it('the same entry, or the same with renewed tokens, is the same connection', () => {
    expect(sameWatchedGateway(lab0, lab0)).toBe(true);
    expect(sameWatchedGateway(lab0, { ...lab0 })).toBe(true);
    const book: GatewayBook = { ...onHome, gateways: onHome.gateways.map((g) => (g.id === vpsId ? signedIn : g)) };
    const renewed = updateTokens(book, vpsId, { accessToken: 'a2', refreshToken: 'r2', provider: 'basic' }).gateways.find((g) => g.id === vpsId)!;
    expect(renewed).not.toBe(signedIn);
    expect(sameWatchedGateway(signedIn, renewed)).toBe(true);
    // A rename or a new alert id is not a new connection either.
    expect(sameWatchedGateway(lab0, { ...lab0, name: 'Lab 2', alertId: '0123456789abcdef' })).toBe(true);
  });

  it('a new address, key, kind, proxy sign-in or account is another connection; a forgotten gateway is none', () => {
    expect(sameWatchedGateway(lab0, { ...lab0, baseUrl: 'https://lab2.example.com' })).toBe(false);
    expect(sameWatchedGateway(lab0, { ...lab0, secret: 'k3-new' })).toBe(false);
    expect(sameWatchedGateway(lab0, { ...lab0, transport: 'dashboard' })).toBe(false);
    expect(sameWatchedGateway(lab0, { ...lab0, access: { headers: [{ name: 'X-Auth', value: 'v' }] } })).toBe(false);
    expect(sameWatchedGateway(signedIn, { ...signedIn, login: { ...signedIn.login!, username: 'someone' } })).toBe(false);
    expect(sameWatchedGateway(signedIn, { ...signedIn, login: { ...signedIn.login!, provider: 'github' } })).toBe(false);
    expect(sameWatchedGateway(signedIn, { ...signedIn, login: undefined })).toBe(false);
    expect(sameWatchedGateway(lab0, { ...lab0, id: 'gw-other' })).toBe(false);
    expect(sameWatchedGateway(lab0, undefined)).toBe(false);
  });

  it('stoppedOn: a stopped report is skipped while its connection is unchanged, even after a token renewal', () => {
    const stopped = { report: { state: 'signedOut', waiting: null, stopped: true } as WatchReport, entry: signedIn, at: 1 };
    expect(stoppedOn(stopped, { ...signedIn, secret: 'a2', login: { ...signedIn.login!, refreshToken: 'r2' } })).toBe(true);
    expect(stoppedOn(stopped, { ...signedIn, baseUrl: 'https://vps2.example.com' })).toBe(false);
    expect(stoppedOn({ ...stopped, report: ready([]) }, signedIn)).toBe(false);
    expect(stoppedOn(undefined, signedIn)).toBe(false);
  });

  it('watchResume: the last check time and rows carry over only for the same connection, and rows only when ready', () => {
    const rows = ready([waits('a', 1)]);
    expect(watchResume({ report: rows, entry: lab0, at: 42 }, { ...lab0 })).toEqual({ previous: rows, lastCheckAt: 42 });
    expect(watchResume({ report: { state: 'unreachable', waiting: null, stopped: false }, entry: lab0, at: 42 }, lab0)).toEqual({ previous: null, lastCheckAt: 42 });
    expect(watchResume({ report: rows, entry: lab0, at: 42 }, { ...lab0, baseUrl: 'https://lab2.example.com' })).toEqual({ previous: null, lastCheckAt: null });
    expect(watchResume({ report: rows, entry: lab0, at: null }, lab0)).toEqual({ previous: rows, lastCheckAt: null });
    expect(watchResume(undefined, lab0)).toEqual({ previous: null, lastCheckAt: null });
  });

  it('watchResume: a watch started again after a stop checks at once, rather than "checking" for up to a minute', () => {
    const stoppedAt = { report: { state: 'unreachable', waiting: null, stopped: true } as WatchReport, entry: lab0, at: 42 };
    expect(watchResume(stoppedAt, lab0)).toEqual({ previous: null, lastCheckAt: null });
    expect(watchResume({ ...stoppedAt, report: { state: 'signedOut', waiting: null, stopped: true } }, lab0)).toEqual({ previous: null, lastCheckAt: null });
  });

  it('retryGivenUp: back in front, a watch given up as out of reach is tried again at once; a signed-out one is not', () => {
    const gaveUp: WatchedRecord = { report: { state: 'unreachable', waiting: null, stopped: true }, entry: lab0, at: 42 };
    const signedOut: WatchedRecord = { report: { state: 'signedOut', waiting: null, stopped: true }, entry: signedIn, at: 7 };
    const backingOff: WatchedRecord = { report: { state: 'unreachable', waiting: null, stopped: false }, entry: four.gateways[3]!, at: 9 };
    const m = new Map([
      [lab0.id, gaveUp],
      [signedIn.id, signedOut],
      [backingOff.entry.id, backingOff],
    ]);
    const next = retryGivenUp(m);
    const retried = next.get(lab0.id)!;
    expect(retried.report).toEqual({ state: 'unreachable', waiting: null, stopped: false });
    expect(stoppedOn(retried, lab0)).toBe(false);
    // Restarted, it checks at once, not a minute after the check that gave up.
    expect(watchResume(retried, lab0)).toEqual({ previous: null, lastCheckAt: null });
    expect(next.get(signedIn.id)).toBe(signedOut);
    // One still backing off keeps its check time: no check sooner than its interval.
    expect(next.get(backingOff.entry.id)).toBe(backingOff);
    // Nothing given up: the same map, so nothing re-renders.
    const none = new Map([[signedIn.id, signedOut]]);
    expect(retryGivenUp(none)).toBe(none);
  });

  it('pruneWatched: a forgotten gateway’s record (its entry, its refresh token) is dropped', () => {
    const rec = (entry: SavedGateway): WatchedRecord => ({ report: ready([]), entry, at: 1 });
    const m = new Map([
      [lab0.id, rec(lab0)],
      [signedIn.id, rec(signedIn)],
    ]);
    const book: GatewayBook = { ...onHome, gateways: onHome.gateways.filter((g) => g.id !== vpsId) };
    const next = pruneWatched(m, book);
    expect([...next.keys()]).toEqual([lab0.id]);
    expect(next.get(lab0.id)).toBe(m.get(lab0.id));
    // Every one still saved: the same map, so nothing re-renders.
    expect(pruneWatched(next, book)).toBe(next);
    expect(pruneWatched(m, emptyBook).size).toBe(0);
  });

  it('watchedRecord: a report is kept only while the saved entry is the connection the client was opened on', () => {
    const report = ready([waits('a', 1)]);
    const renewed = { ...signedIn, secret: 'a2', login: { ...signedIn.login!, refreshToken: 'r2' } };
    // Tokens the watched client renewed for itself: the same connection, and the entry as saved now is kept.
    expect(watchedRecord(signedIn, renewed, report, 5)).toEqual({ report, entry: renewed, at: 5 });
    // A new address or key since the client was opened: an old client's report is not recorded against it.
    expect(watchedRecord(lab0, { ...lab0, baseUrl: 'https://lab2.example.com' }, report, 5)).toBeNull();
    expect(watchedRecord(lab0, { ...lab0, secret: 'k3-new' }, report, 5)).toBeNull();
    // Forgotten since.
    expect(watchedRecord(lab0, undefined, report, 5)).toBeNull();
  });
});

const ready = (waiting: WatchReport['waiting']): WatchReport => ({ state: 'ready', waiting, stopped: false });
const waits = (sessionId: string, lastActive: number | null, title: string | null = sessionId) => ({ sessionId, itemId: 'waiting', kind: 'waiting' as const, title, lastActive });

/**
 * What the provider shows of the watched gateways: a report for each gateway
 * watched, or stopped on its connection; a held store only for one in the
 * current watch plan (a stopped one's rows are none, and its held store is
 * not its marks' to read).
 */
describe('watchedViews: the watched gateways’ reports and held stores', () => {
  const [, , , nasId] = ids as [string, string, string, string];
  const at = (id: string) => four.gateways.find((g) => g.id === id)!;
  const records = new Map<string, WatchedRecord>([
    [vpsId, { report: ready([]), entry: at(vpsId), at: 1 }],
    [labId, { report: { state: 'unreachable', waiting: null, stopped: true }, entry: at(labId), at: 1 }],
    [nasId, { report: ready([]), entry: at(nasId), at: 1 }],
    [homeId, { report: ready([]), entry: at(homeId), at: 1 }],
  ]);
  const held = new Map([
    [vpsId, { target: at(vpsId), chats: 'vps store' }],
    [labId, { target: at(labId), chats: 'lab store' }],
    [nasId, { target: 'demo' as const, chats: 'demo store' }],
    [homeId, { target: at(homeId), chats: 'home store' }],
  ]);

  it('a stopped gateway out of the plan keeps its report but never its held store', () => {
    const { reports, stores } = watchedViews({ gateways: four.gateways, openId: homeId, plan: [vpsId, nasId], records, held });
    expect([...reports.keys()]).toEqual([vpsId, labId, nasId]);
    expect(reports.get(labId)).toEqual({ state: 'unreachable', waiting: null, stopped: true });
    expect([...stores.entries()]).toEqual([[vpsId, 'vps store']]);
  });

  it('the gateway in use, and one neither planned nor stopped, give nothing', () => {
    const { reports, stores } = watchedViews({ gateways: four.gateways, openId: homeId, plan: [homeId], records: new Map([[nasId, records.get(nasId)!], [homeId, records.get(homeId)!]]), held });
    expect(reports.size).toBe(0);
    expect(stores.size).toBe(0);
  });
});

describe('watchedNeeds: the watched gateways’ part of Needs you', () => {
  const g = four.gateways;

  it('the gateway filter (D123): one gateway’s rows and line, or none for the gateway in use', () => {
    const reports = new Map<string, WatchReport>([
      [vpsId, ready([waits('a', 10)])],
      [labId, { state: 'signedOut', waiting: null, stopped: true }],
    ]);
    expect(watchedNeeds(g, homeId, reports, { gatewayId: vpsId }).rows.map((r) => r.sessionId)).toEqual(['a']);
    expect(watchedNeeds(g, homeId, reports, { gatewayId: vpsId }).lines).toEqual([]);
    expect(watchedNeeds(g, homeId, reports, { gatewayId: labId })).toEqual({ rows: [], lines: [{ gatewayId: labId, state: 'signedOut', text: 'Lab: sign in again' }] });
    expect(watchedNeeds(g, homeId, reports, { gatewayId: homeId })).toEqual({ rows: [], lines: [] });
    // A filter naming a gateway no longer saved shows every gateway.
    expect(watchedNeeds(g, homeId, reports, { gatewayId: 'gone' }).rows).toHaveLength(1);
    expect(watchedNeeds(g, homeId, reports, { gatewayId: 'gone' }).lines).toHaveLength(1);
  });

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

  it('one unnamed watched gateway is "Unnamed gateway", never "This gateway": that names only the one in use', () => {
    const book = [home, { ...lab, name: '' }].reduce<GatewayBook>((b, x) => saveGateway(b, x), emptyBook);
    const [h, bare] = book.gateways.map((x) => x.id) as [string, string];
    const { rows } = watchedNeeds(book.gateways, h, new Map([[bare, ready([waits('x', 1)])]]));
    expect(rows.map((r) => r.host.text)).toEqual(['Unnamed gateway']);
    for (const state of ['signedOut', 'unreachable'] as const) {
      const { lines } = watchedNeeds(book.gateways, h, new Map([[bare, { state, waiting: null, stopped: true }]]));
      expect(lines.map((l) => l.text)).toEqual([state === 'signedOut' ? 'Unnamed gateway: sign in again' : 'Unnamed gateway: can’t reach']);
    }
  });

  it('several unnamed watched gateways are numbered, rows and lines alike', () => {
    const book = [home, { ...lab, name: '' }, { ...nas, name: '' }].reduce<GatewayBook>((b, x) => saveGateway(b, x), emptyBook);
    const [h, b1, b2] = book.gateways.map((x) => x.id) as [string, string, string];
    const { rows, lines } = watchedNeeds(
      book.gateways,
      h,
      new Map<string, WatchReport>([
        [b1, ready([waits('x', 1)])],
        [b2, { state: 'signedOut', waiting: null, stopped: true }],
      ]),
    );
    expect(rows.map((r) => r.host.text)).toEqual(['Unnamed gateway 1']);
    expect(lines.map((l) => l.text)).toEqual(['Unnamed gateway 2: sign in again']);
    for (const t of [...rows.map((r) => r.host.text), ...lines.map((l) => l.text)]) expect(t).not.toContain(NEUTRAL_HOST_NAME);
  });

  it('the unnamed gateway in use is still "This gateway" in its approvals, while a named watched one keeps its name', () => {
    const book = [{ ...home, name: '' }, lab].reduce<GatewayBook>((b, x) => saveGateway(b, x), emptyBook);
    const [bare, l] = book.gateways.map((x) => x.id) as [string, string];
    const open = { target: book.gateways[0]!, chats: { dispose: () => undefined } };
    expect(approvalHost(open.chats, open)).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
    const { rows } = watchedNeeds(book.gateways, bare, new Map([[l, ready([waits('x', 1)])]]));
    expect(rows.map((r) => r.host.text)).toEqual(['Lab']);
  });
});

describe('watchedOpen: a tap on a watched row', () => {
  it('names the gateway to switch to, the chat to open, and the scope it will open under', () => {
    expect(watchedOpen(onHome, labId, 's9')).toEqual({ gatewayId: labId, sessionId: 's9', scope: chatScope(switchGateway(onHome, labId)) });
  });

  it('nothing for a gateway no longer saved', () => {
    expect(watchedOpen(onHome, 'gw-gone', 's9')).toBeNull();
  });

  it('a switch that fails takes back only its own handover, never one a later tap made', () => {
    const target = { gatewayId: labId, sessionId: 's9', scope: 'lab-scope' };
    // The latest handover, recorded when the tap was made (not the route's params, which lag a render behind).
    expect(failedSwitchClears(target, target)).toBe(true);
    expect(failedSwitchClears({ sessionId: 's9', scope: 'lab-scope' }, target)).toBe(true);
    // A later tap on another gateway's row, or another chat on the same gateway, owns the handover now.
    expect(failedSwitchClears({ sessionId: 'v1', scope: 'vps-scope' }, target)).toBe(false);
    expect(failedSwitchClears({ sessionId: 's8', scope: 'lab-scope' }, target)).toBe(false);
    // The same chat id on another gateway (another scope) is another chat.
    expect(failedSwitchClears({ sessionId: 's9', scope: 'vps-scope' }, target)).toBe(false);
    // Already taken back: nothing to clear.
    expect(failedSwitchClears(null, target)).toBe(false);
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
