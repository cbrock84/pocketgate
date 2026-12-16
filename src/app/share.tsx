import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { admit, sizeLabel } from '../core/attachmentRules';
import { isJobResult } from '../core/jobInbox';
import type { SessionSummary } from '../core/gateway';
import { revealHidden } from '../core/hiddenText';
import { refusalText, shareDraft, shareSummary } from '../core/shareIn';
import { cutText } from '../core/textCut';
import { useGatewayContext } from '../platform/GatewayProvider';
import { clearShare, readSharedFile, useHeldShare } from '../platform/shareInbox';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { font, radius, themed, useTheme } from '../ui/theme';

/** How many recent chats the picker lists; the rest are a search away in the Chats list. */
const RECENT = 20;

/**
 * Where a share from another app lands (D134). The person picks a chat, or
 * New chat, on the gateway named at the top; what was shared goes into that
 * chat's composer as a draft and the chat opens. Nothing is sent from here.
 * Signed out, the share waits while the person connects.
 */
export default function ShareScreen() {
  const styles = useStyles();
  const t = useTheme();
  const shared = useHeldShare();
  const { state, book, switchTo } = useGatewayContext();
  const ready = state.status === 'ready' ? state : null;
  const activeId = ready && ready.profile.mode === 'hermes' ? ready.profile.gateway.id : null;
  const gatewayName = ready ? (ready.profile.mode === 'hermes' ? ready.profile.gateway.name || 'your gateway' : 'the demo') : null;
  const [recent, setRecent] = useState<SessionSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Leaving by Back drops the share like Cancel; leaving for Connect keeps it, to come back once connected.
  const toConnect = useRef(false);
  useEffect(
    () => () => {
      if (!toConnect.current) clearShare();
    },
    [],
  );
  // Back from Connect without connecting: Back from here drops the share again.
  useFocusEffect(
    useCallback(() => {
      toConnect.current = false;
    }, []),
  );

  useEffect(() => {
    if (!ready) return;
    let live = true;
    setRecent(null);
    setListError(null);
    ready.gateway
      .listSessions()
      .then((all) => live && setRecent(all.filter((s) => !isJobResult(s)).sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0)).slice(0, RECENT)))
      .catch((e: Error) => live && setListError(e.message));
    return () => {
      live = false;
    };
    // A switch gives a new gateway: list its chats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready?.gateway]);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  const cancel = () => {
    clearShare();
    close();
  };

  if (!shared) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>Nothing waits to be added.</Text>
        <Button label="Close" variant="secondary" compact onPress={close} />
      </View>
    );
  }

  const preview = shared.text ? cutText(revealHidden(shared.text).text.trim(), 280) : null;
  const summary = shareSummary({ text: shared.text ?? shared.subject, files: shared.files.length });

  async function put(chatId: string | null) {
    if (!ready || !shared || busy) return;
    setBusy(true);
    try {
      const { chats } = ready;
      // A new chat takes the gateway's starting instruction, as any chat started from the app does (D148).
      const id = chatId ?? (await chats.createChat()).id;
      const left: string[] = shared.refused.map(refusalText);
      for (const f of shared.files) {
        try {
          const got = admit({ name: f.name, mime: f.mime, base64: await readSharedFile(f.path) }, chats.files(id).length);
          if (got.ok) chats.addFile(id, got.file);
          else left.push(got.reason);
        } catch {
          left.push(refusalText({ name: f.name, reason: 'not-readable' }));
        }
      }
      chats.setDraft(id, shareDraft(chats.draft(id), shared));
      clearShare();
      haptic.success();
      if (router.canDismiss()) router.dismissAll();
      router.replace('/sessions');
      router.push(`/chat/${encodeURIComponent(id)}`);
      if (left.length > 0) Alert.alert('Some files stayed behind', left.join('\n'));
    } catch (e) {
      haptic.error();
      Alert.alert('Couldn’t add it', `${(e as Error).message}\nWhat you shared is still here. Try again, or pick another chat.`);
    } finally {
      setBusy(false);
    }
  }

  const others = book.gateways.filter((g) => g.id !== activeId);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.label}>{summary}</Text>
        {preview ? (
          <Text style={styles.preview} numberOfLines={6}>
            {preview}
          </Text>
        ) : null}
        {shared.files.map((f) => (
          <Text key={f.path} style={styles.file} numberOfLines={1}>
            {revealHidden(f.name).text} · {sizeLabel(f.bytes)}
          </Text>
        ))}
        {shared.refused.map((r, i) => (
          <Text key={`r${i}`} style={styles.refused}>
            {refusalText(r)}
          </Text>
        ))}
      </View>

      {!ready ? (
        <View style={styles.block}>
          <Text style={styles.body}>Connect to a gateway first. What you shared waits here until you do.</Text>
          <Button
            label="Connect"
            onPress={() => {
              toConnect.current = true;
              router.push('/connect');
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={cancel} />
        </View>
      ) : (
        <>
          <View style={styles.block}>
            <Text style={styles.body}>
              Goes into a chat on <Text style={styles.strong}>{gatewayName}</Text> as a draft. Nothing is sent until you press Send there.
            </Text>
            {others.map((g) => (
              <Button
                key={g.id}
                label={`Use ${g.name} instead`}
                variant="secondary"
                compact
                disabled={busy}
                onPress={() => void switchTo(g.id).catch(() => Alert.alert('Couldn’t open that gateway', 'Unlock this device and try again.'))}
              />
            ))}
          </View>
          <Button label="New chat" busy={busy} onPress={() => void put(null)} />
          <Text accessibilityRole="header" style={styles.section}>
            Recent chats
          </Text>
          {recent === null && !listError ? <ActivityIndicator color={t.muted} /> : null}
          {listError ? <Text style={styles.refused}>{listError}</Text> : null}
          <View style={styles.card}>
            {(recent ?? []).map((s, i) => (
              <Pressable
                key={s.id}
                accessibilityRole="button"
                accessibilityHint="Adds what you shared to this chat’s draft"
                disabled={busy}
                onPress={() => void put(s.id)}
                style={({ pressed }) => [styles.row, i > 0 && styles.rowDivider, pressed && { opacity: 0.6 }]}
              >
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {s.title ? revealHidden(s.title).text : 'Untitled chat'}
                </Text>
              </Pressable>
            ))}
          </View>
          <Button label="Cancel" variant="secondary" onPress={cancel} />
        </>
      )}
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.bg },
    content: { padding: 16, gap: 16 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: t.bg, padding: 24 },
    card: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
    block: { gap: 10 },
    label: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
    preview: { fontFamily: font.regular, fontSize: 15, color: t.text },
    file: { fontFamily: font.medium, fontSize: 14, color: t.text },
    refused: { fontFamily: font.regular, fontSize: 13, color: t.error },
    body: { fontFamily: font.regular, fontSize: 15, color: t.text },
    strong: { fontFamily: font.semibold },
    section: { fontFamily: font.semibold, fontSize: 13, color: t.muted, marginTop: 4 },
    row: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    rowTitle: { fontFamily: font.medium, fontSize: 15, color: t.text },
  }),
);
