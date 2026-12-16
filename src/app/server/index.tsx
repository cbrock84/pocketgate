import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import {
  attentionOf,
  formatBytes,
  formatCost,
  formatTokens,
  formatUptime,
  pushSample,
  type ServerSource,
} from '../../core/serverStats';
import { gaugeSize } from '../../core/uiRules';
import { Gauge, Sparkline } from '../../ui/charts';
import { Card, DemoNote, Loading, NeedsYou, Notice, ServerPage, Stat, useCardWidth, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { useTheme } from '../../ui/theme';

/** Server overview (D43): health, live CPU while open, today's usage. */
export default function ServerOverview() {
  const { server, demo } = useServerSource();
  if (!server) {
    return (
      <ServerPage>
        <Notice
          title="Not available in Basic mode"
          body="Gateway stats come from the Hermes dashboard. Add this gateway again with its dashboard address to see them."
        />
      </ServerPage>
    );
  }
  return <Overview s={server} demo={demo} />;
}

function Overview({ s, demo }: { s: ServerSource; demo: boolean }) {
  const t = useTheme();
  const styles = useServerStyles();
  const width = useCardWidth();

  const [stats, reloadStats] = usePoll(() => s.getSystemStats(), 5_000, [s]);
  const [status, reloadStatus] = usePoll(() => s.getStatus(), 30_000, [s]);
  const [jobs, reloadJobs] = usePoll(() => s.getCronJobs(), 60_000, [s]);
  const [usage, reloadUsage] = usePoll(() => s.getUsage(7), 120_000, [s]);
  const [cpu, setCpu] = useState<number[]>([]);

  const st = stats.status === 'ok' ? stats.value : null;
  useEffect(() => {
    if (st?.cpuPercent != null) setCpu((prev) => pushSample(prev, st.cpuPercent!));
  }, [st]);

  const gw = status.status === 'ok' ? status.value : null;
  const jobList = jobs.status === 'ok' ? jobs.value : null;
  const attention = attentionOf(st, gw, jobList);
  const today = usage.status === 'ok' && usage.value ? usage.value.days[usage.value.days.length - 1] : undefined;
  const failed = [stats, status].every((x) => x.status === 'error');
  const starting = [stats, status].every((x) => x.status === 'loading');
  const gauge = gaugeSize(width, 3);

  return (
    <ServerPage onRefresh={() => Promise.all([reloadStats(), reloadStatus(), reloadJobs(), reloadUsage()]).then(() => undefined)}>
      {demo ? <DemoNote /> : null}
      {attention ? <NeedsYou text={attention} /> : null}
      {starting ? <Loading label="Loading gateway status" /> : null}
      {failed && stats.status === 'error' ? <Notice title="Can’t reach the gateway" body={stats.message} /> : null}
      {!failed && stats.status === 'error' ? <Notice title="System stats unavailable" body={stats.message} /> : null}
      {stats.status === 'ok' && stats.staleError ? <Notice title="System stats are out of date" body={stats.staleError} /> : null}

      {gw || st ? (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: gw?.gatewayRunning === false ? t.error : t.success }} />
            <Text style={[styles.cardTitle, { color: t.text, textTransform: 'none', letterSpacing: 0, fontSize: 17 }]} accessibilityRole="header">
              {st?.hostname ?? 'Gateway'}
            </Text>
            <Text style={[styles.small, { marginLeft: 'auto' }]}>
              {gw ? (gw.gatewayRunning ? 'Gateway running' : 'Gateway stopped') : ''}
            </Text>
          </View>
          {st?.uptimeSeconds != null ? <Stat label="Uptime" value={formatUptime(st.uptimeSeconds)} /> : null}
          {gw?.version ?? st?.hermesVersion ? <Stat label="Hermes" value={(gw?.version ?? st?.hermesVersion)!} /> : null}
          {gw?.activeSessions != null ? <Stat label="Active chats" value={String(gw.activeSessions)} /> : null}
        </Card>
      ) : null}

      {st ? (
        <Card title="Now">
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Gauge size={gauge} label="CPU" percent={st.cpuPercent} detail={st.cpuCount ? `${st.cpuCount} cores` : undefined} />
            <Gauge size={gauge} label="Memory" percent={st.memory?.percent ?? null} detail={st.memory ? `${formatBytes(st.memory.used)} / ${formatBytes(st.memory.total)}` : undefined} />
            <Gauge size={gauge} label="Disk" percent={st.disk?.percent ?? null} detail={st.disk ? `${formatBytes(st.disk.used)} / ${formatBytes(st.disk.total)}` : undefined} />
          </View>
          {cpu.length > 1 ? (
            <View style={{ gap: 6 }} accessible accessibilityLabel={`CPU over the last ${cpu.length * 5} seconds`}>
              <Sparkline samples={cpu} width={width} />
              <Text style={styles.small}>CPU while this screen is open, every 5 seconds</Text>
            </View>
          ) : null}
          {st.loadAvg ? <Stat label="Load (1, 5, 15 min)" value={st.loadAvg.map((n) => n.toFixed(2)).join('  ')} /> : null}
        </Card>
      ) : null}

      {usage.status === 'ok' && usage.value ? (
        <Card title="Usage" action="Details" onPress={() => router.push('/server/usage')}>
          <Stat label="Today" value={today ? `${formatTokens(today.input + today.output)} tokens · ${formatCost(today.cost)}` : '–'} />
          <Stat label="Last 7 days" value={`${formatTokens(usage.value.totals.tokens)} tokens · ${formatCost(usage.value.totals.cost)}`} />
        </Card>
      ) : null}

      {jobList || gw ? (
        <Card title="Activity" action="Details" onPress={() => router.push('/server/activity')}>
          {jobList ? (
            <Stat
              label="Scheduled jobs"
              value={`${jobList.filter((j) => j.health !== 'paused' && j.health !== 'finished').length} active${jobList.some((j) => j.health === 'failed') ? ` · ${jobList.filter((j) => j.health === 'failed').length} failed` : ''}`}
            />
          ) : null}
          {gw?.overall ? <Stat label="Health check" value={gw.overall} /> : null}
        </Card>
      ) : null}
    </ServerPage>
  );
}
