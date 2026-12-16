import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Animated, findNodeHandle, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { rubberBand, sheetShouldDismiss } from '../core/gesture';
import { CARD_SHEET_WIDTH } from '../core/layout';
import { hostWhileShown } from '../core/approvalHost';
import { approvalSheetKey, latchForApproval, latchPlacement, sheetCardLeft, type CardPlacement, type Latched } from '../core/splitChats';
import { folderRow, type ApprovalFolder, type FolderRow } from '../core/chatFiles';
import { revealHidden } from '../core/hiddenText';
import { useKeyCommands } from '../platform/keyCommands';
import { useLocked } from '../platform/privacy';
import { haptic } from './haptics';
import { useLayout } from './useLayout';

import type { ApprovalChoice, ApprovalRequest } from '../core/events';
import { Button } from './Button';
import { GateGlyph } from './GateGlyph';
import { HoldButton } from './HoldButton';
import { flickSpring, riseEasing, settleSpring, useReduceMotion } from './motion';
import { themed, useTheme, font, mono, radius } from './theme';

interface Props {
  approval: ApprovalRequest | null;
  sending: boolean;
  /**
   * The saved name of the gateway the command runs on, for the Gateway row (1.3, D111): from the gateway whose
   * connection the approval came on, never from the approval, and never an address ("This gateway" instead).
   */
  host: string;
  /**
   * The chat's working folder for this approval (1.3): still being read, read, or not reported. Only a
   * folder read for this very approval reaches here; an unknown one is never replaced by a guess.
   */
  folder?: ApprovalFolder | null;
  /** The gateway's home, when it reported one, so the row can say "~". */
  home?: string | null;
  /**
   * Two chats side by side (1.3, D114): the title of the chat this approval is from, for a Chat row, so it is
   * plain which pane is asking. Left out with one chat on screen, and the sheet is as it was.
   */
  chat?: string;
  /** The chat this approval belongs to, so two chats asking for the same command are two approvals here. */
  chatId?: string;
  /** Two chats side by side: the middle of this approval's pane, in window points, so the card sits over it. */
  centerX?: number;
  /** `approval` is the request the sheet is showing, so the caller answers only that one. */
  onChoose(choice: ApprovalChoice, approval: ApprovalRequest): void;
  /** Hide the sheet; the run keeps waiting and the transcript offers Review. */
  onDismiss(): void;
  /**
   * Shrink the sheet to a pill above the message box so the chat behind it can be read (D146). The pill only
   * brings the sheet back; nothing is answered. Left out, no Shrink button is drawn.
   */
  onShrink?(): void;
  /** The sheet has finished leaving the screen. */
  onGone?(): void;
}

/**
 * The gate: a bottom sheet that holds a run until the person decides.
 * v1 offers only Allow once and Deny (D3), the two choices that cannot widen
 * what the agent may do later. On a wide window (iPad, an unfolded iPhone Duo,
 * a tablet) it is a centered card instead (D15). Dismissing it, by the scrim,
 * Escape, Android back or dragging it down by its header, only hides it:
 * nothing but Allow ever approves. The sheet follows the finger, can be caught
 * while it moves, and keeps the finger's speed when let go (D29).
 */
export function ApprovalSheet({ approval, sending, host, folder, home, chat, chatId, centerX, onChoose, onDismiss, onShrink, onGone }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const locked = useLocked();
  const layout = useLayout();
  const card = layout.cardSheet;
  const rise = useRef(new Animated.Value(0)).current;
  // How far the finger has pulled the sheet down, in points.
  const drag = useRef(new Animated.Value(0)).current;
  const dragNow = useRef(0);
  const dragFrom = useRef(0);
  const [sheetHeight, setSheetHeight] = useState(520);
  const heightRef = useRef(sheetHeight);
  heightRef.current = sheetHeight;
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const goneRef = useRef(onGone);
  goneRef.current = onGone;
  const reduceRef = useRef(reduceMotion);
  reduceRef.current = reduceMotion;
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  // Keep the last approval on screen while the sheet animates out.
  const [shown, setShown] = useState<ApprovalRequest | null>(approval);
  const visible = approval !== null;

  // A blocking prompt: feel it, hear it, and put the screen reader on it.
  // Keyed on the chat and run as well as the request (`approvalSheetKey`, D114).
  const approvalKey = approval ? approvalSheetKey(approval, chatId) : null;
  useEffect(() => {
    if (!approvalKey) return;
    haptic.warning();
    const timer = setTimeout(() => {
      // findNodeHandle throws on web; announce there instead.
      const node = Platform.OS !== 'web' && titleRef.current ? findNodeHandle(titleRef.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
      else AccessibilityInfo.announceForAccessibility('Your agent wants to run a command.');
    }, 450);
    return () => clearTimeout(timer);
  }, [approvalKey]);

  useKeyCommands([{ input: 'escape', title: 'Decide later', run: onDismiss }], visible);

  // The Folder row keeps its height from the moment it appears until the sheet closes, so the
  // Allow hold below it never moves while a finger may be on it. It never waits on the folder:
  // the hold works from the first frame. While the sheet leaves, the last row stays as it was.
  const reservedFor = useRef<string | null>(null);
  const lastRow = useRef<FolderRow | null>(null);
  if (visible) {
    const row = folderRow(folder ?? { state: 'unknown' }, reservedFor.current === approvalKey, { home });
    reservedFor.current = row ? approvalKey : null;
    lastRow.current = row;
  }
  const row = lastRow.current;
  // The Gateway row leaves with the approval it named: while the sheet slides away it keeps the last name,
  // so a switch during the exit never puts the new gateway's name over the old gateway's command (D111).
  const lastHost = useRef(host);
  lastHost.current = hostWhileShown(lastHost.current, host, visible);
  const shownHost = lastHost.current;
  // The Chat row and where the card sits are taken when this approval appears and kept until it is answered or
  // put off (D114): a swap or the list showing never moves the card, or changes its chat, under a finger. A real
  // change of window size (a rotation) puts the card back over its pane; the Chat row stays (`latchPlacement`).
  const chatRow = useRef<Latched<string | undefined> | null>(null);
  chatRow.current = latchForApproval(chatRow.current, approvalKey, chat);
  const shownChat = chatRow.current?.value;
  const place = useRef<Latched<CardPlacement> | null>(null);
  place.current = latchPlacement(place.current, approvalKey, { centerX, width: layout.width, height: layout.height });
  const shownCenterX = place.current?.value.centerX;

  useEffect(() => {
    if (approval) setShown(approval);
    if (visible) {
      drag.setValue(0);
      dragNow.current = 0;
    }
    if (reduceMotion) {
      // No travel: the sheet fades in place.
      Animated.timing(rise, { toValue: visible ? 1 : 0, duration: 200, useNativeDriver: true }).start(
        ({ finished }) => {
          if (!finished || visible) return;
          setShown(null);
          goneRef.current?.();
        },
      );
      return;
    }
    if (visible) {
      Animated.spring(rise, { toValue: 1, ...settleSpring, useNativeDriver: true }).start();
      return;
    }
    Animated.timing(rise, { toValue: 0, duration: 220, easing: riseEasing, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      setShown(null);
      goneRef.current?.();
    });
  }, [approval, visible, reduceMotion, rise, drag]);

  // Only the header drags, so a finger that drifts while holding Allow never moves the sheet.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 4,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          // Catch it mid-flight: start from wherever it is now.
          drag.stopAnimation((v) => {
            dragFrom.current = v;
          });
          dragFrom.current = dragNow.current;
        },
        onPanResponderMove: (_e, g) => {
          const y = dragFrom.current + g.dy;
          const next = y < 0 ? -rubberBand(-y, 80) : y;
          dragNow.current = next;
          drag.setValue(next);
        },
        onPanResponderRelease: (_e, g) => settle(g.vy * 1000),
        onPanResponderTerminate: () => settle(0),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drag],
  );

  function settle(velocity: number) {
    const height = heightRef.current;
    if (sheetShouldDismiss(dragNow.current, velocity, height)) {
      haptic.light();
      dragNow.current = height;
      if (reduceRef.current) {
        dismissRef.current();
        return;
      }
      Animated.spring(drag, { toValue: height, velocity, ...flickSpring, overshootClamping: true, useNativeDriver: true }).start(() =>
        dismissRef.current(),
      );
      return;
    }
    dragNow.current = 0;
    Animated.spring(drag, { toValue: 0, velocity, ...(velocity ? flickSpring : settleSpring), useNativeDriver: true }).start();
  }

  // Locked (D133): the sheet waits behind the cover and comes back once unlocked; it never sits above it.
  if (!shown || locked) return null;
  const canAllow = shown.choices.includes('once');
  const revealed = shown.command ? revealHidden(shown.command) : null;
  const translateY = rise.interpolate({ inputRange: [0, 1], outputRange: card ? [24, 0] : [reduceMotion ? 0 : sheetHeight, 0] });
  const scale = rise.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] });
  const motion = card
    ? { opacity: rise, transform: [{ translateY }, { scale }] }
    : { opacity: reduceMotion ? rise : 1, transform: [{ translateY: Animated.add(translateY, drag) }] };
  // The scrim clears as the sheet is pulled away.
  const scrimOpacity = card
    ? rise
    : Animated.multiply(rise, drag.interpolate({ inputRange: [0, sheetHeight], outputRange: [1, 0], extrapolate: 'clamp' }));

  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onRequestClose={onDismiss}
    >
      <Animated.View style={[styles.scrim, { opacity: scrimOpacity }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Decide later" style={StyleSheet.absoluteFill} onPress={onDismiss} />
      </Animated.View>
      <View
        style={card ? [styles.cardWrap, shownCenterX !== undefined && { alignItems: 'flex-start', paddingHorizontal: 0, paddingLeft: sheetCardLeft(shownCenterX, layout.width) }] : styles.sheetWrap}
        pointerEvents="box-none"
      >
      <Animated.View
        accessibilityViewIsModal
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0 && Math.abs(h - heightRef.current) > 1) setSheetHeight(h);
        }}
        style={[
          card ? styles.card : styles.sheet,
          card ? { maxHeight: layout.height - insets.top - insets.bottom - 48 } : { paddingBottom: Math.max(insets.bottom, 16) + 8 },
          motion,
        ]}
      >
        <View style={[styles.handle, card && { paddingTop: 22 }]} {...(card ? {} : pan.panHandlers)}>
          {card ? null : <View style={styles.grabber} />}
          <View style={styles.head}>
            <GateGlyph joint={t.surface} />
            <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { flex: 1 }]}>
              Your agent wants to run a command
            </Text>
            {onShrink ? (
              <Button label="Shrink" variant="secondary" compact disabled={sending} onPress={onShrink} accessibilityLabel="Shrink to read the chat" />
            ) : null}
          </View>
        </View>
        <ScrollView bounces={false} contentContainerStyle={styles.content}>

          {revealed ? (
            <View style={styles.command}>
              <Text selectable style={[styles.commandText, mono]}>
                <Text style={{ color: t.codePrompt }}>$ </Text>
                {revealed.text}
              </Text>
            </View>
          ) : null}
          {revealed && revealed.hidden > 0 ? (
            <Text accessibilityRole="alert" style={styles.hiddenWarning}>
              {revealed.hidden === 1 ? 'This command contains a hidden character' : `This command contains ${revealed.hidden} hidden characters`}, shown as ⟨U+…⟩. They can make a command look different from what runs. Deny unless you expected them.
            </Text>
          ) : null}

          <View style={styles.facts}>
            <Fact label="What" value={shown.description ? revealHidden(shown.description).text : 'Run a shell command on your gateway'} />
            {/* Two chats on screen: which one is asking. One line, so the Allow hold below never moves. */}
            {shownChat ? <Fact label="Chat" value={shownChat} oneLine /> : null}
            {/* One line, even for a long name or a rename while open, so the Allow hold below never moves. */}
            <Fact label="Gateway" value={shownHost} oneLine />
            {row?.kind === 'known' ? <Fact label="Folder" value={row.text} spoken={row.full} mono /> : null}
            {row?.kind === 'loading' ? <Fact label="Folder" value="…" a11yLabel="Folder loading" muted mono /> : null}
            {row?.kind === 'not-reported' ? <Fact label="Folder" value="Not reported" muted mono /> : null}
            {row?.kind === 'error' ? <Fact label="Folder" value="Couldn’t read" muted mono /> : null}
            <Fact label="Scope" value="This once. Asked again next time." last />
          </View>

          <View style={styles.actions}>
            {canAllow ? <HoldButton label="Hold to allow once" disabled={sending} strict={!!revealed && revealed.hidden > 0} onConfirm={() => onChoose('once', shown)} /> : null}
            <Button label="Deny" variant="secondary" disabled={sending} onPress={() => onChoose('deny', shown)} />
            {sending ? (
              <Text accessibilityLiveRegion="polite" style={styles.sending}>
                Sending your answer…
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </Animated.View>
      </View>
    </Modal>
  );
}

function Fact({
  label,
  value,
  spoken,
  mono: code,
  muted,
  a11yLabel,
  oneLine,
  last,
}: { label: string; value: string; spoken?: string; mono?: boolean; muted?: boolean; a11yLabel?: string; oneLine?: boolean; last?: boolean }) {
  const styles = useStyles();
  return (
    // One stop for VoiceOver; `spoken` carries what a shortened value leaves out, such as a folder's full path.
    // A muted placeholder sits in the same one-line mono slot as the value it stands for, so filling it moves nothing.
    <View accessible accessibilityLabel={a11yLabel ?? `${label}: ${spoken ?? value}`} style={[styles.fact, !last && styles.factDivider]}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text numberOfLines={code || oneLine ? 1 : undefined} ellipsizeMode={code ? 'middle' : 'tail'} style={[styles.factValue, code && styles.factCode, muted && styles.factMuted]}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.scrim },
  sheetWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', alignItems: 'center' },
  cardWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: {
    width: CARD_SHEET_WIDTH,
    maxWidth: '100%',
    backgroundColor: t.surface,
    borderRadius: radius.sheet,
    borderWidth: 1,
    borderColor: t.surfaceBorder,
    overflow: 'hidden',
  },
  sheet: {
    width: '100%',
    maxHeight: '88%',
    backgroundColor: t.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: t.surfaceBorder,
  },
  handle: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 18, gap: 12 },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: t.border },
  content: { paddingHorizontal: 22, paddingBottom: 22, gap: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, color: t.text, letterSpacing: -0.4 },
  command: { backgroundColor: t.codeBg, borderRadius: radius.input, borderWidth: 1, borderColor: t.codeBorder, padding: 14 },
  hiddenWarning: { color: t.error, fontWeight: '600', fontSize: 14, lineHeight: 20, marginTop: -4 },
  commandText: { fontSize: 15, lineHeight: 22, color: t.codeText },
  facts: { backgroundColor: t.raised, borderRadius: 16, paddingHorizontal: 14 },
  fact: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2, paddingVertical: 12 },
  factDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
  factLabel: { minWidth: 56, fontFamily: font.semibold, fontSize: 14, color: t.muted },
  factValue: { flex: 1, minWidth: 160, fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.text },
  factCode: { ...mono, fontSize: 13 },
  factMuted: { color: t.muted },
  actions: { gap: 10, marginTop: 2 },
  sending: { textAlign: 'center', fontFamily: font.medium, fontSize: 14, color: t.muted },
  }),
);
