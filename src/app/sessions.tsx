import { MenuView } from '@react-native-menu/menu';
import { router, Stack, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PendingApproval } from '../core/chatStore';
import type { SessionSummary } from '../core/gateway';
import { SIDEBAR_WIDTH } from '../core/layout';
import { useKeyCommands } from '../platform/keyCommands';
import { useChats, useGateway, useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { ChatPane } from '../ui/ChatPane';
import { GateGlyph } from '../ui/GateGlyph';
import { haptic } from '../ui/haptics';
import { themed, useTheme, font, largeTitle, mono, radius } from '../ui/theme';
import { useHover } from '../ui/useHover';
import { useLayout } from '../ui/useLayout';

function when(seconds: number | null): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function pushChat(id: string, title: string | null) {
  router.push({ pathname: '/chat/[id]', params: { id, title: title ?? '' } });
}

interface Selection {
  id: string;
  title: string;
}

/**
 * The Chats list. On a wide window it is a sidebar with the open chat beside
 * it (D15); otherwise opening a chat pushes it full screen. Crossing the
 * threshold either way (rotation, Split View, Stage Manager, folding) keeps
 * the same chat open.
 */
export default function Sessions() {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const chats = useChats();
  const focused = useIsFocused();
  const { mode } = useLayout();
  const twoPane = mode === 'twoPane';
  const params = useLocalSearchParams<{ open?: string; title?: string }>();
  const [selected, setSelected] = useState<Selection | null>(params.open ? { id: params.open, title: params.title ?? '' } : null);
  const searchRef = useRef<ComponentRef<typeof TextInput>>(null);

  // A full-screen chat handed over after the window widened.
  useEffect(() => {
    if (params.open) setSelected({ id: params.open, title: params.title ?? '' });
  }, [params.open, params.title]);

  // The window narrowed with a chat open beside the list: keep it open, full screen.
  useEffect(() => {
    if (mode !== 'compact' || !selected) return;
    pushChat(selected.id, selected.title);
    setSelected(null);
    router.setParams({ open: undefined, title: undefined });
    // Only a change of mode should move the open chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const openChat = useCallback(
    (id: string, title: string | null) => {
      if (twoPane) setSelected({ id, title: title ?? '' });
      else pushChat(id, title);
    },
    [twoPane],
  );
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SessionSummary[] | null>(null);
  const { state } = useGatewayContext();
  const gatewayName = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway.name : null;
  const canSearch = typeof gateway.searchSessions === 'function';

  // Search runs on the dashboard (D11); a short pause after typing keeps it to one request.
  useEffect(() => {
    const q = query.trim();
    if (!canSearch || q === '') {
      setResults(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      gateway.searchSessions!(q).then(
        (found) => live && setResults(found),
        (e: Error) => live && setError(e.message),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, canSearch, gateway]);

  const load = useCallback(async () => {
    try {
      setSessions(await gateway.listSessions());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [gateway]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function newChat() {
    try {
      const s = await gateway.createSession();
      haptic.light();
      openChat(s.id, 'New chat');
      if (twoPane) void load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function confirmDelete(s: SessionSummary) {
    Alert.alert('Delete chat?', 'This deletes it on your server too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          gateway.deleteSession(s.id).then(() => {
            if (selected?.id === s.id) setSelected(null);
            return load();
          }, (e: Error) => setError(e.message)),
      },
    ]);
  }

  useKeyCommands(
    [
      { input: 'n', modifiers: ['cmd'], title: 'New chat', run: () => void newChat() },
      { input: 'f', modifiers: ['cmd'], title: 'Search chats', run: () => searchRef.current?.focus() },
      { input: ',', modifiers: ['cmd'], title: 'Settings', run: () => router.push('/settings') },
      { input: 'r', modifiers: ['cmd'], title: 'Refresh', run: () => void load() },
    ],
    focused,
  );

  const pending = chats.pendingApprovals();
  const waiting = new Set(pending.map((p) => p.sessionId));
  const titleOf = (id: string) => sessions?.find((s) => s.id === id)?.title ?? null;
  const searching = results !== null;
  const rest = searching ? results : (sessions ?? []).filter((s) => !waiting.has(s.id));

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.largeTitle} maxFontSizeMultiplier={1.5}>
          Chats
        </Text>
        <StatusPill demo={gateway.kind === 'demo'} name={gatewayName} reconnecting={chats.anyReconnecting()} />
      </View>
      {canSearch ? (
        <TextInput
          ref={searchRef}
          value={query}
          onChangeText={setQuery}
          placeholder="Search chats"
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          accessibilityLabel="Search chats"
          style={styles.search}
        />
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!searching && pending.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: t.amberText }]}>Needs you</Text>
          {pending.map((p) => (
            <NeedsYouRow key={p.itemId} pending={p} title={titleOf(p.sessionId)} onOpen={openChat} />
          ))}
        </View>
      ) : null}
      {!searching && rest.length > 0 && pending.length > 0 ? <Text style={styles.sectionLabel}>Recent</Text> : null}
    </View>
  );

  const listPane = (
    <View style={twoPane ? styles.sidebar : styles.screen}>
      {sessions === null && !error ? (
        <ActivityIndicator style={{ marginTop: 32 }} color={t.accent} />
      ) : (
        <FlatList
          data={rest}
          keyExtractor={(s) => s.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
          refreshControl={
            <RefreshControl
              tintColor={t.muted}
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={
            searching ? (
              <Text style={styles.empty}>No chats match.</Text>
            ) : pending.length === 0 ? (
              <View style={styles.emptyBox}>
                <GateGlyph size={56} />
                <Text style={styles.emptyTitle}>No chats yet</Text>
                <Text style={styles.emptyBody}>Start one and your agent gets to work on your server.</Text>
              </View>
            ) : undefined
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => (
            <SessionRow
              item={item}
              live={chats.isLive(item.id)}
              selected={twoPane && selected?.id === item.id}
              onOpen={() => openChat(item.id, item.title)}
              onDelete={() => confirmDelete(item)}
            />
          )}
        />
      )}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button label="New chat" onPress={newChat} />
      </View>
    </View>
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerButtons}>
              {gateway.server ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Server"
                  accessibilityHint="Shows server health, usage and scheduled jobs"
                  onPress={() => router.push('/server')}
                  style={styles.headerButton}
                >
                  <Text style={styles.headerLink} maxFontSizeMultiplier={1.4}>
                    Server
                  </Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} style={styles.headerButton}>
                <Text style={styles.headerLink} maxFontSizeMultiplier={1.4}>
                  Settings
                </Text>
              </Pressable>
            </View>
          ),
        }}
      />
      {twoPane ? (
        <View style={styles.split}>
          {listPane}
          <View style={styles.detail}>
            {selected ? (
              <ChatPane id={selected.id} title={selected.title || titleOf(selected.id) || 'Chat'} showTitleBar />
            ) : (
              <View style={styles.detailEmpty}>
                <GateGlyph size={64} />
                <Text style={styles.emptyTitle}>Pick a chat</Text>
                <Text style={styles.emptyBody}>Or start a new one. Anything waiting on you shows under Needs you.</Text>
              </View>
            )}
          </View>
        </View>
      ) : (
        listPane
      )}
    </View>
  );
}

function SessionRow({
  item,
  live,
  selected,
  onOpen,
  onDelete,
}: {
  item: SessionSummary;
  live: boolean;
  selected: boolean;
  onOpen(): void;
  onDelete(): void;
}) {
  const styles = useStyles();
  const t = useTheme();
  const [hovered, hover] = useHover();
  return (
    // Long press on touch, or a secondary click with a trackpad or mouse, opens a native menu.
    <MenuView
      shouldOpenOnLongPress
      actions={[
        { id: 'open', title: 'Open' },
        { id: 'delete', title: 'Delete', attributes: { destructive: true } },
      ]}
      onPressAction={({ nativeEvent }) => (nativeEvent.event === 'delete' ? onDelete() : onOpen())}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityActions={[{ name: 'delete', label: 'Delete chat' }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === 'delete' && onDelete()}
        onPress={onOpen}
        {...hover}
        style={({ pressed }) => [
          styles.row,
          (hovered || pressed) && { backgroundColor: t.surface },
          selected && { backgroundColor: t.raised },
        ]}
      >
        <View style={styles.rowTop}>
          <Text numberOfLines={1} style={styles.rowTitle}>
            {item.title || 'Untitled chat'}
          </Text>
          {live ? <View style={styles.liveDot} accessibilityLabel="Running" /> : null}
          <Text style={styles.meta}>{when(item.lastActive)}</Text>
        </View>
        {item.preview ? (
          <Text numberOfLines={2} style={styles.preview}>
            {item.preview}
          </Text>
        ) : null}
      </Pressable>
    </MenuView>
  );
}

function StatusPill({ demo, name, reconnecting }: { demo: boolean; name: string | null; reconnecting: boolean }) {
  const styles = useStyles();
  const t = useTheme();
  if (reconnecting) {
    return (
      <View style={styles.pill} accessibilityLiveRegion="polite">
        <View style={[styles.pillDot, { backgroundColor: t.amberOutline }]} />
        <Text style={styles.pillText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          Reconnecting…
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.pill}>
      <View style={[styles.pillDot, { backgroundColor: demo ? t.accent : t.success }]} />
      <Text style={styles.pillText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {demo ? 'Demo' : (name ?? 'Connected')}
      </Text>
    </View>
  );
}

function NeedsYouRow({
  pending,
  title,
  onOpen,
}: {
  pending: PendingApproval;
  title: string | null;
  onOpen(id: string, title: string | null): void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.needs}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={styles.needsTitle}>
          {title || 'Chat'}
        </Text>
        <Text numberOfLines={1} style={[styles.needsCommand, mono]}>
          {pending.approval.command ?? 'Wants to run a command'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Review the command in ${title || 'this chat'}`}
        onPress={() => onOpen(pending.sessionId, title)}
        style={({ pressed }) => [styles.review, pressed && { opacity: 0.85 }]}
      >
        <Text style={styles.reviewText}>Review</Text>
      </Pressable>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  header: { paddingHorizontal: 20, paddingBottom: 4, gap: 14 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  largeTitle: { ...largeTitle, color: t.text },
  headerButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  headerLink: { fontFamily: font.semibold, fontSize: 16, color: t.link },
  headerButtons: { flexDirection: 'row', gap: 20, marginRight: Platform.OS === 'web' ? 20 : 0 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: t.raised,
  },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontFamily: font.semibold, fontSize: 13, color: t.muted, maxWidth: 200, flexShrink: 1 },
  section: { gap: 8 },
  sectionLabel: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
  needs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    paddingLeft: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.amberBorder,
    backgroundColor: t.amberBg,
  },
  needsTitle: { fontFamily: font.bold, fontSize: 16, color: t.text },
  needsCommand: { fontSize: 13, color: t.needsCommand },
  review: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: t.reviewBg, justifyContent: 'center' },
  reviewText: { fontFamily: font.bold, fontSize: 15, color: t.reviewText },
  row: { paddingHorizontal: 20, paddingVertical: 14, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { flex: 1, fontFamily: font.semibold, fontSize: 16, color: t.text },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent },
  meta: { fontSize: 13, color: t.muted },
  preview: { fontSize: 14, lineHeight: 20, color: t.muted },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: t.divider, marginLeft: 20 },
  empty: { textAlign: 'center', marginTop: 48, fontSize: 15, color: t.muted },
  emptyBox: { alignItems: 'center', gap: 8, marginTop: 56, paddingHorizontal: 32 },
  emptyTitle: { fontFamily: font.heavy, fontSize: 20, color: t.text, textAlign: 'center', marginTop: 4 },
  emptyBody: { fontSize: 15, lineHeight: 22, color: t.muted, textAlign: 'center', maxWidth: 360 },
  split: { flex: 1, flexDirection: 'row' },
  sidebar: { width: SIDEBAR_WIDTH, backgroundColor: t.bg, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: t.divider },
  detail: { flex: 1 },
  detailEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32 },
  error: { fontSize: 14, lineHeight: 20, color: t.error },
    search: {
      borderWidth: 1,
      borderColor: t.border,
      borderRadius: radius.input,
      backgroundColor: t.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontSize: 16,
      color: t.text,
    },
  footer: { position: 'absolute', left: 20, right: 20, bottom: 0 },
  }),
);
