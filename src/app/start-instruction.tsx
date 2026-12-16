import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';

import { READABLE_WIDTH } from '../core/layout';
import { instructionLength, MAX_INSTRUCTION } from '../core/startInstruction';
import { useChats, useGatewayContext } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { font, radius, themed, useTheme } from '../ui/theme';

/**
 * The starting instruction for the gateway in use (1.4, D148). Every new chat started from Pocketgate on this
 * gateway is told it; chats already started keep the copy they were told. Kept on this device only, and sent
 * only to this gateway, with the messages of the chats that have it.
 */
export default function StartInstructionScreen() {
  const styles = useStyles();
  const t = useTheme();
  const headerHeight = useHeaderHeight();
  const chats = useChats();
  const { state } = useGatewayContext();
  const profile = state.status === 'ready' ? state.profile : null;
  const name = profile?.mode === 'hermes' ? profile.gateway.name : 'Demo mode';
  const saved = chats.starts.instruction;
  const [text, setText] = useState(saved);
  const used = instructionLength(text);
  const over = used > MAX_INSTRUCTION;
  const changed = text.trim() !== saved;

  function save() {
    if (over) {
      haptic.error();
      return;
    }
    chats.starts.setInstruction(text);
    haptic.success();
    router.back();
  }

  function clear() {
    Alert.alert('Clear the starting instruction?', `New chats on ${name} start without one. Chats already started keep theirs.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => {
          chats.starts.setInstruction('');
          haptic.success();
          router.back();
        },
      },
    ]);
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>
          {name}
        </Text>
        <Text style={styles.body}>
          Your agent is told this at the start of every new chat you start from Pocketgate on this gateway. Chats you
          already have aren’t changed, and each chat keeps the instruction it started with, even if you edit it here
          later.
        </Text>
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          textAlignVertical="top"
          placeholder="For example: Keep replies short, and ask before deleting anything."
          placeholderTextColor={t.muted}
          accessibilityLabel="Starting instruction"
          accessibilityHint={`Up to ${MAX_INSTRUCTION.toLocaleString('en-US')} characters`}
          style={styles.input}
        />
        <Text accessibilityLiveRegion="polite" style={[styles.small, over && styles.error]}>
          {over
            ? `${used.toLocaleString('en-US')} of ${MAX_INSTRUCTION.toLocaleString('en-US')} characters. Shorten it to save.`
            : `${used.toLocaleString('en-US')} of ${MAX_INSTRUCTION.toLocaleString('en-US')} characters`}
        </Text>
        <Button label="Save" disabled={!changed || over} onPress={save} />
        {saved !== '' ? <Button label="Clear instruction" variant="quiet" onPress={clear} /> : null}
        <Text style={styles.small}>
          Kept on this device and sent only to this gateway, with each message in the chats that have it. If this
          gateway’s Hermes has no way to take it, the chat says it wasn’t sent. It is never added to your message.
        </Text>
        <Text style={styles.small}>
          A message with an image or PDF, or one that starts with “/”, goes without it, and the chat says so. Hermes
          reads an @file or @folder in the instruction on every message, so leave those out unless you mean it.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, gap: 12, paddingBottom: 48, width: '100%', maxWidth: READABLE_WIDTH, alignSelf: 'center' },
    title: { fontFamily: font.bold, fontSize: 22, color: t.text },
    body: { fontSize: 15, lineHeight: 22, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    error: { color: t.error },
    input: {
      minHeight: 160,
      borderWidth: 1,
      borderColor: t.controlBorder,
      borderRadius: radius.input,
      backgroundColor: t.bg,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      lineHeight: 22,
      color: t.text,
    },
  }),
);
