import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { themed, useTheme, font, radius } from '../ui/theme';

export default function Settings() {
  const styles = useStyles();
  const t = useTheme();
  const { state, signOut } = useGatewayContext();
  const profile = state.status === 'ready' ? state.profile : null;

  return (
    <View style={styles.screen}>
      <View style={styles.card}>
        <Text style={styles.label}>Connected to</Text>
        <Text selectable style={styles.value}>
          {profile?.mode === 'hermes' ? profile.baseUrl : 'Demo mode (no server)'}
        </Text>
      </View>

      <Button
        variant="secondary"
        label={profile?.mode === 'hermes' ? 'Disconnect and forget key' : 'Leave demo mode'}
        onPress={() => signOut().then(() => router.replace('/'))}
      />

      <Text style={styles.small}>
        Pocketgate {Constants.expoConfig?.version ?? ''} is free, open-source (MIT), and not affiliated with Nous
        Research. It talks only to the gateway above and collects no data.
      </Text>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL('https://github.com/cbrock84/pocketgate')}>
        <Text style={[styles.small, { color: t.link }]}>Source code on GitHub</Text>
      </Pressable>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  screen: { flex: 1, padding: 20, gap: 16, backgroundColor: t.bg },
  card: { backgroundColor: t.surface, borderRadius: radius.card, padding: 18, gap: 6 },
  label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
  value: { fontFamily: font.semibold, fontSize: 16, color: t.text },
  small: { fontSize: 13, lineHeight: 19, color: t.muted },
  }),
);
