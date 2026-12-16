import { useState } from 'react';
import { Text, View } from 'react-native';

import { LOG_FILES, LOG_LEVELS, type LogFile, type LogLevel } from '../../core/gatewayInfo';
import { BasicModeNotice, Card, DemoNote, Loading, Notice, NotServed, Segmented, ServerPage, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { mono, useTheme } from '../../ui/theme';

/** Recent log lines, newest first, read-only (1.4, D82). At most a few hundred are held; credential-shaped text is hidden. */
export default function GatewayLogs() {
  const { server, demo } = useServerSource();
  const styles = useServerStyles();
  const t = useTheme();
  const [file, setFile] = useState<LogFile>('agent');
  const [level, setLevel] = useState<LogLevel>('ALL');
  const [view, reload] = usePoll(() => (server?.info ? server.info.logs({ file, level }) : Promise.resolve(null)), null, [server, file, level]);

  if (!server) return <ServerPage><BasicModeNotice what="Logs" /></ServerPage>;
  const v = view.status === 'ok' ? view.value : null;
  const color = (l: string | null) => (l === 'ERROR' || l === 'CRITICAL' ? t.error : l === 'DEBUG' ? t.muted : t.text);

  return (
    <ServerPage onRefresh={reload}>
      {demo ? <DemoNote /> : null}
      {view.status === 'ok' && !v ? (
        <NotServed what="logs" />
      ) : (
        <>
          <Segmented options={LOG_FILES} value={file} onChange={setFile} />
          <Segmented options={LOG_LEVELS} value={level} onChange={setLevel} />
        </>
      )}
      {view.status === 'loading' ? <Loading label="Loading logs" /> : null}
      {view.status === 'error' ? <Notice title="Couldn’t load logs" body={view.message} /> : null}
      {view.status === 'ok' && view.staleError ? <Notice title="These logs are out of date" body={view.staleError} /> : null}
      {v && v.lines.length === 0 ? <Text style={styles.small}>No lines at this level.</Text> : null}
      {v && v.lines.length > 0 ? (
        <Card>
          <View style={{ gap: 8 }}>
            {v.lines.map((line, i) => (
              <Text key={i} selectable style={{ ...mono, fontSize: 12, lineHeight: 17, color: color(line.level) }}>
                {line.text}
              </Text>
            ))}
          </View>
        </Card>
      ) : null}
      {v ? <Text style={styles.small}>Newest first. Pull to refresh.</Text> : null}
    </ServerPage>
  );
}
