import { describe, expect, it } from 'vitest';

import {
  advancedSettings,
  ControlUnavailable,
  createBody,
  describeChanges,
  draftOf,
  draftProblem,
  EDITED_FIELDS,
  isTerminal,
  jobNotFound,
  jobReadOnly,
  saveFailure,
  savedBase,
  enabledChange,
  formatDuration,
  jobConfirm,
  jobControls,
  jobEdits,
  keptLine,
  repeatFollowsSchedule,
  runNowFailure,
  scheduleIsOnce,
  parseJob,
  parseJobRuns,
  routeMissing,
  scheduleTextOf,
  UPDATABLE_FIELDS,
} from '../cronJobs';
import { DashboardClient } from '../dashboardClient';
import { demoJobs } from '../demoServer';
import { HermesError, type FetchLike } from '../hermesClient';

/** A stored job as GET /api/cron/jobs/{id} returns it: the record plus the dashboard's annotations. */
const RECORD = {
  id: 'j1',
  name: 'Morning briefing',
  prompt: 'Summarize today.',
  skills: ['calendar'],
  skill: 'calendar',
  model: 'big-model',
  provider: 'acme',
  base_url: null,
  script: null,
  no_agent: false,
  context_from: ['j0'],
  enabled_toolsets: [],
  workdir: '/home/me/work',
  timezone: 'America/New_York',
  reasoning_effort: 'high',
  deliver: 'telegram',
  repeat: { times: null, completed: 4 },
  schedule: { kind: 'cron', expr: '0 7 * * *', display: 'every day at 7am' },
  schedule_display: 'every day at 7am',
  enabled: true,
  state: 'scheduled',
  last_status: 'ok',
  last_run_at: '2026-12-15T07:00:00-05:00',
  next_run_at: '2026-12-16T07:00:00-05:00',
  // Scheduler bookkeeping: never sent back, never listed as a setting.
  fire_claim: { at: 'x', by: 'y' },
  manual_run_prompt: 'injected',
  failure_streak: 0,
  origin: { platform: 'telegram' },
  profile: 'work',
  hermes_home: '/home/me/.hermes/profiles/work',
};

const job = () => parseJob(RECORD)!;

describe('a scheduled job', () => {
  it('keeps the whole record and reads what the screen shows', () => {
    const j = job();
    expect(j).toMatchObject({ id: 'j1', profile: 'work', name: 'Morning briefing', scheduleText: 'every day at 7am', deliver: 'telegram', enabled: true, health: 'ok' });
    expect(j.raw).toEqual(RECORD);
    expect(parseJob({ name: 'no id' })).toBeNull();
  });

  it('gives schedule text that Hermes parses back to the same schedule', () => {
    // A one-shot's display ("once in 30m") would not parse; its instant does.
    expect(scheduleTextOf({ schedule: { kind: 'once', run_at: '2026-12-20T09:00:00+00:00', display: 'once in 30m' } })).toBe('2026-12-20T09:00:00+00:00');
    expect(scheduleTextOf({ schedule: { kind: 'cron', expr: '0 9 * * 1' } })).toBe('0 9 * * 1');
    expect(scheduleTextOf({ schedule: { kind: 'interval', minutes: 120, display: 'every 120m' } })).toBe('every 120m');
    expect(scheduleTextOf({ schedule: { kind: 'interval', minutes: 30 } })).toBe('every 30m');
    expect(scheduleTextOf({ schedule: '30m' })).toBe('30m');
  });

  it('reads a paused job as not enabled', () => {
    expect(parseJob({ ...RECORD, enabled: false, state: 'paused' })!.enabled).toBe(false);
    expect(parseJob({ ...RECORD, enabled: false, state: 'paused' })!.health).toBe('paused');
  });
});

describe('a finished job', () => {
  // How Hermes keeps a job that ran its last time (cron/jobs.py _complete_job_record).
  const done = () => parseJob({ ...RECORD, enabled: false, state: 'completed', next_run_at: null, repeat: { times: 1, completed: 1 } })!;

  it('reads as finished, not paused', () => {
    expect(done().health).toBe('finished');
    expect(done().enabled).toBe(false);
  });

  it('offers no Resume (Hermes answers 500), no Pause (409), no Run now, no on/off switch and no new schedule', () => {
    expect(jobControls(done())).toEqual({ run: false, pause: false, resume: false, scheduleSwitch: false, schedule: false });
    expect(jobControls(parseJob({ ...RECORD, enabled: false, state: 'paused' })!)).toEqual({ run: true, pause: false, resume: true, scheduleSwitch: true, schedule: true });
    expect(jobControls(job())).toEqual({ run: true, pause: true, resume: false, scheduleSwitch: true, schedule: true });
  });
});

describe('a job in state "error"', () => {
  // cron/jobs.py: is_terminal_job counts "error"; _is_recoverable_error_job exempts a recurring one.
  const once = () => parseJob({ ...RECORD, enabled: false, state: 'error', schedule: { kind: 'once', run_at: '2026-12-01T09:00:00+00:00' }, last_error: 'boom' })!;
  const recurring = () => parseJob({ ...RECORD, state: 'error', last_error: 'croniter missing' })!;

  it('on a one-shot is terminal: no Run now, Resume, Pause, switch or new schedule, and its health still says failed', () => {
    expect(isTerminal(once())).toBe(true);
    expect(once().health).toBe('failed');
    expect(jobControls(once())).toEqual({ run: false, pause: false, resume: false, scheduleSwitch: false, schedule: false });
  });

  it('on a recurring job is not terminal: Hermes lets it pause, resume and take a new schedule', () => {
    expect(isTerminal(recurring())).toBe(false);
    expect(isTerminal(parseJob({ ...RECORD, state: 'error', schedule: { kind: 'interval', minutes: 30 } })!)).toBe(false);
    expect(recurring().health).toBe('failed');
    expect(jobControls(recurring())).toEqual({ run: true, pause: true, resume: false, scheduleSwitch: true, schedule: true });
  });

  it('on a recurring job that is off reads as failed but offers Resume, not Pause', () => {
    const off = parseJob({ ...RECORD, enabled: false, state: 'error', last_error: 'croniter missing' })!;
    expect(off.health).toBe('failed');
    expect(jobControls(off)).toEqual({ run: true, pause: false, resume: true, scheduleSwitch: true, schedule: true });
  });
});

describe('the job screen and editor wording', () => {
  it('is read-only on a job found only in the list, or when the runs route is missing', () => {
    expect(jobReadOnly({ listedOnly: true }, false)).toBe(true);
    expect(jobReadOnly({}, true)).toBe(true);
    expect(jobReadOnly({}, false)).toBe(false);
  });

  it('titles a save whose fields went through but whose pause failed "Partly saved", not "Not saved"', () => {
    expect(saveFailure(false, true, 'Refused.')).toEqual({ title: 'Partly saved', body: 'Your other changes were saved. Refused.' });
    expect(saveFailure(false, false, 'Refused.')).toEqual({ title: 'Not saved', body: 'Refused.' });
    expect(saveFailure(true, false, 'Refused.')).toEqual({ title: 'Not added', body: 'Refused.' });
  });

  it('compares a retry with what was saved, so saved fields are not sent again', () => {
    const j = job();
    const draft = { ...draftOf(j), prompt: 'New', schedule: 'every 2h', enabled: false };
    const sent = jobEdits(j, draft);
    // Hermes words the schedule its own way and sends the job back still enabled (the pause comes after).
    const returned = parseJob({ ...RECORD, prompt: 'New', schedule: { kind: 'interval', minutes: 120, display: 'every 120m' }, schedule_display: 'every 120m' })!;
    const base = savedBase(returned, sent);
    expect(jobEdits(base, draft)).toEqual({});
    expect(enabledChange(base, draft)).toBe('pause');
    expect(base.raw).toBe(returned.raw);
  });
});

describe('editing a job (jobEdits)', () => {
  it('sends only the prompt when only the prompt changed, so advanced settings are kept', () => {
    const j = job();
    expect(jobEdits(j, { ...draftOf(j), prompt: 'Summarize today and tomorrow.' })).toEqual({ prompt: 'Summarize today and tomorrow.' });
  });

  it('sends nothing when nothing changed, including whitespace-only edits', () => {
    const j = job();
    expect(jobEdits(j, draftOf(j))).toEqual({});
    expect(jobEdits(j, { ...draftOf(j), name: ' Morning briefing ', prompt: 'Summarize today.\n' })).toEqual({});
  });

  it('never sends enabled, a shown-only setting or bookkeeping, whatever changed', () => {
    const j = job();
    const edits = jobEdits(j, { name: 'B', schedule: 'every 2h', prompt: 'P', deliver: 'local', enabled: false });
    expect(edits).toEqual({ name: 'B', schedule: 'every 2h', prompt: 'P', deliver: 'local' });
    for (const k of Object.keys(edits)) {
      expect(UPDATABLE_FIELDS.has(k)).toBe(true);
      expect((EDITED_FIELDS as readonly string[]).includes(k)).toBe(true);
    }
    expect(edits).not.toHaveProperty('enabled');
  });

  it('pauses or resumes through its own routes, not PUT', () => {
    const j = job();
    expect(enabledChange(j, { ...draftOf(j), enabled: false })).toBe('pause');
    expect(enabledChange(parseJob({ ...RECORD, enabled: false, state: 'paused' })!, { ...draftOf(j), enabled: true })).toBe('resume');
    expect(enabledChange(j, draftOf(j))).toBeNull();
  });

  it('asks for a schedule and, with nothing else to run, a prompt', () => {
    const blank = { name: '', schedule: ' ', prompt: 'x', deliver: 'local', enabled: true };
    expect(draftProblem(blank, null)).toMatch(/schedule/);
    expect(draftProblem({ ...blank, schedule: 'every 2h', prompt: '' }, null)).toMatch(/prompt/);
    // A job that runs its skills can have an empty prompt; Hermes decides.
    expect(draftProblem({ ...blank, schedule: 'every 2h', prompt: '' }, job())).toBeNull();
    expect(draftProblem({ ...blank, schedule: 'nonsense words' }, null)).toBeNull();
  });

  it('creates with the create model’s own keys', () => {
    expect(createBody({ name: ' ', schedule: ' every 2h ', prompt: 'P', deliver: '', enabled: false })).toEqual({ schedule: 'every 2h', prompt: 'P', deliver: 'local', paused: true });
    expect(createBody({ name: 'N', schedule: '30m', prompt: 'P', deliver: 'telegram', enabled: true })).toEqual({ name: 'N', schedule: '30m', prompt: 'P', deliver: 'telegram' });
  });
});

describe('the Advanced section', () => {
  it('lists every set setting with its value, and no bookkeeping', () => {
    const rows = advancedSettings(job());
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(byKey).toEqual({
      model: 'big-model',
      provider: 'acme',
      reasoning_effort: 'high',
      skills: 'calendar',
      enabled_toolsets: 'None (no tools)',
      no_agent: 'Off',
      context_from: 'j0',
      workdir: '/home/me/work',
      timezone: 'America/New_York',
      repeat: 'Forever (4 done)',
    });
  });

  it('shows a lone skill and a finite repeat', () => {
    const rows = advancedSettings(parseJob({ id: 'x', skill: 'mail', repeat: { times: 3, completed: 0 } })!);
    expect(rows).toEqual([
      { key: 'skills', label: 'Skills', value: 'mail' },
      { key: 'repeat', label: 'Repeat', value: '3 times' },
    ]);
  });
});

describe('a schedule edit that flips once and recurring', () => {
  const once = () => parseJob({ ...RECORD, schedule: { kind: 'once', run_at: '2026-12-20T09:00:00+00:00', display: 'once in 30m' }, repeat: { times: 1, completed: 0 } })!;

  it('reads schedule text as once or recurring the way parse_schedule does', () => {
    expect(scheduleIsOnce('in 30m')).toBe(true);
    expect(scheduleIsOnce('2026-12-20T09:00')).toBe(true);
    expect(scheduleIsOnce('every 2h')).toBe(false);
    expect(scheduleIsOnce('30m')).toBe(false);
    expect(scheduleIsOnce('0 9 * * *')).toBe(false);
    expect(scheduleIsOnce('weekdays at 9am')).toBe(false);
  });

  it('says Repeat follows the new schedule only when Hermes rewrites it', () => {
    const j = job(); // recurring, repeat forever
    expect(repeatFollowsSchedule(j, { ...draftOf(j), schedule: 'in 2h' })).toBe(true);
    expect(repeatFollowsSchedule(j, { ...draftOf(j), schedule: 'every 2h' })).toBe(false);
    expect(repeatFollowsSchedule(j, { ...draftOf(j), prompt: 'other' })).toBe(false);
    // A recurring job with a finite count keeps it (Hermes changes only "forever").
    const counted = parseJob({ ...RECORD, repeat: { times: 5, completed: 1 } })!;
    expect(repeatFollowsSchedule(counted, { ...draftOf(counted), schedule: 'in 2h' })).toBe(false);
    // Same kind, no flip: a recurring job set to run once keeps that count.
    const single = parseJob({ ...RECORD, repeat: { times: 1, completed: 0 } })!;
    expect(repeatFollowsSchedule(single, { ...draftOf(single), schedule: 'every 3h' })).toBe(false);
    const o = once();
    expect(repeatFollowsSchedule(o, { ...draftOf(o), schedule: 'every day at 8am' })).toBe(true);
    expect(repeatFollowsSchedule(o, { ...draftOf(o), schedule: 'in 3h' })).toBe(false);
  });

  it('goes by the stored kind, not the schedule text', () => {
    // A one-shot with no run_at keeps its display, which reads as recurring by its words alone.
    const o = parseJob({ ...RECORD, schedule: { kind: 'once', display: 'tomorrow at 9am' }, schedule_display: 'tomorrow at 9am', repeat: { times: 1, completed: 0 } })!;
    expect(scheduleIsOnce(o.scheduleText)).toBe(false);
    expect(repeatFollowsSchedule(o, { ...draftOf(o), schedule: 'every 2h' })).toBe(true);
  });

  it('puts it in the save confirm', () => {
    expect(jobConfirm('save', { gateway: 'Home', name: 'A', changes: ['Schedule: x → in 2h'], repeatFollows: true }).body).toContain(keptLine(true));
    expect(keptLine(true)).toMatch(/except Repeat/);
    expect(jobConfirm('save', { gateway: 'Home', name: 'A', changes: [] }).body).not.toMatch(/Repeat/);
  });
});

describe('when Run now gets no plain answer', () => {
  it('says a 409 means a run is already going', () => {
    expect(runNowFailure(409, 'Job is already running or was claimed by another scheduler', 'Home').title).toBe('A run is already going');
  });

  it('says a lost connection or timeout may have left the run going, not that it was refused', () => {
    for (const status of [undefined, 502, 503, 504]) {
      const f = runNowFailure(status, 'Could not reach https://x.', 'Home');
      expect(f.title).toBe('The run may still be going');
      expect(f.body).toMatch(/refresh/);
      expect(JSON.stringify(f)).not.toMatch(/refused/);
    }
  });

  it('shows any other refusal as the gateway said it', () => {
    expect(runNowFailure(400, 'Bad job', 'Home')).toEqual({ title: 'The gateway refused', body: 'Bad job' });
  });
});

describe('confirms', () => {
  it('name the gateway and say what will change', () => {
    const j = job();
    const changes = describeChanges(j, { ...draftOf(j), schedule: 'every 2h', prompt: 'new', enabled: false });
    expect(changes).toEqual(['Schedule: every day at 7am → every 2h', 'Prompt: changed', 'Pauses the job']);
    const save = jobConfirm('save', { gateway: 'Home', name: j.name, changes });
    expect(save.title).toBe('Save changes on Home?');
    expect(save.body).toContain('• Schedule: every day at 7am → every 2h');
    expect(save.body).toContain('stay as they are');
  });

  it('say a delete cannot be undone, and that running a paused job resumes it', () => {
    const del = jobConfirm('delete', { gateway: 'Home', name: 'Morning briefing' });
    expect(del.body).toMatch(/Home.*can’t be undone/);
    expect(del.destructive).toBe(true);
    expect(jobConfirm('run', { gateway: 'Home', name: 'A', paused: true }).body).toContain('resumes its schedule');
    expect(jobConfirm('run', { gateway: 'Home', name: 'A' }).body).toContain('doesn’t change');
    for (const a of ['create', 'pause', 'resume', 'cancel'] as const) expect(JSON.stringify(jobConfirm(a, { gateway: 'Home', name: 'A' }))).toContain('Home');
  });
});

describe('runs', () => {
  it('tells status, time and duration, and shows output only where the record carries it', () => {
    const runs = parseJobRuns({
      runs: [
        { id: 's2', source: 'cron', title: 'Brief · Dec 16 07:00', preview: 'Summarize today.', started_at: 1_800_000_100, ended_at: null, is_active: true },
        { id: 's1', source: 'cron', title: 'Brief · Dec 15 07:00', preview: 'Summarize today.', started_at: 1_800_000_000, ended_at: 1_800_000_075, is_active: false },
        { id: 'c1', source: 'cron', title: 'CANCELLED · cancelled on request (Stop)', started_at: 1_799_000_000, ended_at: 1_799_000_010 },
        { id: 'o1', source: 'cron_output', title: 'FAILED · exit 1', preview: 'Traceback: boom', started_at: 1_798_000_000, ended_at: 1_798_000_000 },
        { id: 'o2', source: 'cron_output', title: '3 repos changed', preview: 'pocketgate: 14 commits', started_at: 1_797_000_000 },
        { title: 'no id' },
      ],
      limit: 20,
    });
    expect(runs.map((r) => [r.id, r.status, r.durationSeconds, r.text])).toEqual([
      ['s2', 'working', null, null],
      // A chat run's preview is its prompt, not its output.
      ['s1', 'finished', 75, null],
      ['c1', 'cancelled', 10, 'cancelled on request (Stop)'],
      ['o1', 'failed', null, 'Traceback: boom'],
      ['o2', 'finished', null, 'pocketgate: 14 commits'],
    ]);
    expect(runs[1]!.startedAt).toBe(1_800_000_000_000);
    expect(runs[0]!.isChat).toBe(true);
    expect(runs[3]!.isChat).toBe(false);
  });

  it('formats durations', () => {
    expect(formatDuration(42)).toBe('42 s');
    expect(formatDuration(75)).toBe('1 min 15 s');
    expect(formatDuration(3720)).toBe('1 h 2 min');
  });
});

describe('a missing route', () => {
  it('is 405, or a 404 that is not a missing job', () => {
    expect(routeMissing(405, 'Method Not Allowed')).toBe(true);
    expect(routeMissing(404, 'No such API endpoint: /api/cron/jobs/x/runs')).toBe(true);
    expect(routeMissing(404, 'Not Found')).toBe(true);
    expect(routeMissing(404, 'Job not found')).toBe(false);
    expect(routeMissing(409, 'Job is already running')).toBe(false);
  });

  it('is not a 404 about a missing profile, or anything else named on a route that exists', () => {
    expect(routeMissing(404, "Profile 'work' does not exist.")).toBe(false);
    expect(routeMissing(404, 'Plugin not found')).toBe(false);
  });

  it('is a page with 2xx that is not JSON, as an older Hermes serves for an unknown /api/ path', () => {
    expect(routeMissing(200, 'GET /api/cron/jobs/j1 returned a response that is not JSON.', 'not_json')).toBe(true);
    expect(routeMissing(200, 'anything')).toBe(false);
    expect(routeMissing(undefined, 'x', 'not_json')).toBe(false);
  });

  it('calls a job gone only on Hermes’s own "Job not found"', () => {
    expect(jobNotFound(404, 'Job not found')).toBe(true);
    expect(jobNotFound(404, "Profile 'work' does not exist.")).toBe(false);
    expect(jobNotFound(400, 'Job not found')).toBe(false);
  });

  it('is a 404 with no detail, as the client words it', () => {
    expect(routeMissing(404, '')).toBe(true);
    expect(routeMissing(404, 'GET /api/cron/jobs/j1/runs failed with HTTP 404.')).toBe(true);
    expect(routeMissing(undefined, '')).toBe(false);
  });
});

// ── The dashboard client ─────────────────────────────────────────────────────

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function dashboard(routes: Record<string, { status: number; body: unknown }>, calls: Call[]) {
  const fetch: FetchLike = async (url, init) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body as string) : undefined });
    const path = url.replace('https://dash.example.com', '').split('?')[0]!;
    const r = routes[`${method} ${path}`] ?? (method === 'GET' ? { status: 404, body: { detail: `No such API endpoint: ${path}` } } : { status: 405, body: { detail: 'Method Not Allowed' } });
    // A string body goes out as it is: a page, not JSON.
    return { ok: r.status < 400, status: r.status, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)), body: null };
  };
  const c = new DashboardClient({ baseUrl: 'https://dash.example.com', token: 'tok', fetch, openSocket: () => { throw new Error('no socket'); } });
  return c.server.jobs!;
}

const REF = { id: 'j1', profile: 'work' };

describe('dashboard job calls', () => {
  it('reads one job with its profile, and the runs with a limit', async () => {
    const calls: Call[] = [];
    const jobs = dashboard({ 'GET /api/cron/jobs/j1': { status: 200, body: RECORD }, 'GET /api/cron/jobs/j1/runs': { status: 200, body: { runs: [], limit: 5 } } }, calls);
    expect((await jobs.get(REF))?.raw).toEqual(RECORD);
    expect(await jobs.runs(REF, 5)).toEqual([]);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://dash.example.com/api/cron/jobs/j1?profile=work',
      'GET https://dash.example.com/api/cron/jobs/j1/runs?limit=5&profile=work',
    ]);
  });

  it('edits the prompt with a PUT that carries only the prompt', async () => {
    const calls: Call[] = [];
    const jobs = dashboard({ 'GET /api/cron/jobs/j1': { status: 200, body: RECORD }, 'PUT /api/cron/jobs/j1': { status: 200, body: { ...RECORD, prompt: 'New' } } }, calls);
    const j = (await jobs.get(REF))!;
    const saved = await jobs.update(j, jobEdits(j, { ...draftOf(j), prompt: 'New' }));
    expect(calls[1]).toEqual({ method: 'PUT', url: 'https://dash.example.com/api/cron/jobs/j1?profile=work', body: { updates: { prompt: 'New' } } });
    expect(saved.raw.model).toBe('big-model');
  });

  it('refuses to send a field Hermes does not let the dashboard update, before any request', async () => {
    const calls: Call[] = [];
    const jobs = dashboard({}, calls);
    await expect(jobs.update(REF, { prompt: 'x', manual_run_prompt: 'sneak', next_run_at: 'now' })).rejects.toThrow(/manual_run_prompt, next_run_at/);
    expect(calls).toEqual([]);
  });

  it('posts run now, pause, resume and stop to their own routes, and deletes with DELETE', async () => {
    const calls: Call[] = [];
    const jobs = dashboard(
      {
        'POST /api/cron/jobs/j1/trigger': { status: 200, body: RECORD },
        'POST /api/cron/jobs/j1/pause': { status: 200, body: { ...RECORD, enabled: false, state: 'paused' } },
        'POST /api/cron/jobs/j1/resume': { status: 200, body: RECORD },
        'POST /api/cron/jobs/j1/cancel': { status: 200, body: { success: true, cancelled: false, detail: 'Nothing to cancel.', job_id: 'j1' } },
        'DELETE /api/cron/jobs/j1': { status: 200, body: { ok: true } },
        'POST /api/cron/jobs': { status: 200, body: { ...RECORD, id: 'j2' } },
      },
      calls,
    );
    await jobs.trigger(REF);
    expect((await jobs.pause(REF)).enabled).toBe(false);
    await jobs.resume(REF);
    expect(await jobs.cancel(REF)).toEqual({ cancelled: false, detail: 'Nothing to cancel.' });
    await jobs.remove(REF);
    expect((await jobs.create({ name: '', schedule: '30m', prompt: 'P', deliver: 'local', enabled: true }, 'work')).id).toBe('j2');
    expect(calls.map((c) => `${c.method} ${c.url.replace('https://dash.example.com', '')}`)).toEqual([
      'POST /api/cron/jobs/j1/trigger?profile=work',
      'POST /api/cron/jobs/j1/pause?profile=work',
      'POST /api/cron/jobs/j1/resume?profile=work',
      'POST /api/cron/jobs/j1/cancel?profile=work',
      'DELETE /api/cron/jobs/j1?profile=work',
      'POST /api/cron/jobs?profile=work',
    ]);
    expect(calls[5]!.body).toEqual({ schedule: '30m', prompt: 'P', deliver: 'local' });
  });

  it('turns a missing route into ControlUnavailable, and a missing job into plain words', async () => {
    const jobs = dashboard({ 'PUT /api/cron/jobs/gone': { status: 404, body: { detail: 'Job not found' } } }, []);
    await expect(jobs.trigger(REF)).rejects.toBeInstanceOf(ControlUnavailable);
    await expect(jobs.runs(REF)).rejects.toMatchObject({ action: 'runs' });
    await expect(jobs.update({ id: 'gone', profile: null }, { prompt: 'x' })).rejects.toThrow('This job is no longer on the gateway');
    expect(await jobs.deliveryTargets(null)).toBeNull();
  });

  it('shows the gateway’s refusal, including a validation list', async () => {
    const jobs = dashboard(
      {
        'PUT /api/cron/jobs/j1': { status: 400, body: { detail: "Invalid schedule 'sometimes'. Use: ..." } },
        'POST /api/cron/jobs/j1/trigger': { status: 409, body: { detail: 'Job is already running or was claimed by another scheduler' } },
        'POST /api/cron/jobs': { status: 422, body: { detail: [{ loc: ['body', 'schedule'], msg: 'Field required', type: 'missing' }] } },
      },
      [],
    );
    await expect(jobs.update(REF, { schedule: 'sometimes' })).rejects.toThrow("Invalid schedule 'sometimes'");
    await expect(jobs.trigger(REF)).rejects.toThrow('already running');
    await expect(jobs.create({ name: '', schedule: 'x', prompt: 'P', deliver: 'local', enabled: true })).rejects.toThrow('Field required');
  });

  it('finds a job in the list on a gateway without the one-job route, marked as listed only', async () => {
    const jobs = dashboard({ 'GET /api/cron/jobs': { status: 200, body: [RECORD, { ...RECORD, id: 'j9' }] } }, []);
    expect((await jobs.get(REF))?.id).toBe('j1');
    expect((await jobs.get(REF))?.listedOnly).toBe(true);
    expect(await jobs.get({ id: 'nope', profile: null })).toBeNull();
  });

  it('marks nothing as listed only when the one-job route answers', async () => {
    const jobs = dashboard({ 'GET /api/cron/jobs/j1': { status: 200, body: RECORD } }, []);
    expect((await jobs.get(REF))?.listedOnly).toBeUndefined();
  });

  it('probes once whether the gateway offers changes', async () => {
    expect(await dashboard({ 'GET /api/cron/delivery-targets': { status: 200, body: { targets: [] } } }, []).offersChanges()).toBe(true);
    expect(await dashboard({}, []).offersChanges()).toBe(false);
    // A missing profile is not a missing route: the change itself will say what is wrong.
    expect(await dashboard({ 'GET /api/cron/delivery-targets': { status: 404, body: { detail: "Profile 'x' does not exist." } } }, []).offersChanges()).toBe(true);
  });

  it('keeps a missing profile as the gateway’s words, not a hidden control or a gone job', async () => {
    const gone = "Profile 'work' does not exist.";
    const jobs = dashboard(
      {
        'POST /api/cron/jobs/j1/pause': { status: 404, body: { detail: gone } },
        'GET /api/cron/jobs/j1': { status: 404, body: { detail: gone } },
        'GET /api/cron/jobs/j1/runs': { status: 404, body: { detail: gone } },
      },
      [],
    );
    await expect(jobs.pause(REF)).rejects.not.toBeInstanceOf(ControlUnavailable);
    await expect(jobs.pause(REF)).rejects.toThrow(gone);
    await expect(jobs.get(REF)).rejects.toThrow(gone);
    await expect(jobs.runs(REF)).rejects.toThrow(gone);
  });

  it('reads a missing job on get as null', async () => {
    const jobs = dashboard({ 'GET /api/cron/jobs/j1': { status: 404, body: { detail: 'Job not found' } } }, []);
    expect(await jobs.get(REF)).toBeNull();
  });

  it('treats an older Hermes’s page (200, not JSON) as a missing route: read-only, not an error', async () => {
    const page = '<!doctype html><html><body><div id="root"></div></body></html>';
    const calls: Call[] = [];
    const jobs = dashboard(
      {
        'GET /api/cron/jobs': { status: 200, body: [RECORD] },
        'GET /api/cron/jobs/j1': { status: 200, body: page },
        'GET /api/cron/jobs/j1/runs': { status: 200, body: page },
        'GET /api/cron/delivery-targets': { status: 200, body: page },
      },
      calls,
    );
    const j = await jobs.get(REF);
    expect(j?.listedOnly).toBe(true);
    expect(j?.raw).toEqual(RECORD);
    await expect(jobs.runs(REF)).rejects.toMatchObject({ action: 'runs' });
    expect(await jobs.offersChanges()).toBe(false);
    expect(await jobs.deliveryTargets(null)).toBeNull();
    // The list read itself on a gateway that serves a page there hides the card instead of failing.
    expect(await dashboard({ 'GET /api/cron/jobs': { status: 200, body: page } }, []).list()).toBeNull();
  });

  it('reads delivery targets', async () => {
    const jobs = dashboard({ 'GET /api/cron/delivery-targets': { status: 200, body: { targets: [{ id: 'local', name: 'Local (save only)', home_target_set: true }, { id: 'discord', name: 'Discord', home_target_set: false }] } } }, []);
    expect(await jobs.deliveryTargets('work')).toEqual([
      { id: 'local', name: 'Local (save only)', ready: true },
      { id: 'discord', name: 'Discord', ready: false },
    ]);
  });
});

describe('demo jobs', () => {
  it('change in memory, keep advanced settings on an edit, and refuse bookkeeping fields', async () => {
    const { source, rows } = demoJobs(() => 1_796_000_000, 0);
    const brief = (await source.get({ id: 'demo-brief', profile: null }))!;
    expect(advancedSettings(brief).length).toBeGreaterThan(3);
    const edited = await source.update(brief, jobEdits(brief, { ...draftOf(brief), prompt: 'Shorter.' }));
    expect(edited.prompt).toBe('Shorter.');
    expect(advancedSettings(edited)).toEqual(advancedSettings(brief));
    await expect(source.update(brief, { fire_claim: null })).rejects.toThrow(/cannot be updated/);

    expect((await source.pause(brief)).enabled).toBe(false);
    expect((await source.resume(brief)).enabled).toBe(true);
    const before = (await source.runs(brief)).length;
    await source.trigger(brief);
    expect((await source.runs(brief)).length).toBe(before + 1);

    const made = await source.create({ name: 'Water plants', schedule: 'every 2h', prompt: 'Remind me.', deliver: 'local', enabled: true });
    expect(rows().map((r) => r.id)).toContain(made.id);
    await source.remove(made);
    expect(await source.get(made)).toBeNull();
    expect(rows().map((r) => r.id)).not.toContain(made.id);
  });
});

describe('demo job states', () => {
  it('resumes a paused job when it is run now, as Hermes does', async () => {
    const { source } = demoJobs(() => 1_796_000_000, 0);
    const brief = (await source.get({ id: 'demo-brief', profile: null }))!;
    await source.pause(brief);
    expect((await source.get(brief))!.health).toBe('paused');
    const ran = await source.trigger(brief);
    expect(ran.enabled).toBe(true);
    expect(ran.health).not.toBe('paused');
    expect((await source.get(brief))!.enabled).toBe(true);
  });

  it('keeps the next run on a pause, as Hermes does', async () => {
    const { source } = demoJobs(() => 1_796_000_000, 0);
    const brief = (await source.get({ id: 'demo-brief', profile: null }))!;
    expect(brief.nextRunAt).not.toBeNull();
    expect((await source.pause(brief)).nextRunAt).toBe(brief.nextRunAt);
  });

  it('has a finished job, which refuses a pause with 409', async () => {
    const { source } = demoJobs(() => 1_796_000_000, 0);
    const done = (await source.get({ id: 'demo-once', profile: null }))!;
    expect(done.health).toBe('finished');
    await expect(source.pause(done)).rejects.toMatchObject({ status: 409 });
    await expect(source.pause(done)).rejects.toBeInstanceOf(HermesError);
  });

  it('shows Run now as a working run until the answer, then finished', async () => {
    const { source } = demoJobs(() => 1_796_000_000, 5);
    const ref = { id: 'demo-brief', profile: null };
    const answered = source.trigger(ref);
    await Promise.resolve();
    expect((await source.runs(ref))[0]!.status).toBe('working');
    await answered;
    expect((await source.runs(ref))[0]!.status).toBe('finished');
  });
});
