import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PendingApproval } from '../core/chatStore';
import type { SessionSummary } from '../core/gateway';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { font, largeTitle, mono, radius, theme } from '../ui/theme';

function when(seconds: number | null): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function openChat(id: string, title: string | null) {
  router.push({ pathname: '/chat/[id]', params: { id, title: title ?? '' } });
}

export default function Sessions() {
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const chats = useChats();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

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
  const rest = (sessions ?? []).filter((s) => !waiting.has(s.id));

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.largeTitle}>
          Chats
        </Text>
        <StatusPill demo={gateway.kind === 'demo'} />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {pending.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.sectionLabel, { color: theme.amber }]}>Needs you</Text>
          {pending.map((p) => (
            <NeedsYouRow key={p.itemId} pending={p} title={titleOf(p.sessionId)} />
          ))}
        </View>
      ) : null}
      {rest.length > 0 && pending.length > 0 ? <Text style={styles.sectionLabel}>Recent</Text> : null}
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
        <ActivityIndicator style={{ marginTop: 32 }} color={theme.accent} />
      ) : (
        <FlatList
          data={rest}
          keyExtractor={(s) => s.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}
          refreshControl={
            <RefreshControl
              tintColor={theme.muted}
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={
            pending.length === 0 ? <Text style={styles.empty}>No chats yet. Start one below.</Text> : undefined
          }
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Long press to delete"
              onPress={() => openChat(item.id, item.title)}
              onLongPress={() => confirmDelete(item)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.surface }]}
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

function StatusPill({ demo }: { demo: boolean }) {
  return (
    <View style={styles.pill}>
      <View style={[styles.pillDot, { backgroundColor: demo ? theme.accent : theme.success }]} />
      <Text style={styles.pillText}>{demo ? 'Demo' : 'Connected'}</Text>
    </View>
  );
}

function NeedsYouRow({ pending, title }: { pending: PendingApproval; title: string | null }) {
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

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  header: { paddingHorizontal: 20, paddingBottom: 4, gap: 14 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  largeTitle: { ...largeTitle, color: theme.text },
  headerButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end', marginRight: Platform.OS === 'web' ? 20 : 0 },
  headerLink: { fontFamily: font.semibold, fontSize: 16, color: theme.link },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: theme.raised,
  },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontFamily: font.semibold, fontSize: 13, color: theme.muted },
  section: { gap: 8 },
  sectionLabel: { fontFamily: font.bold, fontSize: 13, color: theme.muted, textTransform: 'uppercase', letterSpacing: 1 },
  needs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    paddingLeft: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: theme.amberBorder,
    backgroundColor: theme.amberBg,
  },
  needsTitle: { fontFamily: font.bold, fontSize: 16, color: theme.text },
  needsCommand: { fontSize: 13, color: theme.amberSoft },
  review: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: theme.amber, justifyContent: 'center' },
  reviewText: { fontFamily: font.bold, fontSize: 15, color: theme.amberInk },
  row: { paddingHorizontal: 20, paddingVertical: 14, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { flex: 1, fontFamily: font.semibold, fontSize: 16, color: theme.text },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.accent },
  meta: { fontSize: 13, color: theme.muted },
  preview: { fontSize: 14, lineHeight: 20, color: theme.muted },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: theme.divider, marginLeft: 20 },
  empty: { textAlign: 'center', marginTop: 48, fontSize: 15, color: theme.muted },
  error: { fontSize: 14, lineHeight: 20, color: theme.error },
  footer: { position: 'absolute', left: 20, right: 20, bottom: 0 },
});
