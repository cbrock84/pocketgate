import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ModelGroup } from '../../core/gatewayInfo';
import { BasicModeNotice, Card, DemoNote, Loading, Notice, NotServed, ServerPage, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, mono, useTheme } from '../../ui/theme';

/** Models listed per provider before "Show all". Aggregators list hundreds. */
const SHOWN = 12;

/** The models the gateway offers and its default, read-only (1.4, D82). A chat's own model is changed from the chat. */
export default function GatewayModels() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const [view, reload] = usePoll(() => (server?.info ? server.info.models() : Promise.resolve(null)), null, [server]);

  if (!server) return <ServerPage><BasicModeNotice what="Models" /></ServerPage>;
  const v = view.status === 'ok' ? view.value : null;

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {view.status === 'loading' ? <Loading label="Loading models" /> : null}
      {view.status === 'error' ? <Notice title="Couldn’t load models" body={view.message} /> : null}
      {view.status === 'ok' && view.staleError ? <Notice title="This list is out of date" body={view.staleError} /> : null}
      {view.status === 'ok' && !v ? <NotServed what="models" /> : null}
      {v ? (
        <Card title="New chats use">
          {v.current ? (
            <>
              <Stat label="Model" value={v.current.model} />
              {v.current.providerName ? <Stat label="Provider" value={v.current.providerName} /> : null}
            </>
          ) : (
            <Text style={styles.small}>No default model is set on this gateway.</Text>
          )}
        </Card>
      ) : null}
      {v?.groups.map((g) => <Group key={g.provider} g={g} current={v.current?.provider === g.provider ? v.current.model : null} />)}
      {v ? <Text style={styles.small}>To change a chat’s model, open the chat and pick one there.</Text> : null}
    </ServerPage>
  );
}

function Group({ g, current }: { g: ModelGroup; current: string | null }) {
  const styles = useServerStyles();
  const t = useTheme();
  const [all, setAll] = useState(false);
  const shown = all ? g.models : g.models.slice(0, SHOWN);
  return (
    <Card title={g.name}>
      <View style={{ gap: 6 }}>
        {shown.map((m) => (
          <View key={m} accessible accessibilityLabel={m === current ? `${m}, default` : m} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text selectable style={{ ...mono, fontSize: 14, color: t.text, flexShrink: 1 }}>
              {m}
            </Text>
            {m === current ? <Text style={[styles.small, { color: t.accent, fontFamily: font.bold }]}>Default</Text> : null}
          </View>
        ))}
      </View>
      {g.models.length > SHOWN ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(!all)} style={({ pressed }) => [{ minHeight: 44, justifyContent: 'center' }, pressed && { opacity: 0.6 }]}>
          <Text style={[styles.small, { color: t.link, fontFamily: font.semibold }]}>{all ? 'Show fewer' : `Show all ${g.models.length}`}</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}
