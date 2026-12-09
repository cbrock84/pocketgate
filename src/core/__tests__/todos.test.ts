import { describe, expect, it } from 'vitest';

import { toTurnEvent } from '../dashboardClient';
import { parseTodos, todoSummary, visibleTodos } from '../todos';
import { chatReducer, initialChatState } from '../transcript';

describe('parseTodos', () => {
  it('reads Hermes todo items and drops malformed ones', () => {
    expect(
      parseTodos([
        { id: '1', content: 'Read logs', status: 'completed' },
        { id: '2', content: 'Fix config', status: 'in_progress', parent: '1' },
        { id: 3, content: 'bad id', status: 'pending' },
        { id: '4', content: '', status: 'pending' },
        { id: '5', content: 'Odd status', status: 'weird' },
      ]),
    ).toEqual([
      { id: '1', content: 'Read logs', status: 'completed' },
      { id: '2', content: 'Fix config', status: 'in_progress', parent: '1' },
      { id: '5', content: 'Odd status', status: 'pending' },
    ]);
    expect(parseTodos('nope')).toEqual([]);
  });
});

describe('todoSummary', () => {
  it('counts done items and names the one in progress', () => {
    const s = todoSummary([
      { id: '1', content: 'A', status: 'completed' },
      { id: '2', content: 'B', status: 'in_progress' },
      { id: '3', content: 'C', status: 'pending' },
      { id: '4', content: 'D', status: 'cancelled' },
    ]);
    expect(s).toEqual({ done: 1, total: 3, current: 'B' });
  });
});

describe('dashboard todo.updated', () => {
  it('becomes a todo event with its revision', () => {
    expect(
      toTurnEvent({ type: 'todo.updated', sessionId: 'rt', seq: null, payload: { todos: [{ id: '1', content: 'A', status: 'pending' }], revision: 4 } }),
    ).toEqual({ type: 'todo.updated', todos: [{ id: '1', content: 'A', status: 'pending' }], revision: 4 });
  });
});

describe('reducer', () => {
  const ev = (revision: number, status = 'pending') => ({
    type: 'todo.updated' as const,
    todos: [{ id: '1', content: 'A', status: status as 'pending' }],
    revision,
  });

  it('keeps the newest plan and ignores an older revision arriving late', () => {
    let s = chatReducer(initialChatState, ev(2, 'in_progress'));
    s = chatReducer(s, ev(1, 'pending'));
    expect(s.todos).toEqual({ revision: 2, items: [{ id: '1', content: 'A', status: 'in_progress' }] });
  });
  it('takes an update with the same revision (a replay of the newest list)', () => {
    let s = chatReducer(initialChatState, ev(2, 'pending'));
    s = chatReducer(s, ev(2, 'completed'));
    expect(s.todos?.items[0]?.status).toBe('completed');
  });
  it('lets a resume snapshot replace the list even at a lower revision (rebuilt agent)', () => {
    let s = chatReducer(initialChatState, ev(5, 'in_progress'));
    s = chatReducer(s, { ...ev(1, 'completed'), snapshot: true });
    expect(s.todos).toEqual({ revision: 1, items: [{ id: '1', content: 'A', status: 'completed' }] });
    s = chatReducer(s, ev(2, 'pending'));
    expect(s.todos?.revision).toBe(2);
  });
  it('keeps the list across a history reload', () => {
    let s = chatReducer(initialChatState, ev(1, 'pending'));
    s = chatReducer(s, { type: 'local.history', items: [] });
    expect(s.todos?.revision).toBe(1);
  });
});

describe('visibleTodos', () => {
  const items = [
    { id: '1', content: 'A', status: 'completed' as const },
    { id: '2', content: 'B', status: 'pending' as const },
  ];
  it('shows the list while the agent works or while items remain open', () => {
    expect(visibleTodos({ busy: true, todos: { revision: 1, items } })).toBe(true);
    expect(visibleTodos({ busy: false, todos: { revision: 1, items } })).toBe(true);
  });
  it('hides a finished plan once the agent stops, and an empty one always', () => {
    const done = items.map((i) => ({ ...i, status: 'completed' as const }));
    expect(visibleTodos({ busy: false, todos: { revision: 1, items: done } })).toBe(false);
    expect(visibleTodos({ busy: true, todos: { revision: 1, items: [] } })).toBe(false);
    expect(visibleTodos({ busy: true, todos: { revision: 1, items: done } })).toBe(true);
    expect(visibleTodos({ busy: true })).toBe(false);
  });
});
