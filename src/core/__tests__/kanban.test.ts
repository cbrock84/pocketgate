import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import { DEMO_TASK_CHAT, demoKanban } from '../demoServer';
import type { FetchLike } from '../hermesClient';
import {
  allTasks,
  BLANK_TASK,
  boardForChat,
  chatTasksLine,
  columnLabel,
  createTaskBody,
  describeTaskChanges,
  draftOfTask,
  KANBAN_OFF,
  moveTargets,
  parseBoard,
  parseBoards,
  parseTaskDetail,
  TASK_GONE,
  taskConfirm,
  taskDraftProblem,
  taskEdits,
  tasksForChat,
  type KanbanTask,
} from '../kanban';

// A task as plugin_api.py _task_dict sends it (asdict(Task) plus the board's counts), trimmed.
const ROW = {
  id: 't_1a2b',
  title: 'Raise the healthcheck timeout',
  body: 'It gives up after 2 s.',
  assignee: 'default',
  status: 'running',
  priority: 2,
  created_by: 'agent',
  created_at: 1_765_000_000,
  started_at: 1_765_000_100,
  completed_at: null,
  workspace_kind: 'scratch',
  tenant: null,
  model_override: 'big-model',
  session_id: 'chat-42',
  latest_summary: null,
  link_counts: { parents: 0, children: 2 },
  comment_count: 3,
  progress: { done: 1, total: 2 },
  age: { created_age_seconds: 60 },
};

const BOARD = {
  columns: [
    { name: 'triage', tasks: [] },
    { name: 'todo', tasks: [{ ...ROW, id: 't_2', title: 'Other', status: 'todo', session_id: null, progress: null }] },
    { name: 'running', tasks: [ROW] },
    { name: 'blocked', tasks: [{ ...ROW, id: 't_3', status: 'blocked' }] },
    { name: 'someday', tasks: [] },
  ],
  tenants: [],
  assignees: ['default', 'research'],
  latest_event_id: 9,
  now: 1_765_000_500,
};

describe('the board', () => {
  it('reads Hermes’s columns in order, with the app’s labels and an unknown column kept', () => {
    const b = parseBoard(BOARD);
    expect(b.columns.map((c) => `${c.key}:${c.label}:${c.tasks.length}`)).toEqual(['triage:Triage:0', 'todo:To do:1', 'running:Working:1', 'blocked:On hold:1', 'someday:Someday:0']);
    expect(b.assignees).toEqual(['default', 'research']);
  });

  it('reads a task, keeping every field in raw', () => {
    const t = parseBoard(BOARD).columns[2]!.tasks[0]!;
    expect(t).toMatchObject({ id: 't_1a2b', status: 'running', priority: 2, assignee: 'default', chatId: 'chat-42', createdAt: 1_765_000_000_000, commentCount: 3, progress: { done: 1, total: 2 } });
    expect(t.raw.model_override).toBe('big-model');
  });

  it('finds the tasks made from one chat, and none for a chat with none', () => {
    const b = parseBoard(BOARD);
    expect(tasksForChat(b, 'chat-42').map((t) => t.id)).toEqual(['t_1a2b', 't_3']);
    expect(tasksForChat(b, 'chat-9')).toEqual([]);
    expect(allTasks(boardForChat(b, 'chat-42')).map((t) => t.id)).toEqual(['t_1a2b', 't_3']);
    expect(boardForChat(b, 'chat-42').columns).toHaveLength(5);
  });

  it('words a chat’s tasks line', () => {
    const t = (status: string) => ({ status }) as KanbanTask;
    expect(chatTasksLine([])).toBeNull();
    expect(chatTasksLine([t('ready')])).toBe('1 board task');
    expect(chatTasksLine([t('ready'), t('done')])).toBe('2 board tasks, 1 open');
    expect(chatTasksLine([t('done'), t('done')])).toBe('2 board tasks, all done');
  });

  it('reads a task with its comments and linked tasks', () => {
    const d = parseTaskDetail({
      task: ROW,
      comments: [{ id: 1, task_id: 't_1a2b', author: 'default', body: 'On it.', created_at: 1_765_000_200 }],
      events: [],
      attachments: [],
      links: { parents: ['t_p'], children: ['t_c'] },
      link_tasks: [
        { id: 't_p', title: 'Parent', status: 'done' },
        { id: 't_c', title: 'Child', status: 'todo' },
      ],
      runs: [],
    })!;
    expect(d.comments).toEqual([{ id: '1', author: 'default', body: 'On it.', at: 1_765_000_200_000 }]);
    expect(d.linked.map((l) => `${l.id}:${l.relation}`)).toEqual(['t_p:parent', 't_c:child']);
    expect(parseTaskDetail({ task: null })).toBeNull();
  });

  it('lists boards, leaving archived ones out and marking the current one', () => {
    expect(parseBoards({ boards: [{ slug: 'default', name: 'Default' }, { slug: 'ops', name: 'Ops', is_current: true }, { slug: 'old', archived: true }], current: 'ops' })).toEqual([
      { slug: 'default', name: 'Default', current: false },
      { slug: 'ops', name: 'Ops', current: true },
    ]);
  });
});

describe('moves', () => {
  it('offer only the columns Hermes’s board takes a drop into', () => {
    expect(moveTargets('ready')).toEqual(['triage', 'todo', 'blocked', 'done']);
    expect(moveTargets('running')).toEqual(['triage', 'todo', 'ready', 'blocked', 'done']);
    for (const s of ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done', 'archived']) {
      expect(moveTargets(s)).not.toContain('running');
      expect(moveTargets(s)).not.toContain('scheduled');
      expect(moveTargets(s)).not.toContain('review');
      expect(moveTargets(s)).not.toContain(s);
    }
    expect(moveTargets('someday')).toEqual([]);
  });

  it('never label a column with the Chats list’s words', () => {
    expect(columnLabel('running')).toBe('Working');
    expect(columnLabel('blocked')).toBe('On hold');
  });
});

describe('editing a task', () => {
  const task = parseBoard(BOARD).columns[2]!.tasks[0]!;

  it('sends only what changed', () => {
    expect(taskEdits(task, draftOfTask(task))).toEqual({});
    expect(taskEdits(task, { ...draftOfTask(task), title: '  New title ' })).toEqual({ title: 'New title' });
    expect(taskEdits(task, { ...draftOfTask(task), priority: '5' })).toEqual({ priority: 5 });
    expect(taskEdits(task, { ...draftOfTask(task), body: '' })).toEqual({ body: '' });
  });

  it('does not count trailing spaces in the description as a change', () => {
    expect(taskEdits(task, { ...draftOfTask(task), body: `${task.body}  ` })).toEqual({});
  });

  it('stops a blank title or a priority that is not a whole number', () => {
    expect(taskDraftProblem({ ...BLANK_TASK, title: '  ' })).toMatch(/title/);
    expect(taskDraftProblem({ ...BLANK_TASK, title: 'x', priority: '1.5' })).toMatch(/whole number/);
    expect(taskDraftProblem({ ...BLANK_TASK, title: 'x', priority: '' })).toBeNull();
    expect(taskEdits(task, { ...draftOfTask(task), priority: 'high' })).toEqual({});
  });

  it('describes each change for the confirm', () => {
    expect(describeTaskChanges(task, { title: 'Short', body: '', priority: '0' })).toEqual([
      'Title: “Raise the healthcheck timeout” → “Short”',
      'Description: cleared',
      'Priority: 2 → 0',
    ]);
  });

  it('adds a task to Triage with only what was filled in, and no agent', () => {
    expect(createTaskBody({ title: ' Write docs ', body: '', priority: '0' })).toEqual({ title: 'Write docs', triage: true });
    expect(createTaskBody({ title: 'A', body: 'B', priority: '3' })).toEqual({ title: 'A', body: 'B', priority: 3, triage: true });
  });
});

describe('confirms', () => {
  it('name the gateway for every change', () => {
    for (const a of ['create', 'save', 'move', 'archive', 'delete'] as const) {
      const c = taskConfirm(a, { gateway: 'Home lab', title: 'T', to: 'done', changes: ['x'] });
      expect(`${c.title} ${c.body}`).toContain('Home lab');
    }
  });

  it('say a delete can’t be undone, and mark it destructive', () => {
    const c = taskConfirm('delete', { gateway: 'Home lab', title: 'T' });
    expect(c.body).toContain('can’t be undone');
    expect(c.destructive).toBe(true);
    expect(taskConfirm('archive', { gateway: 'Home lab', title: 'T' }).destructive).toBe(false);
  });

  it('say an agent’s work stops when a working task is moved', () => {
    expect(taskConfirm('move', { gateway: 'G', title: 'T', to: 'todo', from: 'running' }).body).toContain('that work stops');
    expect(taskConfirm('move', { gateway: 'G', title: 'T', to: 'todo', from: 'ready' }).body).not.toContain('work stops');
    expect(taskConfirm('move', { gateway: 'G', title: 'T', to: 'done', from: 'ready' }).button).toBe('Move to Done');
  });

  it('say an agent may start when a task is moved to Ready', () => {
    expect(taskConfirm('move', { gateway: 'G', title: 'T', to: 'ready', from: 'triage' }).body).toContain('may start on it');
    expect(taskConfirm('move', { gateway: 'G', title: 'T', to: 'todo', from: 'triage' }).body).not.toContain('may start on it');
  });
});

// ── The dashboard client ─────────────────────────────────────────────────────

interface Call {
  method: string;
  url: string;
  body: unknown;
  auth?: string;
}

function dashboard(routes: Record<string, { status: number; body: unknown }>, calls: Call[]) {
  const fetch: FetchLike = async (url, init) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body as string) : undefined, auth: init.headers.Authorization });
    const path = url.replace('https://dash.example.com', '').split('?')[0]!;
    const r = routes[`${method} ${path}`] ?? { status: 404, body: { detail: `No such API endpoint: ${path}` } };
    return { ok: r.status < 400, status: r.status, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)), body: null };
  };
  return new DashboardClient({ baseUrl: 'https://dash.example.com', token: 'tok', fetch, openSocket: () => { throw new Error('no socket'); } }).server.tasks!;
}

const K = '/api/plugins/kanban';

describe('dashboard task calls', () => {
  it('read the board from the plugin’s route with the dashboard’s own sign-in, on a named board when asked', async () => {
    const calls: Call[] = [];
    const tasks = dashboard({ [`GET ${K}/board`]: { status: 200, body: BOARD } }, calls);
    expect((await tasks.board())!.columns).toHaveLength(5);
    await tasks.board('ops team');
    expect(calls.map((c) => c.url)).toEqual([`https://dash.example.com${K}/board`, `https://dash.example.com${K}/board?board=ops%20team`]);
    expect(calls[0]!.auth).toBe('Bearer tok');
  });

  it('hide the board when the plugin is turned off, missing, or the gateway answers with its web page', async () => {
    const off = dashboard({ [`GET ${K}/board`]: { status: 404, body: { detail: 'Plugin not found' } }, [`GET ${K}/boards`]: { status: 404, body: { detail: 'Plugin not found' } } }, []);
    expect(await off.board()).toBeNull();
    expect(await off.offered()).toBe(false);
    const old = dashboard({ [`GET ${K}/board`]: { status: 200, body: '<!doctype html><html></html>' }, [`GET ${K}/boards`]: { status: 200, body: '<!doctype html>' } }, []);
    expect(await old.board()).toBeNull();
    expect(await old.offered()).toBe(false);
  });

  it('keep a refusal that is not a missing route as an error', async () => {
    const tasks = dashboard({ [`GET ${K}/board`]: { status: 500, body: { detail: 'database is locked' } } }, []);
    await expect(tasks.board()).rejects.toThrow('database is locked');
  });

  it('ask whether Kanban is offered once, then keep the answer', async () => {
    const calls: Call[] = [];
    const tasks = dashboard({ [`GET ${K}/boards`]: { status: 200, body: { boards: [], current: 'default' } } }, calls);
    expect(await tasks.offered()).toBe(true);
    expect(await tasks.offered()).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('patch only the changed fields, and refuse any other field before a request', async () => {
    const calls: Call[] = [];
    const tasks = dashboard({ [`PATCH ${K}/tasks/t_1a2b`]: { status: 200, body: { task: { ...ROW, title: 'New' } } } }, calls);
    expect((await tasks.update('t_1a2b', { title: 'New' })).title).toBe('New');
    expect(calls[0]).toMatchObject({ method: 'PATCH', url: `https://dash.example.com${K}/tasks/t_1a2b`, body: { title: 'New' } });
    await expect(tasks.update('t_1a2b', { title: 'x', assignee: 'me' } as never)).rejects.toThrow(/won’t send assignee/);
    await expect(tasks.update('t_1a2b', {})).rejects.toThrow(/Nothing changed/);
    expect(calls).toHaveLength(1);
  });

  it('move with status, archive with status "archived", add with POST and delete with DELETE', async () => {
    const calls: Call[] = [];
    const tasks = dashboard(
      {
        [`PATCH ${K}/tasks/t_1`]: { status: 200, body: { task: { ...ROW, id: 't_1', status: 'done' } } },
        [`POST ${K}/tasks`]: { status: 200, body: { task: { ...ROW, id: 't_9', status: 'ready' } } },
        [`DELETE ${K}/tasks/t_1`]: { status: 200, body: { deleted: true, task_id: 't_1' } },
      },
      calls,
    );
    expect((await tasks.update('t_1', { status: 'done' }, 'ops')).status).toBe('done');
    await tasks.archive('t_1');
    expect((await tasks.create({ title: 'New', body: '', priority: '0' })).id).toBe('t_9');
    await tasks.remove('t_1');
    expect(calls.map((c) => `${c.method} ${c.url.replace('https://dash.example.com', '')} ${JSON.stringify(c.body ?? null)}`)).toEqual([
      `PATCH ${K}/tasks/t_1?board=ops {"status":"done"}`,
      `PATCH ${K}/tasks/t_1 {"status":"archived"}`,
      `POST ${K}/tasks {"title":"New","triage":true}`,
      `DELETE ${K}/tasks/t_1 null`,
    ]);
  });

  it('say a gone task or Kanban turned off in plain words, and keep Hermes’s reason for a refused move', async () => {
    const tasks = dashboard(
      {
        [`PATCH ${K}/tasks/gone`]: { status: 404, body: { detail: 'task gone not found' } },
        [`GET ${K}/tasks/gone`]: { status: 404, body: { detail: 'task gone not found' } },
        [`PATCH ${K}/tasks/off`]: { status: 404, body: { detail: 'Plugin not found' } },
        [`PATCH ${K}/tasks/kid`]: { status: 409, body: { detail: "Cannot move to 'ready': blocked by parent(s) not done — 'Build' (t_p, status=todo)" } },
      },
      [],
    );
    await expect(tasks.update('gone', { status: 'done' })).rejects.toThrow(TASK_GONE);
    expect(await tasks.task('gone')).toBeNull();
    await expect(tasks.update('off', { status: 'done' })).rejects.toThrow(KANBAN_OFF);
    await expect(tasks.update('kid', { status: 'ready' })).rejects.toThrow(/blocked by parent/);
  });
});

describe('demo tasks', () => {
  it('has tasks made from a demo chat, and changes them in memory', async () => {
    const k = demoKanban(() => 1_765_000_000);
    const board = (await k.board())!;
    const mine = tasksForChat(board, DEMO_TASK_CHAT);
    expect(mine.length).toBeGreaterThan(0);
    const t = mine.find((x) => x.status === 'ready')!;
    expect((await k.update(t.id, { status: 'done' })).status).toBe('done');
    expect((await k.update(t.id, { title: 'Renamed' })).title).toBe('Renamed');
    expect((await k.task(t.id))!.task.title).toBe('Renamed');
  });

  it('refuses what Hermes refuses: running, a move its board does not allow, a blank title', async () => {
    const k = demoKanban(() => 1_765_000_000);
    const ready = allTasks((await k.board())!).find((x) => x.status === 'ready')!;
    // Its own refusal, not the move table's: both would mention running.
    await expect(k.update(ready.id, { status: 'running' })).rejects.toThrow(/directly/);
    await expect(k.update(ready.id, { status: 'review' })).rejects.toThrow(/not valid/);
    await expect(k.update(ready.id, { title: ' ' })).rejects.toThrow(/empty/);
  });

  it('archives off the board, deletes for good, and adds to Triage', async () => {
    const k = demoKanban(() => 1_765_000_000);
    const [a, b] = allTasks((await k.board())!);
    await k.archive(a!.id);
    await k.remove(b!.id);
    const added = await k.create({ title: 'From the demo', body: '', priority: '0' });
    const ids = allTasks((await k.board())!).map((t) => t.id);
    expect(ids).not.toContain(a!.id);
    expect(ids).not.toContain(b!.id);
    expect(added.status).toBe('triage');
    expect(await k.task(b!.id)).toBeNull();
    await expect(k.update(b!.id, { title: 'x' })).rejects.toThrow(TASK_GONE);
  });
});
