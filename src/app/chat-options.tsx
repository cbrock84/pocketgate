import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { POLICY_COPY, POLICY_NOTE, type ApprovalPolicy } from '../core/approvalPolicy';
import { folderLabel } from '../core/chatFiles';
import type { ModelList } from '../core/gateway';
import { modelNotice } from '../core/modelPicker';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { exportChatRecord, exportChatText, shareChat } from '../ui/chatActions';
import { EffortDial } from '../ui/EffortDial';
import { haptic } from '../ui/haptics';
import { font, mono, radius, themed } from '../ui/theme';

/**
 * Chat options (1.2): everything about one chat in one sheet. The model, how
 * hard it thinks, and the ways to take the chat elsewhere.
 */
export default function ChatOptions() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const gateway = useGateway();
  const chats = useChats();
  const state = chats.get(id);
  const name = state.title || title || 'Chat';
  const canPickModel = typeof gateway.listModels === 'function' && typeof gateway.setModel === 'function';
  const [models, setModels] = useState<ModelList | null>(null);

  // Read again on coming back from the model list, so a switch shows at once.
  useFocusEffect(
    useCallback(() => {
      if (!canPickModel) return;
      let live = true;
      gateway.listModels!(id).then(
        (got) => live && setModels(got),
        () => undefined,
      );
      return () => {
        live = false;
      };
    }, [gateway, id, canPickModel]),
  );

  const [policy, setPolicy] = useState<ApprovalPolicy | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!gateway.getApprovalPolicy) return;
      let live = true;
      gateway.getApprovalPolicy().then(
        (got) => live && setPolicy(got),
        () => live && setPolicy('unknown'),
      );
      return () => {
        live = false;
      };
    }, [gateway]),
  );

  // The chat's working folder (1.3): shown here, and changed after a confirm (D115). Read again on coming back.
  const canChangeFolder =
    typeof gateway.setChatFolder === 'function' && typeof gateway.gatewayFolders === 'function' && gateway.canSetFolder?.(id) !== false;
  const [folder, setFolder] = useState<{ text: string; full: string } | null | undefined>(undefined);
  useFocusEffect(
    useCallback(() => {
      if (!gateway.chatFolder) return;
      let live = true;
      void Promise.all([gateway.chatFolder(id), gateway.homeFolder?.() ?? Promise.resolve(null)]).then(
        ([got, h]) => {
          if (!live) return;
          setFolder(folderLabel(got, { home: h, max: 4096 }));
        },
        () => live && setFolder(null),
      );
      return () => {
        live = false;
      };
    }, [gateway, id]),
  );

  const notice = models ? modelNotice(models) : null;
  const act = (run: () => void) => () => {
    haptic.tap();
    run();
  };

  return (
    <ScrollView nestedScrollEnabled style={styles.flex} contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      {Platform.OS === 'android' ? <View importantForAccessibility="no" style={styles.handle} /> : null}
      <Text accessibilityRole="header" numberOfLines={2} style={styles.title}>
        {name}
      </Text>

      {canPickModel ? (
        <View style={styles.block}>
          <Text style={styles.label}>Model</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Opens the model list for this chat"
            onPress={act(() => router.push({ pathname: '/model', params: { id } }))}
            style={({ pressed }) => [styles.card, styles.row, pressed && { opacity: 0.6 }]}
          >
            <View style={styles.rowText}>
              <Text numberOfLines={1} style={[styles.value, mono]}>
                {models ? models.model || 'Gateway default' : 'Loading…'}
              </Text>
              {notice ? <Text style={styles.notice}>{notice}</Text> : null}
            </View>
            <Text importantForAccessibility="no" accessibilityElementsHidden style={styles.chevron}>
              ›
            </Text>
          </Pressable>
        </View>
      ) : null}

      <EffortDial gateway={gateway} sessionId={id} />

      {policy ? <PolicyChip policy={policy} /> : null}

      <View style={styles.block}>
        <Text style={styles.label}>Files</Text>
        <View style={styles.card}>
          <Row
            label="Files and folder"
            hint={gateway.chatFolder ? 'What your agent made, and the chat’s folder' : 'Pages your agent drew in this chat'}
            onPress={act(() => router.replace({ pathname: '/files', params: { id } }))}
          />
        </View>
      </View>

      {gateway.chatFolder ? (
        <View style={styles.block}>
          <Text style={styles.label}>Working folder</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <Text
                selectable
                numberOfLines={2}
                ellipsizeMode="middle"
                accessibilityLabel={folder ? `Working folder ${folder.full}` : undefined}
                style={[styles.idText, mono]}
              >
                {folder === undefined ? 'Loading…' : folder ? folder.text : 'Not reported'}
              </Text>
            </View>
            {canChangeFolder ? (
              <Row
                label="Change folder…"
                hint="Pick another folder on your gateway; you confirm before it changes"
                divider
                onPress={act(() => router.push({ pathname: '/change-folder', params: { id } }))}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      <ChatIdRow id={id} />

      <View style={styles.block}>
        <Text style={styles.label}>Take it elsewhere</Text>
        <View style={styles.card}>
          <Row label="Share as text" onPress={act(() => shareChat(name, state.items))} />
          <Row label="Export as file" divider onPress={act(() => exportChatText(name, state.items))} />
          {gateway.exportSession ? (
            <Row label="Export full record" hint="Everything the gateway stored, as JSON" divider onPress={act(() => exportChatRecord(gateway, id, name))} />
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}

/**
 * The chat's stored id, the one Hermes lists it by and `hermes --resume` takes;
 * never a run's id, which changes each time the chat is resumed.
 */
function ChatIdRow({ id }: { id: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () =>
    void Clipboard.setStringAsync(id).then(
      () => {
        haptic.tap();
        setCopied(true);
      },
      () => haptic.error(),
    );
  return (
    <View style={styles.block}>
      <Text style={styles.label}>Chat ID</Text>
      <View style={[styles.card, styles.row]}>
        <Text selectable numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={`Chat ID ${id}`} style={[styles.idText, mono]}>
          {id}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy chat ID'}
          onPress={copy}
          style={({ pressed }) => [styles.copy, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PolicyChip({ policy }: { policy: ApprovalPolicy }) {
  const styles = useStyles();
  const copy = POLICY_COPY[policy];
  const dot = copy.tone === 'warn' ? styles.dotWarn : copy.tone === 'muted' ? styles.dotMuted : copy.tone === 'caution' ? styles.dotCaution : styles.dotCalm;
  return (
    <View style={styles.block}>
      <Text style={styles.label}>Risky commands</Text>
      <View accessible accessibilityLabel={`Risky commands: ${copy.label}. ${copy.detail}`} style={[styles.card, styles.policy]}>
        <View style={styles.chip}>
          <View style={[styles.dot, dot]} />
          <Text style={styles.chipText}>{copy.label}</Text>
        </View>
        <Text style={styles.small}>{copy.detail}</Text>
        <Text style={styles.small}>{POLICY_NOTE}</Text>
      </View>
    </View>
  );
}

function Row({ label, hint, divider, onPress }: { label: string; hint?: string; divider?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [styles.row, divider && styles.divider, pressed && { opacity: 0.6 }]}
    >
      <View style={styles.rowText}>
        <Text style={styles.value}>{label}</Text>
        {hint ? <Text style={styles.small}>{hint}</Text> : null}
      </View>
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
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 10 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    rowText: { flex: 1, gap: 2 },
    value: { fontSize: 16, lineHeight: 22, color: t.text, fontFamily: font.medium },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    notice: { fontSize: 13, lineHeight: 19, color: t.error },
    chevron: { fontSize: 20, color: t.muted },
    idText: { flex: 1, fontSize: 14, lineHeight: 20, color: t.text },
    copy: { minHeight: 44, minWidth: 64, paddingHorizontal: 4, alignItems: 'flex-end', justifyContent: 'center' },
    copyText: { fontFamily: font.semibold, fontSize: 15, color: t.link },
    policy: { paddingVertical: 14, gap: 8 },
    chip: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: t.chipBg },
    chipText: { fontFamily: font.semibold, fontSize: 14, color: t.text },
    dot: { width: 8, height: 8, borderRadius: 4 },
    dotCalm: { backgroundColor: t.accent },
    dotWarn: { backgroundColor: t.error },
    dotMuted: { backgroundColor: t.muted },
    // Hollow, not amber: amber means something waits on you (D5).
    dotCaution: { backgroundColor: 'transparent', borderWidth: 2, borderColor: t.text },
  }),
);
