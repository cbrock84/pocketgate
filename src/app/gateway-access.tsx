import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';

import { accessFromForm, formFromAccess, isEmptyAccess, type AccessForm } from '../core/gatewayAccess';
import { hostOf } from '../core/gatewayBook';
import { READABLE_WIDTH } from '../core/layout';
import { useGatewayContext } from '../platform/GatewayProvider';
import { AccessEditor } from '../ui/AccessEditor';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { font, themed } from '../ui/theme';

/**
 * Proxy sign-in for one saved gateway (D98, D103): a Cloudflare Access service
 * token and custom headers, kept with the gateway in the keychain and sent only
 * to its address. Saving reopens the gateway if it is the one in use.
 */
export default function GatewayAccessScreen() {
  const styles = useStyles();
  const headerHeight = useHeaderHeight();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { book, setAccess } = useGatewayContext();
  const gateway = book.gateways.find((g) => g.id === id) ?? null;
  const [form, setForm] = useState<AccessForm>(() => formFromAccess(gateway?.access));
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!gateway) {
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <Text style={styles.body}>This gateway is no longer saved.</Text>
      </ScrollView>
    );
  }
  const g = gateway;

  async function save(next: AccessForm) {
    const result = accessFromForm(g.access, next);
    if (!result.ok) {
      haptic.error();
      return setMessage(result.message);
    }
    setBusy(true);
    setMessage(null);
    try {
      await setAccess(g.id, result.access);
      haptic.success();
      router.back();
    } catch {
      haptic.error();
      setMessage('Couldn’t save that. Unlock this device and try again.');
    } finally {
      setBusy(false);
    }
  }

  function removeAll() {
    Alert.alert(`Remove proxy sign-in for ${g.name}?`, 'Pocketgate stops sending these headers to this gateway.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void save({ cloudflare: { on: false, clientId: '', clientSecret: '' }, headers: [] }) },
    ]);
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {g.name}
        </Text>
        <Text selectable style={styles.small}>
          {hostOf(g.baseUrl)}
        </Text>
        <Text style={styles.body}>
          For a gateway behind Cloudflare Access or another sign-in proxy. These are kept in this device’s secure keychain
          and sent only to this gateway’s address, never to another gateway or anywhere else. Your gateway sign-in stays
          as it is.
        </Text>
        <AccessEditor form={form} onChange={setForm} saved={g.access} />
        {message ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {message}
          </Text>
        ) : null}
        <Button label="Save" busy={busy} disabled={busy} onPress={() => void save(form)} />
        {!isEmptyAccess(g.access) ? <Button label="Remove proxy sign-in" variant="quiet" disabled={busy} onPress={removeAll} /> : null}
        <Text style={styles.small}>
          After saving, use Check connection in Settings to see that the gateway answers through the proxy.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, gap: 12, paddingBottom: 48, width: '100%', maxWidth: READABLE_WIDTH, alignSelf: 'center' },
    title: { fontFamily: font.bold, fontSize: 22, color: t.text },
    body: { fontSize: 15, lineHeight: 22, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    error: { fontSize: 14, lineHeight: 20, color: t.error },
  }),
);
