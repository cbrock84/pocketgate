import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { normalizeBaseUrl } from '../core/url';
import { gatewayFor, useGatewayContext } from '../platform/GatewayProvider';
import { mono, useTheme } from '../ui/theme';

export default function Connect() {
  const t = useTheme();
  const { activate } = useGatewayContext();
  const [address, setAddress] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const check = normalizeBaseUrl(address);

  async function connect() {
    if (!check.ok) return setMessage({ text: check.message, error: true });
    if (apiKey.trim() === '') return setMessage({ text: 'Enter the API_SERVER_KEY from ~/.hermes/.env.', error: true });
    setBusy(true);
    setMessage(null);
    const profile = { mode: 'hermes' as const, baseUrl: check.baseUrl, apiKey: apiKey.trim() };
    const report = await gatewayFor(profile).testConnection();
    setBusy(false);
    if (!report.ok) return setMessage({ text: report.message, error: true });
    await activate(profile);
    router.replace('/sessions');
  }

  const input = [styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.surface }];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text style={[styles.label, { color: t.text }]}>Gateway address</Text>
        <TextInput
          value={address}
          onChangeText={setAddress}
          placeholder="https://my-box.tailnet.ts.net"
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          textContentType="URL"
          style={input}
        />
        {check.ok && check.insecure ? (
          <Text style={[styles.hint, { color: t.error }]}>
            Plain http:// sends your key unencrypted. Use it only on a private network such as Tailscale.
          </Text>
        ) : null}

        <Text style={[styles.label, { color: t.text }]}>API key</Text>
        <TextInput
          value={apiKey}
          onChangeText={setApiKey}
          placeholder="API_SERVER_KEY"
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          textContentType="password"
          style={input}
        />
        <Text style={[styles.hint, { color: t.muted }]}>Stored only in this device’s secure keychain.</Text>

        <View style={[styles.box, { borderColor: t.border, backgroundColor: t.surface }]}>
          <Text style={[styles.boxTitle, { color: t.text }]}>Server setup</Text>
          <Text style={[styles.hint, { color: t.muted }]}>In ~/.hermes/.env on the machine running Hermes:</Text>
          <Text selectable style={[styles.code, mono, { color: t.text, backgroundColor: t.code }]}>
            {'API_SERVER_ENABLED=true\nAPI_SERVER_KEY=<a long random key>'}
          </Text>
          <Text style={[styles.hint, { color: t.muted }]}>
            Then run hermes gateway. It listens on 127.0.0.1:8642, so expose it to your phone with Tailscale (for
            example, tailscale serve 8642) or a LAN bind.
          </Text>
        </View>

        <Text style={[styles.hint, { color: t.muted }]}>
          Your messages go to your own Hermes server and from there to whichever AI model provider you configured
          there. Pocketgate does not collect or relay them.
        </Text>

        {message ? <Text style={[styles.hint, { color: message.error ? t.error : t.text }]}>{message.text}</Text> : null}

        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={connect}
          style={[styles.primary, { backgroundColor: t.accent, opacity: busy ? 0.6 : 1 }]}
        >
          {busy ? <ActivityIndicator color={t.accentText} /> : <Text style={[styles.primaryText, { color: t.accentText }]}>Test and connect</Text>}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 20, gap: 8 },
  label: { fontSize: 15, fontWeight: '600', marginTop: 12 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  hint: { fontSize: 13, lineHeight: 18 },
  box: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8, marginVertical: 12 },
  boxTitle: { fontSize: 15, fontWeight: '700' },
  code: { fontSize: 13, padding: 8, borderRadius: 6 },
  primary: { borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginTop: 16 },
  primaryText: { fontSize: 17, fontWeight: '700' },
});
