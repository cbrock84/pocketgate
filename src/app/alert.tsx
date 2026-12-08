import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { alertLinkTarget } from '../core/hostAlerts';
import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { themed } from '../ui/theme';

/**
 * Where a tapped host alert lands (D59): `pocketgate://alert?g=<alert id>&s=<chat>`.
 * The link only navigates. It picks the saved gateway whose plugin made it and
 * opens the chat, where Allow still needs the hold and, when on, Face ID.
 */
export default function AlertLink() {
  const styles = useStyles();
  const params = useLocalSearchParams<{ g?: string; s?: string }>();
  const { book, state, switchTo } = useGatewayContext();
  const [problem, setProblem] = useState<string | null>(null);
  const target = alertLinkTarget(params, book);
  const activeId = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway.id : null;

  useEffect(() => {
    if ('error' in target) {
      setProblem(target.error);
      return;
    }
    if (activeId !== target.gatewayId) {
      void switchTo(target.gatewayId); // re-renders with the new gateway ready; this effect runs again
      return;
    }
    router.replace('/sessions');
    if (target.sessionId) router.push(`/chat/${encodeURIComponent(target.sessionId)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, 'error' in target ? target.error : target.gatewayId]);

  return (
    <View style={styles.screen}>
      {problem ? (
        <>
          <Text style={styles.text}>{problem}</Text>
          <Button label="Open Pocketgate" onPress={() => router.replace('/')} />
        </>
      ) : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.bg, padding: 24, gap: 16, justifyContent: 'center' },
    text: { fontSize: 16, lineHeight: 23, color: t.text, textAlign: 'center' },
  }),
);
