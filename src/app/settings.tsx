import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGatewayContext } from '../platform/GatewayProvider';
import { useTheme } from '../ui/theme';

export default function Settings() {
  const t = useTheme();
  const { state, signOut } = useGatewayContext();
  const profile = state.status === 'ready' ? state.profile : null;

  return (
    <View style={styles.screen}>
      <Text style={[styles.label, { color: t.muted }]}>Connected to</Text>
      <Text selectable style={[styles.value, { color: t.text }]}>
        {profile?.mode === 'hermes' ? profile.baseUrl : 'Demo mode (no server)'}
      </Text>

      <Pressable
        accessibilityRole="button"
        onPress={() => signOut().then(() => router.replace('/'))}
        style={[styles.button, { borderColor: t.border }]}
      >
        <Text style={{ color: t.error, fontSize: 16, fontWeight: '600' }}>
          {profile?.mode === 'hermes' ? 'Disconnect and forget key' : 'Leave demo mode'}
        </Text>
      </Pressable>

      <Text style={[styles.small, { color: t.muted }]}>
        Pocketgate {Constants.expoConfig?.version ?? ''} is free, open-source (MIT), and not affiliated with Nous
        Research. It talks only to the gateway above and collects no data.
      </Text>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL('https://github.com/cbrock84/pocketgate')}>
        <Text style={[styles.small, { color: t.accent }]}>Source code on GitHub</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 10 },
  label: { fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.5 },
  value: { fontSize: 16 },
  button: { borderWidth: 1, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginVertical: 16 },
  small: { fontSize: 13, lineHeight: 18 },
});
