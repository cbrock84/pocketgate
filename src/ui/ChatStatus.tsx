import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import type { ActiveChat } from '../core/chatStore';
import { contextLevel, type ContextUsage, type StatusSlot } from '../core/contextUsage';
import { limitLine, type LimitNear } from '../core/gatewayInfo';
import type { SessionSummary } from '../core/gateway';
import { useChats, useGateway } from '../platform/GatewayProvider';
import { Button } from './Button';
import { haptic } from './haptics';
import { font, mono, radius, themed, useTheme } from './theme';

/**
 * The one status line under a chat's header (D81): other chats that need the
 * person first, low context second, nothing otherwise.
 */
export function StatusSlotBar({ slot, onPress }: { slot: StatusSlot; onPress(): void }) {
  const styles = useStyles();
  const t = useTheme();
  const needs = slot.kind === 'needs';
  const label = needs
    ? `${slot.count} other ${slot.count === 1 ? 'chat needs' : 'chats need'} you`
    : slot.kind === 'model'
      ? `${slot.model} isn’t available · Change model`
      : slot.kind === 'limit'
        ? limitLine(slot.limit, Date.now())
        : slot.level === 'full'
          ? `Context ${slot.percent}% full · Compress now`
          : `Context ${slot.percent}% full`;
  const ringUsage: ContextUsage | null =
    slot.kind === 'context' ? { used: slot.percent, max: 100, percent: slot.percent } : slot.kind === 'limit' ? (slot.usage ?? { used: 0, max: 100, percent: 0 }) : null;
  const limit = slot.kind === 'context' || slot.kind === 'limit' ? slot.limit : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={slot.kind === 'context' && limit ? `${label}. ${limitLine(limit, Date.now())}` : label}
      accessibilityHint={needs ? 'Shows the chats that are waiting or working' : slot.kind === 'model' ? 'Opens chat options to pick another model' : 'Shows context details'}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.slot, needs ? styles.slotNeeds : styles.slotContext, pressed && { opacity: 0.8 }]}
    >
      {needs ? (
        <View style={styles.slotDot} />
      ) : slot.kind === 'model' ? (
        <View style={styles.slotWarn} />
      ) : ringUsage ? (
        <ContextRing usage={ringUsage} size={18} stroke={3} dot={!!limit} />
      ) : null}
      <Text numberOfLines={1} style={[styles.slotText, { color: needs ? t.amberText : t.text }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** How full the chat's context is. `dot`: a plan limit on the gateway is near (1.4, gatewayInfo.ts nearLimit). */
export function ContextRing({ usage, size, stroke, dot = false }: { usage: ContextUsage; size: number; stroke: number; dot?: boolean }) {
  const t = useTheme();
  const level = contextLevel(usage);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const fill = Math.max(0, Math.min(1, usage.percent / 100));
  const color = level === 'full' ? t.error : level === 'low' ? t.amberOutline : t.accent;
  const d = Math.max(5, Math.round(size * 0.3));
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.divider} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c * fill} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {dot ? (
        <View
          testID="limit-dot"
          style={{ position: 'absolute', top: -1, right: -1, width: d, height: d, borderRadius: d / 2, backgroundColor: t.error, borderWidth: 1, borderColor: t.raised }}
        />
      ) : null}
    </View>
  );
}

function Sheet({ title, visible, onClose, children }: { title: string; visible: boolean; onClose(): void; children: React.ReactNode }) {
  const styles = useStyles();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <View style={styles.sheetHead}>
          <Text accessibilityRole="header" style={styles.sheetTitle}>
            {title}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.sheetBody}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

/** Every chat that needs the person or is working, one tap from any chat. No swiping between chats. */
export function ActiveChatsSheet({
  visible,
  currentId,
  onClose,
  onOpen,
}: {
  visible: boolean;
  currentId: string;
  onClose(): void;
  onOpen(id: string, title: string | null): void;
}) {
  const styles = useStyles();
  const t = useTheme();
  const chats = useChats();
  const gateway = useGateway();
  const [titles, setTitles] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!visible) return;
    let live = true;
    gateway.listSessions().then(
      (list: SessionSummary[]) => {
        if (!live) return;
        setTitles(new Map(list.map((s) => [s.id, s.title ?? ''])));
        // A run listed here opens with Reply, not a message box Hermes would refuse (D145).
        chats.noteJobResults(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [visible, gateway, chats]);

  const active = chats.activeChats();
  const titleOf = (id: string) => chats.get(id).title || titles.get(id) || null;
  const detailOf = (a: ActiveChat): { text: string; code: boolean } => {
    if (a.status === 'working') return { text: 'Working', code: false };
    const approval = chats.pendingApprovals().find((p) => p.sessionId === a.sessionId);
    if (approval?.approval.command) return { text: approval.approval.command, code: true };
    const prompt = chats.pendingPrompts().find((p) => p.sessionId === a.sessionId);
    const question = prompt?.prompt.questions?.[0]?.question ?? prompt?.prompt.label;
    return { text: question ?? 'Waiting for you', code: false };
  };

  return (
    <Sheet title="Active chats" visible={visible} onClose={onClose}>
      {active.length === 0 ? <Text style={styles.empty}>Nothing is waiting or working right now.</Text> : null}
      {active.map((a) => {
        const title = titleOf(a.sessionId);
        const detail = detailOf(a);
        const here = a.sessionId === currentId;
        return (
          <Pressable
            key={a.sessionId}
            accessibilityRole="button"
            accessibilityLabel={`${title || 'Chat'}, ${a.status === 'needs' ? 'needs you' : 'working'}${here ? ', open now' : ''}`}
            onPress={() => {
              haptic.tap();
              onClose();
              if (!here) onOpen(a.sessionId, title);
            }}
            style={({ pressed }) => [styles.activeRow, a.status === 'needs' && styles.activeNeeds, pressed && { opacity: 0.85 }]}
          >
            <View style={{ flex: 1, gap: 3 }}>
              <Text numberOfLines={1} style={styles.activeTitle}>
                {title || 'Chat'}
                {here ? <Text style={styles.here}>  · open now</Text> : null}
              </Text>
              {a.status === 'needs' ? (
                <Text numberOfLines={detail.code ? 1 : 2} style={[styles.activeDetail, detail.code && mono]}>
                  {detail.text}
                </Text>
              ) : null}
            </View>
            {a.status === 'needs' ? (
              <Text style={[styles.chip, { color: t.amberText, backgroundColor: t.amberBg }]}>Needs you</Text>
            ) : (
              <Text style={[styles.chip, styles.chipWorking]}>Working</Text>
            )}
          </Pressable>
        );
      })}
    </Sheet>
  );
}

const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n));

/** One context ring for the chat: how full it is, the gateway's cache hit rate, and Compress now. */
export function ContextSheet({ id, visible, onClose, limit }: { id: string; visible: boolean; onClose(): void; limit?: LimitNear | null }) {
  const styles = useStyles();
  const chats = useChats();
  const gateway = useGateway();
  const usage = chats.get(id).usage;
  const busy = chats.get(id).busy;
  const [compressing, setCompressing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setMessage(null);
      void chats.refreshUsage(id);
    }
  }, [visible, chats, id]);

  const compress = () =>
    Alert.alert('Compress this chat?', 'Your gateway summarizes older turns to make room. The full transcript stays in your history.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Compress',
        onPress: async () => {
          setCompressing(true);
          const result = await chats.compress(id);
          setCompressing(false);
          if (result.ok) haptic.light();
          else haptic.error();
          setMessage(result.ok ? 'Compressed.' : result.message);
        },
      },
    ]);

  return (
    <Sheet title="Context" visible={visible} onClose={onClose}>
      {usage ? (
        <>
          <View style={styles.ringRow}>
            <ContextRing usage={usage} size={96} stroke={9} dot={!!limit} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.big}>{Math.round(usage.percent)}% full</Text>
              <Text style={styles.muted}>
                {fmt(usage.used)} of {fmt(usage.max)} tokens{usage.estimated ? ' (estimated)' : ''}
              </Text>
            </View>
          </View>
          <View style={styles.facts}>
            {usage.cacheHitPct !== undefined ? <Fact label="Cache hits" value={`${Math.round(usage.cacheHitPct)}%`} /> : null}
            {usage.compressions !== undefined ? <Fact label="Compressed" value={`${usage.compressions} ${usage.compressions === 1 ? 'time' : 'times'}`} /> : null}
          </View>
        </>
      ) : (
        <Text style={styles.empty}>Your gateway has not reported context figures for this chat yet. They appear after the agent replies.</Text>
      )}
      {limit ? (
        <View accessible accessibilityRole="text" style={styles.limitRow}>
          <View style={styles.limitDot} />
          <Text style={styles.limitText}>{limitLine(limit, Date.now())}</Text>
        </View>
      ) : null}
      {typeof gateway.compress === 'function' ? (
        <View style={{ gap: 8, marginTop: 8 }}>
          <Button label="Compress now" variant="secondary" busy={compressing} disabled={busy} onPress={compress} />
          {busy ? <Text style={styles.muted}>Wait for the agent to finish before compressing.</Text> : null}
          {message ? (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {message}
            </Text>
          ) : null}
        </View>
      ) : null}
      {compressing ? <ActivityIndicator style={{ marginTop: 8 }} /> : null}
    </Sheet>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    slot: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      marginHorizontal: 16,
      marginTop: 6,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
    },
    slotNeeds: { backgroundColor: t.amberBg, borderColor: t.amberBorder },
    slotContext: { backgroundColor: t.raised, borderColor: t.border },
    slotDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amberOutline },
    slotWarn: { width: 10, height: 10, borderRadius: 5, backgroundColor: t.error },
    slotText: { flex: 1, fontFamily: font.semibold, fontSize: 14 },
    sheet: { flex: 1, backgroundColor: t.bg },
    sheetHead: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 20,
      paddingRight: 8,
      paddingTop: 12,
      minHeight: 56,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    sheetTitle: { flex: 1, fontFamily: font.bold, fontSize: 17, color: t.text },
    done: { minHeight: 44, minWidth: 64, justifyContent: 'center', alignItems: 'center' },
    doneText: { fontFamily: font.bold, fontSize: 16, color: t.link },
    sheetBody: { padding: 16, gap: 10 },
    empty: { fontSize: 15, lineHeight: 22, color: t.muted },
    activeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 60,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.surface,
    },
    activeNeeds: { borderColor: t.amberBorder, backgroundColor: t.amberBg },
    activeTitle: { fontFamily: font.bold, fontSize: 16, color: t.text },
    here: { fontFamily: font.medium, fontSize: 13, color: t.muted },
    activeDetail: { fontSize: 13, color: t.needsCommand },
    chip: { fontFamily: font.bold, fontSize: 12, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
    chipWorking: { color: t.accent, borderWidth: 1, borderColor: t.accent, paddingVertical: 1 },
    ringRow: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingVertical: 8 },
    limitRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
    limitDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.error },
    limitText: { flex: 1, fontSize: 15, lineHeight: 21, color: t.text },
    big: { fontFamily: font.heavy, fontSize: 26, color: t.text },
    muted: { fontSize: 14, lineHeight: 20, color: t.muted },
    facts: { borderRadius: 12, backgroundColor: t.surface, overflow: 'hidden' },
    fact: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: t.divider,
    },
    factLabel: { fontSize: 15, color: t.muted },
    factValue: { fontFamily: font.semibold, fontSize: 15, color: t.text },
  }),
);
