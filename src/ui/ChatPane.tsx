import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isNearBottom, readableInset } from '../core/layout';
import { toRows } from '../core/rows';
import { useKeyCommands } from '../platform/keyCommands';
import { useChats, useGateway, useGatewayLabel } from '../platform/GatewayProvider';
import { ApprovalSheet } from './ApprovalSheet';
import { Button } from './Button';
import { ChatItemView } from './ChatItemView';
import { haptic } from './haptics';
import { useScreenReader } from './motion';
import { themed, useTheme, font, radius } from './theme';

interface Props {
  id: string;
  title: string;
  /** Two-pane mode draws its own title bar; the stack header does it otherwise. */
  showTitleBar?: boolean;
}

const STARTERS = ['What can you do on this server?', 'How much disk space is free?', 'What ran in the last hour?'];

/**
 * One conversation: transcript, composer and the approval gate. Used full screen
 * on phones and as the right-hand pane on wide windows (D15), so everything it
 * keeps across a fold or resize lives in the ChatStore, not here.
 */
export function ChatPane({ id, title, showTitleBar }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const gateway = useGateway();
  const chats = useChats();
  const where = useGatewayLabel();
  const screenReader = useScreenReader();
  const [draft, setDraftState] = useState(() => chats.draft(id));
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [paneWidth, setPaneWidth] = useState(0);
  const [following, setFollowing] = useState(true);
  const list = useRef<FlatList>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const followingRef = useRef(true);

  // Switching chats in two-pane mode reuses this component.
  useEffect(() => {
    setDraftState(chats.draft(id));
    setDismissed(new Set());
    followingRef.current = true;
    setFollowing(true);
  }, [chats, id]);

  const setDraft = (text: string) => {
    setDraftState(text);
    chats.setDraft(id, text);
  };

  // The store keeps the stream when this pane closes, so a waiting run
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

  // Tell a screen reader when a reply finishes, once, not on every token.
  const wasBusy = useRef(state.busy);
  useEffect(() => {
    if (wasBusy.current && !state.busy && screenReader) {
      const last = state.items[state.items.length - 1];
      AccessibilityInfo.announceForAccessibility(
        last?.kind === 'notice' && last.tone === 'error' ? `Run ended. ${last.text}` : 'Your agent replied.',
      );
    }
    wasBusy.current = state.busy;
  }, [state.busy, state.items, screenReader]);

  // A failed answer to an approval comes back as an error notice after "sending".
  const lastNotice = state.items[state.items.length - 1];
  const lastErrorId = lastNotice?.kind === 'notice' && lastNotice.tone === 'error' ? lastNotice.id : null;
  useEffect(() => {
    if (lastErrorId) haptic.error();
  }, [lastErrorId]);

  const send = useCallback(
    (text: string = draft) => {
      if (chats.send(id, text)) {
        haptic.light();
        setDraftState('');
        followingRef.current = true;
        setFollowing(true);
      }
    },
    [chats, id, draft],
  );

  useKeyCommands([
    { input: 'enter', modifiers: ['cmd'], title: 'Send', run: () => send() },
    { input: '.', modifiers: ['cmd'], title: 'Stop the run', run: () => void chats.stop(id) },
    { input: 'l', modifiers: ['cmd'], title: 'Focus message', run: () => input.current?.focus() },
  ]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    const near = isNearBottom(contentOffset.y, layoutMeasurement.height, contentSize.height);
    followingRef.current = near;
    if (near !== following) setFollowing(near);
  };

  const jumpToLatest = () => {
    followingRef.current = true;
    setFollowing(true);
    list.current?.scrollToEnd({ animated: true });
  };

  const side = readableInset(paneWidth, 16);
  const composerSide = readableInset(paneWidth, 12);
  const empty = chats.isLoaded(id) && rows.length === 0 && !loadError && !state.busy;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      // SDK 58 draws edge to edge on Android, so the window no longer resizes for the keyboard there either.
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      onLayout={(e: LayoutChangeEvent) => setPaneWidth(e.nativeEvent.layout.width)}
    >
      {showTitleBar ? (
        <View style={styles.titleBar}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.titleBarText}>
            {title || 'Chat'}
          </Text>
        </View>
      ) : null}
      {gateway.kind === 'demo' ? <Text style={styles.banner}>Demo mode · replies are scripted</Text> : null}
      {state.reconnecting ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.reconnecting}>
          <View style={styles.reconnectingDot} />
          <Text style={styles.reconnectingText}>Connection lost. Reconnecting… your run keeps going on the server.</Text>
        </View>
      ) : null}
      {empty ? (
        <View style={[styles.empty, { paddingHorizontal: side }]}>
          <Text accessibilityRole="header" style={styles.emptyTitle}>
            What should your agent do?
          </Text>
          <Text style={styles.emptyBody}>It runs on your server. Anything risky waits for you to allow it.</Text>
          <View style={styles.starters}>
            {STARTERS.map((s) => (
              <Pressable
                key={s}
                accessibilityRole="button"
                accessibilityHint="Puts this in the message box"
                onPress={() => {
                  setDraft(s);
                  input.current?.focus();
                }}
                style={({ pressed }) => [styles.starter, pressed && { opacity: 0.75 }]}
              >
                <Text style={styles.starterText}>{s}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <FlatList
          ref={list}
          data={rows}
          keyExtractor={(r) => r.id}
          contentContainerStyle={[styles.list, { paddingHorizontal: side }]}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={64}
          // Follow a streaming reply only while the reader is at the bottom.
          onContentSizeChange={() => {
            if (followingRef.current) list.current?.scrollToEnd({ animated: false });
          }}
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
      )}
      {!following && !empty ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Jump to latest" onPress={jumpToLatest} style={styles.jump}>
          <Text style={styles.jumpText}>↓ Latest</Text>
        </Pressable>
      ) : null}
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10), paddingHorizontal: composerSide }]}>
        <TextInput
          ref={input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Message your agent"
          placeholderTextColor={t.muted}
          accessibilityLabel="Message your agent"
          multiline
          style={styles.input}
        />
        {state.busy ? (
          <Button label="Stop" compact onPress={() => void chats.stop(id)} accessibilityLabel="Stop the run" />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: draft.trim() === '' }}
            disabled={draft.trim() === ''}
            onPress={() => send()}
            style={({ pressed }) => [styles.send, { opacity: draft.trim() === '' ? 0.4 : pressed ? 0.8 : 1 }]}
          >
            <Text style={styles.sendArrow} maxFontSizeMultiplier={1.2}>
              ↑
            </Text>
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
    titleBar: {
      minHeight: 52,
      justifyContent: 'center',
      paddingHorizontal: 20,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    titleBarText: { fontFamily: font.bold, fontSize: 17, color: t.text },
    list: { paddingTop: 8, paddingBottom: 24 },
    banner: { textAlign: 'center', fontFamily: font.medium, fontSize: 13, color: t.muted, paddingVertical: 6, paddingHorizontal: 16 },
    reconnecting: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: 16,
      marginTop: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: t.raised,
    },
    reconnectingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amberOutline },
    reconnectingText: { flex: 1, fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.text },
    empty: { flex: 1, justifyContent: 'center', gap: 10, paddingBottom: 40 },
    emptyTitle: { fontFamily: font.heavy, fontSize: 24, lineHeight: 30, color: t.text, letterSpacing: -0.4 },
    emptyBody: { fontSize: 15, lineHeight: 22, color: t.muted },
    starters: { gap: 8, marginTop: 12 },
    starter: {
      alignSelf: 'flex-start',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.surface,
    },
    starterText: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    jump: {
      position: 'absolute',
      alignSelf: 'center',
      bottom: 96,
      minHeight: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      justifyContent: 'center',
      backgroundColor: t.raised,
      borderWidth: 1,
      borderColor: t.border,
    },
    jumpText: { fontFamily: font.bold, fontSize: 14, color: t.text },
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 10,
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
