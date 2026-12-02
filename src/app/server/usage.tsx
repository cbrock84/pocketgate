import { useState } from 'react';
import { Text } from 'react-native';

import { formatCost, formatTokens } from '../../core/serverStats';
import { ShareRow, StackedBars, type BarSeries } from '../../ui/charts';
import { Card, DemoNote, Notice, Segmented, ServerPage, Stat, useCardWidth, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';

const SERIES: BarSeries[] = [
  { key: 'input', label: 'Input', opacity: 1 },
  { key: 'output', label: 'Output', opacity: 0.55 },
  { key: 'cacheRead', label: 'Cache read', opacity: 0.25 },
];
const WINDOWS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
] as const;

/** Token usage and cost by day, model and tool (D43). */
export default function ServerUsage() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const width = useCardWidth();
  const [days, setDays] = useState<number>(30);
  const [usage, reload] = usePoll(() => (server ? server.getUsage(days) : Promise.resolve(null)), null, [server, days]);

  if (!server) return <ServerPage><Notice title="Not available in Basic mode" body="Usage comes from the Hermes dashboard." /></ServerPage>;

  const u = usage.status === 'ok' ? usage.value : null;
  const topModel = u?.models[0]?.tokens ?? 1;
  const topTool = u?.tools[0]?.count ?? 1;

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      <Segmented options={WINDOWS} value={days} onChange={setDays} />
      {usage.status === 'error' ? <Notice title="Couldn’t load usage" body={usage.message} /> : null}
      {usage.status === 'ok' && !u ? <Notice title="Not available" body="This Hermes version does not report usage." /> : null}
      {u ? (
        <>
          <Card>
            <Stat label="Tokens" value={formatTokens(u.totals.tokens)} />
            <Stat label="Cost" value={formatCost(u.totals.cost)} />
            <Stat label="Chats" value={String(u.totals.sessions)} />
            <Stat label="Model calls" value={String(u.totals.apiCalls)} />
          </Card>
          <Card title="By day">
            {u.days.length > 0 ? (
              <StackedBars rows={u.days.map((d) => ({ input: d.input, output: d.output, cacheRead: d.cacheRead }))} series={SERIES} width={width} />
            ) : (
              <Text style={styles.small}>No usage in this window.</Text>
            )}
          </Card>
          {u.models.length > 0 ? (
            <Card title="By model">
              {u.models.slice(0, 6).map((m) => (
                <ShareRow key={m.model} label={m.model} value={`${formatTokens(m.tokens)} · ${formatCost(m.cost)}`} share={m.tokens / topModel} />
              ))}
            </Card>
          ) : null}
          {u.tools.length > 0 ? (
            <Card title="Top tools">
              {u.tools.slice(0, 8).map((x) => (
                <ShareRow key={x.tool} label={x.tool} value={String(x.count)} share={x.count / topTool} />
              ))}
            </Card>
          ) : null}
          <Text style={styles.small}>Costs are Hermes’s estimates unless your provider reported a billed amount.</Text>
        </>
      ) : null}
    </ServerPage>
  );
}
