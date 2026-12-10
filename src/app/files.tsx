import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { splitRel, type FolderEntry } from '../core/chatFiles';
import { madeInChat, type MadePage } from '../core/chatMade';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { haptic } from '../ui/haptics';
import { PageSheet } from '../ui/PageCard';
import { font, mono, radius, themed } from '../ui/theme';

/**
 * Files (1.2): what the agent made in this chat, and the chat's folder on the
 * gateway. Read-only: open a file to read it or save a copy. Pocketgate never
 * writes, renames or deletes anything here.
 */
export default function Files() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const gateway = useGateway();
  const chats = useChats();
  const items = chats.get(id).items;
  const canBrowse = typeof gateway.chatFolder === 'function' && typeof gateway.listFolder === 'function';

  const [folder, setFolder] = useState<string | null | undefined>(canBrowse ? undefined : null);
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<FolderEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<MadePage | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Android back goes Up a folder before it closes the sheet.
  useEffect(() => {
    if (dir === '') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setDir(splitRel(dir).parent);
      return true;
    });
    return () => sub.remove();
  }, [dir]);

  // Opened straight from a link (or after a restart), the chat may not be read yet.
  useEffect(() => {
    if (!chats.isLoaded(id)) void chats.load(id).catch(() => undefined);
  }, [chats, id]);

  useEffect(() => {
    if (!canBrowse) return;
    let live = true;
    setFolderError(null);
    gateway.chatFolder!(id).then(
      (got) => live && setFolder(got),
      (e: Error) => {
        if (!live) return;
        setFolder(null);
        setFolderError(e.message || 'Couldn’t reach your gateway.');
      },
    );
    return () => {
      live = false;
    };
  }, [gateway, id, canBrowse, attempt]);

  useEffect(() => {
    if (!folder) return;
    let live = true;
    setEntries(null);
    setError(null);
    gateway.listFolder!(id, dir).then(
      (got) => live && setEntries(got),
      (e: Error) => live && setError(e.message || 'The gateway didn’t list this folder.'),
    );
    return () => {
      live = false;
    };
  }, [gateway, id, folder, dir, attempt]);
  const retry = () => {
    haptic.tap();
    setAttempt((n) => n + 1);
  };

  const made = useMemo(() => madeInChat(items, folder ?? null), [items, folder]);
  const open = (rel: string) => {
    haptic.tap();
    router.push({ pathname: '/file', params: { id, rel } });
  };
  const atTop = dir === '';

  return (
    <ScrollView nestedScrollEnabled style={styles.flex} contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      {Platform.OS === 'android' ? <View importantForAccessibility="no" style={styles.handle} /> : null}
      <Text accessibilityRole="header" style={styles.title}>
        Files
      </Text>

      {atTop && (made.files.length > 0 || made.pages.length > 0) ? (
        <View style={styles.block}>
          <Text style={styles.label}>Made in this chat</Text>
          <View style={styles.card}>
            {made.pages.map((p, i) => (
              <Row
                key={`p${p.itemId}-${i}`}
                glyph={p.page.kind === 'svg' ? '◇' : '▤'}
                label={p.page.title}
                hint={p.page.kind === 'svg' ? 'Drawing in a reply' : 'Page in a reply'}
                divider={i > 0}
                onPress={() => {
                  haptic.tap();
                  setPage(p);
                }}
              />
            ))}
            {made.files.map((f, i) => (
              <Row
                key={`f${f.rel}`}
                glyph="▢"
                label={splitRel(f.rel).name}
                hint={f.rel}
                mono
                divider={i > 0 || made.pages.length > 0}
                onPress={() => open(f.rel)}
              />
            ))}
          </View>
          {made.files.length > 0 ? <Text style={styles.small}>Files your agent wrote or changed in this chat, where the step named the file.</Text> : null}
        </View>
      ) : null}

      <View style={styles.block}>
        <Text style={styles.label}>Folder</Text>
        {folder === undefined ? (
          <ActivityIndicator style={styles.spinner} />
        ) : folder === null ? (
          <View style={[styles.card, styles.note]}>
            <Text style={styles.small}>
              {folderError
                ? `Couldn’t read this chat’s folder. ${folderError}`
                : canBrowse
                  ? 'Hermes didn’t name a working folder for this chat that Pocketgate can open. It won’t open every file on your gateway.'
                  : 'This gateway doesn’t share its files. Folder browsing needs Hermes 1.0 or later.'}
            </Text>
            {folderError ? <Retry onPress={retry} /> : null}
          </View>
        ) : (
          <>
            <Text numberOfLines={2} style={[styles.small, mono]}>
              {dir ? `${folder.replace(/[\\/]+$/, '')}/${dir}` : folder}
            </Text>
            <View style={styles.card}>
              {!atTop ? <Row glyph="↰" label="Up" divider={false} onPress={() => setDir(splitRel(dir).parent)} /> : null}
              {error ? (
                <View style={styles.note}>
                  <Text style={styles.small}>{error}</Text>
                  <Retry onPress={retry} />
                </View>
              ) : entries === null ? (
                <ActivityIndicator style={styles.spinner} />
              ) : entries.length === 0 ? (
                <Text style={[styles.small, styles.note]}>Nothing in this folder.</Text>
              ) : (
                entries.map((e, i) => (
                  <Row
                    key={e.rel}
                    glyph={e.isDir ? '▸' : '▢'}
                    label={e.name}
                    mono
                    chevron={e.isDir}
                    divider={i > 0 || !atTop}
                    onPress={() => {
                      if (e.isDir) {
                        haptic.tap();
                        setDir(e.rel);
                      } else open(e.rel);
                    }}
                  />
                ))
              )}
            </View>
            {entries && entries.length >= 500 ? <Text style={styles.small}>Showing the first 500 items in this folder.</Text> : null}
          </>
        )}
      </View>

      {page ? <PageSheet page={page.page} onClose={() => setPage(null)} /> : null}
    </ScrollView>
  );
}

function Retry({ onPress }: { onPress(): void }) {
  const styles = useStyles();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.retry, pressed && { opacity: 0.6 }]}>
      <Text style={styles.retryText}>Try again</Text>
    </Pressable>
  );
}

function Row(props: { glyph: string; label: string; hint?: string; mono?: boolean; chevron?: boolean; divider: boolean; onPress(): void }) {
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
        <Text numberOfLines={1} style={[styles.value, props.mono && mono]}>
          {props.label}
        </Text>
        {props.hint ? (
          <Text numberOfLines={1} style={[styles.small, props.mono && mono]}>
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
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 8 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    glyph: { width: 20, textAlign: 'center', fontSize: 16, color: t.accent },
    rowText: { flex: 1, gap: 2 },
    value: { fontSize: 16, lineHeight: 22, color: t.text, fontFamily: font.medium },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    chevron: { fontSize: 20, color: t.muted },
    spinner: { paddingVertical: 16 },
    retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
    retryText: { fontFamily: font.semibold, fontSize: 15, color: t.link },
  }),
);
