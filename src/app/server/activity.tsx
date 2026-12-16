import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatAgo, type CronJob } from '../../core/serverStats';
import { Button } from '../../ui/Button';
import { Card, DemoNote, Loading, Notice, ServerPage, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const HEALTH: Record<CronJob['health'], string> = { ok: 'OK', failed: 'Failed', paused: 'Paused', finished: 'Finished', unknown: 'Not run yet' };

/** Scheduled jobs and gateway health (D43). */
export default function ServerActivity() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const t = useTheme();
  const [jobs, reloadJobs] = usePoll(() => (server ? server.getCronJobs() : Promise.resolve(null)), 60_000, [server]);
  const [status, reloadStatus] = usePoll(() => (server ? server.getStatus() : Promise.resolve(null)), 30_000, [server]);
  // Coming back from a job's screen shows what changed there; the first focus is the mount's own load.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) void reloadJobs();
      focused.current = true;
    }, [reloadJobs]),
  );
  const editable = !!server?.jobs;
  // One cheap read: an older Hermes lists jobs but has no routes to change them (D141), so New job stays hidden.
  const [changes] = usePoll(() => (server?.jobs ? server.jobs.offersChanges() : Promise.resolve(false)), null, [server]);
  const canAdd = editable && changes.status === 'ok' && changes.value;

  if (!server) return <ServerPage><Notice title="Not available in Basic mode" body="Activity comes from the Hermes dashboard." /></ServerPage>;

  const now = Date.now();
  const list = jobs.status === 'ok' ? jobs.value : null;
  const gw = status.status === 'ok' ? status.value : null;
  const dot = (h: CronJob['health']) => (h === 'ok' ? t.success : h === 'failed' ? t.error : t.muted);

  return (
    <ServerPage onRefresh={() => Promise.all([reloadJobs(), reloadStatus()]).then(() => undefined)}>
      {demo ? <DemoNote /> : null}
      {jobs.status === 'loading' && status.status === 'loading' ? <Loading label="Loading activity" /> : null}
      {gw ? (
        <Card title="Gateway">
          <Stat label="State" value={gw.gatewayRunning ? 'Running' : 'Stopped'} />
          {gw.overall ? <Stat label="Health check" value={gw.overall} /> : null}
          {gw.version ? <Stat label="Hermes" value={gw.version} /> : null}
          {gw.activeSessions != null ? <Stat label="Active chats" value={String(gw.activeSessions)} /> : null}
        </Card>
      ) : null}
      {jobs.status === 'error' ? <Notice title="Couldn’t load scheduled jobs" body={jobs.message} /> : null}
      {list ? (
        <Card title="Scheduled jobs">
          {list.length === 0 ? <Text style={styles.small}>No scheduled jobs.</Text> : null}
          {list.map((j) => {
            const label = `${j.name}, ${HEALTH[j.health]}${j.lastRunAt ? `, last run ${formatAgo(j.lastRunAt, now)}` : ''}`;
            const row = (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot(j.health) }} />
                  <Text style={{ fontSize: 16, color: t.text, flex: 1, fontFamily: font.semibold }} numberOfLines={1}>
                    {j.name}
                  </Text>
                  <Text style={[styles.small, j.health === 'failed' && { color: t.error }]}>{HEALTH[j.health]}{editable ? '  ›' : ''}</Text>
                </View>
                <Text style={[styles.small, { paddingLeft: 18 }]} numberOfLines={2}>
                  {[j.schedule, j.lastRunAt ? `ran ${formatAgo(j.lastRunAt, now)}` : null].filter(Boolean).join(' · ')}
                </Text>
                {j.lastError ? (
                  <Text selectable={!editable} style={[styles.small, { paddingLeft: 18, color: t.error, fontFamily: font.mono }]} numberOfLines={3}>
                    {j.lastError}
                  </Text>
                ) : null}
              </>
            );
            return editable ? (
              <JobRow key={j.id} label={label} onPress={() => router.push({ pathname: '/server/job', params: { id: j.id, ...(j.profile ? { profile: j.profile } : {}) } })}>
                {row}
              </JobRow>
            ) : (
              <View key={j.id} accessible accessibilityLabel={label} style={{ gap: 4, paddingVertical: 6 }}>
                {row}
              </View>
            );
          })}
        </Card>
      ) : null}
      {list && canAdd ? <Button label="New job" variant="secondary" onPress={() => router.push('/server/job-edit')} /> : null}
      {jobs.status === 'ok' && !list ? <Notice title="Not available" body="This Hermes version does not list scheduled jobs." /> : null}
    </ServerPage>
  );
}

/** One job in the list, opening its screen. */
function JobRow({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Opens the job" onPress={onPress} style={({ pressed }) => [rowStyles.jobRow, pressed && { opacity: 0.7 }]}>
      {children}
    </Pressable>
  );
}

const rowStyles = StyleSheet.create({
  jobRow: { gap: 4, paddingVertical: 6, minHeight: 48, justifyContent: 'center' },
});
