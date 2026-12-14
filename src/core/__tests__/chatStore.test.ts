import { describe, expect, it } from 'vitest';
import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';

async function until(pred: () => boolean) {
  for (let i = 0; i < 1000 && !pred(); i++) await new Promise((r) => setTimeout(r, 0));
  if (!pred()) throw new Error('timed out');
}

async function setup() {
  const demo = new DemoGateway({ stepMs: 0 });
  const store = new ChatStore(demo);
  const session = await demo.createSession();
  return { demo, store, id: session.id };
}

describe('ChatStore', () => {
  it('reports a dropped stream on any chat', async () => {
    const { store, id } = await setup();
    expect(store.anyReconnecting()).toBe(false);
    store.dispatch(id, { type: 'connection', state: 'reconnecting' });
    expect(store.anyReconnecting()).toBe(true);
    store.dispatch(id, { type: 'connection', state: 'live' });
    expect(store.anyReconnecting()).toBe(false);
  });

  it('reports a chat as loaded only after its transcript arrives', async () => {
    const { store, id } = await setup();
    expect(store.isLoaded(id)).toBe(false);
    await store.load(id);
    expect(store.isLoaded(id)).toBe(true);
  });

  it('keeps a draft per chat until it is sent', async () => {
    const { store, id } = await setup();
    store.setDraft(id, 'half a thought');
    store.setDraft('other', 'elsewhere');
    expect(store.draft(id)).toBe('half a thought');
    expect(store.send(id, store.draft(id))).toBe(true);
    expect(store.draft(id)).toBe('');
    expect(store.draft('other')).toBe('elsewhere');
    await until(() => !store.isLive(id) || store.pendingApprovals().length > 0);
  });

  it('lists a run waiting on the person as pending, and clears it once resolved', async () => {
    const { store, id } = await setup();
    store.send(id, 'free some disk');
    await until(() => store.pendingApprovals().length === 1);
    const [pending] = store.pendingApprovals();
    expect(pending).toMatchObject({ sessionId: id, approval: { command: 'rm -rf ~/.cache/pip' } });
    await store.resolve(id, pending!.itemId, 'deny');
    expect(store.pendingApprovals()).toEqual([]);
    await until(() => !store.isLive(id));
    expect(store.get(id).busy).toBe(false);
  });

  it('keeps a live run’s state when the chat is reopened, without refetching', async () => {
    const { demo, store, id } = await setup();
    store.send(id, 'free some disk');
    await until(() => store.pendingApprovals().length === 1);
    const before = store.get(id);
    let fetched = 0;
    const real = demo.getMessages.bind(demo);
    demo.getMessages = (sid) => (fetched++, real(sid));
    await store.load(id);
    expect(store.get(id)).toBe(before);
    expect(fetched).toBe(0);
  });

  it('does not let late history overwrite a message sent while it loaded', async () => {
    const { store, id } = await setup();
    const loading = store.load(id);
    store.send(id, 'hello');
    await loading;
    expect(store.get(id).items[0]).toMatchObject({ kind: 'user', text: 'hello' });
  });

  it('refuses a second send while a run is busy', async () => {
    const { store, id } = await setup();
    expect(store.send(id, 'one')).toBe(true);
    expect(store.send(id, 'two')).toBe(false);
  });

  it('dispose closes live streams', async () => {
    const { store, id } = await setup();
    store.send(id, 'free some disk');
    await until(() => store.pendingApprovals().length === 1);
    store.dispose();
    expect(store.isLive(id)).toBe(false);
  });

  it('notifies subscribers on every change', async () => {
    const { store, id } = await setup();
    let calls = 0;
    store.subscribe(() => calls++);
    const v = store.getVersion();
    store.send(id, 'x');
    expect(calls).toBeGreaterThan(0);
    expect(store.getVersion()).toBeGreaterThan(v);
  });

  it('releases a stream that fails without a done event', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const failing: typeof demo = Object.assign(Object.create(demo), {
      sendMessage: (_id: string, _text: string, onEvent: (e: { type: 'error'; message: string }) => void) => {
        const done = Promise.resolve().then(() => onEvent({ type: 'error', message: 'HTTP 429' }));
        return { done, abort: () => undefined };
      },
    });
    const store = new ChatStore(failing);
    store.send(session.id, 'x');
    await until(() => !store.isLive(session.id));
    expect(store.get(session.id).busy).toBe(false);
  });

  it('reloads the stored transcript when the stream says events were missed', async () => {
    const { demo, store, id } = await setup();
    demo.getMessages = async () => [
      { id: 'u', role: 'user', content: 'free some disk' },
      { id: 'a', role: 'assistant', content: 'Freed 4 GB.' },
    ];
    demo.sendMessage = (_sid, _text, onEvent) => {
      onEvent({ type: 'run.started', runId: 'r1' });
      onEvent({ type: 'history.reload' });
      onEvent({ type: 'done' });
      return { done: Promise.resolve(), abort: () => {} };
    };
    store.send(id, 'free some disk');
    await until(() => store.get(id).items.some((i) => i.kind === 'assistant'));
    expect(store.get(id).items.at(-1)).toMatchObject({ kind: 'assistant', text: 'Freed 4 GB.' });
    expect(store.get(id).busy).toBe(false);
  });

  it('reads the transcript again when a read from before the turn is still in flight as the turn reloads', async () => {
    const { demo, store, id } = await setup();
    const answers: ((m: { id: string; role: 'user' | 'assistant'; content: string }[]) => void)[] = [];
    demo.getMessages = () => new Promise((r) => answers.push(r));
    const sent: string[] = [];
    let emit!: (e: Parameters<Parameters<typeof demo.sendMessage>[2]>[0]) => void;
    let end!: () => void;
    demo.sendMessage = (_sid, text, onEvent) => {
      sent.push(text);
      emit = onEvent;
      return { done: new Promise<void>((r) => (end = r)), abort: () => end() };
    };
    void store.load(id);
    store.send(id, 'go');
    emit({ type: 'run.started', runId: 'r1' });
    emit({ type: 'assistant.delta', delta: 'partial' });
    expect(store.queue(id, 'after')).toBe(true);
    emit({ type: 'history.reload' });
    emit({ type: 'done' });
    end();
    await new Promise((r) => setTimeout(r, 0));
    // The read from before the turn answers with the old transcript: it must not be the last word.
    answers[0]!([]);
    await until(() => answers.length === 2);
    expect(sent).toEqual(['go']);
    answers[1]!([
      { id: 'u', role: 'user', content: 'go' },
      { id: 'a', role: 'assistant', content: 'the whole reply' },
    ]);
    await until(() => sent.length === 2);
    expect(store.get(id).items.some((i) => i.kind === 'assistant' && i.text === 'the whole reply')).toBe(true);
    expect(sent).toEqual(['go', 'after']);
  });

  it('never reads again while a turn is streaming: the stream reloads when it ends', async () => {
    const { demo, store, id } = await setup();
    const answers: ((m: never[]) => void)[] = [];
    demo.getMessages = () => new Promise((r) => answers.push(r));
    demo.sendMessage = (_sid, _text, onEvent) => {
      onEvent({ type: 'run.started', runId: 'r1' });
      return { done: new Promise<void>(() => undefined), abort: () => undefined };
    };
    void store.load(id);
    store.send(id, 'go');
    answers[0]!([]);
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(answers.length).toBe(1);
  });

  it('keeps a chat shown in two panes in memory until both have closed it', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    demo.getMessages = async () => [];
    const store = new ChatStore(demo);
    await store.load('c');
    const left = store.showing('c');
    const right = store.showing('c');
    left();
    left();
    for (let i = 0; i < 25; i++) await store.load(`a${i}`);
    expect(store.cachedChats()).toContain('c');
    right();
    for (let i = 0; i < 25; i++) await store.load(`b${i}`);
    expect(store.cachedChats()).not.toContain('c');
  });

  it('wakes every live stream when the app returns to the foreground', async () => {
    const { demo, store, id } = await setup();
    let woken = 0;
    demo.sendMessage = () => ({ done: new Promise(() => {}), abort: () => {}, wake: () => (woken += 1) });
    store.send(id, 'x');
    store.wakeAll();
    expect(woken).toBe(1);
  });
});
