import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { signIn, type DashboardTokens } from '../core/dashboardAuth';
import { detectTransport } from '../core/detect';
import type { SavedGateway } from '../core/gatewayBook';
import { normalizeBaseUrl } from '../core/url';
import { gatewayFor, pkce, streamingFetch, useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { useReduceMotion } from '../ui/motion';
import { themed, useTheme, font, largeTitle, mono, radius } from '../ui/theme';

type StepIndex = 0 | 1 | 2;

export default function Connect() {
  const styles = useStyles();
  const t = useTheme();
  const { connect: save } = useGatewayContext();
  const reduceMotion = useReduceMotion();
  const [step, setStep] = useState<StepIndex>(0);
  const [address, setAddress] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [name, setName] = useState('');
  // D13: a dashboard reachable from the network asks for the username and password of its web page.
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const go = (next: StepIndex) => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setStep(next);
  };

  async function connect() {
    const check = normalizeBaseUrl(address);
    if (!check.ok) return setMessage(check.message);
    if (needsSignIn && (username.trim() === '' || password === '')) return setMessage('Enter the username and password.');
    setBusy(true);
    setMessage(null);
    try {
      // D11: the server says which kind it is; the person is never asked.
      const detected = await detectTransport(streamingFetch, check.baseUrl);
      if (!detected.ok) return setMessage(detected.message);
      let saved: Omit<SavedGateway, 'id' | 'name'>;
      if (detected.transport === 'dashboard' && detected.signIn) {
        if (!needsSignIn) {
          if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setNeedsSignIn(true);
          return setMessage('This dashboard asks you to sign in. Use the username and password of its web page.');
        }
        const tokens = await signIn({ baseUrl: check.baseUrl, fetch: streamingFetch, pkce, username: username.trim(), password });
        setPassword('');
        saved = {
          baseUrl: check.baseUrl,
          secret: tokens.accessToken,
          transport: 'dashboard',
          login: { refreshToken: tokens.refreshToken, provider: tokens.provider, username: username.trim() },
        };
      } else {
        // Asked only once the server shows it is not a sign-in dashboard.
        if (apiKey.trim() === '') return setMessage('Enter the session token (or API key) from ~/.hermes/.env.');
        saved = { baseUrl: check.baseUrl, secret: apiKey.trim(), transport: detected.transport };
      }
      // A refresh during the check rotates the tokens; keep the newest pair.
      let latest: DashboardTokens | null = null;
      const probe = gatewayFor(saved, (t) => {
        latest = t;
      });
      const report = await probe.testConnection();
      probe.dispose?.();
      if (!report.ok) return setMessage(report.message);
      const renewed = latest as DashboardTokens | null;
      if (renewed && saved.login) {
        saved = { ...saved, secret: renewed.accessToken, login: { ...saved.login, refreshToken: renewed.refreshToken, provider: renewed.provider } };
      }
      await save({ ...saved, name: name.trim() });
      router.replace('/sessions');
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          Connect your gateway
        </Text>
        <Text style={styles.lede}>Three steps. The first two happen on the machine that runs your agent.</Text>

        <Step index={0} current={step} title="Turn on remote access" onOpen={() => go(0)}>
          <Text style={styles.body}>
            Recommended: the Hermes dashboard. It adds search and keeps chats going when the connection drops. Add this
            line to ~/.hermes/.env, then run hermes dashboard.
          </Text>
          <Code>{'HERMES_DASHBOARD_SESSION_TOKEN=<a long random token>'}</Code>
          <Text style={styles.body}>
            A dashboard on a public address asks for the username and password of its web page instead.
          </Text>
          <Text style={styles.body}>Or use the API server (Basic mode), then restart with hermes gateway:</Text>
          <Code>{'API_SERVER_ENABLED=true\nAPI_SERVER_KEY=<a long random key>'}</Code>
          <Button label="Done" variant="quiet" compact onPress={() => go(1)} />
        </Step>

        <Step index={1} current={step} title="Give it an HTTPS address" onOpen={() => go(1)}>
          <Text style={styles.body}>
            The dashboard listens on 127.0.0.1:9119 (the API server on 8642). Tailscale gives it an address your phone
            can reach, with a valid certificate:
          </Text>
          <Code>{'tailscale serve 9119'}</Code>
          <Text style={styles.body}>Pocketgate only connects over https://, so your token is always encrypted.</Text>
          <Button label="Done" variant="quiet" compact onPress={() => go(2)} />
        </Step>

        <Step index={2} current={step} title="Connect this phone" onOpen={() => go(2)}>
          <Text style={styles.label}>Gateway address</Text>
          <TextInput
            value={address}
            onChangeText={(v) => {
              setAddress(v);
              setNeedsSignIn(false);
            }}
            placeholder="https://my-box.tailnet.ts.net"
            placeholderTextColor={t.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            style={styles.input}
          />
          {needsSignIn ? (
            <>
              <Text style={styles.label}>Username</Text>
              <TextInput
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="username"
                autoComplete="username"
                style={styles.input}
              />
              <Text style={styles.label}>Password</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                textContentType="password"
                autoComplete="password"
                style={styles.input}
              />
              <Text style={styles.hint}>
                Your password goes only to this dashboard and is not saved. Pocketgate keeps the sign-in in this
                device’s secure keychain.
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.label}>Session token or API key</Text>
              <TextInput
                value={apiKey}
                onChangeText={setApiKey}
                placeholder="From ~/.hermes/.env"
                placeholderTextColor={t.muted}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                textContentType="password"
                style={styles.input}
              />
              <Text style={styles.hint}>
                Leave it empty for a dashboard with a sign-in page. Stored only in this device’s secure keychain.
              </Text>
            </>
          )}
          <Text style={styles.label}>Name (optional)</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Home, VPS…"
            placeholderTextColor={t.muted}
            autoCorrect={false}
            maxLength={40}
            style={styles.input}
          />
          {message ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {message}
            </Text>
          ) : null}
          <Button label="Test and connect" variant="amber" busy={busy} onPress={connect} />
        </Step>

        <Text style={styles.hint}>
          Your messages go to your own server and from there to the AI model provider you configured. Pocketgate does
          not collect or relay them.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Step({
  index,
  current,
  title,
  onOpen,
  children,
}: {
  index: StepIndex;
  current: StepIndex;
  title: string;
  onOpen(): void;
  children: ReactNode;
}) {
  const styles = useStyles();
  const t = useTheme();
  const done = index < current;
  const active = index === current;
  // Amber marks only what needs the person now: the final, connecting step.
  const activeBorder = index === 2 ? t.amberOutline : t.accent;
  return (
    <View
      style={[
        styles.step,
        active && { borderColor: activeBorder, backgroundColor: t.surface },
        done && { borderColor: t.divider },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: active }}
        accessibilityLabel={`Step ${index + 1} of 3, ${title}${done ? ', done' : ''}`}
        onPress={onOpen}
        style={styles.stepHead}
      >
        <View
          style={[
            styles.badge,
            done && { backgroundColor: t.successBg, borderColor: t.successBg },
            active && { borderColor: activeBorder },
          ]}
        >
          <Text style={[styles.badgeText, done && { color: t.success }, active && { color: activeBorder }]}>
            {done ? '✓' : index + 1}
          </Text>
        </View>
        <Text style={[styles.stepTitle, !active && !done && { color: t.muted }]}>{title}</Text>
      </Pressable>
      {active ? <View style={styles.stepBody}>{children}</View> : null}
    </View>
  );
}

function Code({ children }: { children: string }) {
  const styles = useStyles();
  return (
    <Text selectable style={[styles.code, mono]}>
      {children}
    </Text>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  flex: { flex: 1, backgroundColor: t.bg },
  screen: { padding: 20, gap: 12, paddingBottom: 48 },
  title: { ...largeTitle, color: t.text },
  lede: { fontSize: 16, lineHeight: 24, color: t.muted, marginBottom: 6 },
  step: { borderWidth: 1.5, borderColor: t.border, borderRadius: radius.card, padding: 16 },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 },
  badge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: t.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: font.bold, fontSize: 14, color: t.muted },
  stepTitle: { flex: 1, fontFamily: font.bold, fontSize: 17, color: t.text },
  stepBody: { gap: 10, marginTop: 14 },
  body: { fontSize: 15, lineHeight: 22, color: t.text },
  label: { fontFamily: font.semibold, fontSize: 14, color: t.muted, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: radius.input,
    backgroundColor: t.bg,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: t.text,
  },
  hint: { fontSize: 13, lineHeight: 19, color: t.muted },
  error: { fontSize: 14, lineHeight: 20, color: t.error },
  code: { fontSize: 13, lineHeight: 20, color: t.codeText, backgroundColor: t.codeBg, borderRadius: radius.input, padding: 12 },
  }),
);
