/**
 * Delivery check for a prompt with no reply (1.4, D147): Check, Resend or Edit, and
 * nothing resends by itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatStore } from '../chatStore';
import {
  arrivedIn,
  deliveryActions,
  deliveryState,
  NO_REPLY_MS,
  resendWarning,
  type SentPrompt,
} from '../deliveryCheck';
import type { ChatEvent } from '../events';
import type { Attachment, Gateway, HistoryMessage, StreamHandle } from '../gateway';
import { DemoGateway } from '../demoGateway';
import { client, collect, FakeServer, tick } from './fakeDashboard';

interface Turn {
  text: string;
  files: string[];
  submissionId?: string;
  emit(e: ChatEvent): void;
  end(): void;
}

function scripted(history: HistoryMessage[] = [], repeatSafe = false) {
  const turns: Turn[] = [];
  const reads = { messages: 0, live: 0 };
  let stored = history;
  const gateway = {
    kind: 'hermes',
    getMessages: async () => {
      reads.messages += 1;
      return stored;
    },
    liveSessions: async () => {
      reads.live += 1;
      return [];
    },
    attach: () => ({ done: Promise.resolve(), abort: () => undefined }),
    sendMessage(
      _id: string,
      text: string,
      on: (e: ChatEvent) => void,
      files: readonly Attachment[] = [],
      options?: { submissionId?: string },
    ): StreamHandle {
      let end!: () => void;
      const done = new Promise<void>((r) => (end = r));
      turns.push({ text, files: files.map((f) => f.name), submissionId: options?.submissionId, emit: on, end });
      return { done, abort: () => end() };
    },
    repeatSafe: () => repeatSafe,
    stopRun: async () => undefined,
    resolveApproval: async () => undefined,
  } as unknown as Gateway;
  return { gateway, turns, reads, store: (m: HistoryMessage[]) => (stored = m) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const file = (name: string): Attachment => ({ kind: 'text', name, mime: 'text/plain', base64: 'eA==', bytes: 1 }) as unknown as Attachment;

/** A send whose stream closed before the gateway showed it took the prompt. */
async function unanswered(history: HistoryMessage[] = [], repeatSafe = false) {
  const s = scripted(history, repeatSafe);
  const chats = new ChatStore(s.gateway);
  chats.send('c', 'deploy the site');
  const turn = s.turns[0]!;
  turn.emit({ type: 'run.started', runId: 'rt-1' });
  turn.emit({ type: 'error', message: 'Lost the connection to the dashboard.' });
  turn.emit({ type: 'done' });
  turn.end();
  await flush();
  return { ...s, chats };
}

const record = (over: Partial<SentPrompt> = {}): SentPrompt => ({
  itemId: 'i1',
  text: 'hi',
  files: [],
  submissionId: 'x',
  sentAt: 0,
  took: false,
  ended: false,
  ...over,
});

afterEach(() => {
  vi.useRealTimers();
});

describe('when a sent prompt counts as having no reply', () => {
  it('is no-reply once its send ended with no sign the gateway took it, and the chat is not running', () => {
    expect(deliveryState(record({ ended: true }), false, 1)).toBe('no-reply');
    expect(deliveryState(record({ ended: true, took: true }), false, 1)).toBe('none');
    expect(deliveryState(record({ ended: true }), true, 1)).toBe('none');
    expect(deliveryState(undefined, false, 1)).toBe('none');
  });

  it('is quiet after NO_REPLY_MS still sending, and offers only Check then', () => {
    expect(deliveryState(record(), true, NO_REPLY_MS - 1)).toBe('none');
    expect(deliveryState(record(), true, NO_REPLY_MS)).toBe('quiet');
    expect(deliveryActions('quiet', record())).toEqual({ check: true, resend: false, edit: false });
    expect(deliveryActions('no-reply', record({ ended: true }))).toEqual({ check: true, resend: true, edit: true });
    expect(deliveryActions('no-reply', record({ ended: true, check: 'checking' }))).toEqual({ check: false, resend: false, edit: false });
  });

  it('waits for the send to end when files are uploading', () => {
    expect(deliveryState(record({ files: [file('a.txt')] }), true, NO_REPLY_MS * 4)).toBe('none');
  });

  it('counts the gateway answering the submit, or any agent event, as taken; run.started is not', async () => {
    for (const event of [
      { type: 'prompt.accepted' },
      { type: 'assistant.delta', delta: 'x' },
      { type: 'tool.started', tool: 't' },
      { type: 'run.terminal', status: 'failed', error: 'no' },
    ] as ChatEvent[]) {
      const s = scripted();
      const chats = new ChatStore(s.gateway);
      chats.send('c', 'hi');
      s.turns[0]!.emit({ type: 'run.started', runId: 'r' });
      s.turns[0]!.emit(event);
      s.turns[0]!.emit({ type: 'done' });
      s.turns[0]!.end();
      await flush();
      expect(chats.delivery('c').state).toBe('none');
    }
    const { chats } = await unanswered();
    expect(chats.delivery('c').state).toBe('no-reply');
    expect(chats.delivery('c').text).toBe('deploy the site');
  });

  it('says so in the chat after the threshold while still sending', async () => {
    vi.useFakeTimers();
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    let emits = 0;
    chats.subscribe(() => (emits += 1));
    chats.send('c', 'hi');
    expect(chats.delivery('c').state).toBe('none');
    const before = emits;
    vi.advanceTimersByTime(NO_REPLY_MS);
    expect(emits).toBeGreaterThan(before);
    expect(chats.delivery('c').state).toBe('quiet');
  });
});

describe('whether the stored chat holds the prompt', () => {
  const msgs = (...m: [HistoryMessage['role'], string][]): HistoryMessage[] => m.map(([role, content], i) => ({ id: String(i), role, content }));

  it('finds the person’s message and whether the agent answered it', () => {
    expect(arrivedIn(msgs(['user', 'hi']), { text: 'hi', files: [] })).toEqual({ arrived: true, replied: false });
    expect(arrivedIn(msgs(['user', 'hi'], ['assistant', 'hello']), { text: 'hi', files: [] })).toEqual({ arrived: true, replied: true });
    expect(arrivedIn(msgs(['user', 'other']), { text: 'hi', files: [] })).toEqual({ arrived: false, replied: false });
    expect(arrivedIn(msgs(['assistant', 'hi']), { text: 'hi', files: [] }).arrived).toBe(false);
  });

  it('matches a message the dashboard added a file reference to, and never a prompt of files alone', () => {
    expect(arrivedIn(msgs(['user', 'read this\n@file:a.txt']), { text: 'read this', files: [file('a.txt')] }).arrived).toBe(true);
    expect(arrivedIn(msgs(['user', 'read this\n@file:a.txt']), { text: 'read this', files: [] }).arrived).toBe(false);
    expect(arrivedIn(msgs(['user', '']), { text: '', files: [file('a.txt')] }).arrived).toBe(false);
  });
});

describe('nothing resends by itself (D147)', () => {
  it('sends a no-reply prompt once, however long it waits and whatever the connection does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.send('c', 'hi');
    s.turns[0]!.emit({ type: 'connection', state: 'reconnecting' });
    s.turns[0]!.emit({ type: 'connection', state: 'live' });
    s.turns[0]!.emit({ type: 'done' });
    s.turns[0]!.end();
    await vi.advanceTimersByTimeAsync(NO_REPLY_MS * 20);
    chats.wakeAll();
    await chats.resync();
    await chats.refresh('c');
    await vi.advanceTimersByTimeAsync(NO_REPLY_MS * 20);
    expect(chats.delivery('c').state).toBe('no-reply');
    expect(s.turns).toHaveLength(1);
  });

  it('Check sends no prompt, whatever it finds', async () => {
    for (const history of [[], [{ id: '1', role: 'user', content: 'deploy the site' }]] as HistoryMessage[][]) {
      const { chats, turns, reads } = await unanswered(history);
      await chats.checkDelivery('c');
      expect(reads.messages).toBe(1);
      expect(turns).toHaveLength(1);
    }
  });

  it('Edit sends nothing', async () => {
    const { chats, turns } = await unanswered();
    expect(chats.takeBackUnconfirmed('c')).toBe('deploy the site');
    await flush();
    expect(turns).toHaveLength(1);
  });

  it('holds messages queued behind it in the message box instead of sending them', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.send('c', 'first');
    expect(chats.queue('c', 'second')).toBe(true);
    s.turns[0]!.emit({ type: 'done' });
    s.turns[0]!.end();
    await flush();
    expect(s.turns).toHaveLength(1);
    expect(chats.queued('c')).toEqual([]);
    expect(chats.draft('c')).toBe('second');
    expect(chats.delivery('c').state).toBe('no-reply');
  });
});

describe('Check', () => {
  it('keeps the notice and says so when the gateway doesn’t have the message', async () => {
    const { chats } = await unanswered([{ id: '1', role: 'user', content: 'something earlier' }]);
    expect(await chats.checkDelivery('c')).toBe('missing');
    expect(chats.delivery('c').state).toBe('no-reply');
    expect(chats.delivery('c').line).toMatch(/doesn’t have this message/);
  });

  it('clears the notice and shows the reply when the message arrived and was answered', async () => {
    const { chats } = await unanswered([
      { id: '1', role: 'user', content: 'deploy the site' },
      { id: '2', role: 'assistant', content: 'Deployed.' },
    ]);
    expect(await chats.checkDelivery('c')).toBe('replied');
    expect(chats.delivery('c').state).toBe('none');
    expect(chats.get('c').items.map((i) => (i.kind === 'assistant' || i.kind === 'user' ? i.text : i.kind))).toEqual([
      'deploy the site',
      'Deployed.',
    ]);
  });

  it('clears the notice and watches for a run when the message arrived with no reply yet', async () => {
    const { chats, reads } = await unanswered([{ id: '1', role: 'user', content: 'deploy the site' }]);
    expect(await chats.checkDelivery('c')).toBe('arrived');
    expect(chats.delivery('c').state).toBe('none');
    expect(reads.live).toBe(1);
  });

  it('keeps the notice when the read fails, with the reason', async () => {
    const { chats, gateway } = await unanswered();
    (gateway as unknown as { getMessages: () => Promise<never> }).getMessages = async () => {
      throw new Error('Gateway unreachable.');
    };
    expect(await chats.checkDelivery('c')).toBe('failed');
    expect(chats.delivery('c').state).toBe('no-reply');
    expect(chats.delivery('c').line).toMatch(/Gateway unreachable/);
  });
});

describe('Resend', () => {
  it('sends the same text, files and prompt id once, under the message’s one row', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.addFile('c', file('notes.txt'));
    chats.send('c', 'read this');
    s.turns[0]!.emit({ type: 'done' });
    s.turns[0]!.end();
    await flush();
    const rows = chats.get('c').items.filter((i) => i.kind === 'user').length;
    expect(chats.resendUnconfirmed('c')).toBe(true);
    expect(chats.resendUnconfirmed('c')).toBe(false);
    expect(s.turns).toHaveLength(2);
    expect(s.turns[1]).toMatchObject({ text: 'read this', files: ['notes.txt'] });
    expect(s.turns[1]!.submissionId).toBe(s.turns[0]!.submissionId);
    expect(s.turns[0]!.submissionId).toMatch(/\S{8,}/);
    expect(chats.get('c').items.filter((i) => i.kind === 'user')).toHaveLength(rows);
    expect(chats.get('c').busy).toBe(true);
    // It is followed like any send: taken this time, the notice goes.
    s.turns[1]!.emit({ type: 'prompt.accepted' });
    expect(chats.delivery('c').state).toBe('none');
  });

  it('is refused unless the send ended with no reply', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    expect(chats.resendUnconfirmed('c')).toBe(false);
    chats.send('c', 'hi');
    expect(chats.resendUnconfirmed('c')).toBe(false); // still sending
    s.turns[0]!.emit({ type: 'prompt.accepted' });
    s.turns[0]!.emit({ type: 'done' });
    s.turns[0]!.end();
    await flush();
    expect(chats.resendUnconfirmed('c')).toBe(false); // it arrived
    expect(s.turns).toHaveLength(1);
  });

  it('is refused while a Check is reading', async () => {
    const { chats, turns } = await unanswered();
    const checking = chats.checkDelivery('c');
    expect(chats.resendUnconfirmed('c')).toBe(false);
    expect(chats.takeBackUnconfirmed('c')).toBeUndefined();
    await checking;
    expect(turns).toHaveLength(1);
  });

  it('warns that it may arrive twice unless the gateway drops a copy it has', async () => {
    expect((await unanswered()).chats.delivery('c').repeatSafe).toBe(false);
    expect((await unanswered([], true)).chats.delivery('c').repeatSafe).toBe(true);
    expect(resendWarning(false)).toMatch(/twice/);
    expect(resendWarning(true)).toMatch(/once/);
  });
});

describe('Edit', () => {
  it('gives the text back, puts the files back with any picked since, and clears the notice', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.addFile('c', file('a.txt'));
    chats.send('c', 'read this');
    chats.addFile('c', file('b.txt'));
    s.turns[0]!.emit({ type: 'done' });
    s.turns[0]!.end();
    await flush();
    expect(chats.takeBackUnconfirmed('c')).toBe('read this');
    expect(chats.files('c').map((f) => f.name)).toEqual(['a.txt', 'b.txt']);
    expect(chats.delivery('c').state).toBe('none');
    expect(chats.takeBackUnconfirmed('c')).toBeUndefined();
  });
});

describe('per gateway and per chat (D122, D123, D114)', () => {
  it('keeps each chat’s notice to itself, and each gateway’s store to itself', async () => {
    const a = scripted();
    const b = scripted();
    const one = new ChatStore(a.gateway);
    const two = new ChatStore(b.gateway);
    one.send('left', 'x');
    one.send('right', 'y');
    two.send('left', 'z');
    a.turns[0]!.emit({ type: 'done' });
    a.turns[0]!.end();
    a.turns[1]!.emit({ type: 'prompt.accepted' });
    await flush();
    expect(one.delivery('left').state).toBe('no-reply');
    expect(one.delivery('right').state).toBe('none');
    expect(two.delivery('left').state).toBe('none');
    expect(one.resendUnconfirmed('left')).toBe(true);
    expect(b.turns).toHaveLength(1);
  });

  it('drops every notice when the store is replaced (gateway switch, sign out)', async () => {
    const { chats, turns } = await unanswered();
    chats.dispose();
    expect(chats.delivery('c').state).toBe('none');
    expect(chats.resendUnconfirmed('c')).toBe(false);
    expect(turns).toHaveLength(1);
  });
});

describe('the dashboard’s prompt id (Hermes 1.0 gateway sessions)', () => {
  const gatewayResume = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });

  it('sends submission_id to a gateway session and says the gateway took it once the submit is answered', async () => {
    const server = new FakeServer();
    const submitted: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = gatewayResume;
    server.handlers['prompt.submit'] = (p, sock) => {
      submitted.push(p);
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return { admission_id: 'a1', status: 'started' };
    };
    const c = client(server);
    const { events, on } = collect();
    await c.sendMessage('s', 'hi', on, [], { submissionId: 'pg-prompt-1' }).done;
    expect(submitted).toEqual([{ session_id: 'rt-1', text: 'hi', submission_id: 'pg-prompt-1' }]);
    expect(events.map((e) => e.type)).toContain('prompt.accepted');
    expect(c.repeatSafe('s')).toBe(true);
  });

  it('never sends it to a legacy dashboard, which refuses an unknown key', async () => {
    const server = new FakeServer();
    server.strictKeys['prompt.submit'] = new Set(['session_id', 'text', 'truncate_before_row_id', 'confirm_truncate']);
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return { status: 'streaming' };
    };
    const c = client(server);
    const { events, on } = collect();
    await c.sendMessage('s', 'hi', on, [], { submissionId: 'pg-prompt-1' }).done;
    expect(events.filter((e) => e.type === 'error')).toEqual([]);
    expect(events.map((e) => e.type)).toContain('prompt.accepted');
    expect(c.repeatSafe('s')).toBe(false);
  });

  it('ends a resend the gateway already settled, and reads the stored chat', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = gatewayResume;
    server.handlers['prompt.submit'] = () => ({ admission_id: 'a1', status: 'terminal', outcome: 'completed' });
    const { events, on } = collect();
    await client(server).sendMessage('s', 'hi', on, [], { submissionId: 'pg-prompt-1' }).done;
    expect(events.map((e) => e.type)).toEqual(['run.started', 'prompt.accepted', 'history.reload', 'done']);
  });

  it('reads a conflict on the same id as the first copy being there', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = gatewayResume;
    server.handlers['prompt.submit'] = () => {
      throw Object.assign(new Error('admission conflict'), { code: 4009, data: { reason: 'admission_conflict' } });
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'hi', on, [], { submissionId: 'pg-prompt-1' }).done;
    expect(events.map((e) => e.type)).toEqual(['run.started', 'prompt.accepted', 'history.reload', 'done']);
  });

  it('does not take a conflict as arrival without a prompt id', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = () => {
      throw Object.assign(new Error('admission conflict'), { code: 4009, data: { reason: 'admission_conflict' } });
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'hi', on).done;
    expect(events.map((e) => e.type)).not.toContain('prompt.accepted');
    await tick();
  });
});

describe('demo mode', () => {
  it('drops a resend whose prompt id it already has, as a gateway session does', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const chat = await demo.createSession();
    // A file keeps the demo off its scripted first turn, which waits on an approval.
    await demo.sendMessage(chat.id, 'hi', () => undefined, [file('a.txt')], { submissionId: 'pg-prompt-1' }).done;
    const after = (await demo.getMessages(chat.id)).length;
    const { events, on } = collect();
    await demo.sendMessage(chat.id, 'hi', on, [file('a.txt')], { submissionId: 'pg-prompt-1' }).done;
    expect((await demo.getMessages(chat.id)).length).toBe(after);
    expect(events.map((e) => e.type)).toEqual(['prompt.accepted', 'history.reload', 'done']);
    expect(demo.repeatSafe()).toBe(true);
  });
});
