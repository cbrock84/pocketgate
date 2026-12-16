import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import {
  advancedSettings,
  ControlUnavailable,
  formatDuration,
  formatIn,
  jobConfirm,
  jobControls,
  jobReadOnly,
  runNowFailure,
  type CronJobDetail,
  type CronJobsSource,
  type JobAction,
  type JobRef,
  type JobRun,
  type RunStatus,
} from '../../core/cronJobs';
import { HermesError } from '../../core/hermesClient';
import { formatAgo, type JobHealth } from '../../core/serverStats';
import { Button } from '../../ui/Button';
import { haptic } from '../../ui/haptics';
import { Card, DemoNote, Loading, Notice, ServerPage, SettingsList, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const HEALTH: Record<JobHealth, string> = { ok: 'OK', failed: 'Failed', paused: 'Paused', finished: 'Finished', unknown: 'Not run yet' };
const RUN: Record<RunStatus, string> = { working: 'Working', ok: 'OK', failed: 'Failed', cancelled: 'Stopped', missed: 'Missed', finished: 'Finished' };

/** One scheduled job (1.4): what it does, its runs, and the changes the person can make. */
export default function JobScreen() {
  const params = useLocalSearchParams<{ id?: string; profile?: string }>();
  const { server, demo, gatewayName } = useServerSource();
  const jobs = server?.jobs;
  if (!jobs || !params.id) {
    return (
      <ServerPage>
        <Notice title="Not available" body="Scheduled jobs can be opened on a gateway added with its Hermes dashboard address." />
      </ServerPage>
    );
  }
  return <JobView jobs={jobs} jobRef={{ id: params.id, profile: params.profile ?? null }} demo={demo} gatewayName={gatewayName} />;
}

function when(ms: number): string {
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function JobView({ jobs, jobRef, demo, gatewayName }: { jobs: CronJobsSource; jobRef: JobRef; demo: boolean; gatewayName: string }) {
  const t = useTheme();
  const styles = useServerStyles();
  const { id, profile } = jobRef;
  const [job, reloadJob] = usePoll(() => jobs.get({ id, profile }), 30_000, [jobs, id, profile]);
  const [runs, reloadRuns] = usePoll(
    () => jobs.runs({ id, profile }, 10).catch((e: unknown) => (e instanceof ControlUnavailable ? null : Promise.reject(e))),
    30_000,
    [jobs, id, profile],
  );
  const [hidden, setHidden] = useState<ReadonlySet<JobAction>>(new Set());
  // Pause, resume, stop and delete hold the screen while they are sent; Run now does not (see perform).
  const [busy, setBusy] = useState<JobAction | null>(null);
  const [runPending, setRunPending] = useState(false);
  const [note, setNote] = useState<{ title: string; body: string } | null>(null);
  // A confirm on screen, or a change in flight: a second tap stacks nothing.
  const asking = useRef(false);
  const sending = useRef<Set<JobAction>>(new Set());
  // The reload shortly after Run now is sent, so the run shows as working while Hermes runs it.
  const runReload = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (runReload.current) clearTimeout(runReload.current);
    },
    [],
  );

  const reload = useCallback(() => Promise.all([reloadJob(), reloadRuns()]).then(() => undefined), [reloadJob, reloadRuns]);
  // Back from the edit screen: show what was saved.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) void reload();
      focused.current = true;
    }, [reload]),
  );

  const j: CronJobDetail | null = job.status === 'ok' ? job.value : null;
  const settings = useMemo(() => (j ? advancedSettings(j) : []), [j]);
  const now = Date.now();

  if (job.status === 'loading') return <ServerPage><Loading label="Loading job" /></ServerPage>;
  if (job.status === 'error') return <ServerPage onRefresh={reload}><Notice title="Couldn’t load this job" body={job.message} /></ServerPage>;
  if (!j) return <ServerPage onRefresh={reload}><Notice title="Job not found" body="It is no longer on the gateway. It may have been deleted or finished its last run." /></ServerPage>;

  const controls = jobControls(j);
  const paused = j.health === 'paused';
  // An older Hermes (D141): the runs route or the one-job route is missing, and with them every change.
  const readOnly = jobReadOnly(j, runs.status === 'ok' && runs.value === null);
  const offered = (a: JobAction) => !readOnly && !hidden.has(a);

  const unavailable = (action: JobAction, e: ControlUnavailable) => {
    setHidden((h) => new Set([...h, action]));
    setNote({ title: 'Not offered by this gateway', body: e.message });
  };

  /**
   * Run now. Hermes runs the job before it answers (web_routers/cron.py), so the
   * screen says the run was asked for straight away and keeps working; only the
   * Run now button waits. When the answer comes, the runs reload.
   */
  const runNow = async (ref: JobRef) => {
    setRunPending(true);
    const requested = { title: 'Run requested', body: `${gatewayName} runs it once. It shows under Recent runs, and this can take a while.` };
    setNote(requested);
    if (runReload.current) clearTimeout(runReload.current);
    runReload.current = setTimeout(() => {
      runReload.current = null;
      void reload();
    }, 2000);
    try {
      await jobs.trigger(ref);
      haptic.success();
      // The run is done and shows under Recent runs: the note has said all it had to.
      setNote((n) => (n === requested ? null : n));
    } catch (e) {
      haptic.error();
      if (e instanceof ControlUnavailable) unavailable('run', e);
      else setNote(runNowFailure(e instanceof HermesError ? e.status : undefined, (e as Error).message, gatewayName));
    } finally {
      setRunPending(false);
      sending.current.delete('run');
    }
    void reload();
  };

  const perform = async (action: JobAction) => {
    if (sending.current.has(action)) return;
    sending.current.add(action);
    const ref = { id: j.id, profile: j.profile ?? profile };
    if (action === 'run') return runNow(ref);
    setBusy(action);
    if (!runPending) setNote(null);
    try {
      if (action === 'pause') await jobs.pause(ref);
      else if (action === 'resume') await jobs.resume(ref);
      else if (action === 'cancel') {
        const r = await jobs.cancel(ref);
        if (!r.cancelled) setNote({ title: 'Nothing was stopped', body: r.detail ?? 'No run of this job was working.' });
      } else if (action === 'delete') {
        await jobs.remove(ref);
        haptic.success();
        router.back();
        return;
      }
      haptic.success();
    } catch (e) {
      haptic.error();
      if (e instanceof ControlUnavailable) unavailable(action, e);
      else setNote({ title: 'The gateway refused', body: (e as Error).message });
    } finally {
      // Only this action's own marker: a Stop finishing leaves a pending Run now pending.
      setBusy((b) => (b === action ? null : b));
      sending.current.delete(action);
    }
    void reload();
  };

  const ask = (action: JobAction) => {
    if (asking.current || sending.current.has(action)) return;
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    const c = jobConfirm(action, { gateway: gatewayName, name: j.name, paused });
    Alert.alert(
      c.title,
      c.body,
      [
        { text: 'Cancel', style: 'cancel', onPress: done },
        {
          text: c.button,
          style: c.destructive ? 'destructive' : 'default',
          onPress: () => {
            done();
            void perform(action);
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const runList = runs.status === 'ok' ? runs.value : null;
  const dot = j.health === 'ok' ? t.success : j.health === 'failed' ? t.error : t.muted;

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {note ? <Notice title={note.title} body={note.body} /> : null}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: dot }} />
          <Text accessibilityRole="header" style={{ fontFamily: font.bold, fontSize: 19, color: t.text, flex: 1 }}>
            {j.name}
          </Text>
        </View>
        <Stat label="Schedule" value={j.scheduleDisplay ?? j.scheduleText} />
        <Stat label="State" value={HEALTH[j.health]} />
        {j.nextRunAt && j.health !== 'paused' && j.health !== 'finished' ? <Stat label="Next run" value={`${formatIn(j.nextRunAt, now)} · ${when(j.nextRunAt)}`} /> : null}
        <Stat label="Last run" value={j.lastRunAt ? `${formatAgo(j.lastRunAt, now)} · ${when(j.lastRunAt)}` : 'Not yet'} />
        <Stat label="Delivers to" value={j.deliver ?? 'local'} />
        {j.profile ? <Stat label="Profile" value={j.profile} /> : null}
        {j.lastError ? (
          <Text selectable style={[styles.small, { color: t.error, fontFamily: font.mono }]} numberOfLines={6}>
            {j.lastError}
          </Text>
        ) : null}
      </Card>

      <Card title="Prompt">
        <Text selectable style={{ fontSize: 16, lineHeight: 23, color: j.prompt ? t.text : t.muted }}>
          {j.prompt || 'No prompt. This job runs its skills or script.'}
        </Text>
      </Card>

      <Card title="Advanced">
        {settings.length > 0 ? <SettingsList rows={settings} /> : <Text style={styles.small}>Every other setting uses the gateway’s defaults.</Text>}
        {settings.length > 0 ? <Text style={styles.small}>Settings not listed use the gateway’s defaults. Editing here keeps all of these.</Text> : null}
      </Card>

      <Card title="Recent runs">
        {runs.status === 'loading' ? <Loading label="Loading runs" /> : null}
        {runs.status === 'error' ? <Text style={styles.small}>Couldn’t load runs: {runs.message}</Text> : null}
        {runs.status === 'ok' && runList === null ? <Text style={styles.small}>This gateway’s Hermes doesn’t list a job’s runs. Updating Hermes adds it.</Text> : null}
        {runList && runList.length === 0 ? <Text style={styles.small}>No runs yet.</Text> : null}
        {runList?.map((r) => (
          <RunRow key={r.id} run={r} now={now} onStop={offered('cancel') ? () => ask('cancel') : undefined} busy={busy === 'cancel'} />
        ))}
      </Card>

      {readOnly ? (
        <Text style={styles.small}>This gateway’s Hermes can only list jobs, so they can’t be changed from Pocketgate. Updating Hermes adds it.</Text>
      ) : (
        <View style={{ gap: 10 }}>
          {offered('run') && controls.run ? <Button label="Run now" busy={runPending} disabled={runPending || busy === 'delete'} onPress={() => ask('run')} /> : null}
          {offered('resume') && controls.resume ? <Button label="Resume" variant="secondary" busy={busy === 'resume'} disabled={!!busy} onPress={() => ask('resume')} /> : null}
          {offered('pause') && controls.pause ? <Button label="Pause" variant="secondary" busy={busy === 'pause'} disabled={!!busy} onPress={() => ask('pause')} /> : null}
          {offered('save') ? (
            <Button
              label="Edit"
              variant="secondary"
              disabled={!!busy}
              onPress={() => router.push({ pathname: '/server/job-edit', params: { id: j.id, ...(j.profile ? { profile: j.profile } : {}) } })}
            />
          ) : null}
          {offered('delete') ? <Button label="Delete" variant="quiet" busy={busy === 'delete'} disabled={!!busy} onPress={() => ask('delete')} /> : null}
        </View>
      )}
    </ServerPage>
  );
}

function RunRow({ run, now, onStop, busy }: { run: JobRun; now: number; onStop?: () => void; busy: boolean }) {
  const t = useTheme();
  const styles = useServerStyles();
  const bad = run.status === 'failed' || run.status === 'missed';
  const line = [
    run.startedAt ? formatAgo(run.startedAt, now) : null,
    run.startedAt ? when(run.startedAt) : null,
    run.durationSeconds !== null ? formatDuration(run.durationSeconds) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View style={{ gap: 4, paddingVertical: 4 }} accessible={!onStop || run.status !== 'working'} accessibilityLabel={`${RUN[run.status]}${line ? `, ${line}` : ''}${run.text ? `. ${run.text}` : ''}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ fontFamily: font.semibold, fontSize: 15, color: bad ? t.error : t.text }}>{RUN[run.status]}</Text>
        <Text style={[styles.small, { flex: 1 }]} numberOfLines={1}>
          {line}
        </Text>
      </View>
      {run.text ? (
        <Text selectable style={[styles.small, { fontFamily: font.mono, color: bad ? t.error : t.muted }]} numberOfLines={4}>
          {run.text}
        </Text>
      ) : null}
      {run.status === 'working' && onStop ? <Button label="Stop this run" variant="secondary" compact busy={busy} onPress={onStop} /> : null}
    </View>
  );
}
