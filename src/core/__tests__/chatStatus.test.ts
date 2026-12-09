import { describe, expect, it } from 'vitest';
import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import { chatReducer, initialChatState } from '../transcript';

const USAGE = { used: 80, max: 100, percent: 80 };

async function until(pred: () => boolean) {
  for (let i = 0; i < 1000 && !pred(); i++) await new Promise((r) => setTimeout(r, 0));
  if (!pred()) throw new Error('timed out');
}

describe('context usage in the transcript', () => {
  it('keeps the latest figures', () => {
    const s = chatReducer(initialChatState, { type: 'session.usage', usage: USAGE });
    expect(s.usage).toEqual(USAGE);
  });

  it('keeps them across a transcript reload', () => {
    const s = chatReducer(chatReducer(initialChatState, { type: 'session.usage', usage: USAGE }), { type: 'local.history', items: [] });
    expect(s.usage).toEqual(USAGE);
  });
});

describe('ChatStore chat status (D81)', () => {
  it('marks a running chat Working and a waiting one Needs you, needs first', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const a = (await demo.createSession()).id;
    const b = (await demo.createSession()).id;
    expect(store.statusOf(a)).toBeNull();
    store.dispatch(b, { type: 'run.started', runId: 'r1' });
    expect(store.statusOf(b)).toBe('working');
    store.send(a, 'free some disk');
    await until(() => store.pendingApprovals().length === 1);
    expect(store.statusOf(a)).toBe('needs');
    expect(store.activeChats()).toEqual([
      { sessionId: a, status: 'needs' },
      { sessionId: b, status: 'working' },
    ]);
  });

  it('stores context figures the gateway reports, and compresses', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = (await demo.createSession()).id;
    store.send(id, 'free some disk');
    await until(() => store.pendingApprovals().length === 1);
    await store.resolve(id, store.pendingApprovals()[0]!.itemId, 'deny');
    await until(() => store.get(id).usage !== undefined);
    const before = store.get(id).usage;
    expect(before).toBeDefined();
    const result = await store.compress(id);
    expect(result.ok).toBe(true);
    expect(store.get(id).usage!.used).toBeLessThan(before!.used);
  });

  it('counts a chat the gateway says is waiting before this app attaches', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const gateway = Object.assign(Object.create(demo) as DemoGateway, {
      liveSessions: async () => [{ sessionId: 'far', waiting: true }],
      attach: () => ({ done: new Promise<void>(() => undefined), abort: () => undefined }),
    });
    const store = new ChatStore(gateway);
    await store.resync();
    expect(store.statusOf('far')).toBe('needs');
    expect(store.activeChats()).toEqual([{ sessionId: 'far', status: 'needs' }]);
  });
});
