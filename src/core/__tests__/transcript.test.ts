import { describe, expect, it } from 'vitest';
import type { ChatEvent } from '../events';
import { chatReducer, historyToItems, initialChatState, type ChatAction, type ChatState } from '../transcript';

const run = (actions: ChatAction[], from: ChatState = initialChatState) => actions.reduce(chatReducer, from);

describe('chatReducer', () => {
  it('shows a reconnecting run until the stream is live again or the run ends', () => {
    const base = run([{ type: 'local.send', text: 'hi' }, { type: 'run.started', runId: 'r1' }]);
    const dropped = chatReducer(base, { type: 'connection', state: 'reconnecting' });
    expect(dropped.reconnecting).toBe(true);
    expect(dropped.items).toBe(base.items);
    expect(chatReducer(dropped, { type: 'connection', state: 'live' }).reconnecting).toBe(false);
    expect(chatReducer(dropped, { type: 'done' }).reconnecting).toBe(false);
    expect(chatReducer(dropped, { type: 'error', message: 'x' }).reconnecting).toBe(false);
  });

  it('streams deltas into one assistant bubble and ends the run', () => {
    const s = run([
      { type: 'local.send', text: 'hi' },
      { type: 'run.started', runId: 'r1' },
      { type: 'assistant.delta', delta: 'Hel' },
      { type: 'assistant.delta', delta: 'lo' },
      { type: 'assistant.completed', content: 'Hello' },
      { type: 'run.terminal', status: 'completed' },
    ]);
    expect(s.busy).toBe(false);
    expect(s.runId).toBeUndefined();
    expect(s.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(s.items[1]).toMatchObject({ text: 'Hello', streaming: false });
  });

  it('starts a new bubble after a tool card and matches completion to the running tool', () => {
    const s = run([
      { type: 'run.started', runId: 'r1' },
      { type: 'assistant.delta', delta: 'Checking. ' },
      { type: 'tool.started', tool: 'terminal', preview: 'ls' },
      { type: 'tool.completed', tool: 'terminal', preview: 'a b', failed: false },
      { type: 'assistant.delta', delta: 'Done.' },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(['assistant', 'tool', 'assistant']);
    expect(s.items[0]).toMatchObject({ streaming: false });
    expect(s.items[1]).toMatchObject({ status: 'done', args: 'ls', result: 'a b' });
  });

  it('final answer replaces the streamed bubble instead of duplicating it', () => {
    const s = run([
      { type: 'run.started', runId: 'r1' },
      { type: 'assistant.delta', runId: 'r1', delta: 'partial' },
      { type: 'assistant.completed', runId: 'r1', content: 'partial and final' },
    ]);
    expect(s.items.filter((i) => i.kind === 'assistant')).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ text: 'partial and final' });
  });

  it('appends the final answer when the last item is a tool card', () => {
    const s = run([
      { type: 'run.started', runId: 'r1' },
      { type: 'assistant.delta', delta: 'First. ' },
      { type: 'tool.started', tool: 't' },
      { type: 'tool.completed', tool: 't', failed: false },
      { type: 'assistant.completed', content: 'Answer.' },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(['assistant', 'tool', 'assistant']);
    expect(s.items[2]).toMatchObject({ text: 'Answer.' });
  });

  it('expires a pending approval when the run ends without a decision', () => {
    const approval: ChatEvent = {
      type: 'approval.request',
      approval: { runId: 'r1', command: 'rm -rf x', choices: ['once', 'deny'] },
    };
    const s = run([{ type: 'run.started', runId: 'r1' }, approval, { type: 'run.terminal', status: 'cancelled' }]);
    expect(s.items[0]).toMatchObject({ kind: 'approval', status: 'expired' });
    expect(s.items[1]).toMatchObject({ kind: 'notice', text: 'Stopped.' });
  });

  it('records approve and deny, and reverts to pending when sending fails', () => {
    const base = run([
      { type: 'run.started', runId: 'r1' },
      { type: 'approval.request', approval: { runId: 'r1', choices: ['once', 'deny'] } },
    ]);
    const id = base.items[0]!.id;
    expect(run([{ type: 'local.approvalResolved', itemId: id, choice: 'once' }], base).items[0]).toMatchObject({ status: 'approved' });
    expect(run([{ type: 'local.approvalResolved', itemId: id, choice: 'deny' }], base).items[0]).toMatchObject({ status: 'denied' });
    const failed = run(
      [
        { type: 'local.approvalSending', itemId: id },
        { type: 'local.approvalFailed', itemId: id, message: 'nope' },
      ],
      base,
    );
    expect(failed.items[0]).toMatchObject({ status: 'pending' });
    expect(failed.items[1]).toMatchObject({ kind: 'notice', tone: 'error', text: 'nope' });
    expect(failed.busy).toBe(true);
  });

  it('shows the server error for a failed run, falling back to the exit reason', () => {
    const a = run([{ type: 'run.started', runId: 'r' }, { type: 'run.terminal', status: 'failed', error: 'provider 500' }]);
    expect(a.items.at(-1)).toMatchObject({ tone: 'error', text: 'provider 500' });
    const b = run([{ type: 'run.started', runId: 'r' }, { type: 'run.terminal', status: 'failed', reason: 'max_iterations_reached(60/60)' }]);
    expect(b.items.at(-1)).toMatchObject({ text: 'max_iterations_reached(60/60)' });
  });

  it('skips commentary that was already streamed as deltas', () => {
    const s = run([
      { type: 'assistant.commentary', text: 'thinking aloud', alreadyStreamed: true },
      { type: 'assistant.commentary', text: 'new note', alreadyStreamed: false },
    ]);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]).toMatchObject({ text: 'new note' });
  });
});

describe('historyToItems', () => {
  it('maps roles, drops empty assistant rows (tool-call stubs), and truncates long tool output', () => {
    const items = historyToItems([
      { id: '1', role: 'user', content: 'go' },
      { id: '2', role: 'assistant', content: '' },
      { id: '3', role: 'tool', content: 'x'.repeat(600), toolName: 'terminal' },
      { id: '4', role: 'system', content: 'hidden' },
      { id: '5', role: 'assistant', content: 'ok' },
    ]);
    expect(items.map((i) => i.kind)).toEqual(['user', 'tool', 'assistant']);
    const tool = items[1];
    expect(tool?.kind === 'tool' && tool.result?.length).toBe(501);
  });
});

describe('item ids across a history reload', () => {
  const approval = (requestId: string): ChatAction => ({
    type: 'approval.request',
    approval: { runId: 'r1', requestId, choices: ['once', 'deny'] },
  });

  it('never gives a later approval the id of an earlier one', () => {
    // A live chat: two notes, then an approval the person sets aside (ChatPane keeps its id in `dismissed`).
    const live = run([{ type: 'local.send', text: 'a' }, { type: 'local.note', text: 'b' }, approval('q1')]);
    const first = live.items.at(-1)!;
    expect(first.kind).toBe('approval');
    // The stored transcript has fewer rows than the app has handed out ids.
    const stored = historyToItems([
      { id: '1', role: 'user', content: 'a' },
      { id: '2', role: 'assistant', content: 'ok' },
    ]);
    const reloaded = chatReducer(live, { type: 'local.history', items: stored });
    const next = chatReducer(reloaded, approval('q2')).items.at(-1)!;
    expect(next.kind).toBe('approval');
    expect(next.id).not.toBe(first.id);
    // So a set of dismissed ids, which only ever holds ids already handed out, cannot hide it.
    const dismissed = new Set([first.id]);
    expect(dismissed.has(next.id)).toBe(false);
  });
});
