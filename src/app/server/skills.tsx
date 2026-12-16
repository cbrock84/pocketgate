import { Text, View } from 'react-native';

import type { SkillRow, SkillSource } from '../../core/gatewayInfo';
import { BasicModeNotice, Card, DemoNote, Loading, Notice, NotServed, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const SOURCE: Record<SkillSource, string> = { hub: 'From the Skills Hub', bundled: 'Comes with Hermes', external: 'From a shared folder', agent: 'Made on this gateway' };

/** The agent's skills, read-only (1.4, D82): name, on or off, and where each came from. */
export default function GatewaySkills() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const [rows, reload] = usePoll(() => (server?.info ? server.info.skills() : Promise.resolve(null)), null, [server]);

  if (!server) return <ServerPage><BasicModeNotice what="Skills" /></ServerPage>;
  const list = rows.status === 'ok' ? rows.value : null;
  const on = list?.filter((s) => s.enabled).length ?? 0;
  const groups = new Map<string, SkillRow[]>();
  for (const s of list ?? []) {
    const key = s.category ?? 'Other';
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {rows.status === 'loading' ? <Loading label="Loading skills" /> : null}
      {rows.status === 'error' ? <Notice title="Couldn’t load skills" body={rows.message} /> : null}
      {rows.status === 'ok' && rows.staleError ? <Notice title="This list is out of date" body={rows.staleError} /> : null}
      {rows.status === 'ok' && !list ? <NotServed what="skills" /> : null}
      {list ? <Text style={styles.small}>{list.length === 0 ? 'No skills on this gateway.' : `${on} of ${list.length} on.`}</Text> : null}
      {[...groups.entries()].map(([category, skills]) => (
        <Card key={category} title={category}>
          {skills.map((s) => (
            <Skill key={s.name} s={s} />
          ))}
        </Card>
      ))}
    </ServerPage>
  );
}

function Skill({ s }: { s: SkillRow }) {
  const styles = useServerStyles();
  const t = useTheme();
  const detail = [s.enabled ? 'On' : 'Off', s.source ? SOURCE[s.source] : null].filter(Boolean).join(' · ');
  return (
    <View accessible accessibilityLabel={`${s.name}, ${detail}${s.description ? `. ${s.description}` : ''}`} style={{ gap: 2, paddingVertical: 4 }}>
      <Text style={{ fontSize: 16, color: s.enabled ? t.text : t.muted, fontFamily: font.semibold }} numberOfLines={1}>
        {s.name}
      </Text>
      {s.description ? (
        <Text style={styles.small} numberOfLines={2}>
          {s.description}
        </Text>
      ) : null}
      <Text style={[styles.small, { color: s.enabled ? t.success : t.muted }]}>{detail}</Text>
    </View>
  );
}
