import { describe, expect, it } from 'vitest';
import { toRows } from '../rows';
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
