import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import {
  alertLabelFor,
  changeFrom,
  FINISHED_CHOICES,
  hostReadiness,
  installCommand,
  type AlertService,
  type HostAlertsCapabilities,
  type HostAlertsView,
} from '../core/hostAlerts';
import { READABLE_WIDTH } from '../core/layout';
import { PLUGIN_REF } from '../core/updates';
import { confirmKeyChange } from '../platform/allowLock';
import { useGateway, useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { HoldButton } from '../ui/HoldButton';
import { font, mono, radius, themed, useTheme } from '../ui/theme';

/** The release tag whose plugin this build was written against (D59). */
// Hermes's installer pins by full commit SHA only (`--ref` refuses tags). This commit holds the 1.1 plugin.

const SERVICES: { id: Exclude<AlertService, ''>; label: string }[] = [
  { id: 'ntfy', label: 'ntfy' },
  { id: 'pushover', label: 'Pushover' },
];

/**
 * Alerts while Pocketgate is closed (D59). The host's Pocketgate plugin sends
 * them to the owner's own ntfy topic or Pushover account; this screen sets it up.
 */
export default function Alerts() {
  const styles = useStyles();
  const t = useTheme();
  const gateway = useGateway();
  const { state, rememberAlertId } = useGatewayContext();
  const source = gateway.hostAlerts;
  const saved = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway : null;
  const gatewayId = saved?.id ?? null;

  const [caps, setCaps] = useState<HostAlertsCapabilities | null | undefined>(undefined);
  const [view, setView] = useState<HostAlertsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'test' | 'toggle' | 'rotate' | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The form: secrets start empty and are sent only when typed.
  const [service, setService] = useState<AlertService>('');
  const [ntfyServer, setNtfyServer] = useState('');
  const [ntfyToken, setNtfyToken] = useState('');
  const [appToken, setAppToken] = useState('');
  const [userKey, setUserKey] = useState('');
  // D99: alerts name this gateway by its saved name or not at all, never by its address.
  const [nameGateway, setNameGateway] = useState(false);
  const [nameChat, setNameChat] = useState(false);
  const [finished, setFinished] = useState(0);
  const [advanced, setAdvanced] = useState(false);

  const show = useCallback(
    (v: HostAlertsView) => {
      setView(v);
      setService(v.service);
      setNtfyServer(v.ntfyServer);
      setNameGateway(v.label !== '');
      setNameChat(v.nameChat);
      setFinished(v.finishedAfterMinutes);
      setNtfyToken('');
      setAppToken('');
      setUserKey('');
      // Not saved, a tapped alert from this host still opens Pocketgate, just not on this gateway; say so.
      if (v.alertId && gatewayId) {
        void rememberAlertId(gatewayId, v.alertId).catch(() =>
          setError('Couldn’t save this gateway’s alert link. Unlock this device and open this screen again.'),
        );
      }
    },
    [gatewayId, rememberAlertId],
  );

  useEffect(() => {
    if (!source) return;
    let live = true;
    setError(null);
    setCaps(undefined);
    (async () => {
      const c = await source.capabilities();
      if (!live) return;
      setCaps(c);
      if (c && !hostReadiness(c)) {
        const v = await source.get();
        if (live) show(v);
      }
    })().catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [source, attempt, show]);

  if (!source) {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.screen}>
        <Text style={styles.body}>
          Alerts while Pocketgate is closed need a dashboard gateway. This one uses Basic mode, which has no plugins. Add the
          dashboard address in Settings to use them.
        </Text>
      </ScrollView>
    );
  }

  const readiness = caps === undefined ? null : hostReadiness(caps);
  const canFinish = !!caps?.features.includes('finished');
  const alertName = alertLabelFor(saved ?? { name: '', baseUrl: '' }, nameGateway);
  const label = alertName.label;
  const form = {
    service,
    ntfyServer,
    ntfyToken,
    pushoverAppToken: appToken,
    pushoverUserKey: userKey,
    label,
    nameChat,
    finishedAfterMinutes: canFinish ? finished : undefined,
  };
  const change = view ? changeFrom(view, form) : {};
  const dirty = Object.keys(change).length > 0;
  // Keys, and the server a saved token is sent to, need the hold and device auth (D35).
  const typedKeys = !!(ntfyToken.trim() || appToken.trim() || userKey.trim()) || 'ntfy_server' in change;

  async function run(kind: NonNullable<typeof busy>, work: () => Promise<HostAlertsView>, done?: string) {
    setBusy(kind);
    setError(null);
    try {
      show(await work());
      haptic.success();
      if (done) Alert.alert(done);
    } catch (e) {
      haptic.error();
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!dirty) return;
    if (typedKeys && !(await confirmKeyChange())) return;
    await run('save', () => source!.update(change));
  }

  // The switch saves only itself; typed keys go through Save and its hold.
  const toggle = (on: boolean) => void run('toggle', () => source.update({ enabled: on }));

  const rotate = () =>
    Alert.alert('Make a new topic?', 'Alerts go to the new topic at once. Subscribe to it in ntfy, and remove the old one.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'New topic', onPress: () => void run('rotate', () => source.update({ rotate_topic: true })) },
    ]);

  const copy = (text: string, what: string) => {
    void Clipboard.setStringAsync(text);
    haptic.tap();
    Alert.alert(`${what} copied`);
  };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive">
      <Text style={styles.body}>
        Get an alert when your agent waits for you, even with Pocketgate closed. Your gateway sends it through your own
        ntfy topic or Pushover account. Nothing passes through us. Alerts never show the command.
      </Text>

      {error ? (
        <View style={styles.block}>
          <Text style={styles.error}>{error}</Text>
          {view ? null : <Button label="Try again" variant="secondary" compact onPress={() => setAttempt((n) => n + 1)} />}
        </View>
      ) : null}

      {caps === undefined && !error ? <ActivityIndicator color={t.accent} style={{ marginTop: 24 }} /> : null}

      {readiness ? (
        <View style={styles.card}>
          <Text style={styles.value}>{readiness}</Text>
          {caps === null ? (
            <>
              <Text style={styles.small}>Run this on your gateway, then restart Hermes and its dashboard:</Text>
              <Text selectable style={[styles.code, mono]}>
                {installCommand(PLUGIN_REF)}
              </Text>
              <Button label="Copy command" variant="secondary" compact onPress={() => copy(installCommand(PLUGIN_REF), 'Command')} />
            </>
          ) : null}
          <Button label="Check again" variant="quiet" compact onPress={() => setAttempt((n) => n + 1)} />
        </View>
      ) : null}

      {view ? (
        <>
          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.value}>Alerts on this gateway</Text>
                <Text style={styles.small}>{dirty ? 'Save your changes below first.' : view.configured ? statusLine(view) : 'Choose ntfy or Pushover below first.'}</Text>
              </View>
              <Switch
                accessibilityLabel="Alerts on this gateway"
                value={view.enabled}
                disabled={!!busy || dirty || (!view.configured && !view.enabled)}
                onValueChange={toggle}
                trackColor={{ true: t.accent, false: t.border }}
              />
            </View>
            {view.configured ? (
              <Button label="Send a test alert" variant="secondary" compact busy={busy === 'test'} onPress={() => void run('test', () => source.sendTest(), 'Test alert sent')} />
            ) : null}
          </View>

          <Text accessibilityRole="header" style={styles.label}>
            Send through
          </Text>
          <View accessibilityRole="radiogroup" style={styles.segments}>
            {SERVICES.map((s) => {
              const on = service === s.id;
              return (
                <Pressable
                  key={s.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  onPress={() => {
                    haptic.tap();
                    setService(s.id);
                  }}
                  style={[styles.segment, on && styles.segmentOn]}
                >
                  <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{s.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {service === 'ntfy' ? (
            <View style={styles.card}>
              {view.service === 'ntfy' && view.ntfyTopic ? (
                <>
                  <Text style={styles.small}>Your topic. Anyone who has it can read your alerts, so keep it private.</Text>
                  <Text selectable style={[styles.topic, mono]}>
                    {view.ntfyTopic}
                  </Text>
                  <View style={styles.buttons}>
                    <Button label="Copy topic" variant="secondary" compact onPress={() => copy(view.ntfyTopic, 'Topic')} style={styles.flexButton} />
                    {view.subscribeUrl ? (
                      <Button label="Open in ntfy" variant="secondary" compact onPress={() => void Linking.openURL(view.subscribeUrl!)} style={styles.flexButton} />
                    ) : null}
                  </View>
                  <Text style={styles.small}>
                    In the free ntfy app, tap + and paste the topic. Then send a test alert.{' '}
                    {view.ntfyServer === 'https://ntfy.sh'
                      ? 'Alerts pass through ntfy.sh.'
                      : 'On iPhone, ntfy.sh still carries the wake-up; it sees a hash of the topic, not the alert.'}
                  </Text>
                  <Button label="Make a new topic" variant="quiet" compact busy={busy === 'rotate'} onPress={rotate} />
                </>
              ) : (
                <Text style={styles.small}>Save to make a private topic for this gateway. You subscribe to it in the free ntfy app.</Text>
              )}
              <Pressable accessibilityRole="button" onPress={() => setAdvanced((a) => !a)} style={styles.disclosure}>
                <Text style={styles.link}>{advanced ? 'Hide ntfy server' : 'Use your own ntfy server'}</Text>
              </Pressable>
              {advanced ? (
                <>
                  <Field label="ntfy server" value={ntfyServer} onChangeText={setNtfyServer} placeholder="https://ntfy.sh" keyboardType="url" />
                  <Field
                    label={view.ntfyTokenSet ? 'Access token (saved; type to replace)' : 'Access token (optional)'}
                    value={ntfyToken}
                    onChangeText={setNtfyToken}
                    secure
                  />
                </>
              ) : null}
            </View>
          ) : null}

          {service === 'pushover' ? (
            <View style={styles.card}>
              <Text style={styles.small}>
                Uses your own Pushover account and an application you create on its website. Pocketgate ships no Pushover key.
              </Text>
              <Field
                label={view.pushoverAppTokenSet ? 'Application token (saved; type to replace)' : 'Application token'}
                value={appToken}
                onChangeText={setAppToken}
                secure
              />
              <Field label={view.pushoverUserKeySet ? 'User key (saved; type to replace)' : 'User key'} value={userKey} onChangeText={setUserKey} secure />
            </View>
          ) : null}

          {service ? (
            <>
              <Text accessibilityRole="header" style={styles.label}>
                What alerts say
              </Text>
              <View style={styles.card}>
                <View style={styles.row}>
                  <View style={styles.rowText}>
                    <Text style={styles.value}>Name the chat</Text>
                    <Text style={styles.small}>
                      Off: “Your agent is waiting for you.” On: the chat’s title, which then passes through{' '}
                      {service === 'pushover' ? 'Pushover' : 'ntfy'} and Apple.
                    </Text>
                  </View>
                  <Switch accessibilityLabel="Name the chat" value={nameChat} onValueChange={setNameChat} trackColor={{ true: t.accent, false: t.border }} />
                </View>
                <View style={styles.row}>
                  <View style={styles.rowText}>
                    <Text style={styles.value}>Name this gateway</Text>
                    <Text style={styles.small}>
                      {alertName.problem
                        ? alertName.problem
                        : `Off: no gateway name. On: “${saved?.name ?? ''}”, which then passes through ${service === 'pushover' ? 'Pushover' : 'ntfy'} and Apple. Never its address.`}
                    </Text>
                    {view && view.label !== '' && view.label !== label ? (
                      <Text style={styles.small}>
                        {label ? `Alerts now say “${view.label}”. Save to show “${label}” instead.` : `Alerts now say “${view.label}”. Save to remove it.`}
                      </Text>
                    ) : null}
                  </View>
                  <Switch
                    accessibilityLabel="Name this gateway"
                    value={nameGateway && !alertName.problem}
                    disabled={!!alertName.problem}
                    onValueChange={setNameGateway}
                    trackColor={{ true: t.accent, false: t.border }}
                  />
                </View>
              </View>

              <Text accessibilityRole="header" style={styles.label}>
                When a long run finishes
              </Text>
              <View style={styles.card}>
                {canFinish ? (
                  <>
                    <Text style={styles.small}>
                      Get “Your agent is done” when a reply took at least this long. Runs you stop yourself never alert.
                    </Text>
                    <View accessibilityRole="radiogroup" accessibilityLabel="When a long run finishes" style={styles.segments}>
                      {FINISHED_CHOICES.map((m) => {
                        const on = finished === m;
                        return (
                          <Pressable
                            key={m}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: on }}
                            accessibilityLabel={m === 0 ? 'Off' : `After ${m} minutes`}
                            onPress={() => {
                              haptic.tap();
                              setFinished(m);
                            }}
                            style={[styles.segment, on && styles.segmentOn]}
                          >
                            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{m === 0 ? 'Off' : `${m} min`}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {FINISHED_CHOICES.some((c) => c === finished) ? null : (
                      <Text style={styles.small}>Set to {finished} minutes on the gateway.</Text>
                    )}
                  </>
                ) : (
                  <Text style={styles.small}>Update the Pocketgate plugin on your gateway to 1.2.0 to get an alert when a long run finishes.</Text>
                )}
              </View>

              {typedKeys ? (
                <HoldButton label="Hold to save keys to your gateway" armedLabel="Tap again to save" onConfirm={() => void save()} disabled={!!busy} />
              ) : (
                <Button label="Save" busy={busy === 'save'} disabled={!dirty} onPress={() => void save()} />
              )}
            </>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function statusLine(v: HostAlertsView): string {
  const where = v.service === 'pushover' ? 'Pushover' : 'ntfy';
  if (!v.last?.at) return v.enabled ? `On, through ${where}. Nothing sent yet.` : `Off. Set up for ${where}.`;
  const when = v.last.at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (!v.last.ok) return `Last alert failed ${when}: ${v.last.error ?? 'unknown error'}`;
  return `${v.enabled ? 'On' : 'Off'}, through ${where}. Last ${v.last.test ? 'test ' : ''}alert sent ${when}.`;
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secure,
  keyboardType,
  maxLength,
}: {
  label: string;
  value: string;
  onChangeText(v: string): void;
  placeholder?: string;
  secure?: boolean;
  keyboardType?: 'url' | 'default';
  maxLength?: number;
}) {
  const styles = useStyles();
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={t.muted}
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboardType ?? 'default'}
        maxLength={maxLength ?? 200}
        accessibilityLabel={label}
        style={styles.input}
      />
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, gap: 16, width: '100%', maxWidth: READABLE_WIDTH, alignSelf: 'center', paddingBottom: 48 },
    body: { fontSize: 15, lineHeight: 22, color: t.muted },
    block: { gap: 8 },
    card: { backgroundColor: t.surface, borderRadius: radius.card, padding: 16, gap: 12 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    rowText: { flex: 1, gap: 2 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    value: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    error: { fontSize: 14, lineHeight: 20, color: t.error },
    link: { fontFamily: font.semibold, fontSize: 14, color: t.link },
    disclosure: { minHeight: 44, justifyContent: 'center' },
    code: { fontSize: 12, lineHeight: 18, color: t.codeText, backgroundColor: t.codeBg, borderRadius: radius.input, padding: 12 },
    topic: { fontSize: 15, color: t.text, backgroundColor: t.bg, borderRadius: radius.input, padding: 12, overflow: 'hidden' },
    buttons: { flexDirection: 'row', gap: 10 },
    flexButton: { flex: 1 },
    segments: { flexDirection: 'row', backgroundColor: t.surface, borderRadius: radius.card, padding: 4, gap: 4 },
    segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.card - 4 },
    segmentOn: { backgroundColor: t.bg },
    segmentText: { fontFamily: font.semibold, fontSize: 15, color: t.muted },
    segmentTextOn: { color: t.text },
    field: { gap: 6 },
    fieldLabel: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
    input: {
      minHeight: 48,
      borderRadius: radius.input,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.fieldBg,
      color: t.text,
      fontFamily: font.medium,
      fontSize: 16,
      paddingHorizontal: 14,
    },
  }),
);
