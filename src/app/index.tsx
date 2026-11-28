import { Redirect, router } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { GateGlyph } from '../ui/GateGlyph';
import { themed, useTheme, font, largeTitle } from '../ui/theme';

export default function Welcome() {
  const styles = useStyles();
  const t = useTheme();
  const { state, activate } = useGatewayContext();

  if (state.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }
  if (state.status === 'ready') return <Redirect href="/sessions" />;

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.body}>
        <GateGlyph size={56} />
        <Text accessibilityRole="header" style={styles.title}>
          Pocketgate
        </Text>
        <Text style={styles.subtitle}>Unofficial Hermes Agent client</Text>
        <Text style={styles.p}>
          Talk to the agent you run yourself, and decide what it may do. Pocketgate connects straight to your gateway.
          There is no Pocketgate account and no Pocketgate server.
        </Text>
      </View>
      <View style={styles.actions}>
        <Button label="Connect my gateway" onPress={() => router.push('/connect')} />
        <Button
          label="Try the demo"
          variant="secondary"
          onPress={() => activate({ mode: 'demo' }).then(() => router.replace('/sessions'))}
        />
        <Text style={styles.small}>Not affiliated with or endorsed by Nous Research. Hermes Agent is their project.</Text>
      </View>
    </SafeAreaView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg },
  screen: { flex: 1, padding: 24, justifyContent: 'space-between', backgroundColor: t.bg },
  body: { marginTop: 56, gap: 10 },
  title: { ...largeTitle, color: t.text, marginTop: 18 },
  subtitle: { fontFamily: font.semibold, fontSize: 16, color: t.muted },
  p: { fontSize: 17, lineHeight: 26, color: t.text, marginTop: 14 },
  small: { fontSize: 13, lineHeight: 18, color: t.muted, textAlign: 'center', marginTop: 4 },
  actions: { gap: 12 },
  }),
);
