import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { REPLACE_WARNING } from '../core/editResend';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { font, radius, themed, useTheme } from '../ui/theme';

/**
 * Edit and resend (1.2, D75). The default keeps the original chat and sends the
 * edit in a new one that holds everything before it. Replace from here rewrites
 * this chat, on Hermes 1.0 hosts only, after a confirm.
 */
export default function EditMessage() {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { id, item } = useLocalSearchParams<{ id: string; item: string }>();
  const chats = useChats();
  const gateway = useGateway();
  const original = chats.get(id).items.find((i) => i.id === item);
  const [text, setText] = useState(original?.kind === 'user' ? original.text : '');
  const [busy, setBusy] = useState<'fork' | 'replace' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Null until the gateway answers: the "can't replace" note shows only on a definite no.
  const [canReplace, setCanReplace] = useState<boolean | null>(gateway.canReplace ? null : false);
  // A chat with an agent other than the gateway's own makes no copies: Chats could not list one (D150).
  const copyable = chats.canCopyOrRename(id);

  useEffect(() => {
    let live = true;
    gateway.canReplace?.(id).then(
      (yes) => live && setCanReplace(yes),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [gateway, id]);

  const changed = original?.kind === 'user' && text.trim() !== '' && text.trim() !== original.text.trim();

  const fork = async () => {
    setBusy('fork');
    setError(null);
    try {
      const made = await chats.editAsNewChat(id, item, text);
      haptic.success();
      router.back();
      router.push({ pathname: '/chat/[id]', params: { id: made.sessionId, title: made.title } });
    } catch (e) {
      haptic.error();
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const replace = () => {
    const run = async () => {
      setBusy('replace');
      setError(null);
      try {
        await chats.replaceFrom(id, item, text);
        haptic.success();
        router.back();
      } catch (e) {
        haptic.error();
        setError((e as Error).message);
      } finally {
        setBusy(null);
      }
    };
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (globalThis.confirm?.(REPLACE_WARNING)) void run();
      return;
    }
    Alert.alert('Replace from here?', REPLACE_WARNING, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: () => void run() },
    ]);
  };

  if (!original || original.kind !== 'user') {
    return (
      <View style={[styles.flex, styles.screen]}>
        <Text style={styles.body}>This message is no longer in the chat.</Text>
      </View>
    );
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.flex} contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      {Platform.OS === 'android' ? <View importantForAccessibility="no" style={styles.handle} /> : null}
      <Text accessibilityRole="header" style={styles.title}>
        Edit and resend
      </Text>
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        autoFocus
        accessibilityLabel="Edited message"
        placeholderTextColor={t.muted}
        style={styles.input}
      />
      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {copyable ? (
        <>
          <Button label="Send as a new chat" busy={busy === 'fork'} disabled={!changed || busy !== null} onPress={() => void fork()} />
          <Text style={styles.small}>Keeps this chat as it is. The new chat holds everything before this message, then your edit.</Text>
        </>
      ) : canReplace === false ? (
        <Text style={styles.small}>A chat with this agent can’t be copied into a new chat, and your gateway can’t replace a message in it. Copy your edit and send it as a new message instead.</Text>
      ) : null}
      {canReplace === true ? (
        <>
          <Button label="Replace from here…" variant="secondary" busy={busy === 'replace'} disabled={!changed || busy !== null} onPress={replace} />
          <Text style={styles.small}>Deletes this message and everything after it in this chat, then sends your edit.</Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, paddingTop: 24, gap: 12 },
    handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: t.controlBorder, marginTop: -8, marginBottom: 2 },
    title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, letterSpacing: -0.4, color: t.text },
    input: {
      minHeight: 120,
      maxHeight: 280,
      borderRadius: radius.card,
      backgroundColor: t.surface,
      color: t.text,
      fontSize: 16,
      lineHeight: 22,
      padding: 14,
      textAlignVertical: 'top',
    },
    body: { fontSize: 16, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted, marginBottom: 6 },
    error: { fontSize: 14, lineHeight: 20, color: t.error },
  }),
);
