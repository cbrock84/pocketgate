import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import type { SessionSummary } from '../core/gateway';
import { useGateway } from '../platform/GatewayProvider';
import { useTheme } from '../ui/theme';

function when(seconds: number | null): string {
  if (!seconds) return '';
  const d = new Date(seconds * 1000);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function Sessions() {
  const t = useTheme();
  const gateway = useGateway();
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
      router.push({ pathname: '/chat/[id]', params: { id: s.id, title: 'New chat' } });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function confirmDelete(s: SessionSummary) {
    Alert.alert('Delete chat?', 'This deletes it on your Hermes server too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => gateway.deleteSession(s.id).then(load, (e: Error) => setError(e.message)),
      },
    ]);
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: gateway.kind === 'demo' ? 'Chats (demo)' : 'Chats',
          headerRight: () => (
            <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} hitSlop={12}>
              <Text style={{ color: t.accent, fontSize: 16 }}>Settings</Text>
            </Pressable>
          ),
        }}
      />
      {error ? <Text style={[styles.error, { color: t.error }]}>{error}</Text> : null}
      {sessions === null && !error ? (
        <ActivityIndicator style={{ marginTop: 32 }} color={t.muted} />
      ) : (
        <FlatList
          data={sessions ?? []}
          keyExtractor={(s) => s.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={<Text style={[styles.empty, { color: t.muted }]}>No chats yet.</Text>}
          renderItem={({ item }) => (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.id, title: item.title ?? '' } })}
              onLongPress={() => confirmDelete(item)}
              style={({ pressed }) => [styles.row, { borderColor: t.border, backgroundColor: pressed ? t.code : t.bg }]}
            >
              <View style={styles.rowTop}>
                <Text numberOfLines={1} style={[styles.title, { color: t.text }]}>
                  {item.title || 'Untitled chat'}
                </Text>
                <Text style={[styles.meta, { color: t.muted }]}>{when(item.lastActive)}</Text>
              </View>
              {item.preview ? (
                <Text numberOfLines={2} style={[styles.preview, { color: t.muted }]}>
                  {item.preview}
                </Text>
              ) : null}
            </Pressable>
          )}
        />
      )}
      <Pressable accessibilityRole="button" onPress={newChat} style={[styles.fab, { backgroundColor: t.accent }]}>
        <Text style={[styles.fabText, { color: t.accentText }]}>New chat</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  title: { fontSize: 16, fontWeight: '600', flex: 1 },
  meta: { fontSize: 13 },
  preview: { fontSize: 14, lineHeight: 19 },
  empty: { textAlign: 'center', marginTop: 48, fontSize: 15 },
  error: { padding: 16, fontSize: 14 },
  fab: { position: 'absolute', right: 20, bottom: 36, borderRadius: 28, paddingHorizontal: 22, paddingVertical: 15 },
  fabText: { fontSize: 16, fontWeight: '700' },
});
