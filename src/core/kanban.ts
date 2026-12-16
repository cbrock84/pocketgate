/**
 * Tasks: the Hermes Kanban board, read and changed from the app (1.4, D76).
 *
 * Wire facts from Hermes v1.0.0, read, not run live:
 * - Kanban is a bundled dashboard plugin. Its routes sit under
 *   /api/plugins/kanban/ behind the same sign-in as every other dashboard
 *   call (plugins/kanban/dashboard/plugin_api.py; auth runs before the plugin
 *   gate, web_server.py _plugin_api_runtime_gate). A plugin turned off answers
 *   404 "Plugin not found"; an older Hermes without it answers 404 or its web
 *   app's page. Either way the Tasks screens are hidden (D141, D143).
 * - GET /board answers `{columns: [{name, tasks: [...]}], assignees, ...}` in
 *   the order triage, todo, scheduled, ready, running, blocked, review, done
 *   (kanban_workflow.py DEFAULT_WORKFLOW). A task is the `tasks` row
 *   (kanban_db.py Task) plus counts. Every field this module does not show is
 *   kept in `raw`.
 * - `session_id` is the chat the task was made from (kanban_db.py Task,
 *   "originating HERMES_SESSION_ID"); NULL for tasks made in the dashboard or
 *   on the command line. That is how a chat finds its tasks.
 * - PATCH /tasks/{id} takes title, body, priority, status, and with status
 *   "done" a `summary` (and others this app never sends). A field left out is
 *   not touched, so `taskEdits` sends only what the person changed. A move the
 *   board's rules refuse answers 409 with Hermes's reason. Hermes refuses with
 *   400: "running" (only the dispatcher starts work), and "done" with no note
 *   from any column but Review unless the task already has a result
 *   (kanban_db.py complete_task, EmptyCompletionError "completion blocked: …
 *   has no result or summary evidence"). So a Done move always sends a note
 *   as `summary`.
 * - Nothing on the board is a safe place to park work. With
 *   `kanban.auto_decompose` on (Hermes's default, config_defaults.py) the
 *   gateway breaks Triage tasks into child tasks, names an agent and moves
 *   them on, every tick (kanban_watchers_dispatcher.py auto_decompose_tick,
 *   kanban_decompose.py). Each tick also promotes To do tasks whose parents
 *   are all done (a task with none qualifies) to Ready (kanban_db.py
 *   recompute_ready). GET /orchestration says whether auto_decompose is on.
 * - POST /tasks takes `{title, body, priority, ...}`; DELETE /tasks/{id}
 *   removes the task and its comments, links and history for good
 *   (kanban_db.py delete_task). A missing task answers 404 "task … not found".
 * - Who stops a working agent: a move to Triage, To do or Ready ends the run
 *   and stops the worker at once (plugin_api.py _set_status_direct); On hold
 *   and Done end the run at once and the dispatcher stops the worker on a
 *   later tick, after a two-minute grace (kanban_db_dispatch.py
 *   reap_terminal_workers); archiving stops it at once and deletes the task's
 *   scratch workspace (kanban_db.py archive_task). Deleting does not stop it:
 *   the row that names the worker is gone (delete_task). Archive, delete and
 *   Done each release the tasks waiting on this one (recompute_ready).
 */

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}
function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
}
/** Unix seconds (Hermes's own stamps) → ms. */
function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

// ── Columns ──────────────────────────────────────────────────────────────────

/** Hermes's columns, left to right (kanban_workflow.py DEFAULT_WORKFLOW). */
export const COLUMN_KEYS = ['triage', 'todo', 'scheduled', 'ready', 'running', 'blocked', 'review', 'done'] as const;

/**
 * What the app calls each column. "running" reads as Working and "blocked" as
 * On hold, so a task never borrows the words the Chats list uses (glossary).
 */
const COLUMN_LABELS: Readonly<Record<string, string>> = {
  triage: 'Triage',
  todo: 'To do',
  scheduled: 'Scheduled',
  ready: 'Ready',
  running: 'Working',
  blocked: 'On hold',
  review: 'Review',
  done: 'Done',
  archived: 'Archived',
};

/** A column's label; one this app does not know is shown as Hermes names it. */
export function columnLabel(key: string): string {
  return COLUMN_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Where a person may move a task from each column: Hermes's manual move table
 * (kanban_workflow.py) without the columns its own board will not take a drop
 * into (scheduled needs a wake time, review a reviewer, running the
 * dispatcher). Hermes still has the last word and says why when it refuses.
 */
const MOVES: Readonly<Record<string, readonly string[]>> = {
  triage: ['todo', 'ready'],
  todo: ['triage', 'ready'],
  scheduled: ['triage', 'todo', 'ready'],
  ready: ['triage', 'todo', 'blocked', 'done'],
  running: ['triage', 'todo', 'ready', 'blocked', 'done'],
  blocked: ['triage', 'todo', 'ready', 'done'],
  review: ['triage', 'todo', 'ready', 'done'],
  done: ['triage', 'todo', 'ready'],
  archived: ['triage', 'todo', 'ready'],
};

/** The columns a task in `status` can be moved to, in board order. */
export function moveTargets(status: string): string[] {
  return [...(MOVES[status] ?? [])];
}

// ── Records ──────────────────────────────────────────────────────────────────

export interface KanbanTask {
  id: string;
  title: string;
  body: string | null;
  status: string;
  priority: number;
  assignee: string | null;
  /** The chat this task was made from, or null. */
  chatId: string | null;
  createdAt: number | null;
  completedAt: number | null;
  /** The newest summary a worker handed back (a preview on the board, in full on the task). */
  summary: string | null;
  result: string | null;
  commentCount: number;
  /** Children done / total, when the task has children. */
  progress: { done: number; total: number } | null;
  /** Every field as Hermes sent it. */
  raw: Json;
}

export interface KanbanColumn {
  key: string;
  label: string;
  tasks: KanbanTask[];
}

export interface KanbanBoard {
  columns: KanbanColumn[];
  assignees: string[];
}

export interface TaskComment {
  id: string;
  author: string;
  body: string;
  at: number | null;
}

export interface LinkedTask {
  id: string;
  title: string;
  status: string;
  /** Whether it comes before (parent) or after (child) this task. */
  relation: 'parent' | 'child';
}

export interface KanbanTaskDetail {
  task: KanbanTask;
  comments: TaskComment[];
  linked: LinkedTask[];
}

export interface BoardChoice {
  slug: string;
  name: string;
  current: boolean;
}

export function parseTask(v: unknown): KanbanTask | null {
  const raw = obj(v);
  const id = str(raw.id);
  if (!id) return null;
  const progress = obj(raw.progress);
  const done = int(progress.done);
  const total = int(progress.total);
  return {
    id,
    title: str(raw.title) ?? 'Untitled task',
    body: typeof raw.body === 'string' ? raw.body : null,
    status: str(raw.status) ?? 'todo',
    priority: int(raw.priority) ?? 0,
    assignee: str(raw.assignee),
    chatId: str(raw.session_id),
    createdAt: timeOf(raw.created_at),
    completedAt: timeOf(raw.completed_at),
    summary: str(raw.latest_summary),
    result: str(raw.result),
    commentCount: int(raw.comment_count) ?? 0,
    progress: done !== null && total !== null && total > 0 ? { done, total } : null,
    raw,
  };
}

/** GET /board. Columns Hermes adds later are kept, after the known ones. */
export function parseBoard(body: unknown): KanbanBoard {
  const b = obj(body);
  const rows = Array.isArray(b.columns) ? b.columns : [];
  const columns: KanbanColumn[] = [];
  for (const r of rows) {
    const c = obj(r);
    const key = str(c.name);
    if (!key) continue;
    const tasks = (Array.isArray(c.tasks) ? c.tasks : []).map(parseTask).filter((t): t is KanbanTask => t !== null);
    columns.push({ key, label: columnLabel(key), tasks });
  }
  const assignees = (Array.isArray(b.assignees) ? b.assignees : []).filter((a): a is string => typeof a === 'string' && a !== '');
  return { columns, assignees };
}

/** GET /tasks/{id}: the task with its comments and linked tasks. Null when the answer has no task. */
export function parseTaskDetail(body: unknown): KanbanTaskDetail | null {
  const b = obj(body);
  const task = parseTask(b.task);
  if (!task) return null;
  const comments: TaskComment[] = (Array.isArray(b.comments) ? b.comments : []).flatMap((c) => {
    const o = obj(c);
    const text = typeof o.body === 'string' ? o.body : null;
    if (text === null) return [];
    return [{ id: String(o.id ?? ''), author: str(o.author) ?? 'someone', body: text, at: timeOf(o.created_at) }];
  });
  const links = obj(b.links);
  const parents = new Set((Array.isArray(links.parents) ? links.parents : []).filter((x): x is string => typeof x === 'string'));
  const linked: LinkedTask[] = (Array.isArray(b.link_tasks) ? b.link_tasks : []).flatMap((l) => {
    const o = obj(l);
    const id = str(o.id);
    if (!id) return [];
    return [{ id, title: str(o.title) ?? id, status: str(o.status) ?? 'todo', relation: parents.has(id) ? ('parent' as const) : ('child' as const) }];
  });
  return { task, comments, linked };
}

/** PATCH and POST answer `{task}`. */
export function parseReturnedTask(body: unknown): KanbanTask | null {
  return parseTask(obj(body).task);
}

/** GET /boards. */
export function parseBoards(body: unknown): BoardChoice[] {
  const b = obj(body);
  const current = str(b.current);
  return (Array.isArray(b.boards) ? b.boards : []).flatMap((r) => {
    const o = obj(r);
    const slug = str(o.slug);
    if (!slug || o.archived === true) return [];
    return [{ slug, name: str(o.name) ?? slug, current: o.is_current === true || slug === current }];
  });
}

/** What GET /orchestration says about the gateway's own moves. Null where it says nothing readable. */
export interface KanbanOrchestration {
  /** Whether the gateway breaks Triage tasks down and starts on them by itself. */
  autoDecompose: boolean | null;
}

/** GET /orchestration (plugin_api.py get_orchestration_settings). */
export function parseOrchestration(body: unknown): KanbanOrchestration {
  const b = obj(body);
  return { autoDecompose: typeof b.auto_decompose === 'boolean' ? b.auto_decompose : null };
}

/** Whether other tasks wait on this one: its linked children, or the board's count of them. */
export function taskHasChildren(detail: KanbanTaskDetail): boolean {
  if (detail.linked.some((l) => l.relation === 'child')) return true;
  return (int(obj(detail.task.raw.link_counts).children) ?? 0) > 0;
}

/** Every task on the board, in column order. */
export function allTasks(board: KanbanBoard): KanbanTask[] {
  return board.columns.flatMap((c) => c.tasks);
}

/** The tasks made from one chat, in column order. */
export function tasksForChat(board: KanbanBoard, chatId: string): KanbanTask[] {
  return allTasks(board).filter((t) => t.chatId === chatId);
}

/** The board with only one chat's tasks, every column kept so the picker stays the same. */
export function boardForChat(board: KanbanBoard, chatId: string): KanbanBoard {
  return { ...board, columns: board.columns.map((c) => ({ ...c, tasks: c.tasks.filter((t) => t.chatId === chatId) })) };
}

/** The line a chat shows for its tasks, or null when it has none. */
export function chatTasksLine(tasks: readonly KanbanTask[]): string | null {
  if (tasks.length === 0) return null;
  const open = tasks.filter((t) => t.status !== 'done').length;
  const noun = tasks.length === 1 ? 'task' : 'tasks';
  if (open === 0) return `${tasks.length} board ${noun}, all done`;
  return open === tasks.length ? `${tasks.length} board ${noun}` : `${tasks.length} board ${noun}, ${open} open`;
}

// ── Editing ──────────────────────────────────────────────────────────────────

/** What the edit screen changes. Priority is text while typed. */
export interface TaskDraft {
  title: string;
  body: string;
  priority: string;
}

export const BLANK_TASK: TaskDraft = { title: '', body: '', priority: '0' };

export function draftOfTask(task: KanbanTask): TaskDraft {
  return { title: task.title, body: task.body ?? '', priority: String(task.priority) };
}

/** The fields a PATCH from this app may carry. Anything else is refused before it is sent. */
export const TASK_PATCH_FIELDS: ReadonlySet<string> = new Set(['title', 'body', 'priority', 'status', 'summary', 'result']);

export interface TaskEdits {
  title?: string;
  body?: string;
  priority?: number;
  status?: string;
  /** The note a Done move hands Hermes as the task's summary. Only with status "done". */
  summary?: string;
  /** Only with status "done": the task's stored result sent back unchanged, because Hermes's complete_task writes `result` from the request and would otherwise clear it. */
  result?: string;
}

/** What stops a PATCH before it is sent, or null. */
export function taskPatchProblem(edits: TaskEdits): string | null {
  const stray = Object.keys(edits).filter((k) => !TASK_PATCH_FIELDS.has(k));
  if (stray.length > 0) return `Pocketgate won’t send ${stray.join(', ')} to the gateway.`;
  if (Object.keys(edits).length === 0) return 'Nothing changed.';
  if ((edits.summary !== undefined || edits.result !== undefined) && edits.status !== 'done') return 'A note is only sent with a move to Done.';
  return null;
}

/** The note a Done move starts with; the person can change it. */
export const DONE_NOTE = 'Marked done from Pocketgate';

/** What stops a Done move before it is sent, or null. */
export function doneNoteProblem(note: string): string | null {
  return note.trim() === '' ? 'Add a short note. The gateway won’t mark a task done without one.' : null;
}

/** The PATCH for a move to Done: the status with the person's note as Hermes's summary. */
export function doneEdits(note: string, storedResult?: string | null): TaskEdits {
  const edits: TaskEdits = { status: 'done', summary: note.trim() };
  // complete_task sets result = the request's result (kanban_db.py), so a Done
  // without it would erase what the agent left on the card.
  if (storedResult && storedResult.trim()) edits.result = storedResult;
  return edits;
}

function parsePriority(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  return /^-?\d{1,6}$/.test(t) ? Number(t) : null;
}

/**
 * The PATCH body: only the fields the person changed. An empty object means
 * nothing to send. Assignee, model, links and the rest are never sent, so a
 * worker's settings stay as they are.
 */
export function taskEdits(original: KanbanTask, draft: TaskDraft): TaskEdits {
  const out: TaskEdits = {};
  const title = draft.title.trim();
  if (title !== original.title) out.title = title;
  if (draft.body !== (original.body ?? '') && draft.body.trim() !== (original.body ?? '').trim()) out.body = draft.body;
  const priority = parsePriority(draft.priority);
  if (priority !== null && priority !== original.priority) out.priority = priority;
  return out;
}

/** What stops a save before it is sent, or null. */
export function taskDraftProblem(draft: TaskDraft): string | null {
  if (draft.title.trim() === '') return 'Add a title.';
  if (parsePriority(draft.priority) === null) return 'Priority is a whole number, such as 0, 1 or 5. Higher goes first.';
  return null;
}

/**
 * POST /tasks. A new task goes to Triage (`triage: true`), still the least
 * eager column: in Ready, a task with no agent starts at once if the gateway
 * has `kanban.default_assignee` set (kanban_db_default_assignee.py). Triage
 * only waits for the person when the gateway's `kanban.auto_decompose` is off;
 * the create confirm says which (taskConfirm).
 */
export function createTaskBody(draft: TaskDraft): Json {
  const body: Json = { title: draft.title.trim(), triage: true };
  if (draft.body.trim() !== '') body.body = draft.body;
  const priority = parsePriority(draft.priority) ?? 0;
  if (priority !== 0) body.priority = priority;
  return body;
}

function quoted(text: string, max = 40): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return `“${one.length > max ? `${one.slice(0, max - 1)}…` : one}”`;
}

/** One line per change, for the confirm before a save. */
export function describeTaskChanges(original: KanbanTask, draft: TaskDraft): string[] {
  const e = taskEdits(original, draft);
  const lines: string[] = [];
  if (e.title !== undefined) lines.push(`Title: ${quoted(original.title)} → ${quoted(e.title)}`);
  if (e.body !== undefined) lines.push(e.body.trim() === '' ? 'Description: cleared' : 'Description: changed');
  if (e.priority !== undefined) lines.push(`Priority: ${original.priority} → ${e.priority}`);
  return lines;
}

// ── Confirms ─────────────────────────────────────────────────────────────────

export type TaskAction = 'create' | 'save' | 'move' | 'archive' | 'delete';

export interface TaskConfirm {
  title: string;
  body: string;
  button: string;
  destructive: boolean;
}

const MAY_START = 'an agent may start on it: the one named on it, or the gateway’s default agent if it has one.';

/** What happens to a task in Triage, by whether the gateway breaks Triage tasks down by itself (null: not known). */
/** The note under the new-task form: the same Triage wording the confirm uses, so the two never disagree. */
export function newTaskHint(autoDecompose: boolean | null | undefined): string {
  return `A new task goes to Triage with no agent. ${triageWords(autoDecompose)}`;
}

function triageWords(autoDecompose: boolean | null | undefined): string {
  if (autoDecompose === false) return 'Nothing starts on it until you move it to Ready.';
  if (autoDecompose === true) return 'This gateway breaks Triage tasks into smaller ones and starts agents on them by itself, so work on it may start soon.';
  return 'If this gateway breaks Triage tasks down by itself, as Hermes does unless that is turned off, it may split this one and start an agent on it soon.';
}

/** What a change does to an agent working on the task now. */
function runningWords(action: TaskAction, to: string | undefined): string {
  if (action === 'delete') return ' An agent is working on it now, and deleting doesn’t stop that work. Archive it, or move it out of Working, to stop the agent first.';
  if (action === 'move' && (to === 'blocked' || to === 'done')) return ' An agent is working on it now: its run ends, and the gateway stops the agent within a few minutes.';
  return ' An agent is working on it now: that work stops.';
}

/**
 * The confirm before each change on the gateway: it names the gateway by its
 * saved name and says what will change, with only what Hermes v1.0.0 does
 * (see the notes at the top): when work may start, when a working agent
 * stops, and when tasks waiting on this one are released.
 */
export function taskConfirm(
  action: TaskAction,
  ctx: {
    gateway: string;
    title: string;
    changes?: readonly string[];
    to?: string;
    from?: string;
    /** GET /orchestration's auto_decompose; null or left out when not known. */
    autoDecompose?: boolean | null;
    /** Whether other tasks wait on this one. */
    hasChildren?: boolean;
  },
): TaskConfirm {
  const task = quoted(ctx.title);
  const list = (ctx.changes ?? []).map((c) => `• ${c}`).join('\n');
  const stops = ctx.from === 'running' ? runningWords(action, ctx.to) : '';
  const releases = ctx.hasChildren ? ' Tasks waiting on it may start.' : '';
  switch (action) {
    case 'create':
      return {
        title: `Add this task to ${ctx.gateway}?`,
        body: `${task}\n${list}\nIt goes to Triage. ${triageWords(ctx.autoDecompose)}`.replace(/\n\n/g, '\n'),
        button: 'Add task',
        destructive: false,
      };
    case 'save':
      return { title: `Save changes on ${ctx.gateway}?`, body: `${task}\n${list}\nEverything else about the task stays as it is.`, button: 'Save', destructive: false };
    case 'move': {
      const to = columnLabel(ctx.to ?? '');
      let what = '';
      if (ctx.to === 'done') what = ' It counts as finished, with your note as its summary, and tasks waiting on it may start.';
      else if (ctx.to === 'ready') what = ` ${MAY_START.charAt(0).toUpperCase()}${MAY_START.slice(1)}`;
      else if (ctx.to === 'todo') what = ` The gateway moves it on to Ready by itself once the tasks it waits on are done, straight away if it waits on none, and then ${MAY_START}`;
      else if (ctx.to === 'triage') what = ` ${triageWords(ctx.autoDecompose)}`;
      // Reopening a done task: _set_status_direct runs invalidate_descendants_for_parent_reopen (kanban_db.py).
      const reopens = ctx.from === 'done' && ctx.hasChildren && ctx.to !== 'done' ? ' Tasks that waited on it go back to To do, and agents working on them are stopped.' : '';
      return { title: `Move ${task} to ${to}?`, body: `${ctx.gateway} moves it to ${to}.${what}${stops}${reopens}`, button: `Move to ${to}`, destructive: false };
    }
    case 'archive':
      return {
        title: `Archive ${task}?`,
        body: `${ctx.gateway} hides it from the board and deletes its scratch workspace, if it has one. The task can be brought back from the gateway’s dashboard.${stops}${releases}`,
        button: 'Archive',
        destructive: false,
      };
    case 'delete':
      return { title: `Delete ${task}?`, body: `It is removed from ${ctx.gateway} with its comments and history. This can’t be undone.${stops}${releases}`, button: 'Delete', destructive: true };
  }
}

/** Hermes's "task … not found" (plugin_api.py _require_task, delete_task). */
export function taskNotFound(status: number | undefined, message: string): boolean {
  return status === 404 && /^task\b.*\bnot found/i.test(message.trim());
}

/** Kanban turned off on the gateway while the screen was open (web_server.py). */
export function kanbanTurnedOff(status: number | undefined, message: string): boolean {
  return status === 404 && /^plugin not found/i.test(message.trim());
}

/**
 * A 404 from GET /board that means the board itself can't be read: Kanban
 * turned off ("Plugin not found"), a Hermes without the route, or a proxy's
 * bare 404. Any other 404 names something on a route that exists, such as
 * "board 'x' is archived" (plugin_api.py _resolve_board).
 */
export function kanbanMissing(status: number | undefined, message: string): boolean {
  if (status !== 404) return false;
  const m = message.trim();
  return m === '' || /^plugin not found/i.test(m) || /^no such api endpoint\b/i.test(m) || /^not found\.?$/i.test(m) || /failed with HTTP 404\.$/.test(m);
}

/** The words for a board the gateway won't open (plugin_api.py _resolve_board), or Hermes's own. */
export function boardRefusal(message: string): string {
  if (/^board\b.*\bis archived/i.test(message.trim())) return 'This board is archived on the gateway. Show the current board, or pick another.';
  if (/^board\b.*\bdoes not exist/i.test(message.trim())) return 'This board is no longer on the gateway. Show the current board, or pick another.';
  return message;
}

export const TASK_GONE = 'This task is no longer on the gateway. Pull to refresh the board.';
export const KANBAN_OFF = 'Tasks are turned off on this gateway. Turning on its Kanban plugin brings them back.';

/** What the Tasks screens use. Each call that changes the gateway is confirmed by the person first. */
export interface KanbanSource {
  /**
   * Whether this gateway serves the Kanban board: false on an older Hermes or
   * with the plugin turned off (D141). Read once and kept for a while.
   */
  offered(): Promise<boolean>;
  /**
   * The gateway's own moves (GET /orchestration), read with `offered` and kept
   * as long. Null when it can't be read: confirms then assume the gateway may
   * act by itself, as Hermes does by default.
   */
  orchestration(): Promise<KanbanOrchestration | null>;
  /** Null when the gateway has no Kanban board. */
  boards(): Promise<BoardChoice[] | null>;
  /** Null when the gateway has no Kanban board. `board` is a slug; left out, the gateway's current board. */
  board(board?: string | null): Promise<KanbanBoard | null>;
  /** Null when the task is gone. */
  task(id: string, board?: string | null): Promise<KanbanTaskDetail | null>;
  create(draft: TaskDraft, board?: string | null): Promise<KanbanTask>;
  /** `edits` from taskEdits, `{status}` for a move, or doneEdits for a move to Done. */
  update(id: string, edits: TaskEdits, board?: string | null): Promise<KanbanTask>;
  /** Moves the task to the archive (PATCH status "archived"). */
  archive(id: string, board?: string | null): Promise<void>;
  remove(id: string, board?: string | null): Promise<void>;
}

/** `?board=` for a call on a board other than the gateway's current one. */
export function boardQuery(board: string | null | undefined, sep: '?' | '&' = '?'): string {
  return board ? `${sep}board=${encodeURIComponent(board)}` : '';
}
