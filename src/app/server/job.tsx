import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import {
  advancedSettings,
  ControlUnavailable,
  formatDuration,
  formatIn,
  jobConfirm,
  type CronJobDetail,
  type CronJobsSource,
  type JobAction,
  type JobRef,
  type JobRun,
  type RunStatus,
} from '../../core/cronJobs';
import { formatAgo, type JobHealth } from '../../core/serverStats';
import { Button } from '../../ui/Button';
import { haptic } from '../../ui/haptics';
import { Card, DemoNote, Loading, Notice, ServerPage, SettingsList, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const HEALTH: Record<JobHealth, string> = { ok: 'OK', failed: 'Failed', paused: 'Paused', unknown: 'Not run yet' };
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
  const [busy, setBusy] = useState<JobAction | null>(null);
  const [note, setNote] = useState<{ title: string; body: string } | null>(null);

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

  const paused = j.health === 'paused';
  const finished = j.state === 'completed';

  const perform = async (action: JobAction) => {
    const ref = { id: j.id, profile: j.profile ?? profile };
    setBusy(action);
    setNote(null);
    try {
      if (action === 'run') await jobs.trigger(ref);
      else if (action === 'pause') await jobs.pause(ref);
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
      if (action === 'run') setNote({ title: 'Run started', body: `${gatewayName} is running it now. Pull to refresh to see the run.` });
    } catch (e) {
      haptic.error();
      if (e instanceof ControlUnavailable) {
        setHidden((h) => new Set([...h, action]));
        setNote({ title: 'Not offered by this gateway', body: e.message });
      } else {
        setNote({ title: 'The gateway refused', body: (e as Error).message });
      }
    } finally {
      setBusy(null);
    }
    void reload();
  };

  const ask = (action: JobAction) => {
    const c = jobConfirm(action, { gateway: gatewayName, name: j.name, paused });
    Alert.alert(c.title, c.body, [
      { text: 'Cancel', style: 'cancel' },
      { text: c.button, style: c.destructive ? 'destructive' : 'default', onPress: () => void perform(action) },
    ]);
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
        <Stat label="State" value={finished ? 'Finished' : HEALTH[j.health]} />
        {j.nextRunAt && !paused ? <Stat label="Next run" value={`${formatIn(j.nextRunAt, now)} · ${when(j.nextRunAt)}`} /> : null}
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
          <RunRow key={r.id} run={r} now={now} onStop={!hidden.has('cancel') ? () => ask('cancel') : undefined} busy={busy === 'cancel'} />
        ))}
      </Card>

      <View style={{ gap: 10 }}>
        {!hidden.has('run') && !finished ? <Button label="Run now" busy={busy === 'run'} disabled={!!busy} onPress={() => ask('run')} /> : null}
        {paused
          ? !hidden.has('resume') ? <Button label="Resume" variant="secondary" busy={busy === 'resume'} disabled={!!busy} onPress={() => ask('resume')} /> : null
          : !hidden.has('pause') && !finished ? <Button label="Pause" variant="secondary" busy={busy === 'pause'} disabled={!!busy} onPress={() => ask('pause')} /> : null}
        <Button
          label="Edit"
          variant="secondary"
          disabled={!!busy}
          onPress={() => router.push({ pathname: '/server/job-edit', params: { id: j.id, ...(j.profile ? { profile: j.profile } : {}) } })}
        />
        {!hidden.has('delete') ? <Button label="Delete" variant="quiet" busy={busy === 'delete'} disabled={!!busy} onPress={() => ask('delete')} /> : null}
      </View>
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
