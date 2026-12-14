import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { folderLabel } from '../core/chatFiles';
import {
  FOLDER_CHANGE_UNAVAILABLE,
  folderChangeNote,
  folderChangeSummary,
  folderRowLabel,
  parentFolder,
  planFolderChange,
  type GatewayFolder,
} from '../core/folderChange';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { font, mono, radius, themed } from '../ui/theme';

/**
 * Change folder (1.3, D115): pick another working folder for this chat, then confirm.
 * The picker shows only folders the gateway listed (`/api/fs/list`) and the parent of
 * the one on screen, never the root of the gateway or a drive, and nothing can be typed.
 * The confirm step names the folder the chat leaves and the one it goes to, in full.
 */
export default function ChangeFolder() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const gateway = useGateway();
  const chats = useChats();
  const busy = chats.statusOf(id) !== null;

  const [current, setCurrent] = useState<string | null | undefined>(undefined);
  const [home, setHome] = useState<string | null>(null);
  const [dir, setDir] = useState<string | null>(null);
  const [folders, setFolders] = useState<GatewayFolder[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Whether this chat's session mode can be moved, from what the app already holds (D115). Nothing is sent
  // to find out: true also means "not known yet", and the confirm step refuses a gateway-mode chat then.
  const [available, setAvailable] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let live = true;
    setAvailable(undefined);
    if (!gateway.folderChangeAvailable) {
      setAvailable(gateway.canSetFolder?.(id) !== false);
      return;
    }
    gateway.folderChangeAvailable(id).then(
      (got) => live && setAvailable(got),
      // Not known: offered, and the move itself still refuses on a gateway session.
      () => live && setAvailable(true),
    );
    return () => {
      live = false;
    };
  }, [gateway, id]);

  useEffect(() => {
    let live = true;
    gateway.homeFolder?.().then(
      (got) => live && setHome(got),
      () => undefined,
    );
    if (!gateway.chatFolder) {
      setCurrent(null);
      return;
    }
    gateway.chatFolder(id).then(
      (got) => {
        if (!live) return;
        setCurrent(got);
        setDir((d) => d ?? got);
      },
      (e: Error) => {
        if (!live) return;
        setCurrent(null);
        setListError(e.message || 'Couldn’t reach your gateway.');
      },
    );
    return () => {
      live = false;
    };
  }, [gateway, id]);

  useEffect(() => {
    if (!dir || !gateway.gatewayFolders) return;
    let live = true;
    setFolders(null);
    setListError(null);
    gateway.gatewayFolders(dir).then(
      (got) => live && setFolders(got),
      (e: Error) => live && setListError(e.message || 'The gateway didn’t list this folder.'),
    );
    return () => {
      live = false;
    };
  }, [gateway, dir, attempt]);

  const up = dir ? parentFolder(dir) : null;
  // Android back steps out of the confirm step, then up a folder, before it closes the sheet.
  useEffect(() => {
    if (!confirming && !up) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirming) setConfirming(false);
      else if (up) setDir(up);
      return true;
    });
    return () => sub.remove();
  }, [confirming, up]);

  const plan = dir ? planFolderChange(current ?? null, dir) : null;
  const summary = plan?.ok ? folderChangeSummary(plan.from, plan.to, home) : null;
  const dirLabel = dir ? folderLabel(dir, { home, max: 4096 }) : null;

  const change = () => {
    if (!plan?.ok || !gateway.setChatFolder) return;
    setSending(true);
    setSendError(null);
    gateway.setChatFolder(id, plan.to).then(
      (now) => {
        haptic.success();
        chats.dispatch(id, { type: 'local.note', text: folderChangeNote(now, home) });
        router.back();
      },
      (e: Error) => {
        haptic.error();
        setSending(false);
        setSendError(e.message || 'Your gateway didn’t change the folder. Try again.');
      },
    );
  };

  return (
    <ScrollView nestedScrollEnabled style={styles.flex} contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      {Platform.OS === 'android' ? <View importantForAccessibility="no" style={styles.handle} /> : null}
      <Text accessibilityRole="header" style={styles.title}>
        {confirming ? 'Change working folder?' : 'Change folder'}
      </Text>

      {available === false ? (
        <View style={[styles.card, styles.note]}>
          <Text accessibilityLiveRegion="polite" style={styles.small}>
            {FOLDER_CHANGE_UNAVAILABLE}
          </Text>
        </View>
      ) : null}

      {busy ? (
        <View style={[styles.card, styles.note]}>
          <Text style={styles.small}>The agent is working or waiting on you in this chat. Change the folder once it finishes.</Text>
        </View>
      ) : null}

      {confirming && summary ? (
        <View style={styles.block}>
          <View accessible accessibilityLabel={summary.accessibility} style={[styles.card, styles.note, styles.paths]}>
            <Text style={styles.label}>From</Text>
            <Text selectable style={[styles.path, mono]}>
              {summary.from}
            </Text>
            <Text importantForAccessibility="no" style={styles.arrow}>
              ↓
            </Text>
            <Text style={styles.label}>To</Text>
            <Text selectable style={[styles.path, mono]}>
              {summary.to}
            </Text>
          </View>
          <Text style={styles.small}>{summary.body}</Text>
          {sendError ? (
            <Text accessibilityLiveRegion="polite" style={styles.error}>
              {sendError}
            </Text>
          ) : null}
          <Button label="Change folder" busy={sending} disabled={busy || available !== true} onPress={change} />
          <Button label="Back" variant="quiet" disabled={sending} onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <>
          <View style={styles.block}>
            <Text style={styles.label}>Now</Text>
            {current === undefined ? (
              <ActivityIndicator style={styles.spinner} />
            ) : (
              <Text selectable numberOfLines={3} style={[styles.small, mono]}>
                {folderLabel(current, { home, max: 4096 })?.text ?? 'Hermes didn’t name a working folder for this chat.'}
              </Text>
            )}
          </View>

          {current === null && !dir ? (
            <View style={[styles.card, styles.note]}>
              <Text style={styles.small}>
                {listError
                  ? `Couldn’t read this chat’s folder. ${listError}`
                  : 'Pocketgate starts from the chat’s own folder, and Hermes didn’t name one, so there is nowhere to start from. Start a new chat in the folder you want instead.'}
              </Text>
            </View>
          ) : dir ? (
            <View style={styles.block}>
              <Text style={styles.label}>Pick a folder</Text>
              <Text numberOfLines={3} style={[styles.small, mono]}>
                {dirLabel?.text ?? dir}
              </Text>
              <View style={styles.card}>
                {up ? <Row glyph="↰" label="Up" hint={folderLabel(up, { home, max: 4096 })?.text} divider={false} onPress={() => setDir(up)} /> : null}
                {listError ? (
                  <View style={styles.note}>
                    <Text style={styles.small}>{listError}</Text>
                    <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.6 }]}>
                      <Text style={styles.retryText}>Try again</Text>
                    </Pressable>
                  </View>
                ) : folders === null ? (
                  <ActivityIndicator style={styles.spinner} />
                ) : folders.length === 0 ? (
                  <Text style={[styles.small, styles.note]}>No folders inside this one.</Text>
                ) : (
                  folders.map((f, i) => (
                    <Row
                      key={f.path}
                      glyph="▸"
                      label={folderRowLabel(f)}
                      chevron
                      divider={i > 0 || !!up}
                      onPress={() => {
                        haptic.tap();
                        setDir(f.path);
                      }}
                    />
                  ))
                )}
              </View>
              {folders && folders.length >= 500 ? <Text style={styles.small}>Showing the first 500 folders.</Text> : null}
              {plan && !plan.ok ? (
                <Text style={styles.small}>
                  {plan.reason === 'same'
                    ? 'This is the chat’s folder now. Open a folder inside it, or go up, to pick another.'
                    : 'Pocketgate can’t show this folder’s name exactly, so it won’t move the chat here.'}
                </Text>
              ) : null}
              <Button
                label="Use this folder"
                disabled={busy || available !== true || !plan?.ok || !gateway.setChatFolder}
                accessibilityLabel={dirLabel ? `Use this folder, ${dirLabel.full}` : 'Use this folder'}
                onPress={() => {
                  haptic.tap();
                  setSendError(null);
                  setConfirming(true);
                }}
              />
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

function Row(props: { glyph: string; label: string; hint?: string; chevron?: boolean; divider: boolean; onPress(): void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.hint ? `${props.label}, ${props.hint}` : props.label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, props.divider && styles.divider, pressed && { opacity: 0.6 }]}
    >
      <Text importantForAccessibility="no" style={styles.glyph}>
        {props.glyph}
      </Text>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.value, mono]}>
          {props.label}
        </Text>
        {props.hint ? (
          <Text numberOfLines={1} ellipsizeMode="middle" style={[styles.small, mono]}>
            {props.hint}
          </Text>
        ) : null}
      </View>
      {props.chevron ? (
        <Text importantForAccessibility="no" style={styles.chevron}>
          ›
        </Text>
      ) : null}
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, paddingTop: 24, gap: 18 },
    handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: t.controlBorder, marginTop: -8, marginBottom: 2 },
    title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, letterSpacing: -0.4, color: t.text },
    block: { gap: 8 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    card: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 16 },
    note: { paddingVertical: 14 },
    paths: { gap: 4 },
    path: { fontSize: 15, lineHeight: 21, color: t.text },
    arrow: { fontSize: 18, color: t.muted, paddingVertical: 2 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    glyph: { width: 20, textAlign: 'center', fontSize: 16, color: t.accent },
    rowText: { flex: 1, gap: 2 },
    value: { fontSize: 16, lineHeight: 22, color: t.text, fontFamily: font.medium },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    error: { fontSize: 13, lineHeight: 19, color: t.error },
    chevron: { fontSize: 20, color: t.muted },
    spinner: { paddingVertical: 16 },
    retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    retryText: { fontFamily: font.semibold, fontSize: 15, color: t.link },
  }),
);
