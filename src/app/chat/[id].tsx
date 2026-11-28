import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ApprovalChoice } from '../../core/events';
import type { StreamHandle } from '../../core/gateway';
import { chatReducer, historyToItems, initialChatState } from '../../core/transcript';
import { useGateway } from '../../platform/GatewayProvider';
import { ChatItemView } from '../../ui/ChatItemView';
import { useTheme } from '../../ui/theme';

export default function Chat() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [draft, setDraft] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const stream = useRef<StreamHandle | null>(null);
  const list = useRef<FlatList>(null);

  useEffect(() => {
    let live = true;
    gateway.getMessages(id).then(
      (messages) => live && dispatch({ type: 'local.history', items: historyToItems(messages) }),
      (e: Error) => live && setLoadError(e.message),
    );
    return () => {
      live = false;
      // Hermes interrupts a run whose stream disconnects, so leaving the chat stops it.
      stream.current?.abort();
    };
  }, [gateway, id]);

  const send = useCallback(() => {
    const text = draft.trim();
    if (text === '' || state.busy) return;
    setDraft('');
    dispatch({ type: 'local.send', text });
    stream.current = gateway.sendMessage(id, text, dispatch);
  }, [draft, state.busy, gateway, id]);

  const stop = useCallback(() => {
    if (state.runId) {
      gateway.stopRun(state.runId).catch(() => stream.current?.abort());
    } else {
      stream.current?.abort();
    }
  }, [gateway, state.runId]);

  const approve = useCallback(
    async (itemId: string, choice: ApprovalChoice) => {
      const item = state.items.find((i) => i.id === itemId);
      if (!item || item.kind !== 'approval') return;
      dispatch({ type: 'local.approvalSending', itemId });
      try {
        await gateway.resolveApproval(item.approval, choice);
        dispatch({ type: 'local.approvalResolved', itemId, choice });
      } catch (e) {
        dispatch({ type: 'local.approvalFailed', itemId, message: (e as Error).message });
      }
    },
    [gateway, state.items],
  );

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      <Stack.Screen options={{ title: title || 'Chat' }} />
      {gateway.kind === 'demo' ? (
        <Text style={[styles.banner, { color: t.muted, borderColor: t.border }]}>Demo mode: replies are scripted.</Text>
      ) : null}
      <FlatList
        ref={list}
        data={state.items}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListHeaderComponent={loadError ? <Text style={[styles.banner, { color: t.error }]}>{loadError}</Text> : undefined}
        renderItem={({ item }) => <ChatItemView item={item} onApprove={approve} />}
      />
      <View
        style={[
          styles.composer,
          { borderColor: t.border, backgroundColor: t.surface, paddingBottom: Math.max(insets.bottom, 8) },
        ]}
      >
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder="Message Hermes"
          placeholderTextColor={t.muted}
          multiline
          style={[styles.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }]}
        />
        {state.busy ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Stop" onPress={stop} style={[styles.send, { backgroundColor: t.error }]}>
            <Text style={styles.sendText}>Stop</Text>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={draft.trim() === ''}
            onPress={send}
            style={[styles.send, { backgroundColor: t.accent, opacity: draft.trim() === '' ? 0.5 : 1 }]}
          >
            <Text style={[styles.sendText, { color: t.accentText }]}>Send</Text>
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  list: { padding: 12, paddingBottom: 24 },
  banner: { textAlign: 'center', fontSize: 13, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, maxHeight: 140, minHeight: 44, borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 11, fontSize: 16 },
  send: { minHeight: 44, borderRadius: 22, paddingHorizontal: 18, justifyContent: 'center' },
  sendText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
