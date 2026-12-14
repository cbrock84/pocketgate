import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { quickActionTarget } from '../core/quickActions';
import { useGatewayContext } from '../platform/GatewayProvider';
import { setPendingQuick } from '../platform/quickActions';
import { themed } from '../ui/theme';

/**
 * Where a Home Screen quick action lands (1.2.x, D96): `pocketgate://quick?a=new-chat`
 * or `?a=needs-you`. Any app can open the link, so it only navigates: to the
 * Chats list once a gateway is ready, which then starts a chat or shows Needs
 * you. Signed out, or anything else in the link, and it goes to the start screen.
 * Nothing here creates a chat: New chat opens the list with its New chat button
 * focused, and the person taps it.
 */
export default function QuickLink() {
  const styles = useStyles();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const { state } = useGatewayContext();
  const action = quickActionTarget(params);

  useEffect(() => {
    if (state.status === 'loading') return;
    if (router.canDismiss()) router.dismissAll();
    if (state.status !== 'ready' || !action) {
      router.replace('/');
      return;
    }
    // Handed over in memory, not as a route param: a param could be written into any link.
    setPendingQuick(action);
    router.replace('/sessions');
  }, [state.status, action]);

  return <View style={styles.screen} />;
}

const useStyles = themed((t) => StyleSheet.create({ screen: { flex: 1, backgroundColor: t.bg } }));
