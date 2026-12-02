import { describe, expect, it } from 'vitest';

import type { PromptRequest } from '../events';
import { chatReducer, initialChatState, type ChatAction, type ChatState } from '../transcript';

const run = (actions: ChatAction[], from: ChatState = initialChatState) => actions.reduce(chatReducer, from);
const ask: PromptRequest = { runId: 'r1', requestId: 'srq-1', kind: 'clarify', questions: [{ qid: 'a', question: 'Which?', choices: [], multi: false }] };
const started: ChatAction[] = [{ type: 'local.send', text: 'hi' }, { type: 'run.started', runId: 'r1' }];

describe('prompts in the transcript', () => {
  it('shows a prompt once, however many times the server sends it', () => {
    const s = run([...started, { type: 'prompt.request', prompt: ask }, { type: 'prompt.request', prompt: ask }]);
    expect(s.items.filter((i) => i.kind === 'prompt')).toHaveLength(1);
  });

  it('shows an approval once when it is replayed after a reconnect', () => {
    const approval = { runId: 'r1', requestId: 'ap-1', command: 'ls', choices: ['once' as const, 'deny' as const] };
    const s = run([...started, { type: 'approval.request', approval }, { type: 'approval.request', approval }]);
    expect(s.items.filter((i) => i.kind === 'approval')).toHaveLength(1);
  });

  it('expires only the prompts the server withdrew', () => {
    const other: PromptRequest = { ...ask, requestId: 'srq-2' };
    const approval = { runId: 'r1', requestId: 'ap-1', command: 'ls', choices: ['once' as const, 'deny' as const] };
    const s = run([
      ...started,
      { type: 'prompt.request', prompt: ask },
      { type: 'prompt.request', prompt: other },
      { type: 'approval.request', approval },
      { type: 'prompt.cancelled', requestIds: ['srq-1', 'ap-1'] },
    ]);
    expect(s.items.slice(1).map((i) => ('status' in i ? i.status : null))).toEqual(['expired', 'pending', 'expired']);
    expect(s.busy).toBe(true);
  });

  it('follows an answer from sending to answered, and puts it back when the answer fails', () => {
    const base = run([...started, { type: 'prompt.request', prompt: ask }]);
    const itemId = base.items[1]!.id;
    const sending = chatReducer(base, { type: 'local.promptSending', itemId });
    expect(sending.items[1]).toMatchObject({ status: 'sending' });
    expect(chatReducer(sending, { type: 'local.promptResolved', itemId, outcome: 'answered' }).items[1]).toMatchObject({ status: 'answered' });
    const failed = chatReducer(sending, { type: 'local.promptFailed', itemId, message: 'no route' });
    expect(failed.items[1]).toMatchObject({ status: 'pending' });
    expect(failed.items[2]).toMatchObject({ kind: 'notice', tone: 'error', text: 'no route' });
  });

  it('expires an unanswered prompt when the run ends', () => {
    const s = run([...started, { type: 'prompt.request', prompt: ask }, { type: 'run.terminal', status: 'completed' }]);
    expect(s.items[1]).toMatchObject({ status: 'expired' });
    expect(s.busy).toBe(false);
  });
});

describe('reasoning and tool detail', () => {
  it('folds reasoning into one item that closes when the reply starts', () => {
    const s = run([
      ...started,
      { type: 'assistant.reasoning', delta: 'First ' },
      { type: 'assistant.reasoning', delta: 'then.' },
      { type: 'assistant.delta', delta: 'Answer' },
    ]);
    expect(s.items.slice(1)).toMatchObject([
      { kind: 'reasoning', text: 'First then.', streaming: false },
      { kind: 'assistant', text: 'Answer', streaming: true },
    ]);
  });

  it('pairs a result with its call by the server’s id, even when two calls of one tool overlap', () => {
    const s = run([
      ...started,
      { type: 'tool.started', tool: 'terminal', preview: 'sleep 5', toolId: 'a', input: 'sleep 5' },
      { type: 'tool.started', tool: 'terminal', preview: 'ls', toolId: 'b', input: 'ls' },
      { type: 'tool.completed', tool: 'terminal', preview: 'slept', failed: false, toolId: 'a', output: 'done sleeping', seconds: 5 },
    ]);
    expect(s.items.slice(1)).toMatchObject([
      { toolId: 'a', status: 'done', output: 'done sleeping', seconds: 5, input: 'sleep 5' },
      { toolId: 'b', status: 'running' },
    ]);
  });

  it('ignores a replayed start for a call already shown', () => {
    const s = run([
      ...started,
      { type: 'tool.started', tool: 'terminal', toolId: 'a' },
      { type: 'tool.started', tool: 'terminal', toolId: 'a' },
    ]);
    expect(s.items.filter((i) => i.kind === 'tool')).toHaveLength(1);
  });

  it('keeps the server’s title across a transcript reload', () => {
    const s = run([...started, { type: 'session.title', title: 'Disk check' }, { type: 'local.history', items: [] }]);
    expect(s.title).toBe('Disk check');
  });

  it('shows the names of files sent with a message', () => {
    const s = run([{ type: 'local.send', text: 'look', attachments: ['a.jpg'] }]);
    expect(s.items[0]).toMatchObject({ kind: 'user', text: 'look', attachments: ['a.jpg'] });
  });
});
