/**
 * Canned Server tab data for demo mode (D43). Built as the raw Hermes response
 * shapes and run through the same parsers, so the demo exercises the real path.
 * Every figure is invented and the screen labels it as a demo.
 */

import {
  createBody,
  parseCancel,
  parseDeliveryTargets,
  parseJob,
  parseJobList,
  parseJobRuns,
  UPDATABLE_FIELDS,
  type CronJobDetail,
  type CronJobsSource,
  type JobRef,
} from './cronJobs';
import { parseConnectors, parseLimits, parseLogs, parseModels, parseProviders, parseSkills, type GatewayInfoSource } from './gatewayInfo';
import { HermesError } from './hermesClient';
import {
  COLUMN_KEYS,
  createTaskBody,
  moveTargets,
  parseBoard,
  parseBoards,
  parseOrchestration,
  parseReturnedTask,
  parseTaskDetail,
  TASK_GONE,
  taskPatchProblem,
  type KanbanSource,
} from './kanban';
import { parseCronJobs, parseStatus, parseSystemStats, parseUsage, type ServerSource } from './serverStats';

const GiB = 1024 ** 3;

/**
 * The demo machine's disk, shared by the Gateway screen and the scripted chat,
 * so the two never disagree: the chat's `df` reads it and its cleanup frees space here.
 */
export interface DemoDisk {
  totalGiB: number;
  usedGiB: number;
}

/** The demo's starting disk: full enough that a cleanup makes sense, not so full that it alarms. */
export function newDemoDisk(): DemoDisk {
  return { totalGiB: 100, usedGiB: 82 };
}

/** Whole percent used, as `df` rounds it. */
export function diskPercent(disk: DemoDisk): number {
  return Math.round((disk.usedGiB / disk.totalGiB) * 100);
}

/** `now` returns Unix seconds, like DemoGateway's clock. */
export function demoServer(now: () => number, disk: DemoDisk = newDemoDisk()): ServerSource {
  let tick = 0;
  const jobs = demoJobs(now);
  return {
    async getSystemStats() {
      tick += 1;
      return parseSystemStats({
        hostname: 'demo-server',
        hermes_version: '0.21.1',
        cpu_count: 2,
        // A gentle wobble so the live sparkline moves in the demo.
        cpu_percent: 12 + 6 * Math.sin(tick / 2) + (tick % 3),
        load_avg: [0.31, 0.28, 0.25],
        memory: { total: 8 * GiB, used: 1.9 * GiB, available: 6.1 * GiB, percent: 23.8 },
        disk: { total: disk.totalGiB * GiB, used: disk.usedGiB * GiB, free: (disk.totalGiB - disk.usedGiB) * GiB, percent: diskPercent(disk) },
        uptime_seconds: 44 * 86400 + 14 * 3600,
      });
    },
    async getUsage(days: number) {
      const n = Math.max(1, Math.min(days, 90));
      const today = new Date(now() * 1000);
      const daily = Array.from({ length: n }, (_, i) => {
        const d = new Date(today);
        d.setDate(today.getDate() - (n - 1 - i));
        const k = 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45));
        const weekend = d.getDay() === 0 || d.getDay() === 6 ? 0.45 : 1;
        const total = Math.round(180_000 * k * weekend);
        return {
          day: d.toISOString().slice(0, 10),
          input_tokens: Math.round(total * 0.42),
          output_tokens: Math.round(total * 0.18),
          cache_read_tokens: Math.round(total * 0.4),
          reasoning_tokens: 0,
          estimated_cost: +(total * 0.0000024).toFixed(4),
          actual_cost: 0,
          sessions: Math.max(1, Math.round(9 * k * weekend)),
        };
      });
      const sum = (key: 'input_tokens' | 'output_tokens' | 'estimated_cost' | 'sessions') =>
        daily.reduce((a, r) => a + r[key], 0);
      return parseUsage({
        period_days: n,
        daily,
        totals: {
          total_input: sum('input_tokens'),
          total_output: sum('output_tokens'),
          total_estimated_cost: sum('estimated_cost'),
          total_sessions: sum('sessions'),
          total_api_calls: sum('sessions') * 6,
        },
        by_model: [
          { model: 'demo-large', input_tokens: sum('input_tokens') * 0.8, output_tokens: sum('output_tokens') * 0.8, estimated_cost: sum('estimated_cost') * 0.75, sessions: sum('sessions') },
          { model: 'demo-small (compression)', input_tokens: sum('input_tokens') * 0.2, output_tokens: sum('output_tokens') * 0.2, estimated_cost: sum('estimated_cost') * 0.25, sessions: 0 },
        ],
        tools: [
          { tool: 'terminal', count: 41 * n },
          { tool: 'web_search', count: 13 * n },
          { tool: 'file_edit', count: 10 * n },
        ],
      });
    },
    async getCronJobs() {
      return parseCronJobs(jobs.rows());
    },
    async getStatus() {
      return parseStatus({ version: '0.21.1', gateway_running: true, active_sessions: 0, overall: 'ok' });
    },
    jobs: jobs.source,
    info: demoInfo(now),
    tasks: demoKanban(now),
  };
}

/**
 * Demo Gateway section (1.4, D82): every screen has something to show for App
 * Review, built as Hermes's raw shapes and run through the real parsers. The
 * plan window sits at 84% so the context ring's dot and its line show too.
 */
export function demoInfo(now: () => number): GatewayInfoSource {
  const iso = (secs: number) => new Date(secs * 1000).toISOString();
  const options = () => ({
    model: 'demo-large',
    // The same provider slug the demo chat runs on (DemoGateway.listModels), so the ring's dot shows in a demo chat.
    provider: 'demo',
    providers: [
      {
        slug: 'demo', name: 'Demo models', is_current: true, authenticated: true, auth_type: 'oauth_device_code',
        models: ['demo-large', 'demo-small'], total_models: 2,
        usage: { windows: [
          { label: 'Weekly', used_percent: 84, resets_at: iso(now() + 2 * 86400 + 3 * 3600), scope: 'account' },
          { label: 'Today', used_percent: 37, resets_at: iso(now() + 9 * 3600), scope: 'account' },
        ] },
      },
      { slug: 'demo-two', name: 'Second demo provider', is_current: false, authenticated: true, auth_type: 'api_key', models: ['demo-reasoner'], total_models: 1 },
      { slug: 'demo-keys', name: 'Demo Keys', is_current: false, authenticated: true, auth_type: 'api_key', models: ['demo-fast', 'demo-code'], total_models: 2 },
      { slug: 'home-lab', name: 'Home lab (custom)', is_current: false, authenticated: true, is_user_defined: true, models: ['local-8b'], total_models: 1 },
    ],
  });
  const accounts = {
    providers: [
      { id: 'demo', name: 'Demo models', status: { logged_in: true, token_preview: '…demo' } },
      { id: 'demo-other', name: 'Demo Other', status: { logged_in: false } },
    ],
  };
  const skills = [
    { name: 'calendar', description: 'Reads and adds events in your calendar.', category: 'productivity', enabled: true, provenance: 'bundled' },
    { name: 'mail', description: 'Sorts and drafts mail.', category: 'productivity', enabled: true, provenance: 'hub' },
    { name: 'repo-digest', description: 'Summarizes what changed in your repositories.', category: 'software', enabled: true, provenance: 'agent' },
    { name: 'weather', description: 'Looks up the forecast.', category: 'web', enabled: false, provenance: 'bundled' },
  ];
  const connectors = {
    status: { servers: [
      { name: 'files', transport: 'stdio', tools: 6, connected: true, disabled: false, status: 'connected' },
      // Hermes reports 0 tools for a server that is not live (tools/mcp/manager.py, status entry).
      { name: 'github', transport: 'http', tools: 0, connected: false, disabled: false, status: 'failed', needs_auth: true },
      { name: 'notes', transport: 'stdio', tools: 0, connected: false, disabled: true, status: 'disabled' },
    ] },
    config: { servers: [
      { name: 'files', transport: 'stdio', enabled: true, description: 'Reads and writes files in your home folder.' },
      { name: 'github', transport: 'http', enabled: true },
      { name: 'notes', transport: 'stdio', enabled: false },
    ] },
  };
  const logLines = () => {
    const t0 = now();
    const at = (ago: number) => new Date((t0 - ago) * 1000).toISOString().replace('T', ' ').slice(0, 19);
    return [
      `${at(3600)} INFO gateway.run: Gateway started (demo)`,
      `${at(2400)} INFO cron.scheduler: Ran "Morning briefing" in 48 s`,
      `${at(1800)} WARNING tools.web: Search took 9.2 s, longer than usual`,
      `${at(1200)} INFO agent.loop: Chat finished: 6 steps`,
      `${at(600)} ERROR mcp.github: Sign-in was refused; reconnect it on the gateway`,
      `${at(60)} INFO agent.loop: Demo log line. Nothing here came from a real gateway.`,
    ];
  };
  return {
    providers: async () => parseProviders(options(), accounts),
    models: async () => parseModels(options()),
    limits: async () => parseLimits(options()),
    skills: async () => parseSkills(skills),
    connectors: async () => parseConnectors(connectors.status, connectors.config),
    logs: async ({ file, level }) => parseLogs({ file, lines: file === 'errors' ? logLines().filter((l) => l.includes(' ERROR ')) : logLines() }, file, level),
  };
}

type Json = Record<string, unknown>;

/** How long a demo Run now works before it finishes. */
export const DEMO_RUN_MS = 3000;

/**
 * Demo scheduled jobs, held in memory and changed in memory: every change the
 * screens make works offline and is gone when the app closes. Records carry
 * the settings Hermes stores (model, skills, toolsets, ...) so the Advanced
 * section has something to show, and an update refuses any field outside
 * Hermes's updatable set, as the gateway does.
 */
export function demoJobs(now: () => number, runMs = DEMO_RUN_MS): { rows(): Json[]; source: CronJobsSource } {
  const t0 = now();
  const iso = (secs: number) => new Date(secs * 1000).toISOString();
  const jobs: Json[] = [
    {
      id: 'demo-brief', name: 'Morning briefing', prompt: 'Summarize my calendar, unread mail and the weather for today in five bullet points.',
      schedule: { kind: 'cron', expr: '0 7 * * *', display: 'every day at 7am' }, schedule_display: 'every day at 7am',
      enabled: true, state: 'scheduled', last_status: 'ok', last_run_at: iso(t0 - 15 * 3600), next_run_at: iso(t0 + 9 * 3600),
      deliver: 'telegram', model: 'demo-large', skills: ['calendar', 'mail'], enabled_toolsets: ['web', 'calendar'],
      timezone: 'America/New_York', repeat: { times: null, completed: 41 }, profile: 'default',
    },
    {
      id: 'demo-inbox', name: 'Inbox triage', prompt: 'Sort new mail into reply today, this week and archive. Draft replies for the first group.',
      schedule: { kind: 'interval', minutes: 120, display: 'every 120m' }, schedule_display: 'every 120m',
      enabled: true, state: 'scheduled', last_status: 'ok', last_run_at: iso(t0 - 41 * 60), next_run_at: iso(t0 + 79 * 60),
      deliver: 'local', provider: 'demo', model: 'demo-small', workdir: '/home/demo/mail', reasoning_effort: 'low',
      repeat: { times: null, completed: 203 }, profile: 'default',
    },
    {
      id: 'demo-digest', name: 'Weekly repo digest', prompt: 'List what changed in my repositories this week, grouped by project.',
      schedule: { kind: 'cron', expr: '0 9 * * 1', display: 'every monday 9am' }, schedule_display: 'every monday 9am',
      enabled: false, state: 'paused', paused_at: iso(t0 - 3 * 86400), last_status: 'ok', last_run_at: iso(t0 - 9 * 86400),
      deliver: 'local', script: 'scripts/repo_digest.py', context_from: ['demo-brief'], enabled_toolsets: [], profile: 'default',
    },
    {
      id: 'demo-once', name: 'Renew passport reminder', prompt: 'Remind me to send the passport renewal form.',
      schedule: { kind: 'once', run_at: iso(t0 - 2 * 86400), display: 'once at the start of the week' }, schedule_display: 'once at the start of the week',
      // How Hermes keeps a job that ran its last time (cron/jobs.py _complete_job_record).
      enabled: false, state: 'completed', next_run_at: null, last_status: 'ok', last_run_at: iso(t0 - 2 * 86400),
      deliver: 'telegram', repeat: { times: 1, completed: 1 }, profile: 'default',
    },
  ];
  const runs: Record<string, Json[]> = {
    'demo-brief': [0, 1, 2, 3].map((d) => ({
      id: `demo-brief-run-${d}`, source: 'cron', title: `Morning briefing · day ${d}`, preview: 'Summarize my calendar…',
      started_at: t0 - 15 * 3600 - d * 86400, ended_at: t0 - 15 * 3600 - d * 86400 + 48 + d * 7, is_active: false,
    })),
    'demo-inbox': [
      { id: 'demo-inbox-run-0', source: 'cron', title: 'Inbox triage · now', started_at: t0 - 41 * 60, ended_at: t0 - 41 * 60 + 95, is_active: false },
      { id: 'cron_output:demo-inbox:1', source: 'cron_output', title: 'FAILED · The mail account refused the sign-in.', preview: 'The mail account refused the sign-in.', started_at: t0 - 161 * 60, ended_at: t0 - 161 * 60 },
    ],
    'demo-once': [
      { id: 'cron_output:demo-once:0', source: 'cron_output', title: 'Reminder sent', preview: 'Send the passport renewal form today.', started_at: t0 - 2 * 86400, ended_at: t0 - 2 * 86400 + 6 },
    ],
    'demo-digest': [
      { id: 'cron_output:demo-digest:0', source: 'cron_output', title: '3 repositories changed', preview: 'pocketgate: 14 commits. notes: 2 commits. site: 1 commit.', started_at: t0 - 9 * 86400, ended_at: t0 - 9 * 86400 },
    ],
  };
  let made = 0;

  const find = (ref: JobRef): Json => {
    const job = jobs.find((j) => j.id === ref.id);
    if (!job) throw new Error('This job is no longer on the gateway. Pull to refresh the list.');
    return job;
  };
  const parsed = (job: Json): CronJobDetail => parseJob({ ...job })!;
  const scheduleOf = (text: string): Json => {
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return { kind: 'once', run_at: text, display: `once at ${text.slice(0, 16).replace('T', ' ')}` };
    if (text.split(/\s+/).length >= 5) return { kind: 'cron', expr: text, display: text };
    return { kind: 'interval', display: text };
  };

  const source: CronJobsSource = {
    list: async () => parseJobList(jobs.map((j) => ({ ...j }))),
    get: async (ref) => {
      const job = jobs.find((j) => j.id === ref.id);
      return job ? parsed(job) : null;
    },
    runs: async (ref, limit = 20) => parseJobRuns({ runs: (runs[ref.id] ?? []).slice(0, limit) }),
    deliveryTargets: async () =>
      parseDeliveryTargets({
        targets: [
          { id: 'local', name: 'Local (save only)', home_target_set: true },
          { id: 'telegram', name: 'Telegram', home_target_set: true },
          { id: 'discord', name: 'Discord', home_target_set: false },
        ],
      }),
    offersChanges: async () => true,
    create: async (draft) => {
      made += 1;
      const body = createBody(draft);
      const text = String(body.schedule);
      const schedule = scheduleOf(text);
      const job: Json = {
        id: `demo-new-${made}`, name: body.name ?? draft.prompt.slice(0, 50), prompt: body.prompt, deliver: body.deliver,
        schedule, schedule_display: schedule.display, enabled: body.paused !== true, state: body.paused ? 'paused' : 'scheduled',
        last_status: null, last_run_at: null, next_run_at: body.paused ? null : iso(now() + 3600), repeat: { times: null, completed: 0 }, profile: 'default',
      };
      jobs.push(job);
      runs[String(job.id)] = [];
      return parsed(job);
    },
    update: async (ref, updates) => {
      const job = find(ref);
      const refused = Object.keys(updates).filter((k) => !UPDATABLE_FIELDS.has(k));
      if (refused.length > 0) throw new Error(`Cron job field(s) cannot be updated: ${refused.join(', ')}`);
      for (const [k, v] of Object.entries(updates)) {
        if (k === 'schedule') {
          const schedule = scheduleOf(String(v));
          job.schedule = schedule;
          job.schedule_display = schedule.display;
        } else job[k] = v;
      }
      return parsed(job);
    },
    pause: async (ref) => {
      const job = find(ref);
      // Hermes refuses to pause a finished job with 409 and keeps next_run_at on a pause (cron/jobs.py pause_job).
      if (job.state === 'completed') throw new HermesError(`Cannot pause '${String(job.name)}': it has finished and has no scheduled runs left.`, 409);
      Object.assign(job, { enabled: false, state: 'paused', paused_at: iso(now()) });
      return parsed(job);
    },
    resume: async (ref) => {
      const job = find(ref);
      Object.assign(job, { enabled: true, state: 'scheduled', paused_at: null, next_run_at: iso(now() + 3600) });
      return parsed(job);
    },
    trigger: async (ref) => {
      const job = find(ref);
      const at = now();
      // Hermes resumes a paused job it is asked to run now (cron/jobs.py claim_job_for_fire, force).
      Object.assign(job, { enabled: true, state: 'scheduled', paused_at: null });
      const run: Json = { id: `${ref.id}-run-now-${at}`, source: 'cron', title: `${String(job.name)} · demo run`, started_at: at, is_active: true };
      (runs[ref.id] ??= []).unshift(run);
      // Hermes answers once the run is over; the demo's run takes a few seconds, shown as working until then.
      await new Promise((done) => setTimeout(done, runMs));
      Object.assign(run, { source: 'cron_output', title: 'Demo run', preview: 'Demo run: finished. Nothing was sent anywhere.', ended_at: now(), is_active: false });
      Object.assign(job, { last_run_at: iso(at), last_status: 'ok' });
      return parsed(job);
    },
    cancel: async (ref) => {
      find(ref);
      return parseCancel({ success: true, cancelled: false, detail: 'No run of this job is in flight — nothing to cancel.' });
    },
    remove: async (ref) => {
      find(ref);
      jobs.splice(jobs.findIndex((j) => j.id === ref.id), 1);
      delete runs[ref.id];
    },
  };
  return { rows: () => jobs.map((j) => ({ ...j })), source };
}

/** The demo chat a task was made from: "Fix the healthcheck timeout" (DemoGateway's third seeded chat). */
export const DEMO_TASK_CHAT = 'demo-3';

/**
 * Demo Kanban board (1.4, D76), held in memory and changed in memory: nothing
 * leaves the phone. Built as Hermes's raw shapes (plugin_api.py) and run
 * through the real parsers. Two tasks were made from a demo chat, so that
 * chat shows its tasks. It acts as Hermes v1.0.0 does where a confirm depends
 * on it (D144): auto_decompose is reported on, a Done move with no note from
 * outside Review is refused, and a To do task whose parents are all done is
 * moved on to Ready at the next board read (recompute_ready on the next tick).
 * Triage tasks are not broken down: there is no agent here to do it.
 */
export function demoKanban(now: () => number): KanbanSource {
  const t0 = Math.floor(now());
  let nextId = 1;
  const row = (title: string, status: string, extra: Json = {}): Json => ({
    id: `t_demo${nextId++}`,
    title,
    body: null,
    assignee: null,
    status,
    priority: 0,
    created_by: 'dashboard',
    created_at: t0 - 3600 * nextId,
    started_at: null,
    completed_at: null,
    session_id: null,
    latest_summary: null,
    result: null,
    comment_count: 0,
    ...extra,
  });
  const tasks: Json[] = [
    row('Sort out the old log files', 'triage', { body: 'Decide what to keep from /var/log/app before the disk fills.' }),
    row('Raise the healthcheck timeout to 10 s', 'running', {
      body: 'The healthcheck gives up after 2 s while the app warms up. Raise it and redeploy.',
      assignee: 'default',
      priority: 2,
      session_id: DEMO_TASK_CHAT,
      started_at: t0 - 600,
    }),
    row('Add a test for slow startup', 'ready', { body: 'A test that starts the app with a 5 s warm-up and checks the healthcheck waits.', priority: 1, session_id: DEMO_TASK_CHAT }),
    row('Write the setup guide', 'todo', { body: 'Install, first run, and where the config lives.' }),
    row('Rotate the backup key', 'blocked', { assignee: 'default', body: 'Needs the new key from the vault.' }),
    row('Nightly backup check', 'done', { assignee: 'default', completed_at: t0 - 7200, latest_summary: 'Backup of 2.1 GB finished; checksum matches.' }),
  ];
  const comments = new Map<string, Json[]>([[tasks[1]!.id as string, [{ id: 1, task_id: tasks[1]!.id, author: 'default', body: 'Found the 2 s limit in deploy/health.yaml.', created_at: t0 - 300 }]]]);
  tasks[1]!.comment_count = 1;
  // Parent → child links: the setup guide waits on the slow-startup test, so it stays in To do until that is done.
  const links: { parent: string; child: string }[] = [{ parent: tasks[2]!.id as string, child: tasks[3]!.id as string }];

  const find = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) throw new HermesError(TASK_GONE, 404);
    return t;
  };
  const answer = (t: Json) => parseReturnedTask({ task: { ...t } })!;
  const parentsOf = (id: string) => links.filter((l) => l.child === id).map((l) => l.parent);
  const childrenOf = (id: string) => links.filter((l) => l.parent === id).map((l) => l.child);
  const statusOf = (id: string) => tasks.find((x) => x.id === id)?.status;
  // kanban_db.py recompute_ready: a To do task whose parents are all done or archived (none qualifies) goes to Ready.
  const promote = () => {
    for (const t of tasks) {
      if (t.status === 'todo' && parentsOf(String(t.id)).every((p) => statusOf(p) === 'done' || statusOf(p) === 'archived')) t.status = 'ready';
    }
  };
  const withCounts = (t: Json): Json => ({ ...t, link_counts: { parents: parentsOf(String(t.id)).length, children: childrenOf(String(t.id)).length } });

  return {
    offered: async () => true,
    orchestration: async () => parseOrchestration({ auto_decompose: true, auto_promote_children: true }),
    boards: async () => parseBoards({ boards: [{ slug: 'default', name: 'Default' }], current: 'default' }),
    board: async () => {
      // The gateway's tick: a task moved to To do lands there, and is moved on at the next read.
      promote();
      return parseBoard({
        columns: COLUMN_KEYS.map((name) => ({ name, tasks: tasks.filter((t) => t.status === name).sort((a, b) => Number(b.priority) - Number(a.priority)).map(withCounts) })),
        assignees: ['default'],
      });
    },
    task: async (id) => {
      const t = tasks.find((x) => x.id === id);
      if (!t) return null;
      const parents = parentsOf(id);
      const children = childrenOf(id);
      const linkTasks = [...parents, ...children].flatMap((lid) => {
        const l = tasks.find((x) => x.id === lid);
        return l ? [{ id: l.id, title: l.title, status: l.status }] : [];
      });
      return parseTaskDetail({ task: { ...t }, comments: comments.get(id) ?? [], links: { parents, children }, link_tasks: linkTasks });
    },
    create: async (draft) => {
      const body = createTaskBody(draft);
      const t = row(String(body.title), body.triage === true ? 'triage' : 'ready', { body: body.body ?? null, priority: body.priority ?? 0, created_at: Math.floor(now()) });
      tasks.push(t);
      return answer(t);
    },
    update: async (id, edits) => {
      const problem = taskPatchProblem(edits);
      if (problem) throw new HermesError(problem);
      const t = find(id);
      if (edits.status !== undefined) {
        // Hermes refuses running (only its dispatcher starts work) and any move its board does not allow.
        if (edits.status === 'running') throw new HermesError("Cannot set status to 'running' directly; use the dispatcher/claim path", 400);
        if (!moveTargets(String(t.status)).includes(edits.status)) throw new HermesError(`status transition to '${edits.status}' not valid from current state`, 409);
        // kanban_db.py _gate_empty_completion: outside Review, Done needs a note or a stored result.
        if (edits.status === 'done' && t.status !== 'review' && !(edits.summary ?? '').trim() && !String(t.result ?? '').trim()) {
          throw new HermesError(`completion blocked: ${id} has no result or summary evidence`, 400);
        }
        t.status = edits.status;
        t.completed_at = edits.status === 'done' ? Math.floor(now()) : null;
        if (edits.status === 'done' && edits.summary) t.latest_summary = edits.summary;
        // complete_task writes result from the request, clearing it when none is sent.
        if (edits.status === 'done') t.result = edits.result ?? null;
        // Done releases waiting tasks at once (complete_task runs recompute_ready); a move to To do waits for the tick.
        if (edits.status === 'done') promote();
      }
      if (edits.title !== undefined) {
        if (edits.title.trim() === '') throw new HermesError('title cannot be empty', 400);
        t.title = edits.title.trim();
      }
      if (edits.body !== undefined) t.body = edits.body;
      if (edits.priority !== undefined) t.priority = edits.priority;
      return answer(t);
    },
    archive: async (id) => {
      find(id).status = 'archived';
      promote();
    },
    remove: async (id) => {
      find(id);
      tasks.splice(tasks.findIndex((x) => x.id === id), 1);
      comments.delete(id);
      for (let i = links.length - 1; i >= 0; i--) if (links[i]!.parent === id || links[i]!.child === id) links.splice(i, 1);
      promote();
    },
  };
}
