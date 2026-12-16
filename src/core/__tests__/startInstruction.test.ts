/**
 * A starting instruction per gateway (1.4, D148): told to every new chat started from the app, kept with
 * each chat as it was, sent only by Hermes's own mechanism for the chat's gateway, never added to the message.
 */
import { describe, expect, it } from 'vitest';

import { ChatStore } from '../chatStore';
import type { ChatEvent } from '../events';
import type { Attachment, Gateway, SessionSummary, StreamHandle } from '../gateway';
import { gatewayDataKeys } from '../gatewayBook';
import { HermesClient, type FetchInitLike, type FetchLike, type FetchResponseLike } from '../hermesClient';
import {
  beginChat,
  carryStart,
  ChatStarts,
  cleanInstruction,
  emptyStarts,
  forgetChat,
  instructionFor,
  MAX_INSTRUCTION,
  MAX_START_CHATS,
  readSavedStarts,
  setInstruction,
  settleStart,
  skipStart,
  skippedLine,
  startLine,
  startOf,
  withInstruction,
  writeSavedStarts,
  type SavedStarts,
  type StartStore,
} from '../startInstruction';
import { client, collect, FakeServer } from './fakeDashboard';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the instruction as kept', () => {
  it('trims it and cuts it to the cap', () => {
    expect(cleanInstruction('  Be brief.\r\n ')).toBe('Be brief.');
    expect(Array.from(cleanInstruction('é'.repeat(MAX_INSTRUCTION + 50)))).toHaveLength(MAX_INSTRUCTION);
    expect(setInstruction(emptyStarts, 'x'.repeat(MAX_INSTRUCTION * 2)).instruction).toHaveLength(MAX_INSTRUCTION);
  });
});

describe('which chats are told', () => {
  const withIt = setInstruction(emptyStarts, 'Be brief.');

  it('gives a new chat the instruction as it is now, and nothing when there is none', () => {
    expect(startOf(beginChat(withIt, 'new'), 'new')).toEqual({ text: 'Be brief.', status: 'waiting' });
    expect(beginChat(emptyStarts, 'new')).toBe(emptyStarts);
  });

  it('never tells a chat that was not started with it, whatever the gateway’s instruction is now', () => {
    expect(instructionFor(withIt, 'older chat')).toBeUndefined();
  });

  it('keeps each chat’s copy when the instruction is edited or cleared later', () => {
    let s = beginChat(withIt, 'a');
    s = setInstruction(s, 'Answer in French.');
    s = beginChat(s, 'b');
    s = setInstruction(s, '');
    expect(instructionFor(s, 'a')).toBe('Be brief.');
    expect(instructionFor(s, 'b')).toBe('Answer in French.');
    // A chat is told once, at its start: beginning it again keeps its first copy.
    expect(startOf(beginChat(setInstruction(s, 'Other'), 'a'), 'a')?.text).toBe('Be brief.');
  });

  it('carries the source chat’s copy to a branch, never the current instruction', () => {
    let s = beginChat(withIt, 'a');
    s = setInstruction(s, 'Something newer.');
    expect(instructionFor(carryStart(s, 'a', 'branch'), 'branch')).toBe('Be brief.');
    expect(instructionFor(carryStart(s, 'never told', 'branch'), 'branch')).toBeUndefined();
  });

  it('settles once: sent stays sent, and a gateway that can’t take it is never sent it again', () => {
    const s = beginChat(withIt, 'a');
    const sent = settleStart(s, 'a', true);
    expect(startOf(sent, 'a')?.status).toBe('sent');
    expect(startOf(settleStart(sent, 'a', false), 'a')?.status).toBe('sent');
    const unsent = settleStart(s, 'a', false);
    expect(startOf(unsent, 'a')?.status).toBe('not-sent');
    expect(instructionFor(unsent, 'a')).toBeUndefined();
  });

  it('reads back what it wrote and drops what it cannot read', () => {
    const s = settleStart(beginChat(withIt, 'a'), 'a', true);
    expect(readSavedStarts(JSON.parse(writeSavedStarts(s)))).toEqual(s);
    expect(readSavedStarts({ instruction: 7, chats: [['x', { text: '', status: 'sent' }], ['y', { text: 't', status: 'odd' }], 'z'] })).toEqual(emptyStarts);
    expect(readSavedStarts(null)).toEqual(emptyStarts);
  });

  it('is kept under the gateway’s own key, which Forget gateway removes with the rest', () => {
    expect(Object.values(gatewayDataKeys('gw-1'))).toContain('pocketgate.start.gw-1');
  });
});

function startsChat(saved: SavedStarts, chatId: string): SavedStarts {
  return beginChat(saved, chatId);
}

function memoryStore(initial: SavedStarts = emptyStarts) {
  let current = initial;
  const saves: SavedStarts[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const store: StartStore = {
    load: () => gate.then(() => current),
    save: (s) => {
      current = s;
      saves.push(s);
    },
  };
  return { store, saves, release, current: () => current };
}

describe('ChatStarts', () => {
  it('applies a change made before the saved record arrives on top of it', async () => {
    const m = memoryStore(setInstruction(emptyStarts, 'Saved.'));
    const starts = new ChatStarts(() => undefined, m.store);
    starts.begin('early');
    m.release();
    await starts.ready;
    expect(starts.of('early')?.text).toBe('Saved.');
    expect(m.current().chats.map(([id]) => id)).toEqual(['early']);
  });

  it('writes nothing after it is disposed (Forget gateway)', async () => {
    const m = memoryStore();
    const starts = new ChatStarts(() => undefined, m.store);
    m.release();
    await starts.ready;
    starts.dispose();
    starts.setInstruction('Late.');
    expect(m.saves).toEqual([]);
  });
});

interface Sent {
  text: string;
  instruction?: string;
  emit(e: ChatEvent): void;
  end(): void;
}

function scripted() {
  const sends: (Sent & { files: readonly Attachment[]; options?: Record<string, unknown> })[] = [];
  let n = 0;
  const gateway = {
    kind: 'hermes',
    createSession: async (): Promise<SessionSummary> => ({ id: `new-${++n}`, title: null, preview: null, lastActive: 0, messageCount: 0 }),
    getMessages: async () => [],
    sendMessage(_id: string, text: string, on: (e: ChatEvent) => void, files: readonly Attachment[] = [], options?: { instruction?: string }): StreamHandle {
      let end!: () => void;
      const done = new Promise<void>((r) => (end = r));
      sends.push({ text, instruction: options?.instruction, emit: on, end, files, options: options as Record<string, unknown> | undefined });
      return { done, abort: () => end() };
    },
    locateTurn: async () => ({ count: 2, beforeRowId: 3, rowId: 3 }),
    locateReply: async () => ({ through: 2, before: 0, promptText: 'hello', throughRowId: 2, beforeRowId: null }),
    canReplace: async () => true,
    forkChat: async () => ({ sessionId: 'copy', title: 'Copy' }),
    stopRun: async () => undefined,
    resolveApproval: async () => undefined,
  } as unknown as Gateway;
  return { gateway, sends };
}

describe('the chat store', () => {
  it('tells a chat started from the app, with every message, and not a chat that was already there', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    chats.send('existing', 'hi');
    expect(s.sends.map((x) => x.instruction)).toEqual(['Be brief.', undefined]);
    expect(s.sends[0]!.text).toBe('hello');
    s.sends[0]!.emit({ type: 'instruction.carried', carried: true });
    expect(chats.starts.of(made.id)?.status).toBe('waiting');
    s.sends[0]!.emit({ type: 'prompt.accepted' });
    expect(chats.starts.of(made.id)?.status).toBe('sent');
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    chats.starts.setInstruction('Something else.');
    chats.send(made.id, 'and again');
    expect(s.sends[2]!.instruction).toBe('Be brief.');
  });

  it('gives an edit sent as a new chat the original chat’s copy, not the gateway’s current instruction', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    chats.starts.setInstruction('Newer.');
    const item = chats.get(made.id).items.find((i) => i.kind === 'user')!;
    const fork = await chats.editAsNewChat(made.id, item.id, 'hello again');
    expect(fork.sessionId).toBe('copy');
    expect(s.sends.at(-1)).toMatchObject({ text: 'hello again', instruction: 'Be brief.' });
  });

  it('never calls it sent when the gateway took the message without saying it carried the instruction', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    s.sends[0]!.emit({ type: 'prompt.accepted' });
    expect(chats.starts.of(made.id)?.status).toBe('waiting');
  });

  it('records a gateway that can’t take it, and sends it no more', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    s.sends[0]!.emit({ type: 'instruction.carried', carried: false });
    s.sends[0]!.emit({ type: 'prompt.accepted' });
    expect(chats.starts.of(made.id)?.status).toBe('not-sent');
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    chats.send(made.id, 'next');
    expect(s.sends[1]!.instruction).toBeUndefined();
  });
});

describe('the API server (D148)', () => {
  const jsonRes = (status: number, body: unknown): FetchResponseLike => ({ ok: status < 400, status, text: async () => JSON.stringify(body), body: null });
  const streamRes = (chunks: string[]): FetchResponseLike => {
    const enc = new TextEncoder();
    let i = 0;
    return {
      ok: true,
      status: 200,
      text: async () => '',
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true }), cancel: async () => {} }) },
    };
  };
  function fake(runs: boolean) {
    const calls: { url: string; init: FetchInitLike }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/v1/runs')) return runs ? jsonRes(202, { run_id: 'r1' }) : jsonRes(404, {});
      if (url.includes('/v1/runs/r1/events')) return streamRes([`id: 0\ndata: ${JSON.stringify({ event: 'run.completed', run_id: 'r1' })}\n\n`]);
      if (url.endsWith('/chat/stream')) return streamRes(['event: run.completed\ndata: {"run_id":"r1"}\n\nevent: done\ndata: {}\n\n']);
      return jsonRes(200, {});
    };
    return { calls, client: new HermesClient({ baseUrl: 'https://h:8642', apiKey: 'k', fetch, retryDelaysMs: [0], pollIntervalMs: 0 }) };
  }

  it('sends it as the run’s instructions, never in the message', async () => {
    const { calls, client: c } = fake(true);
    const events: ChatEvent[] = [];
    await c.sendMessage('s', 'hello', (e) => events.push(e), [], { instruction: 'Be brief.' }).done;
    expect(JSON.parse(calls[0]!.init.body ?? '')).toEqual({ input: 'hello', session_id: 's', instructions: 'Be brief.' });
    expect(events[0]).toEqual({ type: 'instruction.carried', carried: true });
  });

  it('sends it as system_message on the session stream, and sends nothing extra without one', async () => {
    const { calls, client: c } = fake(false);
    await c.sendMessage('s', 'hello', () => undefined, [], { instruction: 'Be brief.' }).done;
    expect(JSON.parse(calls[1]!.init.body ?? '')).toEqual({ message: 'hello', system_message: 'Be brief.' });
    const plain = fake(true);
    await plain.client.sendMessage('s', 'hello', () => undefined).done;
    expect(JSON.parse(plain.calls[0]!.init.body ?? '')).toEqual({ input: 'hello', session_id: 's' });
  });
});

describe('the dashboard (D148)', () => {
  it('sends a gateway session the instruction as api_text, keeping the stored text as typed', async () => {
    const server = new FakeServer();
    const submitted: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['prompt.submit'] = (p, sock) => {
      submitted.push(p);
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return { admission_id: 'a1', status: 'started' };
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'hello', on, [], { instruction: 'Be brief.' }).done;
    expect(submitted[0]).toMatchObject({ session_id: 'rt-1', text: 'hello', api_text: withInstruction('Be brief.', 'hello') });
    expect(events).toContainEqual({ type: 'instruction.carried', carried: true });
  });

  it('sends a legacy dashboard nothing extra, and says it was not carried', async () => {
    const server = new FakeServer();
    server.strictKeys['prompt.submit'] = new Set(['session_id', 'text', 'truncate_before_row_id', 'confirm_truncate']);
    const submitted: Record<string, unknown>[] = [];
    server.handlers['prompt.submit'] = (p, sock) => {
      submitted.push(p);
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return { status: 'streaming' };
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'hello', on, [], { instruction: 'Be brief.' }).done;
    expect(submitted).toEqual([{ session_id: 'rt-1', text: 'hello' }]);
    expect(events).toContainEqual({ type: 'instruction.carried', carried: false });
    expect(events.filter((e) => e.type === 'error')).toEqual([]);
  });
});

describe('how each chat’s copy is kept (QC on PR 57)', () => {
  const withIt = setInstruction(emptyStarts, 'Be brief.');

  it('keeps the newest 300 chats’ copies and lets the oldest go', () => {
    let s = withIt;
    for (let i = 0; i <= MAX_START_CHATS; i++) s = beginChat(s, `c${i}`);
    expect(s.chats).toHaveLength(MAX_START_CHATS);
    expect(startOf(s, 'c0')).toBeNull();
    expect(startOf(s, 'c1')?.text).toBe('Be brief.');
    expect(startOf(s, `c${MAX_START_CHATS}`)?.text).toBe('Be brief.');
    // A stored record past the cap reads back to the newest 300 too.
    const raw = JSON.parse(writeSavedStarts(s)) as { chats: unknown[] };
    raw.chats.unshift(['older', { t: 0, status: 'sent' }]);
    expect(readSavedStarts(raw).chats.map(([id]) => id)).toEqual(s.chats.map(([id]) => id));
  });

  it('stores each distinct text once, with chats naming theirs, and reads it back', () => {
    let s = beginChat(withIt, 'a');
    s = beginChat(s, 'b');
    s = setInstruction(s, 'Answer in French.');
    s = beginChat(s, 'c');
    s = skipStart(settleStart(s, 'c', true), 'c', 'attachment');
    const raw = JSON.parse(writeSavedStarts(s)) as { texts: string[]; chats: [string, { t: number }][] };
    expect(raw.texts).toEqual(['Be brief.', 'Answer in French.']);
    expect(raw.chats.map(([, c]) => c.t)).toEqual([0, 0, 1]);
    expect(readSavedStarts(raw)).toEqual(s);
    // The first build's record, each chat's text inline, still reads.
    expect(readSavedStarts({ v: 1, instruction: 'x', chats: [['a', { text: 'Be brief.', status: 'sent' }]] }).chats).toEqual([
      ['a', { text: 'Be brief.', status: 'sent' }],
    ]);
  });

  it('drops a deleted chat’s copy, and only that one', async () => {
    const m = memoryStore(beginChat(beginChat(withIt, 'a'), 'b'));
    const starts = new ChatStarts(() => undefined, m.store);
    m.release();
    await starts.ready;
    starts.drop('a');
    expect(m.current().chats.map(([id]) => id)).toEqual(['b']);
    expect(forgetChat(m.current(), 'gone')).toBe(m.current());
  });
});

describe('a message with an image or PDF (QC on PR 57)', () => {
  const image: Attachment = { kind: 'image', name: 'a.png', mime: 'image/png', base64: 'aGk=', bytes: 2 };
  const pdf: Attachment = { kind: 'pdf', name: 'a.pdf', mime: 'application/pdf', base64: 'aGk=', bytes: 2 };
  const textFile: Attachment = { kind: 'file', name: 'a.txt', mime: 'text/plain', base64: 'aGk=', bytes: 2 };

  function gatewaySession() {
    const server = new FakeServer();
    const submitted: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 3, prompts: [] });
    server.handlers['image.attach_bytes'] = () => ({ attached: true });
    server.handlers['pdf.attach'] = () => ({ attached: true, pages: 1 });
    server.handlers['file.attach'] = () => ({ ref_text: '@file:/up/a.txt' });
    server.handlers['prompt.submit'] = (p, sock) => {
      submitted.push(p);
      sock.event('message.complete', 'rt-1', submitted.length, { text: 'ok', status: 'complete' });
      return { admission_id: `a${submitted.length}`, status: 'started' };
    };
    return { server, submitted };
  }

  it('sends a gateway session no api_text with an image or a PDF, and says this message went without it', async () => {
    for (const file of [image, pdf]) {
      const { server, submitted } = gatewaySession();
      const { events, on } = collect();
      await client(server).sendMessage('s', 'look', on, [file], { instruction: 'Be brief.' }).done;
      expect(submitted[0]).toMatchObject({ text: 'look' });
      expect(submitted[0]).not.toHaveProperty('api_text');
      expect(events).toContainEqual({ type: 'instruction.carried', carried: false, withheld: 'attachment' });
    }
  });

  it('sends a gateway session no api_text with a "/" command, whose rewrite api_text would replace (QC round 2)', async () => {
    for (const typed of ['/skill review the diff', '  /queue later', '@file:/a.txt\n/skill go', '\x1c/plan x']) {
      const { server, submitted } = gatewaySession();
      const { events, on } = collect();
      await client(server).sendMessage('s', typed, on, [], { instruction: 'Be brief.' }).done;
      expect(submitted[0]).toMatchObject({ text: typed });
      expect(submitted[0]).not.toHaveProperty('api_text');
      expect(events).toContainEqual({ type: 'instruction.carried', carried: false, withheld: 'command' });
    }
    // A "/" inside the message is not a command.
    const { server, submitted } = gatewaySession();
    await client(server).sendMessage('s', 'use a/b', () => undefined, [], { instruction: 'Be brief.' }).done;
    expect(submitted[0]).toMatchObject({ api_text: withInstruction('Be brief.', 'use a/b') });
  });

  it('keeps why a message went without it, through storage', () => {
    let s = beginChat(setInstruction(emptyStarts, 'Be brief.'), 'c');
    s = skipStart(s, 'c', 'command');
    expect(startOf(readSavedStarts(JSON.parse(writeSavedStarts(s))), 'c')?.skipped).toBe('command');
    expect(skippedLine('command')).toBe('Not sent with your last message: it started with “/”.');
    // The first build wrote `true`, when an image or PDF was the only reason.
    const old = { v: 2, instruction: '', texts: ['x'], chats: [['c', { t: 0, status: 'sent', skipped: true }]] };
    expect(readSavedStarts(old).chats[0]![1].skipped).toBe('attachment');
  });

  it('keeps it with a text file, whose @file reference Hermes expands in api_text too', async () => {
    const { server, submitted } = gatewaySession();
    await client(server).sendMessage('s', 'read', () => undefined, [textFile], { instruction: 'Be brief.' }).done;
    expect(submitted[0]).toMatchObject({ text: 'read\n@file:/up/a.txt', api_text: withInstruction('Be brief.', 'read\n@file:/up/a.txt') });
  });

  it('sends a resend of the same message exactly the same payload, with or without an image (D147)', async () => {
    for (const files of [[image], [] as Attachment[]]) {
      const { server, submitted } = gatewaySession();
      const c = client(server);
      await c.sendMessage('s', 'again', () => undefined, files, { instruction: 'Be brief.', submissionId: 'p1' }).done;
      await c.sendMessage('s', 'again', () => undefined, files, { instruction: 'Be brief.', submissionId: 'p1' }).done;
      expect(submitted).toHaveLength(2);
      expect(submitted[1]).toEqual(submitted[0]);
      expect('api_text' in submitted[0]!).toBe(files.length === 0);
    }
  });

  it('holds a message until the saved instructions are read, so it never goes without its own (Codex on PR 57)', async () => {
    const s = scripted();
    const saved = startsChat(setInstruction(emptyStarts, 'Be brief.'), 'old');
    const m = memoryStore(saved);
    const chats = new ChatStore(s.gateway, undefined, undefined, undefined, m.store);
    expect(chats.send('old', 'hi')).toBe(true);
    expect(s.sends).toHaveLength(0);
    m.release();
    await chats.starts.ready;
    await flush();
    expect(s.sends).toHaveLength(1);
    expect(s.sends[0]!.options).toMatchObject({ instruction: 'Be brief.' });
  });

  it('notes the skip on the chat without settling it, and clears it when a message carries it', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'look');
    s.sends[0]!.emit({ type: 'instruction.carried', carried: false, withheld: 'attachment' });
    expect(chats.starts.of(made.id)?.skipped).toBeUndefined();
    s.sends[0]!.emit({ type: 'prompt.accepted' });
    expect(chats.starts.of(made.id)).toEqual({ text: 'Be brief.', status: 'waiting', skipped: 'attachment' });
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    // Withheld for one message is not a gateway that can't take it: the next message still carries it.
    chats.send(made.id, 'and now');
    expect(s.sends[1]!.instruction).toBe('Be brief.');
    s.sends[1]!.emit({ type: 'instruction.carried', carried: true });
    s.sends[1]!.emit({ type: 'prompt.accepted' });
    expect(chats.starts.of(made.id)).toEqual({ text: 'Be brief.', status: 'sent' });
  });

  it('says so on the note in plain words', () => {
    expect(skippedLine('attachment')).toBe('Not sent with your last message: it had an image or PDF attached.');
    expect(startLine('waiting')).toBe('Goes to your agent with your next message.');
  });
});

describe('chats made from another, and Replace from here (QC on PR 57)', () => {
  async function chatWithReply() {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    s.sends[0]!.emit({ type: 'assistant.delta', delta: 'Hi.' });
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    chats.starts.setInstruction('Newer.');
    const items = chats.get(made.id).items;
    return { s, chats, made, reply: items.find((i) => i.kind === 'assistant')!, user: items.find((i) => i.kind === 'user')! };
  }

  it('gives a branch the source chat’s copy', async () => {
    const { chats, made, reply } = await chatWithReply();
    const fork = await chats.branchFrom(made.id, reply.id);
    expect(chats.starts.of(fork.sessionId)?.text).toBe('Be brief.');
  });

  it('gives a regenerate the source chat’s copy and sends it with the asked-again message', async () => {
    const { s, chats, made, reply } = await chatWithReply();
    const fork = await chats.regenerateAsNewChat(made.id, reply.id);
    expect(chats.starts.of(fork.sessionId)?.text).toBe('Be brief.');
    expect(s.sends.at(-1)).toMatchObject({ text: 'hello', instruction: 'Be brief.' });
  });

  it('sends Replace from here with the chat’s copy, and records a gateway that can’t take it', async () => {
    const { s, chats, made, user } = await chatWithReply();
    const done = chats.replaceFrom(made.id, user.id, 'hello, edited');
    await flush();
    const last = s.sends.at(-1)!;
    expect(last).toMatchObject({ text: 'hello, edited', instruction: 'Be brief.' });
    expect(last.options).toMatchObject({ truncateBeforeRowId: 3 });
    last.emit({ type: 'instruction.carried', carried: false });
    last.emit({ type: 'prompt.accepted' });
    last.emit({ type: 'assistant.delta', delta: 'Hello.' });
    await done;
    expect(chats.starts.of(made.id)?.status).toBe('not-sent');
  });
});

describe('a resend after the chat’s copy is gone (QC on PR 57)', () => {
  it('sends exactly what the first send carried', async () => {
    const s = scripted();
    const chats = new ChatStore(s.gateway);
    chats.starts.setInstruction('Be brief.');
    const made = await chats.createChat();
    chats.send(made.id, 'hello');
    // The stream closes with nothing back from the gateway: no reply (D147).
    s.sends[0]!.emit({ type: 'done' });
    s.sends[0]!.end();
    await flush();
    // Enough newer chats that this one's copy is evicted.
    for (let i = 0; i < MAX_START_CHATS; i++) await chats.createChat();
    expect(chats.starts.of(made.id)).toBeNull();
    expect(chats.resendUnconfirmed(made.id)).toBe(true);
    const [first, again] = [s.sends[0]!, s.sends.at(-1)!];
    expect(again).not.toBe(first);
    expect({ text: again.text, instruction: again.instruction, options: again.options }).toEqual({
      text: first.text,
      instruction: first.instruction,
      options: first.options,
    });
    expect(again.instruction).toBe('Be brief.');
  });
});
