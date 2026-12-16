import { MenuView } from '@react-native-menu/menu';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { APPEARANCE_CHOICES } from '../core/appearance';
import type { CheckStep, Gateway } from '../core/gateway';
import { profileLine, type ProfileRoster } from '../core/hermesProfiles';
import { bookIsFull, GATEWAY_LIMIT_MESSAGE, gatewayScope, hostOf, nameTakenBy, NameTakenError, nameTakenMessage, type SavedGateway } from '../core/gatewayBook';
import { READABLE_WIDTH } from '../core/layout';
import { writeReviewUrl } from '../core/reviewPrompt';
import { noteRateOpened } from '../platform/reviewPrompt';
import { openLink } from '../platform/openLink';
import { ALLOW_LOCK_HINT, setAllowLock, useAllowLock } from '../platform/allowLock';
import { HIDE_IN_RECENTS_HINT, HIDE_IN_RECENTS_OFFERED, LOCK_AWAY_HINT, setHideInRecents, setLockAway, usePrivacy } from '../platform/privacy';
import { setAppearance, useAppearance } from '../platform/appearance';
import { setReading, useReading } from '../platform/readingComfort';
import { SIZE_CHOICES, SPACING_CHOICES } from '../core/readingComfort';
import { Markdown } from '../ui/Markdown';
import { useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { useTextPrompt } from '../ui/TextPrompt';
import { UpdateNoticeCards, useUpdateNotices } from '../ui/UpdateNotices';
import { themed, useTheme, font, radius } from '../ui/theme';
import { useTasksOffered } from '../ui/ChatTasks';

// The privacy policy has to be reachable inside the app, not only on the store page (App Review 5.1.1).
const PRIVACY_LINK = { label: 'Privacy policy', url: 'https://chrisbrockllc.com/privacy/pocketgate' };

// D56: always offered, with neutral wording and no question before it (App Review 5.6.1).
// Android gets the row once Pocketgate is listed on Google Play.
const RATE_URL = writeReviewUrl(Platform.OS, { onPlay: false });
const HELP_LINKS = [
  ...(RATE_URL ? [{ label: 'Rate Pocketgate', url: RATE_URL }] : []),
  { label: 'Help and support', url: 'https://chrisbrockllc.com/support/pocketgate' },
  { label: 'Report a problem', url: 'https://github.com/cbrock84/pocketgate/issues' },
];
// D82: the Gateway section, one row per read-only screen. `info`: needs the 1.4 reads (a dashboard or the demo).
const GATEWAY_ROWS = [
  { label: 'Status & stats', path: '/server', hint: 'Shows health, uptime and load', info: false },
  { label: 'Usage', path: '/server/usage', hint: 'Shows tokens, cost and plan limits', info: false },
  { label: 'Scheduled jobs', path: '/server/activity', hint: 'Shows the jobs Hermes runs on a schedule', info: false },
  { label: 'Providers', path: '/server/providers', hint: 'Shows which providers are signed in or have a key set', info: true },
  { label: 'Models', path: '/server/models', hint: 'Shows the models on offer and the default', info: true },
  { label: 'Skills', path: '/server/skills', hint: 'Shows the agent’s skills', info: true },
  { label: 'Connectors', path: '/server/connectors', hint: 'Shows connectors and their state', info: true },
  { label: 'Logs', path: '/server/logs', hint: 'Shows recent log lines', info: true },
] as const;
// 1.4 (D76): the Kanban board, shown only where the gateway has one (D141).
const TASKS_ROW = { label: 'Tasks', path: '/server/tasks', hint: 'Shows and changes the tasks on the Kanban board', info: false } as const;
const ABOUT_LINKS = [{ label: 'Source code', url: 'https://github.com/cbrock84/pocketgate' }];

const noSubscribe = () => () => undefined;
const noVersion = () => 0;

export default function Settings() {
  const styles = useStyles();
  const t = useTheme();
  const { state, book, switchTo, forget, signOut, rename } = useGatewayContext();
  const appearance = useAppearance();
  const reading = useReading();
  const allowLock = useAllowLock();
  const [lockBusy, setLockBusy] = useState(false);
  // D53: either direction asks the device to confirm who is changing it.
  const toggleAllowLock = (on: boolean) => {
    setLockBusy(true);
    void setAllowLock(on)
      .then((r) => {
        if (r.ok) haptic.success();
        else if (r.message) Alert.alert('Not changed', r.message);
      })
      .finally(() => setLockBusy(false));
  };
  // D133: hide in recent apps (Android) and lock after a minute away; the lock asks the device either way, like D53.
  const privacy = usePrivacy();
  const [awayBusy, setAwayBusy] = useState(false);
  const toggleLockAway = (on: boolean) => {
    setAwayBusy(true);
    void setLockAway(on)
      .then((r) => {
        if (r.ok) haptic.success();
        else if (r.message) Alert.alert('Not changed', r.message);
      })
      .finally(() => setAwayBusy(false));
  };
  const profile = state.status === 'ready' ? state.profile : null;
  const activeId = profile?.mode === 'hermes' ? profile.gateway.id : null;
  const gateway = state.status === 'ready' ? state.gateway : null;
  // The open gateway's starting instruction (D148), shown on its row; redrawn when it is edited.
  const openChats = state.status === 'ready' ? state.chats : null;
  useSyncExternalStore(openChats?.subscribe ?? noSubscribe, openChats?.getVersion ?? noVersion);
  const updates = useUpdateNotices(gateway);
  const tasksOffered = useTasksOffered(gateway?.server?.tasks);
  const [steps, setSteps] = useState<CheckStep[] | null>(null);
  const [checking, setChecking] = useState(false);

  const runCheck = async () => {
    if (!gateway?.diagnose) return;
    setChecking(true);
    try {
      const result = await gateway.diagnose();
      setSteps(result);
      if (result.some((s) => s.status === 'failed')) haptic.error();
      else haptic.success();
    } catch (e) {
      setSteps([{ id: 'reach', label: 'Connection check', status: 'failed', detail: (e as Error).message }]);
      haptic.error();
    } finally {
      setChecking(false);
    }
  };

  const confirmForget = (g: SavedGateway) =>
    Alert.alert(
      g.login ? `Sign this device out of ${g.name}?` : `Forget ${g.name}?`,
      g.login
        ? 'The gateway ends this device’s sign-in, and it is removed from this device. Chats stay on the gateway.'
        : 'Its key is removed from this device. Chats stay on the gateway.',
      [
      { text: 'Cancel', style: 'cancel' },
      {
        text: g.login ? 'Sign out' : 'Forget',
        style: 'destructive',
        onPress: () =>
          void forget(g.id).then(
            (next) => {
              if (g.id !== activeId) return;
              // D102: the first gateway left opens in its place; with none left, the start screen.
              if (gatewayScope(next)) router.dismissTo('/sessions');
              else router.replace('/');
            },
            // Nothing was removed: the book is written before drafts are deleted or the sign-in is ended.
            () => Alert.alert(g.login ? 'Not signed out' : 'Not removed', `${g.name} is still saved. Unlock this device and try again.`),
          ),
      },
    ]);

  const [renamePrompt, askName] = useTextPrompt();
  const promptRename = (g: SavedGateway) =>
    askName({
      title: 'Rename gateway',
      message: 'Only the name on this device changes.',
      value: g.name,
      onSave: (name) => {
        // D113: two gateways never get names that look the same, since every approval names its gateway.
        const named = nameTakenBy(book, { id: g.id, name });
        if (named) return Alert.alert('Not renamed', nameTakenMessage(named));
        void rename(g.id, name).catch((e: unknown) =>
          Alert.alert('Not renamed', e instanceof NameTakenError ? e.message : `${g.name} keeps its name. Unlock this device and try again.`),
        );
      },
    });

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.screen}>
      {renamePrompt}
      <Section title="Gateways" footer="Basic mode uses the gateway API server. The dashboard adds search and survives dropped connections; Basic mode will be reviewed for removal in mid-2027.">
        <View style={styles.card}>
          {book.gateways.length === 0 ? <Text style={[styles.small, styles.cardNote]}>None saved yet.</Text> : null}
          {book.gateways.map((g, i) => {
            const active = g.id === activeId;
            return (
              <View key={g.id} style={[styles.row, i > 0 && styles.rowDivider]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${g.name}, ${g.transport === 'dashboard' ? 'dashboard' : 'basic mode'}${active ? ', in use' : ''}`}
                  accessibilityHint={active ? undefined : 'Switches to this gateway'}
                  onPress={() => {
                    if (active) return;
                    haptic.tap();
                    // The Chats list starts over for the new gateway (D102); go back to it rather than stack a second one.
                    void switchTo(g.id)
                      .then(() => router.dismissTo('/sessions'))
                      .catch(() => Alert.alert('Not switched', 'Couldn’t open that gateway. Unlock this device and try again.'));
                  }}
                  style={styles.rowMain}
                >
                  <View style={[styles.dot, { backgroundColor: active ? t.accent : 'transparent', borderColor: active ? t.accent : t.border }]} />
                  <View style={styles.rowText}>
                    <Text style={styles.value} numberOfLines={1}>
                      {g.name}
                    </Text>
                    <Text selectable style={styles.small} numberOfLines={1}>
                      {hostOf(g.baseUrl)} · {g.transport === 'dashboard' ? 'Dashboard' : 'Basic'}
                    </Text>
                  </View>
                </Pressable>
                <MenuView
                  actions={[
                    { id: 'rename', title: 'Rename', image: 'pencil' },
                    { id: 'edit', title: g.login ? 'Sign in again' : 'Change address or key', image: 'slider.horizontal.3' },
                    { id: 'access', title: g.access ? 'Proxy sign-in (on)' : 'Proxy sign-in', image: 'lock.shield' },
                    { id: 'forget', title: g.login ? 'Sign out' : 'Forget', image: 'trash', attributes: { destructive: true } },
                  ]}
                  onPressAction={({ nativeEvent }) => {
                    if (nativeEvent.event === 'rename') promptRename(g);
                    else if (nativeEvent.event === 'edit') router.push({ pathname: '/connect', params: { edit: g.id } });
                    else if (nativeEvent.event === 'access') router.push({ pathname: '/gateway-access', params: { id: g.id } });
                    else if (nativeEvent.event === 'forget') confirmForget(g);
                  }}
                >
                  <View accessible accessibilityRole="button" accessibilityLabel={`Options for ${g.name}`} hitSlop={8} style={styles.more}>
                    <Text style={styles.moreDots}>•••</Text>
                  </View>
                </MenuView>
              </View>
            );
          })}
        </View>
        <Button
          label="Add a gateway"
          variant="secondary"
          onPress={() => (bookIsFull(book) ? Alert.alert('Gateway limit reached', GATEWAY_LIMIT_MESSAGE) : router.push('/connect'))}
        />
        {profile?.mode === 'demo' ? (
          <Button
            label="Leave demo mode"
            variant="quiet"
            onPress={() =>
              signOut()
                .then(() => router.replace('/'))
                .catch(() => Alert.alert('Still in demo mode', 'Couldn’t save that. Unlock this device and try again.'))
            }
          />
        ) : null}
      </Section>

      {gateway?.profiles && profile ? <ProfilesSection gateway={gateway} name={profile.mode === 'hermes' ? profile.gateway.name : 'Demo'} /> : null}

      {updates.length > 0 ? (
        <Section title="Updates">
          <UpdateNoticeCards notices={updates} />
        </Section>
      ) : null}

      {gateway?.diagnose ? (
        <Section title="Connection">
          <View style={styles.card}>
            {steps === null ? (
              <Text style={[styles.small, styles.cardNote]}>
                Checks each step between this device and your gateway, and says which one fails.
              </Text>
            ) : (
              steps.map((step, i) => (
                <View
                  key={step.id}
                  accessible
                  accessibilityLabel={`${step.label}: ${step.status === 'ok' ? 'passed' : step.status === 'failed' ? 'failed' : 'not checked'}${step.detail ? `. ${step.detail}` : ''}`}
                  style={[styles.check, i > 0 && styles.rowDivider]}
                >
                  <Text style={[styles.mark, { color: step.status === 'ok' ? t.success : step.status === 'failed' ? t.error : t.muted }]}>
                    {step.status === 'ok' ? '✓' : step.status === 'failed' ? '✕' : '–'}
                  </Text>
                  <View style={styles.rowText}>
                    <Text style={[styles.value, step.status === 'skipped' && { color: t.muted }]}>{step.label}</Text>
                    {step.detail ? (
                      <Text selectable style={styles.small}>
                        {step.detail}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ))
            )}
          </View>
          <Button
            label={steps ? 'Check again' : 'Check connection'}
            variant="secondary"
            busy={checking}
            onPress={() => void runCheck()}
          />
        </Section>
      ) : null}

      {gateway?.server ? (
        <Section title="Gateway" footer="What the gateway in use reports about itself. Scheduled jobs and Tasks can be changed; each change asks first, naming the gateway.">
          <View style={styles.card}>
            {[...GATEWAY_ROWS.filter((r) => !r.info || gateway.server?.info), ...(tasksOffered ? [TASKS_ROW] : [])].map((r, i) => (
              <Pressable
                key={r.path}
                accessibilityRole="button"
                accessibilityHint={r.hint}
                onPress={() => router.push(r.path)}
                style={({ pressed }) => [styles.row, styles.linkRow, i > 0 && styles.rowDivider, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.value}>{r.label}</Text>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}

      {gateway && state.status === 'ready' ? (
        <Section
          title="New chats"
          footer="Told to your agent in each new chat you start from Pocketgate on this gateway. Chats already started keep what they were told."
        >
          <View style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Opens the starting instruction for this gateway"
              onPress={() => router.push('/start-instruction')}
              style={({ pressed }) => [styles.row, styles.linkRow, pressed && { opacity: 0.6 }]}
            >
              <View style={styles.rowText}>
                <Text style={styles.value}>Starting instruction</Text>
                <Text numberOfLines={1} style={styles.small}>
                  {state.chats.starts.instruction === '' ? 'None' : state.chats.starts.instruction.replace(/\s+/g, ' ')}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </View>
        </Section>
      ) : null}

      {gateway && state.status === 'ready' ? (
        <Section title="Alerts" footer="The app icon’s badge counts what needs you. A muted chat still counts there and under Needs you; it just raises no alert.">
          <View style={styles.card}>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Opens alert setup for this gateway"
              onPress={() => router.push('/alerts')}
              style={({ pressed }) => [styles.row, styles.linkRow, pressed && { opacity: 0.6 }]}
            >
              <View style={styles.rowText}>
                <Text style={styles.value}>When Pocketgate is closed</Text>
                <Text style={styles.small}>
                  {gateway.hostAlerts ? 'Through your own ntfy or Pushover, sent by your gateway.' : 'Needs a dashboard gateway.'}
                </Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </View>
        </Section>
      ) : null}

      <Section title="Appearance & Reading">
        <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={styles.segments}>
          {APPEARANCE_CHOICES.map((c) => {
            const on = c.id === appearance;
            return (
              <Pressable
                key={c.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                onPress={() => {
                  if (on) return;
                  haptic.tap();
                  setAppearance(c.id);
                }}
                style={[styles.segment, on && styles.segmentOn]}
              >
                <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{c.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={[styles.card, styles.preview]}>
          <Markdown text={'Replies look like this. The backup finished at **3:00 AM** and is 1.2 GiB.'} />
        </View>
        <Segments
          label="Text size"
          choices={SIZE_CHOICES}
          value={reading.size}
          onChange={(size) => setReading({ size })}
        />
        <Segments
          label="Line spacing"
          choices={SPACING_CHOICES}
          value={reading.spacing}
          onChange={(spacing) => setReading({ spacing })}
        />
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.value}>True dark</Text>
              <Text style={styles.small}>A black background in dark mode, easier on OLED screens at night.</Text>
            </View>
            <Switch
              accessibilityLabel="True dark"
              accessibilityHint="Uses a black background in dark mode"
              value={reading.trueDark}
              onValueChange={(trueDark) => {
                haptic.tap();
                setReading({ trueDark });
              }}
              trackColor={{ true: t.accent, false: t.border }}
            />
          </View>
        </View>
      </Section>

      <Section title="Privacy & Security" footer="Pocketgate talks only to your gateways and collects no data.">
        <View style={styles.card}>
          {Platform.OS === 'web' ? null : (
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.value}>Confirm it’s you before allowing</Text>
                <Text style={styles.small}>{ALLOW_LOCK_HINT}</Text>
              </View>
              <Switch
                accessibilityLabel="Confirm it’s you before allowing"
                accessibilityHint={ALLOW_LOCK_HINT}
                value={allowLock}
                disabled={lockBusy}
                onValueChange={toggleAllowLock}
                trackColor={{ true: t.accent, false: t.border }}
              />
            </View>
          )}
          {HIDE_IN_RECENTS_OFFERED ? (
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.value}>Hide in recent apps</Text>
                <Text style={styles.small}>{HIDE_IN_RECENTS_HINT}</Text>
              </View>
              <Switch
                accessibilityLabel="Hide in recent apps"
                accessibilityHint={HIDE_IN_RECENTS_HINT}
                value={privacy.hideInRecents}
                onValueChange={(on) => void setHideInRecents(on).then((ok) => (ok ? undefined : Alert.alert('Not changed', 'The setting could not be saved. Try again.')))}
                trackColor={{ true: t.accent, false: t.border }}
              />
            </View>
          ) : null}
          {Platform.OS === 'web' ? null : (
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={styles.value}>Lock after a minute away</Text>
                <Text style={styles.small}>{LOCK_AWAY_HINT}</Text>
              </View>
              <Switch
                accessibilityLabel="Lock after a minute away"
                accessibilityHint={LOCK_AWAY_HINT}
                value={privacy.lockAway}
                disabled={awayBusy}
                onValueChange={toggleLockAway}
                trackColor={{ true: t.accent, false: t.border }}
              />
            </View>
          )}
          <LinkRow link={PRIVACY_LINK} first={Platform.OS === 'web'} />
        </View>
      </Section>

      <Section title="Help & Feedback">
        <View style={styles.card}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Shows what changed in this version"
            onPress={() => router.push('/whats-new')}
            style={({ pressed }) => [styles.row, styles.linkRow, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.value}>What’s new</Text>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
          {HELP_LINKS.map((link) => (
            <LinkRow key={link.url} link={link} />
          ))}
        </View>
      </Section>

      <Section
        title="About"
        footer={`Pocketgate ${Constants.expoConfig?.version ?? ''} is free, open-source (MIT), and not affiliated with Nous Research.`}
      >
        <View style={styles.card}>
          {ABOUT_LINKS.map((link, i) => (
            <LinkRow key={link.url} link={link} first={i === 0} />
          ))}
        </View>
      </Section>
    </ScrollView>
  );
}

/**
 * The Hermes profiles on the gateway in use (1.3, D116), read-only. Shown when it has more than one:
 * which profile the Chats list shows, the default, each one's chat count and model.
 */
function ProfilesSection({ gateway, name }: { gateway: Gateway; name: string }) {
  const styles = useStyles();
  const [roster, setRoster] = useState<ProfileRoster | null>(null);
  useEffect(() => {
    let live = true;
    setRoster(null);
    gateway.profiles?.().then(
      (got) => live && setRoster(got),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [gateway]);
  if (!roster || roster.profiles.length < 2) return null;
  return (
    <Section
      title={`Profiles on ${name}`}
      footer="Chats shows the chats of the profile marked Shown in Chats. Chats in other profiles stay on your gateway; opening them from Pocketgate is planned."
    >
      <View style={styles.card}>
        {roster.profiles.map((p, i) => {
          const line = profileLine(p);
          return (
            <View key={p.name} accessible accessibilityLabel={line ? `${p.label}, ${line}` : p.label} style={[styles.row, i > 0 && styles.rowDivider]}>
              <View style={styles.rowText}>
                <Text style={styles.value} numberOfLines={1}>
                  {p.label}
                </Text>
                {line ? (
                  <Text style={styles.small} numberOfLines={2}>
                    {line}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </Section>
  );
}

/** One group of settings, iOS Settings style: a short header, its rows, and an optional note under them. */
function Section({ title, footer, children }: { title: string; footer?: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.label}>
        {title}
      </Text>
      {children}
      {footer ? <Text style={[styles.small, styles.footer]}>{footer}</Text> : null}
    </View>
  );
}

/** A row that opens a web page. No browser, or a managed device that blocks the link: say so instead of doing nothing. */
function LinkRow({ link, first }: { link: { label: string; url: string }; first?: boolean }) {
  const styles = useStyles();
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        void openLink(link.url, t.scheme).then(
          () => {
            if (link.url === RATE_URL) noteRateOpened();
          },
          () => Alert.alert('Couldn’t open the link', link.url),
        );
      }}
      style={({ pressed }) => [styles.row, !first && styles.rowDivider, styles.linkRow, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.value}>{link.label}</Text>
      <Text style={styles.chevron}>↗</Text>
    </Pressable>
  );
}

/** A labeled row of choices, one of them on. */
function Segments<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.segmentGroup}>
    <Text style={styles.small}>{label}</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.segments}>
      {choices.map((c) => {
        const on = c.id === value;
        return (
          <Pressable
            key={c.id}
            accessibilityRole="radio"
            accessibilityLabel={`${label}: ${c.label}`}
            accessibilityState={{ checked: on }}
            onPress={() => {
              if (on) return;
              haptic.tap();
              onChange(c.id);
            }}
            style={[styles.segment, on && styles.segmentOn]}
          >
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.segmentText, on && styles.segmentTextOn]}>
              {c.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, paddingBottom: 40, gap: 32, width: '100%', maxWidth: READABLE_WIDTH, alignSelf: 'center' },
    section: { gap: 10 },
    footer: { paddingHorizontal: 4 },
    chevron: { fontFamily: font.semibold, fontSize: 16, color: t.muted },
    card: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 4 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
    rowText: { flex: 1, gap: 2 },
    cardNote: { paddingVertical: 12 },
    check: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
    mark: { width: 16, fontFamily: font.bold, fontSize: 16, lineHeight: 22, textAlign: 'center' },
    linkRow: { justifyContent: 'space-between', minHeight: 48 },
    more: { minWidth: 44, minHeight: 44, alignItems: 'flex-end', justifyContent: 'center' },
    moreDots: { fontFamily: font.bold, fontSize: 16, letterSpacing: 1, color: t.muted },
    preview: { paddingVertical: 14 },
    segmentGroup: { gap: 6 },
    segments: { flexDirection: 'row', backgroundColor: t.surface, borderRadius: radius.card, padding: 4, gap: 4 },
    segment: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.card - 4 },
    segmentOn: { backgroundColor: t.bg },
    segmentText: { fontFamily: font.semibold, fontSize: 15, color: t.muted },
    segmentTextOn: { color: t.text },
    dot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    value: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
  }),
);
