import { Text, View } from 'react-native';

import type { ConnectorRow, ConnectorState } from '../../core/gatewayInfo';
import { BasicModeNotice, Card, DemoNote, Loading, Notice, NotServed, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, useTheme } from '../../ui/theme';

const STATE: Record<ConnectorState, string> = {
  connected: 'Connected',
  connecting: 'Connecting',
  failed: 'Failed to connect',
  'needs-sign-in': 'Needs sign-in on the gateway',
  off: 'Off',
  idle: 'Connects when first used',
  configured: 'Not connected yet',
};

/** Connectors (MCP servers), read-only (1.4, D82): state and tool count. Addresses, commands and keys are never read. */
export default function GatewayConnectors() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const [rows, reload] = usePoll(() => (server?.info ? server.info.connectors() : Promise.resolve(null)), 60_000, [server]);

  if (!server) return <ServerPage><BasicModeNotice what="Connectors" /></ServerPage>;
  const list = rows.status === 'ok' ? rows.value : null;

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {rows.status === 'loading' ? <Loading label="Loading connectors" /> : null}
      {rows.status === 'error' ? <Notice title="Couldn’t load connectors" body={rows.message} /> : null}
      {rows.status === 'ok' && rows.staleError ? <Notice title="This list is out of date" body={rows.staleError} /> : null}
      {rows.status === 'ok' && !list ? <NotServed what="connectors" /> : null}
      {list && list.length === 0 ? <Text style={styles.small}>No connectors are set up on this gateway.</Text> : null}
      {list && list.length > 0 ? (
        <Card>
          {list.map((c) => (
            <Connector key={c.name} c={c} />
          ))}
        </Card>
      ) : null}
    </ServerPage>
  );
}

function Connector({ c }: { c: ConnectorRow }) {
  const styles = useServerStyles();
  const t = useTheme();
  const dot = c.state === 'connected' ? t.success : c.state === 'failed' || c.state === 'needs-sign-in' ? t.error : t.muted;
  const detail = [c.state ? STATE[c.state] : 'Set up', c.tools ? `${c.tools} ${c.tools === 1 ? 'tool' : 'tools'}` : null, c.plugin ? `Added by ${c.plugin}` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <View accessible accessibilityLabel={`${c.name}, ${detail}${c.description ? `. ${c.description}` : ''}`} style={{ gap: 2, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
        <Text style={{ fontSize: 16, color: t.text, fontFamily: font.semibold, flex: 1 }} numberOfLines={1}>
          {c.name}
        </Text>
      </View>
      <Text style={[styles.small, { paddingLeft: 18 }]}>{detail}</Text>
      {c.description ? (
        <Text style={[styles.small, { paddingLeft: 18 }]} numberOfLines={2}>
          {c.description}
        </Text>
      ) : null}
    </View>
  );
}
