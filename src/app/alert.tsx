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
 * A tapped approval alert from a saved gateway that is not open comes here too,
 * as `?gateway=<saved id>&s=<chat>` (D121), and is asked about the same way.
 */
export default function AlertLink() {
  const styles = useStyles();
  const params = useLocalSearchParams<{ g?: string; gateway?: string; s?: string }>();
  const { book, state, switchTo, openProblem } = useGatewayContext();
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const open = (gatewayId: string) => {
    setAsk(null);
    // Re-renders with the new gateway ready, and the effect runs again.
    // Saved but not opened (bad address or key) sets openProblem; the effect below then goes to the
    // start screen, which offers to update the gateway.
    switchTo(gatewayId).catch(() => setProblem('Couldn’t open that gateway. Unlock this device and try again.'));
  };
  const askName = ask ? (book.gateways.find((g) => g.id === ask)?.name ?? 'another gateway') : '';
  const target = alertLinkTarget(params, book);
  const activeId = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway.id : null;

  useEffect(() => {
    if (openProblem !== null && !activeId && !ask) {
      router.replace('/');
      return;
    }
    if ('error' in target) {
      setProblem(target.error);
      return;
    }
    if (activeId !== target.gatewayId) {
      // The alert id is not secret (the alert service sees it), so a link never swaps away from
      // a connected gateway without asking.
      if (activeId) {
        setAsk(target.gatewayId);
        return;
      }
      open(target.gatewayId);
      return;
    }
    if (router.canDismiss()) router.dismissAll();
    router.replace('/sessions');
    if (target.sessionId) router.push(`/chat/${encodeURIComponent(target.sessionId)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, openProblem, 'error' in target ? target.error : target.gatewayId]);

  return (
    <View style={styles.screen}>
      {ask && !problem ? (
        <>
          <Text style={styles.text}>{`This alert is from ${askName}. Switch to it?`}</Text>
          <Button label={`Switch to ${askName}`} onPress={() => open(ask)} />
          <Button label="Stay here" variant="secondary" onPress={() => router.replace('/')} />
        </>
      ) : null}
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
