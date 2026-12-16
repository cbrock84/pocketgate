import { Text, View } from 'react-native';

import type { ProviderAccess, ProviderRow } from '../../core/gatewayInfo';
import { BasicModeNotice, Card, DemoNote, Loading, Notice, NotServed, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const ACCESS: Record<ProviderAccess, string> = {
  'signed-in': 'Signed in',
  'key-set': 'Key set',
  custom: 'Custom endpoint',
  local: 'Local',
  'not-set-up': 'Not set up',
};

/** The providers the gateway can use, read-only (1.4, D82). A key shows as set, never its value. */
export default function GatewayProviders() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const [rows, reload] = usePoll(() => (server?.info ? server.info.providers() : Promise.resolve(null)), null, [server]);

  if (!server) return <ServerPage><BasicModeNotice what="Providers" /></ServerPage>;
  const list = rows.status === 'ok' ? rows.value : null;
  const ready = list?.filter((p) => p.access !== 'not-set-up') ?? [];
  const rest = list?.filter((p) => p.access === 'not-set-up') ?? [];

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {rows.status === 'loading' ? <Loading label="Loading providers" /> : null}
      {rows.status === 'error' ? <Notice title="Couldn’t load providers" body={rows.message} /> : null}
      {rows.status === 'ok' && rows.staleError ? <Notice title="This list is out of date" body={rows.staleError} /> : null}
      {rows.status === 'ok' && !list ? <NotServed what="providers" /> : null}
      {list && list.length === 0 ? <Text style={styles.small}>No providers are set up on this gateway.</Text> : null}
      {ready.length > 0 ? (
        <Card title="Ready">
          {ready.map((p) => <ProviderLine key={p.id} p={p} />)}
        </Card>
      ) : null}
      {rest.length > 0 ? (
        <Card title="Not set up">
          {rest.map((p) => <ProviderLine key={p.id} p={p} />)}
        </Card>
      ) : null}
      {list ? <Text style={styles.small}>Sign-ins and keys are managed on the gateway. Pocketgate never reads a key’s value.</Text> : null}
    </ServerPage>
  );
}

function ProviderLine({ p }: { p: ProviderRow }) {
  const styles = useServerStyles();
  const t = useTheme();
  const detail = [ACCESS[p.access], p.models ? `${p.models} ${p.models === 1 ? 'model' : 'models'}` : null].filter(Boolean).join(' · ');
  return (
    <View accessible accessibilityLabel={`${p.name}${p.active ? ', active' : ''}, ${detail}`} style={{ gap: 2, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontSize: 16, color: t.text, fontFamily: font.semibold, flexShrink: 1 }} numberOfLines={1}>
          {p.name}
        </Text>
        {p.active ? <Text style={[styles.small, { color: t.accent, fontFamily: font.bold }]}>Active</Text> : null}
      </View>
      <Text style={styles.small}>{detail}</Text>
    </View>
  );
}
