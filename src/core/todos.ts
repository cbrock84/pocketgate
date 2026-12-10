/**
 * The agent's task list (Hermes `todo` tool, `todo.updated` frames), pinned
 * above the message box while it works (1.2). The frame carries the whole
 * list each time, with a revision so a late frame never replaces a newer one.
 */

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  parent?: string;
}

export interface TodoState {
  revision: number;
  items: TodoItem[];
}

const STATUSES: readonly TodoStatus[] = ['pending', 'in_progress', 'completed', 'cancelled'];

export function parseTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TodoItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const v = r as Record<string, unknown>;
    if (typeof v.id !== 'string' || typeof v.content !== 'string' || v.content.trim() === '') continue;
    const item: TodoItem = {
      id: v.id,
      content: v.content.trim(),
      status: STATUSES.includes(v.status as TodoStatus) ? (v.status as TodoStatus) : 'pending',
    };
    if (typeof v.parent === 'string' && v.parent) item.parent = v.parent;
    out.push(item);
  }
  return out;
}

/** Done out of the items that still count (cancelled ones don't), and what is being worked on. */
export function todoSummary(items: readonly TodoItem[]): { done: number; total: number; current: string | null } {
  const counted = items.filter((i) => i.status !== 'cancelled');
  return {
    done: counted.filter((i) => i.status === 'completed').length,
    total: counted.length,
    current: counted.find((i) => i.status === 'in_progress')?.content ?? null,
  };
}

/** Pinned while the agent works, or while open items remain; a finished plan goes away when the run ends. */
export function visibleTodos(state: { busy: boolean; todos?: TodoState }): boolean {
  const items = state.todos?.items ?? [];
  if (items.length === 0) return false;
  if (state.busy) return true;
  return items.some((i) => i.status === 'pending' || i.status === 'in_progress');
}
