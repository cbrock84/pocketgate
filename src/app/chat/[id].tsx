import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { toRows } from '../../core/rows';
import { useChats, useGateway, useGatewayLabel } from '../../platform/GatewayProvider';
import { ApprovalSheet } from '../../ui/ApprovalSheet';
import { Button } from '../../ui/Button';
import { ChatItemView } from '../../ui/ChatItemView';
import { themed, useTheme, font, radius } from '../../ui/theme';

export default function Chat() {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const chats = useChats();
  const where = useGatewayLabel();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const [draft, setDraft] = useState('');
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<FlatList>(null);

  // The store keeps the stream when this screen closes, so a waiting run
  // shows under "Needs you" on the Chats list instead of being interrupted.
  useEffect(() => {
    void chats.load(id);
  }, [chats, id]);

  const state = chats.get(id);
  const loadError = chats.loadError(id);
  const rows = useMemo(() => toRows(state.items), [state.items]);

  const pending = state.items.find(
    (i) => i.kind === 'approval' && (i.status === 'pending' || i.status === 'sending'),
  );
  const pendingApproval = pending?.kind === 'approval' ? pending : null;
  const sheetItem = pendingApproval && !dismissed.has(pendingApproval.id) ? pendingApproval : null;

  const send = () => {
    if (chats.send(id, draft)) setDraft('');
  };

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <Stack.Screen options={{ title: title || 'Chat' }} />
      {gateway.kind === 'demo' ? <Text style={styles.banner}>Demo mode · replies are scripted</Text> : null}
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={(r) => r.id}
        contentContainerStyle={styles.list}
        keyboardDismissMode="interactive"
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListHeaderComponent={loadError ? <Text style={[styles.banner, { color: t.error }]}>{loadError}</Text> : undefined}
        renderItem={({ item }) => (
          <ChatItemView
            row={item}
            onReview={(itemId) =>
              setDismissed((d) => {
                const next = new Set(d);
                next.delete(itemId);
                return next;
              })
            }
          />
        )}
      />
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Message your agent"
          placeholderTextColor={t.muted}
          multiline
          style={styles.input}
        />
        {state.busy ? (
          <Button label="Stop" compact onPress={() => void chats.stop(id)} accessibilityLabel="Stop the run" />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={draft.trim() === ''}
            onPress={send}
            style={({ pressed }) => [styles.send, { opacity: draft.trim() === '' ? 0.4 : pressed ? 0.8 : 1 }]}
          >
            <Text style={styles.sendArrow}>↑</Text>
          </Pressable>
        )}
      </View>
      <ApprovalSheet
        approval={sheetItem?.approval ?? null}
        sending={sheetItem?.status === 'sending'}
        where={where}
        onChoose={(choice) => sheetItem && void chats.resolve(id, sheetItem.id, choice)}
        onDismiss={() => sheetItem && setDismissed((d) => new Set(d).add(sheetItem.id))}
      />
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  list: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  banner: { textAlign: 'center', fontFamily: font.medium, fontSize: 13, color: t.muted, paddingVertical: 6 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: t.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.divider,
  },
  input: {
    flex: 1,
    maxHeight: 140,
    minHeight: 44,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.fieldBg,
    borderRadius: radius.button,
    paddingHorizontal: 16,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 16,
    color: t.text,
  },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' },
  sendArrow: { fontFamily: font.heavy, fontSize: 20, color: t.scheme === 'light' ? '#FFFFFF' : t.bg, marginTop: -2 },
  }),
);
