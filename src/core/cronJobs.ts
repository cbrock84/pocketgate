/**
 * Scheduled jobs: read one in full, review its runs, create, edit, run now,
 * pause, resume, stop a run and delete (1.4).
 *
 * Wire facts from Hermes v1.0.0 (hermes_cli/web_routers/cron.py, web_models.py,
 * web_server_cron.py, cron/jobs.py), read, not run live:
 * - A job is the stored record from cron/jobs.py plus the dashboard's
 *   annotations (`profile`, `hermes_home`, ...). Every field this module does
 *   not show is kept in `raw`, so nothing is lost by reading it.
 * - PUT /api/cron/jobs/{id} takes `{updates: {...}}` and refuses with 400 any
 *   key outside `_DASHBOARD_UPDATABLE_FIELDS`. `jobEdits` sends only the
 *   fields the person changed, so editing the prompt never resends (and can
 *   never clear) model, skills, toolsets, script and the rest.
 * - `enabled` is changed through POST .../pause and .../resume, not PUT:
 *   update_job leaves `paused_at` in place, and a record with that marker never
 *   fires (cron/jobs.py is_job_runnable), so PUT `enabled: true` would not resume.
 * - Runs (GET .../runs) are session rows (source "cron") and script-only
 *   output rows (source "cron_output"). A session row has no outcome field; an
 *   output or ledger row's title starts with the outcome ("FAILED · reason").
 */

import { healthOf, type JobHealth } from './serverStats';

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** ISO string or Unix seconds/ms → Unix ms. */
function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

// ── Fields ───────────────────────────────────────────────────────────────────

/** Hermes's `_DASHBOARD_UPDATABLE_FIELDS` (web_routers/cron.py): the only keys PUT accepts. */
export const UPDATABLE_FIELDS: ReadonlySet<string> = new Set([
  'name', 'prompt', 'schedule', 'deliver', 'failure_deliver', 'skills', 'skill', 'repeat',
  'enabled', 'model', 'provider', 'base_url', 'reasoning_effort', 'pinned', 'script',
  'monitor_script', 'monitor_url', 'interpreter', 'context_from', 'enabled_toolsets',
  'attach_to_session', 'workdir', 'no_agent', 'timezone', 'grace_minutes', 'catch_up', 'wrap_response',
]);

/** What this app edits. Everything else is shown read-only and kept as it is. */
export const EDITED_FIELDS = ['name', 'schedule', 'prompt', 'deliver'] as const;
type EditedField = (typeof EDITED_FIELDS)[number];

/** The settings the Advanced section lists, in this order, with their labels. */
const ADVANCED: ReadonlyArray<readonly [string, string]> = [
  ['model', 'Model'],
  ['provider', 'Provider'],
  ['base_url', 'Base URL'],
  ['reasoning_effort', 'Reasoning effort'],
  ['skills', 'Skills'],
  ['enabled_toolsets', 'Toolsets'],
  ['script', 'Script'],
  ['no_agent', 'Script only'],
  ['interpreter', 'Interpreter'],
  ['monitor_script', 'Monitor script'],
  ['monitor_url', 'Monitor URL'],
  ['context_from', 'Context from'],
  ['attach_to_session', 'Attach to chat'],
  ['workdir', 'Working folder'],
  ['timezone', 'Time zone'],
  ['grace_minutes', 'Grace minutes'],
  ['catch_up', 'Catch up missed runs'],
  ['wrap_response', 'Wrap response'],
  ['repeat', 'Repeat'],
  ['failure_deliver', 'Failures go to'],
];

// ── A job ────────────────────────────────────────────────────────────────────

export interface JobRef {
  id: string;
  /** The Hermes profile that holds the job, from the list's annotation; passed back as `?profile=`. */
  profile: string | null;
}

export interface CronJobDetail extends JobRef {
  name: string;
  prompt: string;
  /** The schedule as text Hermes parses back to the same schedule. */
  scheduleText: string;
  /** How Hermes words the schedule. */
  scheduleDisplay: string | null;
  deliver: string | null;
  enabled: boolean;
  /** Hermes's derived state: scheduled, paused, completed, error. */
  state: string | null;
  health: JobHealth;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastError: string | null;
  /** The record as the gateway sent it. */
  raw: Json;
  /**
   * True when it came from the list because the gateway has no route for one
   * job: an older Hermes, which offers none of the changes either (D141).
   */
  listedOnly?: true;
}

/**
 * The schedule as text that parse_schedule (cron/jobs.py) reads back to the
 * same schedule. A one-shot's display ("once in 30m") would not parse, so its
 * instant is used; a cron schedule keeps the words it was written in.
 */
export function scheduleTextOf(raw: Json): string {
  const s = raw.schedule;
  if (typeof s === 'string') return s;
  const o = obj(s);
  if (o.kind === 'once') return str(o.run_at) ?? str(raw.schedule_display) ?? '';
  if (o.kind === 'cron') return str(o.display) ?? str(o.expr) ?? str(raw.schedule_display) ?? '';
  return str(o.display) ?? str(raw.schedule_display) ?? (num(o.minutes) !== null ? `every ${o.minutes}m` : '');
}

export function parseJob(body: unknown): CronJobDetail | null {
  const raw = obj(body);
  const id = str(raw.id) ?? str(raw.job_id);
  if (!id) return null;
  return {
    id,
    profile: str(raw.profile) ?? str(raw.profile_name),
    name: str(raw.name) ?? id,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    scheduleText: scheduleTextOf(raw),
    scheduleDisplay: str(raw.schedule_display) ?? str(obj(raw.schedule).display) ?? (typeof raw.schedule === 'string' ? raw.schedule : null),
    deliver: str(raw.deliver),
    enabled: raw.enabled !== false && raw.state !== 'paused',
    state: str(raw.state),
    health: healthOf(raw),
    nextRunAt: timeOf(raw.next_run_at),
    lastRunAt: timeOf(raw.last_run_at),
    lastError: str(raw.last_error),
    raw,
  };
}

export function parseJobList(body: unknown): CronJobDetail[] {
  const rows = Array.isArray(body) ? body : Array.isArray(obj(body).jobs) ? (obj(body).jobs as unknown[]) : [];
  return rows.map(parseJob).filter((j): j is CronJobDetail => j !== null);
}

export interface JobControls {
  run: boolean;
  pause: boolean;
  resume: boolean;
  /** The editor's "Runs on its schedule" switch. */
  scheduleSwitch: boolean;
  /** Whether the editor offers a new schedule. */
  schedule: boolean;
}

/**
 * Whether Hermes holds the job as done for good: is_terminal_job and not
 * _is_recoverable_error_job (cron/jobs.py). State "completed" is terminal;
 * so is "error" on a one-shot. A recurring job in "error" (its next run could
 * not be computed) is not: Hermes lets it resume and heal.
 */
export function isTerminal(job: Pick<CronJobDetail, 'state' | 'raw'>): boolean {
  if (job.state === 'completed') return true;
  if (job.state !== 'error') return false;
  const kind = obj(job.raw.schedule).kind;
  return kind !== 'cron' && kind !== 'interval';
}

/**
 * Which state controls a job offers. A terminal job (Hermes state
 * "completed", or "error" on a one-shot) is not paused: resuming it is
 * refused (Hermes answers 500 from _reject_terminal_activation) and pausing
 * it with 409, so it offers neither, nor Run now, nor the on/off switch.
 * Its health still says Finished or Failed.
 *
 * Nor a new schedule: update_job computes a next run for it, and
 * _reject_terminal_activation refuses any update that gives a terminal job
 * one (400 "Cannot activate terminal cron job …"). Its name, prompt and
 * delivery still save.
 */
export function jobControls(job: Pick<CronJobDetail, 'enabled' | 'state' | 'raw'>): JobControls {
  if (isTerminal(job)) return { run: false, pause: false, resume: false, scheduleSwitch: false, schedule: false };
  // From the activation flags, not health: a recurring job in "error" with
  // enabled false reads as Failed but is off, and Hermes lets it resume.
  const paused = !job.enabled;
  return { run: true, pause: !paused, resume: paused, scheduleSwitch: true, schedule: true };
}

/** Why a terminal job's editor shows its schedule without offering a new one. */
export const TERMINAL_SCHEDULE_LINE = 'This job has finished its runs, so Hermes won’t take a new schedule or pause or resume it. Add a new job to run it again.';

/**
 * Whether the job screen offers no changes: the gateway's Hermes is older
 * (D141), which shows as the one-job read falling back to the list, or the
 * runs route missing (`runsMissing`).
 */
export function jobReadOnly(job: Pick<CronJobDetail, 'listedOnly'>, runsMissing: boolean): boolean {
  return job.listedOnly === true || runsMissing;
}

function valueText(key: string, v: unknown): string {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    // [] is Hermes's zero-tool allowlist, not "no restriction".
    if (v.length === 0) return key === 'enabled_toolsets' ? 'None (no tools)' : 'None';
    return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ');
  }
  if (key === 'repeat') {
    const r = obj(v);
    const times = num(r.times);
    const done = num(r.completed) ?? 0;
    return `${times === null ? 'Forever' : times === 1 ? 'Once' : `${times} times`}${done > 0 ? ` (${done} done)` : ''}`;
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export interface Setting {
  key: string;
  label: string;
  value: string;
}

/**
 * Every setting on the job that the main section does not show, with its
 * value. Settings the record leaves unset (absent or null) follow the
 * gateway's defaults and are left out. `skill` is the first of `skills`.
 */
export function advancedSettings(job: CronJobDetail): Setting[] {
  const raw = job.raw;
  const out: Setting[] = [];
  for (const [key, label] of ADVANCED) {
    let v = raw[key];
    if (key === 'skills' && (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) && str(raw.skill)) v = [raw.skill];
    if (v === null || v === undefined || v === '') continue;
    if (key === 'skills' && Array.isArray(v) && v.length === 0) continue;
    if (key === 'context_from' && Array.isArray(v) && v.length === 0) continue;
    out.push({ key, label, value: valueText(key, v) });
  }
  return out;
}

// ── Editing ──────────────────────────────────────────────────────────────────

export interface JobDraft {
  name: string;
  schedule: string;
  prompt: string;
  deliver: string;
  enabled: boolean;
}

export const BLANK_DRAFT: JobDraft = { name: '', schedule: '', prompt: '', deliver: 'local', enabled: true };

export function draftOf(job: CronJobDetail): JobDraft {
  return { name: job.name, schedule: job.scheduleText, prompt: job.prompt, deliver: job.deliver ?? 'local', enabled: job.enabled };
}

function sameText(a: string, b: string): boolean {
  return a.trim() === b.trim();
}

/**
 * The PUT body's `updates`: only the user-editable fields the person changed,
 * trimmed. Never `enabled` (pause and resume carry that), never a field the
 * screen only shows, never scheduler bookkeeping. An empty object means
 * nothing to send.
 */
export function jobEdits(original: CronJobDetail, draft: JobDraft): Partial<Record<EditedField, string>> {
  const before = draftOf(original);
  const out: Partial<Record<EditedField, string>> = {};
  for (const key of EDITED_FIELDS) {
    if (!sameText(before[key], draft[key])) out[key] = key === 'prompt' ? draft.prompt : draft[key].trim();
  }
  return out;
}

/**
 * The job to compare the draft with after the PUT went through but a later
 * step (pause or resume) failed, so a retry sends only what is still unsaved.
 * The fields sent are taken as sent: Hermes may word a schedule its own way,
 * and that must not read as a change.
 */
export function savedBase(returned: CronJobDetail, sent: Partial<Record<EditedField, string>>): CronJobDetail {
  return {
    ...returned,
    ...(sent.name !== undefined ? { name: sent.name } : {}),
    ...(sent.schedule !== undefined ? { scheduleText: sent.schedule } : {}),
    ...(sent.prompt !== undefined ? { prompt: sent.prompt } : {}),
    ...(sent.deliver !== undefined ? { deliver: sent.deliver } : {}),
  };
}

/**
 * The notice when a save did not go through, or went only partly through:
 * the fields saved but the pause or resume after them was refused.
 */
export function saveFailure(creating: boolean, fieldsSaved: boolean, message: string): { title: string; body: string } {
  if (creating) return { title: 'Not added', body: message };
  if (fieldsSaved) return { title: 'Partly saved', body: `Your other changes were saved. ${message}` };
  return { title: 'Not saved', body: message };
}

/** Whether saving also pauses or resumes the job. */
export function enabledChange(original: CronJobDetail, draft: JobDraft): 'pause' | 'resume' | null {
  if (original.enabled === draft.enabled) return null;
  return draft.enabled ? 'resume' : 'pause';
}

/** POST /api/cron/jobs (CronJobCreate). `paused` is the create model's own key. */
export function createBody(draft: JobDraft): Json {
  const body: Json = { schedule: draft.schedule.trim(), prompt: draft.prompt, deliver: draft.deliver.trim() || 'local' };
  if (draft.name.trim()) body.name = draft.name.trim();
  if (!draft.enabled) body.paused = true;
  return body;
}

/**
 * What stops a save before it is sent, or null. Loose on purpose: the
 * gateway parses the schedule and says what is wrong with it.
 */
export function draftProblem(draft: JobDraft, original: CronJobDetail | null): string | null {
  if (draft.schedule.trim() === '') return 'Add a schedule, such as “every 2h”, “weekdays at 9am” or “0 9 * * *”.';
  if (draft.prompt.trim() === '') {
    // Hermes runs a job from its prompt, its skills or its script; this screen edits only the prompt.
    const raw = original?.raw ?? {};
    const other = (Array.isArray(raw.skills) && raw.skills.length > 0) || str(raw.skill) || str(raw.script);
    if (!other) return 'Add a prompt: it is what the agent is asked each time the job runs.';
  }
  return null;
}

/**
 * Whether schedule text parses to a one-shot, as parse_schedule
 * (cron/jobs.py) reads it: "in 30m" or an ISO timestamp. "every …", a bare
 * duration, a day/time phrase and a cron expression recur. Loose: the gateway
 * has the last word.
 */
export function scheduleIsOnce(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.startsWith('every ')) return false;
  if (t.startsWith('in ')) return true;
  return /^\d{4}-\d{2}-\d{2}/.test(t);
}

/**
 * Whether saving this schedule also rewrites the job's repeat count. Hermes
 * re-derives it when an edit flips once ↔ recurring and leaves it alone
 * otherwise (cron/jobs.py _rederive_repeat_for_schedule_change): a one-shot's
 * single run becomes "forever", a recurring job left at "forever" becomes once.
 */
export function repeatFollowsSchedule(original: CronJobDetail, draft: JobDraft): boolean {
  const edits = jobEdits(original, draft);
  if (edits.schedule === undefined) return false;
  const kind = obj(original.raw.schedule).kind;
  const wasOnce = typeof kind === 'string' ? kind === 'once' : scheduleIsOnce(original.scheduleText);
  const nowOnce = scheduleIsOnce(edits.schedule);
  if (wasOnce === nowOnce) return false;
  const times = obj(original.raw.repeat).times ?? null;
  return nowOnce ? times === null : times === 1;
}

/** The line that says what a save leaves alone. */
export function keptLine(repeatFollows: boolean): string {
  return repeatFollows
    ? 'Settings this screen doesn’t edit stay as they are, except Repeat, which follows the new schedule (once or recurring).'
    : 'Settings this screen doesn’t edit stay as they are.';
}

function quoted(text: string, max = 40): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return `“${one.length > max ? `${one.slice(0, max - 1)}…` : one}”`;
}

/** One line per change, for the confirm before a save. */
export function describeChanges(original: CronJobDetail, draft: JobDraft): string[] {
  const edits = jobEdits(original, draft);
  const lines: string[] = [];
  if (edits.name !== undefined) lines.push(`Name: ${quoted(original.name)} → ${quoted(edits.name)}`);
  if (edits.schedule !== undefined) lines.push(`Schedule: ${original.scheduleText || 'none'} → ${edits.schedule}`);
  if (edits.prompt !== undefined) lines.push('Prompt: changed');
  if (edits.deliver !== undefined) lines.push(`Delivery: ${original.deliver ?? 'local'} → ${edits.deliver}`);
  const enable = enabledChange(original, draft);
  if (enable === 'pause') lines.push('Pauses the job');
  if (enable === 'resume') lines.push('Resumes the job');
  return lines;
}

// ── Confirms ─────────────────────────────────────────────────────────────────

export type JobAction = 'create' | 'save' | 'run' | 'pause' | 'resume' | 'cancel' | 'delete';

export interface Confirm {
  title: string;
  body: string;
  button: string;
  destructive: boolean;
}

/**
 * The confirm shown before each change on the gateway: it names the gateway
 * by its saved name and says what will change.
 */
export function jobConfirm(
  action: JobAction,
  ctx: { gateway: string; name: string; changes?: readonly string[]; paused?: boolean; repeatFollows?: boolean },
): Confirm {
  const job = quoted(ctx.name);
  const list = (ctx.changes ?? []).map((c) => `• ${c}`).join('\n');
  switch (action) {
    case 'create':
      return { title: `Add this job to ${ctx.gateway}?`, body: `${job}\n${list}`, button: 'Add job', destructive: false };
    case 'save':
      return {
        title: `Save changes on ${ctx.gateway}?`,
        body: `${job}\n${list}\n${keptLine(ctx.repeatFollows === true)}`,
        button: 'Save',
        destructive: false,
      };
    case 'run':
      return {
        title: `Run ${job} now?`,
        body: `${ctx.gateway} runs it once now.${ctx.paused ? ' It’s paused, so this also resumes its schedule.' : ' Its schedule doesn’t change.'}`,
        button: 'Run now',
        destructive: false,
      };
    case 'pause':
      return { title: `Pause ${job}?`, body: `${ctx.gateway} stops running it on its schedule until you resume it.`, button: 'Pause', destructive: false };
    case 'resume':
      return { title: `Resume ${job}?`, body: `${ctx.gateway} runs it on its schedule again.`, button: 'Resume', destructive: false };
    case 'cancel':
      return { title: `Stop this run of ${job}?`, body: `${ctx.gateway} stops the run that is working now. The schedule doesn’t change.`, button: 'Stop run', destructive: true };
    case 'delete':
      return { title: `Delete ${job}?`, body: `It is removed from ${ctx.gateway}, with its schedule. This can’t be undone.`, button: 'Delete', destructive: true };
  }
}

// ── Runs ─────────────────────────────────────────────────────────────────────

export type RunStatus = 'working' | 'ok' | 'failed' | 'cancelled' | 'missed' | 'finished';

export interface JobRun {
  id: string;
  status: RunStatus;
  /** Unix ms. */
  startedAt: number | null;
  endedAt: number | null;
  durationSeconds: number | null;
  /** A short output or reason, when the run record carries one. */
  text: string | null;
  /** A run that is a chat on the gateway (source "cron"), which can be opened. */
  isChat: boolean;
}

const OUTCOMES: Readonly<Record<string, RunStatus>> = {
  COMPLETED: 'ok', OK: 'ok', SUCCESS: 'ok',
  FAILED: 'failed', ERROR: 'failed',
  CANCELLED: 'cancelled',
  MISSED: 'missed',
};

const RUN_TEXT_MAX = 200;

function shortText(text: string | null): string | null {
  if (!text) return null;
  const one = text.replace(/\s+/g, ' ').trim();
  if (!one) return null;
  return one.length > RUN_TEXT_MAX ? `${one.slice(0, RUN_TEXT_MAX - 1)}…` : one;
}

export function parseJobRuns(body: unknown): JobRun[] {
  const rows = Array.isArray(body) ? body : Array.isArray(obj(body).runs) ? (obj(body).runs as unknown[]) : [];
  const out: JobRun[] = [];
  for (const r of rows) {
    const o = obj(r);
    const id = str(o.id);
    if (!id) continue;
    const title = str(o.title) ?? '';
    const head = /^([A-Z][A-Z ]+?)(?: · (.*))?$/s.exec(title);
    const label = head?.[1]?.trim().replace(/ /g, '_') ?? '';
    const outcome = OUTCOMES[label];
    const live = o.is_active === true || o.scheduler_owned === true;
    const status: RunStatus = live ? 'working' : (outcome ?? 'finished');
    const startedAt = timeOf(o.started_at);
    const endedAt = timeOf(o.ended_at);
    const durationSeconds = !live && startedAt !== null && endedAt !== null && endedAt > startedAt ? Math.round((endedAt - startedAt) / 1000) : null;
    const chat = o.source !== 'cron_output';
    // A chat run's preview is its first message (the job's prompt), not its output.
    const reason = outcome && outcome !== 'ok' ? str(head?.[2]) : null;
    const text = chat ? shortText(reason) : shortText(str(o.preview) ?? reason);
    out.push({ id, status, startedAt, endedAt, durationSeconds, text, isChat: chat });
  }
  return out;
}

/** A time ahead, as "in 3 h"; a time already passed reads "due now". */
export function formatIn(ms: number, now: number): string {
  const s = Math.round((ms - now) / 1000);
  if (s <= 30) return 'due now';
  if (s < 3600) return `in ${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `in ${Math.round(s / 3600)} h`;
  return `in ${Math.round(s / 86400)} d`;
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return s > 0 ? `${m} min ${s} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

// ── The source ───────────────────────────────────────────────────────────────

export interface DeliveryTarget {
  id: string;
  name: string;
  /** False when the platform has no home channel set for scheduled jobs. */
  ready: boolean;
}

export function parseDeliveryTargets(body: unknown): DeliveryTarget[] {
  const rows = Array.isArray(obj(body).targets) ? (obj(body).targets as unknown[]) : [];
  const out: DeliveryTarget[] = [];
  for (const r of rows) {
    const o = obj(r);
    const id = str(o.id);
    if (!id) continue;
    out.push({ id, name: str(o.name) ?? id, ready: o.home_target_set !== false });
  }
  return out;
}

export interface CancelResult {
  /** False when nothing was running. */
  cancelled: boolean;
  detail: string | null;
}

/**
 * A control this gateway's Hermes does not offer: its route answered 404 (an
 * unknown API path) or 405 (no such method on that path). The screen hides
 * the control and says so in plain words.
 */
export class ControlUnavailable extends Error {
  constructor(readonly action: JobAction | 'runs' | 'targets') {
    super(UNAVAILABLE[action]);
    this.name = 'ControlUnavailable';
  }
}

export const UNAVAILABLE: Readonly<Record<JobAction | 'runs' | 'targets', string>> = {
  create: 'This gateway’s Hermes can’t add jobs from Pocketgate. Updating Hermes adds it.',
  save: 'This gateway’s Hermes can’t edit jobs from Pocketgate. Updating Hermes adds it.',
  run: 'This gateway’s Hermes doesn’t offer Run now. Updating Hermes adds it.',
  pause: 'This gateway’s Hermes can’t pause jobs from Pocketgate. Updating Hermes adds it.',
  resume: 'This gateway’s Hermes can’t resume jobs from Pocketgate. Updating Hermes adds it.',
  cancel: 'This gateway’s Hermes can’t stop a run from Pocketgate. Updating Hermes adds it.',
  delete: 'This gateway’s Hermes can’t delete jobs from Pocketgate. Updating Hermes adds it.',
  runs: 'This gateway’s Hermes doesn’t list a job’s runs. Updating Hermes adds it.',
  targets: 'This gateway’s Hermes doesn’t list where jobs can deliver.',
};

/** HermesError.code for a 2xx answer whose body is not JSON. */
export const NOT_JSON = 'not_json';

/** A 2xx answer that is a page, not JSON: an older Hermes's web app answering a path it has no API route for. */
export function notJsonPage(status: number | undefined, code: string | undefined): boolean {
  return code === NOT_JSON && status !== undefined && status >= 200 && status < 300;
}

/**
 * Whether a refusal means the route itself is missing. Hermes 1.0 answers an
 * unknown GET under /api/ with 404 "No such API endpoint: /api/…"
 * (web_server_dashboard.py), Starlette an unmatched path with "Not Found", and
 * a write to a path only the catch-all GET serves with 405. An older Hermes
 * served its web app's index page, with 200, for an unknown /api/ GET: a 2xx
 * answer that is not JSON (`code` NOT_JSON) is a missing route too. Every
 * other 404 names something that is missing on a route that exists: "Job not
 * found", or "Profile 'x' does not exist." (web_server_cron.py
 * _cron_profile_home). A 404 with no detail (a proxy's page) reads as a
 * missing route; the client words that as "… failed with HTTP 404."
 */
export function routeMissing(status: number | undefined, message: string, code?: string): boolean {
  if (notJsonPage(status, code)) return true;
  if (status === 405) return true;
  if (status !== 404) return false;
  const m = message.trim();
  return m === '' || /^no such api endpoint\b/i.test(m) || /^not found\.?$/i.test(m) || /failed with HTTP 404\.$/.test(m);
}

/**
 * Whether a 404 says the job itself is gone: Hermes's "Job not found"
 * (web_routers/cron.py _job_not_found). Any other 404 on a route that exists
 * (a missing profile) is shown in the gateway's own words.
 */
export function jobNotFound(status: number | undefined, message: string): boolean {
  return status === 404 && /^job not found/i.test(message.trim());
}

/**
 * What to say when Run now did not come back with an answer. Hermes runs the
 * job before it answers POST …/trigger (web_routers/cron.py
 * _trigger_cron_job_sync), so a request that timed out or lost the connection
 * after it was sent may have a run still going: that is not a refusal. 409 is
 * "already running or claimed by another scheduler". `status` is the HTTP
 * status, undefined when no answer arrived.
 */
export function runNowFailure(status: number | undefined, message: string, gateway: string): { title: string; body: string } {
  if (status === 409) return { title: 'A run is already going', body: message ? `${gateway} didn’t start another run. It said: “${message}”` : `${gateway} didn’t start another run.` };
  if (status === undefined || status === 502 || status === 503 || status === 504) {
    return {
      title: 'The run may still be going',
      body: `Pocketgate asked ${gateway} to run this job but didn’t hear back. The run may still be working: pull to refresh in a minute to see it.`,
    };
  }
  return { title: 'The gateway refused', body: message };
}

/** What the job screens use. Each call that changes the gateway is confirmed by the person first. */
export interface CronJobsSource {
  list(): Promise<CronJobDetail[] | null>;
  /** Null when the gateway no longer has the job. */
  get(ref: JobRef): Promise<CronJobDetail | null>;
  /** Newest first. Throws ControlUnavailable('runs') on a gateway without the route. */
  runs(ref: JobRef, limit?: number): Promise<JobRun[]>;
  /** Null when the gateway does not list targets. */
  deliveryTargets(profile: string | null): Promise<DeliveryTarget[] | null>;
  /**
   * One cheap read that tells whether this gateway's Hermes has the job
   * routes that make changes: false when the route is missing (an older
   * Hermes, D141), true otherwise, including when the read fails for another
   * reason (the change itself then says what is wrong).
   */
  offersChanges(): Promise<boolean>;
  create(draft: JobDraft, profile?: string | null): Promise<CronJobDetail>;
  /** `updates` from jobEdits. */
  update(ref: JobRef, updates: Record<string, unknown>): Promise<CronJobDetail>;
  pause(ref: JobRef): Promise<CronJobDetail>;
  resume(ref: JobRef): Promise<CronJobDetail>;
  trigger(ref: JobRef): Promise<CronJobDetail>;
  cancel(ref: JobRef): Promise<CancelResult>;
  remove(ref: JobRef): Promise<void>;
}

export function parseCancel(body: unknown): CancelResult {
  const o = obj(body);
  return { cancelled: o.cancelled === true, detail: str(o.detail) };
}

/** `?profile=` for a job's own calls, when the list named its profile. */
export function profileQuery(profile: string | null | undefined, sep: '?' | '&' = '?'): string {
  return profile ? `${sep}profile=${encodeURIComponent(profile)}` : '';
}
