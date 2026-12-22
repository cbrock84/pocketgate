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
  const session = (demo as unknown as { sessions: Array<{ summary: { id: string }; messages: HistoryMessage[]; turns: number; diskStep?: number }> }).sessions.find(
    (s) => s.summary.id === id,
  )!;
  session.messages = messages;
  session.turns = 9;
  session.diskStep = 3; // past the scripted disk story, so replies are one plain line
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

  it('refuses Send as a new chat, before copying anything, on a chat that can’t fork, as the reply menu hides Branch', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    let forks = 0;
    const fork = demo.forkChat.bind(demo);
    demo.forkChat = (...args: Parameters<DemoGateway['forkChat']>) => {
      forks += 1;
      return fork(...args);
    };
    demo.canFork = () => false;
    await expect(store.editAsNewChat(id, userItem(store, id, 'two'), 'two, edited')).rejects.toThrow(/can’t copy this chat.*new chat/);
    expect(forks).toBe(0);
    // The first message has nothing before it to copy, so it still starts a plain new chat.
    const fresh = await store.editAsNewChat(id, userItem(store, id, 'one'), 'one, edited');
    expect(fresh.sessionId).not.toBe(id);
    expect(forks).toBe(0);
  });

  it('makes the new chat for an edited first message like the chat it came from, so it stays with that chat’s agent (D150)', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const calls: unknown[][] = [];
    const create = demo.createSession.bind(demo);
    demo.createSession = (...args: Parameters<DemoGateway['createSession']>) => {
      calls.push(args);
      return create(...args);
    };
    await store.editAsNewChat(id, userItem(store, id, 'one'), 'one, edited');
    expect(calls).toEqual([[undefined, id]]);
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

const replyItem = (store: ChatStore, id: string, text: string) => store.get(id).items.find((i) => i.kind === 'assistant' && i.text === text)!.id;

describe('ChatStore branch from here and regenerate as a new chat (D96)', () => {
  it('branches: the new chat holds everything up to and including the reply; the original is untouched', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const fork = await store.branchFrom(id, replyItem(store, id, 'r2'));
    expect((await demo.getMessages(fork.sessionId)).map((m) => m.content)).toEqual(['one', 'r1', 'two', 'r2']);
    expect(store.get(fork.sessionId).busy).toBe(false);
    expect((await demo.getMessages(id)).map((m) => m.content)).toEqual(['one', 'r1', 'two', 'r2', 'three', 'r3']);
  });

  it('regenerates the newest reply: everything before its message, then that message sent again', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const fork = await store.regenerateAsNewChat(id, replyItem(store, id, 'r3'));
    await until(() => !store.get(fork.sessionId).busy && store.get(fork.sessionId).items.some((i) => i.kind === 'assistant' && i.text.includes('demo mode')));
    const texts = store.get(fork.sessionId).items.filter((i) => i.kind === 'user').map((i) => (i.kind === 'user' ? i.text : ''));
    expect(texts).toEqual(['one', 'two', 'three']);
    expect(store.get(fork.sessionId).items.some((i) => i.kind === 'assistant' && i.text === 'r3')).toBe(false);
  });

  it('offers Regenerate on the newest reply only, and neither on a gateway that can’t fork or while a turn runs', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    expect(store.replyChoices(id, replyItem(store, id, 'r3'))).toEqual({ branch: true, regenerate: true });
    expect(store.replyChoices(id, replyItem(store, id, 'r1'))).toEqual({ branch: true, regenerate: false });
    await expect(store.regenerateAsNewChat(id, replyItem(store, id, 'r1'))).rejects.toThrow(/newest/);
    demo.canFork = () => false;
    expect(store.replyChoices(id, replyItem(store, id, 'r3'))).toEqual({ branch: false, regenerate: false });
  });

  it('offers neither on a scheduled job’s run: a copy keeps its policy and refuses messages too (D145)', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    store.noteJobResults([{ id, title: 'Backup · Dec 16 02:00', preview: null, lastActive: 1, messageCount: 6, source: 'cron' }]);
    expect(store.replyChoices(id, replyItem(store, id, 'r3'))).toEqual({ branch: false, regenerate: false });
    expect(store.replyChoices(id, replyItem(store, id, 'r1'))).toEqual({ branch: false, regenerate: false });
  });

  it('offers neither while a send is busy on the chat', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    store.dispatch(id, { type: 'run.started', runId: 'r' });
    expect(store.get(id).busy).toBe(true);
    // Branch and Regenerate both stay hidden; the gateway itself could still fork.
    expect(store.replyChoices(id, replyItem(store, id, 'r3'))).toEqual({ branch: false, regenerate: false });
    expect(store.replyChoices(id, replyItem(store, id, 'r1'))).toEqual({ branch: false, regenerate: false });
  });

  it('regenerating sends exactly one message to the gateway, and only to the new chat', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const sent: string[] = [];
    const send = demo.sendMessage.bind(demo);
    demo.sendMessage = ((sessionId: string, ...rest: unknown[]) => {
      sent.push(sessionId);
      return (send as (...a: unknown[]) => ReturnType<DemoGateway['sendMessage']>)(sessionId, ...rest);
    }) as DemoGateway['sendMessage'];
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    const fork = await store.regenerateAsNewChat(id, replyItem(store, id, 'r3'));
    await until(() => !store.get(fork.sessionId).busy && store.get(fork.sessionId).items.some((i) => i.kind === 'assistant' && i.text.includes('demo mode')));
    await new Promise((r) => setTimeout(r, 10));
    expect(sent).toEqual([fork.sessionId]);
  });
});

describe('ChatStore hands the gateway the stored row to copy through (D124)', () => {
  /** Spy on forkChat's arguments and answer each locate with a fixed address. */
  function spied(demo: DemoGateway) {
    const calls: unknown[][] = [];
    const fork = demo.forkChat.bind(demo);
    demo.forkChat = (async (...args: Parameters<DemoGateway['forkChat']>) => {
      calls.push(args);
      return fork(...args);
    }) as DemoGateway['forkChat'];
    demo.locateReply = async () => ({ through: 4, before: 2, promptText: 'three', throughRowId: 104, beforeRowId: 102 });
    demo.locateTurn = async () => ({ count: 2, rowId: 103, beforeRowId: 102 });
    return calls;
  }

  it('branch passes the reply’s row, regenerate and edit the row before the message', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const calls = spied(demo);
    const store = new ChatStore(demo);
    const id = await chatWithTurns(demo);
    await store.load(id);
    await store.branchFrom(id, replyItem(store, id, 'r2'));
    await store.regenerateAsNewChat(id, replyItem(store, id, 'r3'));
    await store.editAsNewChat(id, userItem(store, id, 'two'), 'two, edited');
    expect(calls.map((c) => c.slice(1))).toEqual([
      [4, 104],
      [2, 102],
      [2, 102],
    ]);
  });
});
