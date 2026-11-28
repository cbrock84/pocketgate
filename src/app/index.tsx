import { Redirect, router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useGatewayContext } from '../platform/GatewayProvider';
import { useTheme } from '../ui/theme';

export default function Welcome() {
  const t = useTheme();
  const { state, activate } = useGatewayContext();

  if (state.status === 'loading') {
    return (
      <View style={[styles.center, { backgroundColor: t.bg }]}>
        <ActivityIndicator color={t.muted} />
      </View>
    );
  }
  if (state.status === 'ready') return <Redirect href="/sessions" />;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: t.bg }]}>
      <View style={styles.body}>
        <Text style={[styles.title, { color: t.text }]}>Pocketgate</Text>
        <Text style={[styles.subtitle, { color: t.muted }]}>Unofficial Hermes Agent client</Text>
        <Text style={[styles.p, { color: t.text }]}>
          Chat with the Hermes Agent you run yourself. Pocketgate connects straight to your gateway’s API server. There
          is no Pocketgate account and no Pocketgate server.
        </Text>
        <Text style={[styles.small, { color: t.muted }]}>
          Not affiliated with or endorsed by Nous Research. Hermes Agent is their project.
        </Text>
      </View>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/connect')}
          style={[styles.primary, { backgroundColor: t.accent }]}
        >
          <Text style={[styles.primaryText, { color: t.accentText }]}>Connect my gateway</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => activate({ mode: 'demo' }).then(() => router.replace('/sessions'))}
          style={[styles.secondary, { borderColor: t.border }]}
        >
          <Text style={[styles.secondaryText, { color: t.text }]}>Try the demo</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  screen: { flex: 1, padding: 24, justifyContent: 'space-between' },
  body: { marginTop: 48, gap: 12 },
  title: { fontSize: 36, fontWeight: '800' },
  subtitle: { fontSize: 17, marginTop: -6 },
  p: { fontSize: 16, lineHeight: 23, marginTop: 12 },
  small: { fontSize: 13, lineHeight: 18 },
  actions: { gap: 12 },
  primary: { borderRadius: 12, paddingVertical: 15, alignItems: 'center' },
  primaryText: { fontSize: 17, fontWeight: '700' },
  secondary: { borderRadius: 12, paddingVertical: 15, alignItems: 'center', borderWidth: 1 },
  secondaryText: { fontSize: 17, fontWeight: '600' },
});
