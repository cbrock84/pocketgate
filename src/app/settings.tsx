import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { hostOf, type SavedGateway } from '../core/gatewayBook';
import { READABLE_WIDTH } from '../core/layout';
import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { themed, useTheme, font, radius } from '../ui/theme';

export default function Settings() {
  const styles = useStyles();
  const t = useTheme();
  const { state, book, switchTo, forget, signOut } = useGatewayContext();
  const profile = state.status === 'ready' ? state.profile : null;
  const activeId = profile?.mode === 'hermes' ? profile.gateway.id : null;

  const confirmForget = (g: SavedGateway) =>
    Alert.alert(
      g.login ? `Sign this device out of ${g.name}?` : `Forget ${g.name}?`,
      g.login
        ? 'The server ends this device’s sign-in, and it is removed from this device. Chats stay on the server.'
        : 'Its key is removed from this device. Chats stay on the server.',
      [
      { text: 'Cancel', style: 'cancel' },
      {
        text: g.login ? 'Sign out' : 'Forget',
        style: 'destructive',
        onPress: () =>
          void forget(g.id).then(() => {
            if (g.id === activeId) router.replace('/');
          }),
      },
    ]);

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.screen}>
      <Text accessibilityRole="header" style={styles.label}>
        Gateways
      </Text>
      <View style={styles.card}>
        {book.gateways.length === 0 ? <Text style={styles.small}>None saved yet.</Text> : null}
        {book.gateways.map((g, i) => {
          const active = g.id === activeId;
          return (
            <View key={g.id} style={[styles.row, i > 0 && styles.rowDivider]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${g.name}, ${g.transport === 'dashboard' ? 'dashboard' : 'basic mode'}${active ? ', in use' : ''}`}
                accessibilityHint={active ? undefined : 'Switches to this gateway'}
                onPress={() => (active ? undefined : void switchTo(g.id).then(() => router.replace('/sessions')))}
                style={styles.rowMain}
              >
                <View style={[styles.dot, { backgroundColor: active ? t.accent : 'transparent', borderColor: active ? t.accent : t.border }]} />
                <View style={styles.rowText}>
                  <Text style={styles.value} numberOfLines={1}>
                    {g.name}
                  </Text>
                  <Text selectable style={styles.small} numberOfLines={1}>
                    {hostOf(g.baseUrl)} · {g.transport === 'dashboard' ? 'Dashboard' : 'Basic'}
                  </Text>
                </View>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`${g.login ? 'Sign out of' : 'Forget'} ${g.name}`} hitSlop={8} onPress={() => confirmForget(g)}>
                <Text style={[styles.small, { color: t.error }]}>{g.login ? 'Sign out' : 'Forget'}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      <Button label="Add a gateway" variant="secondary" onPress={() => router.push('/connect')} />
      {profile?.mode === 'demo' ? (
        <Button label="Leave demo mode" variant="quiet" onPress={() => signOut().then(() => router.replace('/'))} />
      ) : null}

      <Text style={styles.small}>
        Basic mode uses the gateway API server. The dashboard adds search and survives dropped connections; Basic mode
        will be reviewed for removal in mid-2027.
      </Text>
      <Text style={styles.small}>
        Pocketgate {Constants.expoConfig?.version ?? ''} is free, open-source (MIT), and not affiliated with Nous
        Research. It talks only to your gateways and collects no data.
      </Text>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL('https://github.com/cbrock84/pocketgate')}>
        <Text style={[styles.small, { color: t.link }]}>Source code on GitHub</Text>
      </Pressable>
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, gap: 16, width: '100%', maxWidth: READABLE_WIDTH, alignSelf: 'center' },
    card: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
    rowText: { flex: 1, gap: 2 },
    dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    value: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
  }),
);
