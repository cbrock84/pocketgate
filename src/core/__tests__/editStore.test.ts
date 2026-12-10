import { describe, expect, it } from 'vitest';
import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import type { ChatEvent } from '../events';
import type { HistoryMessage } from '../gateway';

async function until(pred: () => boolean) {
  for (let i = 0; i < 2000 && !pred(); i++) await new Promise((r) => setTimeout(r, 0));
  if (!pred()) throw new Error('timed out');
}

/** A demo chat with three finished turns, written straight into the demo's store. */
async function chatWithTurns(demo: DemoGateway) {
  const id = (await demo.createSession('Three turns')).id;
  const messages: HistoryMessage[] = [
    { id: `${id}-0`, role: 'user', content: 'one' },
    { id: `${id}-1`, role: 'assistant', content: 'r1' },
    { id: `${id}-2`, role: 'user', content: 'two' },
    { id: `${id}-3`, role: 'assistant', content: 'r2' },
    { id: `${id}-4`, role: 'user', content: 'three' },
    { id: `${id}-5`, role: 'assistant', content: 'r3' },
  ];
  const session = (demo as unknown as { sessions: Array<{ summary: { id: string }; messages: HistoryMessage[]; turns: number }> }).sessions.find(
    (s) => s.summary.id === id,
  )!;
  session.messages = messages;
  session.turns = 9; // past the scripted turns, so replies are one plain line
  return id;
}

const userItem = (store: ChatStore, id: string, text: string) => store.get(id).items.find((i) => i.kind === 'user' && i.text === text)!.id;

describe('ChatStore edit and resend (D75)', () => {
  it('forks: the new chat keeps what came before and gets the edit; the original is untouched', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const fork = await store.editAsNewChat(id, userItem(store, id, 'two'), 'two, edited');
    await until(() => !store.get(fork.sessionId).busy && store.get(fork.sessionId).items.some((i) => i.kind === 'assistant' && i.text.includes('demo mode')));
    const texts = store.get(fork.sessionId).items.filter((i) => i.kind === 'user').map((i) => (i.kind === 'user' ? i.text : ''));
    expect(texts).toEqual(['one', 'two, edited']);
    expect((await demo.getMessages(id)).map((m) => m.content)).toEqual(['one', 'r1', 'two', 'r2', 'three', 'r3']);
  });

  it('replaces from a message on, in the same chat', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    await store.replaceFrom(id, userItem(store, id, 'two'), 'two, replaced');
    await until(() => !store.get(id).busy);
    const stored = (await demo.getMessages(id)).map((m) => m.content);
    expect(stored.slice(0, 3)).toEqual(['one', 'r1', 'two, replaced']);
    expect(stored).not.toContain('three');
  });

  it('rejects a refused Replace so the sheet keeps the edit, and reads the chat back', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const id = await chatWithTurns(demo);
    const refusing = Object.assign(Object.create(demo) as DemoGateway, {
      sendMessage: (_s: string, _t: string, onEvent: (e: ChatEvent) => void) => {
        onEvent({ type: 'error', message: 'truncation refused' });
        onEvent({ type: 'done' });
        return { done: Promise.resolve(), cancel: () => undefined };
      },
    });
    const store = new ChatStore(refusing);
    await store.load(id);
    await expect(store.replaceFrom(id, userItem(store, id, 'two'), 'x')).rejects.toThrow('truncation refused');
    await until(() => store.get(id).items.some((i) => i.kind === 'user' && i.text === 'three'));
  });

  it('refuses while a reply is running, and refuses an empty edit', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const item = userItem(store, id, 'two');
    await expect(store.editAsNewChat(id, item, '   ')).rejects.toThrow(/Type the edited message/);
    store.dispatch(id, { type: 'run.started', runId: 'r' });
    await expect(store.editAsNewChat(id, item, 'x')).rejects.toThrow(/Wait for the reply/);
  });
});
