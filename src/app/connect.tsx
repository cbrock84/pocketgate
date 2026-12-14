import * as Clipboard from 'expo-clipboard';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, LayoutAnimation, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { signIn, type DashboardTokens } from '../core/dashboardAuth';
import { isConnectLink, prefillFromLink } from '../core/connectLink';
import { detectTransport } from '../core/detect';
import { accessFromDraft, draftAt, editDraft, emptyDraft, type AccessDraft, type GatewayAccess } from '../core/gatewayAccess';
import { addressTakenBy, addressTakenMessage, canSaveGateway, GATEWAY_LIMIT_MESSAGE, nameTakenBy, nameTakenMessage, pairingName, type SavedGateway } from '../core/gatewayBook';
import { hasPairingParams, outsideLinkNotice, parsePairing, reviewPairing, type Pairing } from '../core/pairing';
import { normalizeBaseUrl } from '../core/url';
import { fetchFor, gatewayFor, pkce, useGatewayContext } from '../platform/GatewayProvider';
import { AccessEditor } from '../ui/AccessEditor';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { useReduceMotion } from '../ui/motion';
import { QrScanner } from '../ui/QrScanner';
import { themed, useTheme, font, largeTitle, mono, radius } from '../ui/theme';

/** D63: Android ships without ML Kit, so it pairs by pasting the code instead of scanning it. */
const CAN_SCAN = Platform.OS !== 'android';
const SCAN_FALLBACK = 'Hold the phone closer, or run pocketgate-pair --text on your gateway, copy the code and tap Paste a code.';

type StepIndex = 0 | 1 | 2;

const PAIR_COMMAND =
  'curl -fsSLO https://raw.githubusercontent.com/cbrock84/pocketgate/main/tools/pocketgate-pair.py\npython3 pocketgate-pair.py --url https://<your dashboard address>' + (CAN_SCAN ? '' : ' --text');

export default function Connect() {
  const styles = useStyles();
  const t = useTheme();
  const { connect: save, book, state } = useGatewayContext();
  // Read when work starts, not when it was set up: a pairing code is spent by the sign-in.
  const lockedRef = useRef(state.status === 'locked');
  lockedRef.current = state.status === 'locked';
  const reduceMotion = useReduceMotion();
  const headerHeight = useHeaderHeight();
  const params = useLocalSearchParams<Record<string, string>>();
  // Opened from a gateway's menu in Settings: the saved entry is replaced, even at a new address.
  // A pairing link or an address link never edits a saved entry, whatever it carries (D31, D104).
  const fromLink = hasPairingParams(params) || isConnectLink(params);
  const editing = typeof params.edit === 'string' && !fromLink ? (book.gateways.find((g) => g.id === params.edit) ?? null) : null;
  const [scanning, setScanning] = useState(false);
  const [manual, setManual] = useState(editing !== null);
  const [setup, setSetup] = useState(false);
  const [step, setStep] = useState<StepIndex>(0);
  const [address, setAddress] = useState(editing?.baseUrl ?? '');
  const [apiKey, setApiKey] = useState('');
  const [name, setName] = useState(editing?.name ?? '');
  // D13: a dashboard reachable from the network asks for the username and password of its web page.
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [needsKey, setNeedsKey] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // D103: a Cloudflare Access token or proxy headers, for a gateway behind a sign-in proxy. The form follows
  // the address being connected: until the person changes it, the entry saved at that address keeps its own,
  // whether the address was typed, came from a link or is the one being edited (draftAt).
  const [proxyOpen, setProxyOpen] = useState(false);
  const [accessDraft, setAccessDraft] = useState<AccessDraft>(emptyDraft);
  // The last link handled, so a second, different link opened while this screen is up is not ignored.
  const lastLink = useRef<string | null>(null);
  // D31: a scanned or pasted code waits here until the person confirms. Nothing is sent before that.
  const [pending, setPending] = useState<{ pairing: Pairing; source: 'paste' | 'scan' } | null>(null);

  const animate = () => {
    if (!reduceMotion) LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  };
  const go = (next: StepIndex) => {
    animate();
    setStep(next);
  };

  /**
   * The proxy sign-in to use for an address: what the form says once the person changed it for that saved
   * entry (or for a new address), else what the entry saved at that address has. Saved values are never
   * carried to a different address (D103).
   */
  function accessFor(baseUrl: string): { ok: true; access: GatewayAccess | undefined } | { ok: false; message: string } {
    return accessFromDraft(accessDraft, book.gateways.find((g) => g.baseUrl === baseUrl));
  }

  /** Test a gateway, keep the newest tokens a refresh may have rotated, save it, and open it. */
  async function finish(saved: Omit<SavedGateway, 'id' | 'name'>, label: string) {
    let latest: DashboardTokens | null = null;
    const probe = gatewayFor(saved, (tk) => {
      latest = tk;
    });
    const report = await probe.testConnection();
    probe.dispose?.();
    if (!report.ok) {
      haptic.error();
      return setMessage(report.message);
    }
    const renewed = latest as DashboardTokens | null;
    if (renewed && saved.login) {
      saved = { ...saved, secret: renewed.accessToken, login: { ...saved.login, refreshToken: renewed.refreshToken, provider: renewed.provider } };
    }
    haptic.success();
    await save({ ...saved, name: label.trim() || (editing?.name ?? ''), id: editing?.id });
    // Opened from Settings, a Chats list is already underneath: go back to it rather than stack a second one.
    router.dismissTo('/sessions');
  }

  async function run(work: () => Promise<void>) {
    // The saved gateways could not be read, so the save would be refused after the gateway had been contacted
    // and a pairing code spent. Back to the start screen, which asks for an unlock, before anything is sent.
    if (lockedRef.current) {
      router.replace('/');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** D14: a scanned or pasted code. Nothing to type. */
  function applyPairing(scanned: Pairing) {
    return run(async () => {
      // D102: a fifth gateway is refused before anything is sent, so no sign-in is left unused on it.
      // A code scanned from a saved gateway's edit screen replaces that entry, so it always fits.
      // D113: the code's name is a suggestion nobody typed, and this flow has no name field. One that looks like
      // another saved gateway's is dropped, so the gateway saves under its address (or keeps the name of the entry
      // being edited) and the code is not wasted. It can be renamed in Settings.
      const p = { ...scanned, name: pairingName(book, { id: editing?.id, baseUrl: scanned.baseUrl, name: scanned.name }) };
      if (!canSaveGateway(book, { id: editing?.id, baseUrl: p.baseUrl })) return setMessage(GATEWAY_LIMIT_MESSAGE);
      // Another saved gateway's code scanned on this one's edit screen would leave two entries at one address.
      const taken = addressTakenBy(book, { id: editing?.id, baseUrl: p.baseUrl });
      if (taken) return setMessage(addressTakenMessage(taken));
      const chosen = accessFor(p.baseUrl);
      if (!chosen.ok) return setMessage(chosen.message);
      const access = chosen.access;
      const fetch = fetchFor(p.baseUrl, access);
      if (p.kind === 'tokens') {
        return finish(
          {
            baseUrl: p.baseUrl,
            secret: p.accessToken,
            transport: 'dashboard',
            login: { refreshToken: p.refreshToken, provider: p.provider, username: p.username },
            access,
          },
          p.name,
        );
      }
      const detected = await detectTransport(fetch, p.baseUrl);
      if (!detected.ok) return setMessage(detected.message);
      if (p.kind === 'key') {
        if (detected.transport === 'dashboard' && detected.signIn) {
          return setMessage('This dashboard needs a sign-in code. On your gateway, run pocketgate-pair without --key.');
        }
        return finish({ baseUrl: p.baseUrl, secret: p.key, transport: detected.transport, access }, p.name);
      }
      const tokens = await signIn({ baseUrl: p.baseUrl, fetch, pkce, username: p.username, password: p.password });
      return finish(
        {
          baseUrl: p.baseUrl,
          secret: tokens.accessToken,
          transport: 'dashboard',
          login: { refreshToken: tokens.refreshToken, provider: tokens.provider, username: p.username },
          access,
        },
        p.name,
      );
    });
  }

  // D52: a pocketgate://connect link opened from another app is never used. A link is handed to whichever
  // app claims the scheme, so codes are only read inside this one. Say so, and drop what it carried.
  useEffect(() => {
    const notice = outsideLinkNotice(params);
    if (notice === null) return;
    const signature = JSON.stringify(params);
    if (lastLink.current === signature) return;
    lastLink.current = signature;
    // Drop the sign-in from the route so it is not kept in navigation state.
    router.setParams({ url: undefined, a: undefined, r: undefined, k: undefined, p: undefined, u: undefined, pv: undefined, n: undefined, v: undefined, edit: undefined });
    setPending(null);
    setMessage(notice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  // D97, D104: pocketgate://connect?gateway=<https>&name=<name> fills the address and name, nothing more. The
  // person still signs in or pastes the key, and nothing is sent until they press Continue. A link that carries
  // anything like a sign-in fills nothing.
  useEffect(() => {
    // Locked: the screen goes to the start screen, which asks for an unlock; the saved gateways are unknown.
    if (!isConnectLink(params) || lockedRef.current) return;
    const signature = JSON.stringify(params);
    if (lastLink.current === signature) return;
    lastLink.current = signature;
    const prefill = prefillFromLink(params, book);
    // Drop everything the link carried from the route, whatever it was.
    router.setParams(Object.fromEntries(Object.keys(params).map((k) => [k, undefined])));
    setPending(null);
    if (!prefill.ok) {
      setManual(false);
      return setMessage(prefill.message);
    }
    animate();
    setManual(true);
    setAddress(prefill.address);
    setName(prefill.name);
    setApiKey('');
    setPassword('');
    setNeedsSignIn(false);
    setNeedsKey(false);
    setAccessDraft(emptyDraft);
    setMessage(prefill.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  /** D52: a code copied on this device (for example from an SSH app) instead of scanned. */
  async function onPaste() {
    haptic.tap();
    let text = '';
    try {
      text = await Clipboard.getStringAsync();
    } catch {
      // Treated as an empty clipboard.
    }
    const parsed = parsePairing(text);
    if (!parsed.ok) return setMessage(text.trim() === '' ? 'Nothing to paste. Copy the code from your gateway first.' : parsed.message);
    // The code is a sign-in: do not leave it on the clipboard for the next app to read.
    void Clipboard.setStringAsync('').catch(() => undefined);
    setMessage(null);
    setPending({ pairing: parsed.pairing, source: 'paste' });
  }

  function onScan(text: string) {
    setScanning(false);
    const parsed = parsePairing(text);
    // A dense code on a screen can misread: pasting the text always works.
    if (!parsed.ok) return setMessage(`${parsed.message} ${SCAN_FALLBACK}`);
    setMessage(null);
    setPending({ pairing: parsed.pairing, source: 'scan' });
  }

  function confirmPending() {
    if (!pending) return;
    const review = reviewPairing(pending.pairing, book);
    // A replaced entry keeps the name the person gave it; the code's name is only a suggestion for a new one.
    const p = review.replaces ? { ...pending.pairing, name: '' } : pending.pairing;
    setPending(null);
    void applyPairing(p);
  }

  function connectTyped() {
    const check = normalizeBaseUrl(address);
    if (!check.ok) return setMessage(check.message);
    if (!canSaveGateway(book, { id: editing?.id, baseUrl: check.baseUrl })) return setMessage(GATEWAY_LIMIT_MESSAGE);
    const taken = addressTakenBy(book, { id: editing?.id, baseUrl: check.baseUrl });
    if (taken) return setMessage(addressTakenMessage(taken));
    const named = nameTakenBy(book, { id: editing?.id, baseUrl: check.baseUrl, name });
    if (named) return setMessage(nameTakenMessage(named));
    if (needsSignIn && (username.trim() === '' || password === '')) return setMessage('Enter the username and password.');
    const chosen = accessFor(check.baseUrl);
    if (!chosen.ok) return setMessage(chosen.message);
    const access = chosen.access;
    const fetch = fetchFor(check.baseUrl, access);
    return run(async () => {
      // D11: the server says which kind it is; the person is never asked.
      const detected = await detectTransport(fetch, check.baseUrl);
      if (!detected.ok) return setMessage(detected.message);
      if (detected.transport === 'dashboard' && detected.signIn) {
        if (!needsSignIn) {
          animate();
          setNeedsSignIn(true);
          return setMessage('This dashboard asks you to sign in. Use the username and password of its web page.');
        }
        const tokens = await signIn({ baseUrl: check.baseUrl, fetch, pkce, username: username.trim(), password });
        setPassword('');
        return finish(
          {
            baseUrl: check.baseUrl,
            secret: tokens.accessToken,
            transport: 'dashboard',
            login: { refreshToken: tokens.refreshToken, provider: tokens.provider, username: username.trim() },
            access,
          },
          name,
        );
      }
      // Asked only once the server shows it is not a sign-in dashboard.
      if (apiKey.trim() === '') {
        animate();
        setNeedsKey(true);
        return setMessage('Enter the session token (or API key) from ~/.hermes/.env.');
      }
      return finish({ baseUrl: check.baseUrl, secret: apiKey.trim(), transport: detected.transport, access }, name);
    });
  }
  if (state.status === 'locked') return <Redirect href="/" />;
  const typed = normalizeBaseUrl(address);
  const savedAtTyped = typed.ok ? book.gateways.find((g) => g.baseUrl === typed.baseUrl) : undefined;
  const shownAccess = draftAt(accessDraft, savedAtTyped);
  return (
    // SDK 58 draws edge to edge on Android, so the window does not resize for the keyboard there either:
    // without padding on both platforms the keyboard covers the fields being typed in and the Connect button.
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {editing ? `Update ${editing.name}` : 'Connect your gateway'}
        </Text>
        <Text style={styles.lede}>
          {CAN_SCAN ? 'Scan the code your gateway shows. Nothing to type.' : 'Copy the code your gateway shows, then paste it here.'}
        </Text>

        {pending ? (
          <PairingConfirm
            pairing={pending.pairing}
            source={pending.source}
            onConfirm={confirmPending}
            onCancel={() => {
              haptic.tap();
              setPending(null);
            }}
          />
        ) : (
          <>
            {CAN_SCAN ? (
              <>
                <Button label="Scan QR code" variant="amber" busy={busy && !manual} disabled={busy} onPress={() => setScanning(true)} />
                <Button label="Paste a code" variant="secondary" disabled={busy} onPress={() => void onPaste()} />
              </>
            ) : (
              <Button label="Paste a code" variant="amber" busy={busy && !manual} disabled={busy} onPress={() => void onPaste()} />
            )}
          </>
        )}
        {message && !manual ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {message}
          </Text>
        ) : null}
        <Text style={styles.hint}>
          {CAN_SCAN
            ? 'On your gateway, run pocketgate-pair (see “Setting up a new gateway?” below). Scan its code here, not with the Camera app: the code only works inside Pocketgate. If it won’t scan, run pocketgate-pair --text, copy the code and tap Paste a code.'
            : 'On your gateway, run pocketgate-pair --text (see “Setting up a new gateway?” below), copy the code it prints, and tap Paste a code.'}
        </Text>

        <Disclosure
          title="Enter the address instead"
          open={manual}
          onToggle={() => {
            animate();
            setManual(!manual);
            setMessage(null);
          }}
        >
          <Text style={styles.label}>Gateway address</Text>
          <TextInput
            value={address}
            onChangeText={(v) => {
              setAddress(v);
              setNeedsSignIn(false);
              setNeedsKey(false);
            }}
            placeholder="https://my-box.tailnet.ts.net"
            placeholderTextColor={t.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            accessibilityLabel="Gateway address"
            returnKeyType="go"
            onSubmitEditing={() => !busy && void connectTyped()}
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
                accessibilityLabel="Username"
                returnKeyType="next"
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
                autoComplete="current-password"
                accessibilityLabel="Password"
                returnKeyType="go"
                onSubmitEditing={() => !busy && void connectTyped()}
                style={styles.input}
              />
              <Text style={styles.hint}>
                Your password manager can fill these in. The password goes only to this dashboard and is not saved;
                Pocketgate keeps the sign-in in this device’s secure keychain.
              </Text>
            </>
          ) : null}
          {needsKey ? (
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
                accessibilityLabel="Session token or API key"
                returnKeyType="go"
                onSubmitEditing={() => !busy && void connectTyped()}
                style={styles.input}
              />
              <Text style={styles.hint}>Stored only in this device’s secure keychain.</Text>
            </>
          ) : null}
          <Text style={styles.label}>Name (optional)</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Home, VPS…"
            placeholderTextColor={t.muted}
            autoCorrect={false}
            maxLength={40}
            accessibilityLabel="Name, optional"
            returnKeyType="go"
            onSubmitEditing={() => !busy && void connectTyped()}
            style={styles.input}
          />
          <Disclosure
            title="Behind Cloudflare Access or a sign-in proxy?"
            open={proxyOpen}
            onToggle={() => {
              animate();
              setProxyOpen(!proxyOpen);
            }}
          >
            <AccessEditor
              form={shownAccess.form}
              onChange={(next) => setAccessDraft(editDraft(next, savedAtTyped))}
              saved={savedAtTyped?.access}
            />
          </Disclosure>
          {message && manual ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {message}
            </Text>
          ) : null}
          <Button label={needsSignIn || needsKey ? 'Connect' : 'Continue'} variant="amber" busy={busy && manual} onPress={connectTyped} />
        </Disclosure>

        <Disclosure
          title="Setting up a new gateway?"
          open={setup}
          onToggle={() => {
            animate();
            setSetup(!setup);
          }}
        >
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
              The dashboard listens on 127.0.0.1:9119 (the API server on 8642). Tailscale gives it an address this device
              can reach, with a valid certificate:
            </Text>
            <Code>{'tailscale serve 9119'}</Code>
            <Text style={styles.body}>Pocketgate only connects over https://, so your token is always encrypted.</Text>
            <Button label="Done" variant="quiet" compact onPress={() => go(2)} />
          </Step>
          <Step index={2} current={step} title="Show the code" onOpen={() => go(2)}>
            <Text style={styles.body}>
              {CAN_SCAN
                ? 'On your gateway, download the pairing command and run it. It signs in there and shows a QR code that holds this device’s own sign-in, never your password. Run it once for each device, and scan it with Scan QR code above.'
                : 'On your gateway, download the pairing command and run it. It signs in there and prints a code that holds this device’s own sign-in, never your password. Run it once for each device, copy the code, and tap Paste a code above.'}
            </Text>
            <Code>{PAIR_COMMAND}</Code>
            <Text style={styles.body}>
              Behind tailscale serve, add --key --env-file ~/.hermes/.env. Add --text to get the code as text to copy
              and paste here. The code clears after 60 seconds; don’t screenshot it.
            </Text>
          </Step>
        </Disclosure>

        <Text style={styles.hint}>
          Your messages go to your own gateway and from there to the AI model provider you configured. Pocketgate does
          not collect or relay them.
        </Text>
      </ScrollView>
      {CAN_SCAN ? <QrScanner visible={scanning} onScan={onScan} onClose={() => setScanning(false)} /> : null}
    </KeyboardAvoidingView>
  );
}

/** D31: the confirm step for a scanned or pasted code. The host is the biggest thing on it. */
function PairingConfirm({
  pairing,
  source,
  onConfirm,
  onCancel,
}: {
  pairing: Pairing;
  source: 'paste' | 'scan';
  onConfirm(): void;
  onCancel(): void;
}) {
  const styles = useStyles();
  const t = useTheme();
  const { book } = useGatewayContext();
  const r = reviewPairing(pairing, book);
  return (
    <View style={[styles.step, { borderColor: t.amberOutline, backgroundColor: t.surface }]} accessibilityLiveRegion="polite">
      <Text accessibilityRole="header" style={styles.stepTitle}>
        Connect to this gateway?
      </Text>
      <Text selectable style={[styles.confirmHost, mono]} accessibilityLabel={`Gateway ${r.host}${r.path}`}>
        {r.host}
        {r.path ? <Text style={{ color: t.muted }}>{r.path}</Text> : null}
      </Text>
      <Text style={styles.body}>
        {source === 'paste' ? 'From the code you pasted.' : 'From the code you scanned.'} Only continue if this is
        your own gateway: your messages, files and approvals will go to it.
      </Text>
      {r.replaces ? (
        <Text style={[styles.body, { color: t.error }]}>Replaces the sign-in saved for “{r.replaces}”.</Text>
      ) : (
        <Text style={styles.hint}>New gateway. It becomes the one Pocketgate uses.</Text>
      )}
      <Text style={styles.hint}>Sign-in: {r.signIn}</Text>
      {r.suggestedName && !r.replaces ? <Text style={styles.hint}>Name suggested by the code: {r.suggestedName}</Text> : null}
      <View style={{ gap: 8, marginTop: 4 }}>
        <Button label="Connect" variant={source === 'scan' ? 'amber' : 'secondary'} onPress={onConfirm} />
        <Button label="Cancel" variant={source === 'scan' ? 'quiet' : 'primary'} onPress={onCancel} />
      </View>
    </View>
  );
}

function Disclosure({ title, open, onToggle, children }: { title: string; open: boolean; onToggle(): void; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.disclosure}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} hitSlop={{ top: 6, bottom: 6 }} onPress={onToggle} style={styles.disclosureHead}>
        <Text style={styles.disclosureTitle}>{title}</Text>
        <Text style={styles.disclosureChevron}>{open ? '−' : '+'}</Text>
      </Pressable>
      {open ? <View style={styles.stepBody}>{children}</View> : null}
    </View>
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
        hitSlop={{ top: 6, bottom: 6 }}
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
    borderColor: t.controlBorder,
    borderRadius: radius.input,
    backgroundColor: t.bg,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 16,
    color: t.text,
  },
  hint: { fontSize: 13, lineHeight: 19, color: t.muted },
  error: { fontSize: 14, lineHeight: 20, color: t.error },
  disclosure: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider, paddingTop: 14, marginTop: 6 },
  disclosureHead: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  disclosureTitle: { flex: 1, fontFamily: font.semibold, fontSize: 16, color: t.accent },
  disclosureChevron: { fontFamily: font.bold, fontSize: 20, color: t.accent },
  confirmHost: { fontSize: 20, lineHeight: 28, color: t.text, marginVertical: 6 },
  code: { fontSize: 13, lineHeight: 20, color: t.codeText, backgroundColor: t.codeBg, borderRadius: radius.input, padding: 12 },
  }),
);
