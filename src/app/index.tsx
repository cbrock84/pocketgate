import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { bookIsFull, GATEWAY_LIMIT_MESSAGE, hostOf } from '../core/gatewayBook';
import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { GateGlyph } from '../ui/GateGlyph';
import { themed, useTheme, font, largeTitle, radius } from '../ui/theme';

export default function Welcome() {
  const styles = useStyles();
  const t = useTheme();
  const { state, book, switchTo, enterDemo, retryLoad } = useGatewayContext();
  const [error, setError] = useState<string | null>(null);

  // Once the gateway is ready this screen redirects to Chats (below), so a success needs no navigation here.
  // A failure is the keychain refusing the write: say so instead of a button that does nothing.
  const open = (work: Promise<void>) => {
    setError(null);
    work.catch(() => setError('Couldn’t open it. Unlock this device and try again.'));
  };

  if (state.status === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }
  if (state.status === 'ready') return <Redirect href="/sessions" />;
  // The saved gateways could not be read: not an empty start screen, whose Connect or demo would replace them.
  if (state.status === 'locked') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={[styles.screen, styles.lockedScreen]}>
          <GateGlyph size={56} />
          <Text accessibilityRole="header" style={styles.lockedTitle}>
            Unlock this device to load your gateways.
          </Text>
          <Text style={styles.p}>Your saved gateways are kept in this device’s keychain, which opens once the device has been unlocked.</Text>
          <Button label="Try again" variant="secondary" onPress={retryLoad} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      {/* Scrolls, so several saved gateways or large text never push the buttons off a small screen. */}
      <ScrollView contentContainerStyle={styles.screen} alwaysBounceVertical={false}>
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
        {book.gateways.map((g) => (
          <Pressable
            key={g.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${g.name}`}
            onPress={() => open(switchTo(g.id))}
            style={({ pressed }) => [styles.saved, pressed && { opacity: 0.8 }]}
          >
            <Text style={styles.savedName} numberOfLines={1}>
              {g.name}
            </Text>
            <Text style={styles.savedHost} numberOfLines={1}>
              {hostOf(g.baseUrl)}
            </Text>
          </Pressable>
        ))}
        <Button
          label={book.gateways.length > 0 ? 'Add another gateway' : 'Connect my gateway'}
          variant={book.gateways.length > 0 ? 'secondary' : undefined}
          onPress={() => (bookIsFull(book) ? setError(GATEWAY_LIMIT_MESSAGE) : router.push('/connect'))}
        />
        <Button
          label="Try the demo"
          variant="secondary"
          onPress={() => open(enterDemo())}
        />
        {error ? (
          <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <Text style={styles.small}>Not affiliated with or endorsed by Nous Research. Hermes Agent is their project.</Text>
      </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg },
  safe: { flex: 1, backgroundColor: t.bg },
  screen: { flexGrow: 1, padding: 24, gap: 32, justifyContent: 'space-between' },
  body: { marginTop: 56, gap: 10 },
  lockedScreen: { justifyContent: 'center', gap: 16 },
  lockedTitle: { fontFamily: font.bold, fontSize: 22, lineHeight: 28, color: t.text },
  error: { fontSize: 14, lineHeight: 20, color: t.error, textAlign: 'center' },
  title: { ...largeTitle, color: t.text, marginTop: 18 },
  subtitle: { fontFamily: font.semibold, fontSize: 16, color: t.muted },
  p: { fontSize: 17, lineHeight: 26, color: t.text, marginTop: 14 },
  small: { fontSize: 13, lineHeight: 18, color: t.muted, textAlign: 'center', marginTop: 4 },
  actions: { gap: 12 },
  saved: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 18, paddingVertical: 14, gap: 2 },
  savedName: { fontFamily: font.bold, fontSize: 17, color: t.text },
  savedHost: { fontSize: 14, color: t.muted },
  }),
);
