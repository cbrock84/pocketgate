import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApprovalAlerts, type ApprovalAlert } from '../approvalAlerts';
import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import { ChatMarks, MARKS_READ_TIMEOUT_MS, muteSeconds, mutedLabel, settleWithin } from '../chatMarks';
import type { PendingApproval } from '../chatStore';
import type { SessionSummary } from '../gateway';
import { demoHostAlerts } from '../demoHostAlerts';
import type { HostAlertsSource } from '../hostAlerts';

const chat = (id: string, lastActive: number, messageCount = 4): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount });

describe('Done (D87)', () => {
  it('hides a chat until something new happens in it', () => {
    const marks = new ChatMarks(() => undefined);
    marks.markDone(chat('a', 100));
    expect(marks.isDone(chat('a', 100), false)).toBe(true);
    expect(marks.isDone(chat('a', 160, 5), false)).toBe(false);
  });

  it('never hides a chat that waits on the person', () => {
    const marks = new ChatMarks(() => undefined);
    marks.markDone(chat('a', 100));
    expect(marks.isDone(chat('a', 100), true)).toBe(false);
  });

  it('forgets marks for chats that moved on or are gone, and saves the rest', async () => {
    const saved: Record<string, string>[] = [];
    const marks = new ChatMarks(() => undefined, { load: async () => ({}), save: (d) => saved.push(d) });
    marks.markDone(chat('a', 100));
    marks.markDone(chat('b', 100));
    marks.markDone(chat('c', 100));
    marks.prune([chat('a', 100), chat('b', 200)]);
    expect(saved.at(-1)).toEqual({ a: '100:4' });
  });

  it('restores saved marks', async () => {
    let changed = 0;
    const marks = new ChatMarks(() => changed++, { load: async () => ({ a: '100:4' }), save: () => undefined });
    await Promise.resolve();
    await Promise.resolve();
    expect(marks.isDone(chat('a', 100), false)).toBe(true);
    expect(changed).toBe(1);
  });
});

describe('reading the saved marks', () => {
  it('`loaded` settles once both the Done marks and the pins are read, so nothing is judged before then', async () => {
    let doneIn!: (v: Record<string, string>) => void;
    let pinsIn!: (v: string[]) => void;
    const marks = new ChatMarks(() => undefined, {
      load: () => new Promise((r) => (doneIn = r)),
      save: () => undefined,
      loadPins: () => new Promise((r) => (pinsIn = r)),
      savePins: () => undefined,
    });
    let loaded = false;
    void marks.loaded.then(() => (loaded = true));
    doneIn({});
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(loaded).toBe(false);
    pinsIn([]);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(loaded).toBe(true);
  });

  it('settles when a read fails, or with no store at all: unreadable marks are none', async () => {
    await expect(new ChatMarks(() => undefined, { load: () => Promise.reject(new Error('x')), save: () => undefined }).loaded).resolves.toBeUndefined();
    await expect(new ChatMarks(() => undefined).loaded).resolves.toBeUndefined();
  });
});

describe('a read of the saved marks that never answers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  it('settleWithin: settles when the read does, and clears its timer', async () => {
    vi.useFakeTimers();
    let done = false;
    void settleWithin(Promise.resolve('x'), MARKS_READ_TIMEOUT_MS).then(() => (done = true));
    await flush();
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settleWithin: a read that fails settles too, never rejects', async () => {
    vi.useFakeTimers();
    await expect(settleWithin(Promise.reject(new Error('x')), MARKS_READ_TIMEOUT_MS)).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('settleWithin: a read that never answers settles at the limit, not before', async () => {
    vi.useFakeTimers();
    let done = false;
    void settleWithin(new Promise(() => undefined), MARKS_READ_TIMEOUT_MS).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(MARKS_READ_TIMEOUT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('`loaded` settles after about two seconds with no marks, so rows waiting on it are not hidden forever', async () => {
    vi.useFakeTimers();
    let doneIn!: (v: Record<string, string>) => void;
    let changed = 0;
    const marks = new ChatMarks(() => changed++, {
      load: () => new Promise((r) => (doneIn = r)),
      save: () => undefined,
      loadPins: () => new Promise(() => undefined),
      savePins: () => undefined,
    });
    let loaded = false;
    void marks.loaded.then(() => (loaded = true));
    await vi.advanceTimersByTimeAsync(MARKS_READ_TIMEOUT_MS - 1);
    expect(loaded).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(loaded).toBe(true);
    expect(MARKS_READ_TIMEOUT_MS).toBe(2000);
    expect(marks.pinnedIds()).toEqual([]);
    expect(marks.isDone(chat('a', 100), false)).toBe(false);
    // Marks that answer late still apply, and say so: they are merged as any read is, never lost or overwritten.
    doneIn({ a: '100:4' });
    await flush();
    expect(marks.isDone(chat('a', 100), false)).toBe(true);
    expect(changed).toBe(1);
  });
});

describe('pins (1.2.x)', () => {
  const none = () => false;

  it('lists pinned chats newest pin first, whatever their activity', () => {
    const marks = new ChatMarks(() => undefined);
    marks.pin('a');
    marks.pin('b');
    marks.pin('c');
    const sessions = [chat('a', 900), chat('b', 100), chat('c', 500), chat('d', 999)];
    expect(marks.pinned(sessions, none).map((s) => s.id)).toEqual(['c', 'b', 'a']);
    // Pinning again moves it back to the top.
    marks.pin('a');
    expect(marks.pinned(sessions, none).map((s) => s.id)).toEqual(['a', 'c', 'b']);
  });

  it('a pinned chat waiting on the person shows once, under Needs you, then returns to its place', () => {
    const marks = new ChatMarks(() => undefined);
    marks.pin('a');
    marks.pin('b');
    const sessions = [chat('a', 1), chat('b', 1)];
    expect(marks.pinned(sessions, (id) => id === 'b').map((s) => s.id)).toEqual(['a']);
    expect(marks.pinned(sessions, none).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('refuses Done on a pinned chat, and pinning a Done chat makes it not Done', () => {
    const marks = new ChatMarks(() => undefined);
    marks.pin('a');
    expect(marks.markDone(chat('a', 100))).toBe(false);
    expect(marks.isDone(chat('a', 100), false)).toBe(false);
    expect(marks.markDone(chat('b', 100))).toBe(true);
    marks.pin('b');
    expect(marks.isDone(chat('b', 100), false)).toBe(false);
    marks.unpin('b');
    // Unpinning does not bring the old Done back.
    expect(marks.isDone(chat('b', 100), false)).toBe(false);
  });

  it('a saved Done mark that arrives after the chat was pinned does not hide it', async () => {
    const marks = new ChatMarks(() => undefined, { load: async () => ({ a: '100:4' }), save: () => undefined });
    marks.pin('a');
    await Promise.resolve();
    await Promise.resolve();
    expect(marks.isDone(chat('a', 100), false)).toBe(false);
  });

  it('saves pins in order and restores them, keeping a pin made before they arrived on top', async () => {
    const saved: (readonly string[])[] = [];
    const store = { load: async () => ({}), save: () => undefined, loadPins: async () => ['x', 'y'], savePins: (p: readonly string[]) => saved.push([...p]) };
    const marks = new ChatMarks(() => undefined, store);
    marks.pin('new');
    await Promise.resolve();
    await Promise.resolve();
    expect(marks.pinnedIds()).toEqual(['new', 'x', 'y']);
    marks.unpin('x');
    expect(saved.at(-1)).toEqual(['new', 'y']);
  });

  it('pruning Done marks keeps pins: a pin never lapses because the chat moved on', () => {
    const marks = new ChatMarks(() => undefined);
    marks.pin('a');
    marks.prune([chat('b', 1)]);
    expect(marks.isPinned('a')).toBe(true);
  });

  it('unpinning from the Chats list only removes the pin: the store never deletes the chat', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const s = await demo.createSession();
    const deleted: string[] = [];
    // Any delete reaching the gateway is recorded and fails loudly, sync or not.
    demo.deleteSession = (id: string) => {
      deleted.push(id);
      throw new Error('unpin must not delete');
    };
    const store = new ChatStore(demo);
    expect(store.togglePin(s.id)).toBe(true);
    expect(store.togglePin(s.id)).toBe(false);
    expect(store.marks.isPinned(s.id)).toBe(false);
    expect(deleted).toEqual([]);
    expect((await demo.listSessions()).some((x) => x.id === s.id)).toBe(true);
  });
});

describe('mute (D87)', () => {
  it('mutes through the gateway and reads the end back', async () => {
    let now = 1_000_000;
    const source = demoHostAlerts(() => now);
    const marks = new ChatMarks(() => undefined);
    await marks.refreshMutes(source);
    expect(marks.canMute).toBe(true);
    await marks.mute(source, 'a', 3600);
    expect(marks.mutedUntil('a', new Date(now * 1000))?.getTime()).toBe((now + 3600) * 1000);
    expect(marks.mutedUntil('a', new Date((now + 3601) * 1000))).toBeNull();
    await marks.unmute(source, 'a');
    expect(marks.mutedUntil('a', new Date(now * 1000))).toBeNull();
    now += 1;
  });

  it('never mutes for more than a day', async () => {
    const calls: unknown[] = [];
    const source = { ...demoHostAlerts(), update: async (c: unknown) => (calls.push(c), { mutes: [] }) } as unknown as HostAlertsSource;
    await expect(new ChatMarks(() => undefined).mute(source, 'a', 10 ** 9)).rejects.toThrow(/didn’t keep the mute/);
    expect(calls).toEqual([{ mute: { session_id: 'a', seconds: 86400 } }]);
  });

  it('fails visibly when the gateway cannot be reached: no phone-only mute', async () => {
    const source = { ...demoHostAlerts(), update: async () => Promise.reject(new Error('net')) } as HostAlertsSource;
    const marks = new ChatMarks(() => undefined);
    await expect(marks.mute(source, 'a', 3600)).rejects.toThrow(/Not muted/);
    expect(marks.mutedUntil('a')).toBeNull();
  });

  it('shows the gateway’s refusal instead of calling it unreachable', async () => {
    const source = {
      ...demoHostAlerts(),
      update: async () => {
        throw Object.assign(new Error('seconds must be at least 60'), { status: 422 });
      },
    } as unknown as HostAlertsSource;
    await expect(new ChatMarks(() => undefined).mute(source, 'a', 10)).rejects.toThrow('Your gateway refused the mute: seconds must be at least 60');
  });

  it('a plugin older than mute has none', async () => {
    const source = { ...demoHostAlerts(), capabilities: async () => ({ version: '1.1.0', hermesVersion: '1', inputHooks: true, features: ['alerts'] }) };
    const marks = new ChatMarks(() => undefined);
    await marks.refreshMutes(source);
    expect(marks.canMute).toBe(false);
  });

  it('tomorrow morning is the next 8 AM at least an hour away', () => {
    expect(muteSeconds('morning', new Date(2026, 11, 9, 22, 0))).toBe(10 * 3600);
    expect(muteSeconds('morning', new Date(2026, 11, 10, 6, 0))).toBe(2 * 3600);
    expect(muteSeconds('morning', new Date(2026, 11, 10, 7, 30))).toBe(24 * 3600);
    expect(muteSeconds('1h', new Date())).toBe(3600);
  });

  it('labels the end', () => {
    const now = new Date(2026, 11, 9, 17, 0);
    expect(mutedLabel(new Date(2026, 11, 9, 18, 0), now)).toMatch(/^Muted until 6:00/);
    expect(mutedLabel(new Date(2026, 11, 10, 8, 0), now)).toMatch(/^Muted until tomorrow, 8:00/);
  });

  it('a muted chat raises no local alert but still counts in the badge', () => {
    let pending: PendingApproval[] = [];
    const listeners = new Set<() => void>();
    const muted = new Set(['s1']);
    const source = {
      pendingApprovals: () => pending,
      subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
      isMuted: (id: string) => muted.has(id),
    };
    const shown: ApprovalAlert[] = [];
    const badges: number[] = [];
    const alerts = new ApprovalAlerts(source, { show: (a) => shown.push(a), clear: () => undefined, badge: (n) => badges.push(n) }, 'gw-home');
    alerts.start();
    alerts.setForeground(false);
    pending = [
      { sessionId: 's1', itemId: 'a1', approval: { runId: 'r', command: 'x', choices: ['once', 'deny'] } },
      { sessionId: 's2', itemId: 'a2', approval: { runId: 'r', command: 'y', choices: ['once', 'deny'] } },
    ];
    for (const l of listeners) l();
    expect(shown.map((a) => a.sessionId)).toEqual(['s2']);
    expect(badges.at(-1)).toBe(2);
    muted.clear();
    for (const l of listeners) l();
    expect(shown.map((a) => a.sessionId)).toEqual(['s2', 's1']);
  });
});
