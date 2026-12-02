import { describe, expect, it } from 'vitest';
import { toRows, finalReplyIds } from '../rows';
import type { ChatItem } from '../transcript';

const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'hi' });
const text = (id: string): ChatItem => ({ kind: 'assistant', id, text: 'ok', streaming: false });
const tool = (id: string, status: 'running' | 'done' | 'failed', args?: string): ChatItem => ({
  kind: 'tool',
  id,
  tool: 'terminal',
  status,
  ...(args ? { args } : {}),
});

describe('toRows', () => {
  it('folds a turn’s tool calls into one chip at the first call’s position', () => {
    const rows = toRows([user('u1'), text('a1'), tool('t1', 'done', 'df -h /'), text('a2'), tool('t2', 'done', 'du -sh ~'), text('a3')]);
    expect(rows.map((r) => r.kind)).toEqual(['user', 'assistant', 'steps', 'assistant', 'assistant']);
    const chip = rows[2];
    if (chip?.kind !== 'steps') throw new Error('no chip');
    expect(chip.steps.map((s) => s.id)).toEqual(['t1', 't2']);
    expect(chip.label).toBe('2 steps · du -sh ~');
  });

  it('starts a new chip after each user message', () => {
    const rows = toRows([user('u1'), tool('t1', 'done', 'ls'), user('u2'), tool('t2', 'done', 'pwd')]);
    expect(rows.filter((r) => r.kind === 'steps')).toHaveLength(2);
  });

  it('labels with the latest call that has a command, else the tool name', () => {
    const [chip] = toRows([tool('t1', 'done', 'df -h /\nmore'), tool('t2', 'failed')]);
    expect(chip).toMatchObject({ kind: 'steps', label: '2 steps · df -h /', status: 'failed' });
    expect(toRows([tool('t1', 'done')])[0]).toMatchObject({ label: '1 step · terminal' });
  });

  it('shows running while any call runs', () => {
    expect(toRows([tool('t1', 'failed'), tool('t2', 'running')])[0]).toMatchObject({ status: 'running' });
  });
});

describe('finalReplyIds', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'q' });
  const reply = (id: string, streaming = false): ChatItem => ({ kind: 'assistant', id, text: 'a', streaming });
  const tool = (id: string): ChatItem => ({ kind: 'tool', id, tool: 'terminal', status: 'done' });

  it('marks only the last reply of each finished turn', () => {
    const rows = toRows([user('u1'), reply('a1'), tool('t1'), reply('a2'), user('u2'), reply('a3')]);
    expect([...finalReplyIds(rows, false)]).toEqual(['a2', 'a3']);
  });
  it('marks nothing in the turn that is still running, so actions do not appear and vanish', () => {
    const rows = toRows([user('u1'), reply('a1'), user('u2'), reply('a2'), tool('t1')]);
    expect([...finalReplyIds(rows, true)]).toEqual(['a1']);
  });
  it('never marks a reply that is still streaming', () => {
    const rows = toRows([user('u1'), reply('a1', true)]);
    expect(finalReplyIds(rows, false).size).toBe(0);
  });
});
