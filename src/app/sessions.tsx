import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PendingApproval } from '../core/chatStore';
import type { SessionSummary } from '../core/gateway';
import { useChats, useGateway, useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { themed, useTheme, font, largeTitle, mono, radius } from '../ui/theme';

function when(seconds: number | null): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function openChat(id: string, title: string | null) {
  router.push({ pathname: '/chat/[id]', params: { id, title: title ?? '' } });
}

export default function Sessions() {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const chats = useChats();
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
      openChat(s.id, 'New chat');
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
        onPress: () => gateway.deleteSession(s.id).then(load, (e: Error) => setError(e.message)),
      },
    ]);
  }

  const pending = chats.pendingApprovals();
  const waiting = new Set(pending.map((p) => p.sessionId));
  const titleOf = (id: string) => sessions?.find((s) => s.id === id)?.title ?? null;
  const searching = results !== null;
  const rest = searching ? results : (sessions ?? []).filter((s) => !waiting.has(s.id));

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.largeTitle}>
          Chats
        </Text>
        <StatusPill demo={gateway.kind === 'demo'} name={gatewayName} />
      </View>
      {canSearch ? (
        <TextInput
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
            <NeedsYouRow key={p.itemId} pending={p} title={titleOf(p.sessionId)} />
          ))}
        </View>
      ) : null}
      {!searching && rest.length > 0 && pending.length > 0 ? <Text style={styles.sectionLabel}>Recent</Text> : null}
    </View>
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} style={styles.headerButton}>
              <Text style={styles.headerLink}>Settings</Text>
            </Pressable>
          ),
        }}
      />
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
              <Text style={styles.empty}>No chats yet. Start one below.</Text>
            ) : undefined
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Long press to delete"
              onPress={() => openChat(item.id, item.title)}
              onLongPress={() => confirmDelete(item)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface }]}
            >
              <View style={styles.rowTop}>
                <Text numberOfLines={1} style={styles.rowTitle}>
                  {item.title || 'Untitled chat'}
                </Text>
                {chats.isLive(item.id) ? <View style={styles.liveDot} accessibilityLabel="Running" /> : null}
                <Text style={styles.meta}>{when(item.lastActive)}</Text>
              </View>
              {item.preview ? (
                <Text numberOfLines={2} style={styles.preview}>
                  {item.preview}
                </Text>
              ) : null}
            </Pressable>
          )}
        />
      )}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button label="New chat" onPress={newChat} />
      </View>
    </View>
  );
}

function StatusPill({ demo, name }: { demo: boolean; name: string | null }) {
  const styles = useStyles();
  const t = useTheme();
  return (
    <View style={styles.pill}>
      <View style={[styles.pillDot, { backgroundColor: demo ? t.accent : t.success }]} />
      <Text style={styles.pillText} numberOfLines={1}>
        {demo ? 'Demo' : (name ?? 'Connected')}
      </Text>
    </View>
  );
}

function NeedsYouRow({ pending, title }: { pending: PendingApproval; title: string | null }) {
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
        onPress={() => openChat(pending.sessionId, title)}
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
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  largeTitle: { ...largeTitle, color: t.text },
  headerButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end', marginRight: Platform.OS === 'web' ? 20 : 0 },
  headerLink: { fontFamily: font.semibold, fontSize: 16, color: t.link },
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
  pillText: { fontFamily: font.semibold, fontSize: 13, color: t.muted, maxWidth: 140 },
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
