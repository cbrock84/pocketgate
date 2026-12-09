import { describe, expect, it } from 'vitest';

import { ChatStore, MAX_QUEUED } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import type { SteerResult } from '../gateway';

async function until(pred: () => boolean) {
  for (let i = 0; i < 2000 && !pred(); i++) await new Promise((r) => setTimeout(r, 1));
  if (!pred()) throw new Error('timed out');
}

async function setup(steer?: (runId: string, text: string) => Promise<SteerResult>) {
  const demo = new DemoGateway({ stepMs: 5 });
  if (steer) (demo as unknown as { steer: typeof steer }).steer = steer;
  const store = new ChatStore(demo);
  const session = await demo.createSession();
  return { demo, store, id: session.id };
}

const userTexts = (store: ChatStore, id: string) =>
  store.get(id).items.flatMap((i) => (i.kind === 'user' ? [`${i.steer ? 'steer:' : ''}${i.text}`] : []));

describe('queue while a turn runs', () => {
  it('holds a message and sends it when the turn ends', async () => {
    const { store, id } = await setup();
    store.send(id, 'hello');
    await until(() => store.get(id).busy && !!store.get(id).runId);
    expect(store.queue(id, 'and then this')).toBe(true);
    expect(store.queued(id)).toEqual(['and then this']);
    expect(userTexts(store, id)).toEqual(['hello']);
    // The demo's first turn asks for an approval; answering it lets the turn end.
    await until(() => store.pendingApprovals().length === 1);
    await store.resolve(id, store.pendingApprovals()[0]!.itemId, 'deny');
    await until(() => store.queued(id).length === 0 && store.get(id).busy);
    expect(userTexts(store, id)).toEqual(['hello', 'and then this']);
    await store.stop(id);
  });

  it('sends at once when nothing runs, and caps the queue', async () => {
    const { store, id } = await setup();
    expect(store.queue(id, 'now')).toBe(true);
    expect(store.get(id).busy).toBe(true);
    for (let i = 0; i < MAX_QUEUED; i++) expect(store.queue(id, `q${i}`)).toBe(true);
    expect(store.queue(id, 'one too many')).toBe(false);
    store.unqueue(id, 0);
    expect(store.queued(id)[0]).toBe('q1');
    await store.stop(id);
  });

  it('Stop puts queued messages back in the message box instead of sending them', async () => {
    const { store, id } = await setup();
    store.send(id, 'hello');
    await until(() => !!store.get(id).runId);
    store.queue(id, 'first');
    store.queue(id, 'second');
    await store.stop(id);
    await until(() => !store.get(id).busy);
    await new Promise((r) => setTimeout(r, 20));
    expect(store.queued(id)).toEqual([]);
    expect(store.draft(id)).toBe('first\n\nsecond');
    expect(userTexts(store, id)).toEqual(['hello']);
  });
});

describe('steer', () => {
  it('adds a note to the running turn without a new message', async () => {
    const seen: string[] = [];
    const { store, id } = await setup(async (_run, text) => (seen.push(text), 'accepted'));
    store.send(id, 'hello');
    await until(() => !!store.get(id).runId);
    await store.steer(id, 'use the staging copy');
    expect(seen).toEqual(['use the staging copy']);
    expect(userTexts(store, id)).toEqual(['hello', 'steer:use the staging copy']);
    expect(store.get(id).busy).toBe(true);
    await store.stop(id);
  });

  it('a turn that ended first gets the note as its next message', async () => {
    const { store, id } = await setup(async () => 'ended');
    store.send(id, 'hello');
    await until(() => !!store.get(id).runId);
    await store.steer(id, 'too late');
    expect(store.queued(id)).toEqual(['too late']);
  });

  it('never resends a note the gateway may have delivered', async () => {
    const { store, id } = await setup(async () => 'unknown');
    store.send(id, 'hello');
    await until(() => !!store.get(id).runId);
    await store.steer(id, 'maybe seen');
    expect(store.queued(id)).toEqual([]);
    expect(store.get(id).items.some((i) => i.kind === 'notice' && /not sent again/.test(i.text))).toBe(true);
    await store.stop(id);
  });
});
