import { MenuView } from '@react-native-menu/menu';
import * as Clipboard from 'expo-clipboard';
import { router, Stack, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, Animated, BackHandler, findNodeHandle, FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { prefetchOrder } from '../core/transcriptCache';
import { ListingQueue } from '../core/chatSeen';
import { MUTE_CHOICES, muteSeconds, mutedLabel, type MuteChoice } from '../core/chatMarks';
import { CHAT_FILTERS, chatGroups, filterCounts, keepFilter, projectChoices, projectMenuItem, type ChatFilter, type GroupInput, type ProjectChoice } from '../core/chatFilters';
import { rowFacts } from '../core/chatRowFacts';
import { chatsForAll, inboxChip, inboxEmptyText, inboxOfferedIn, INBOX_STALE, jobRowTitle, nextInbox, type InboxListing } from '../core/jobInbox';
import { shortWhen, withDayHeaders } from '../core/dayGroups';
import { APPEARANCE_CHOICES, parseAppearance } from '../core/appearance';
import type { ChatStatus } from '../core/chatStore';
import type { SessionSummary } from '../core/gateway';
import { revealHidden } from '../core/hiddenText';
import { handedOverChat, hostOf } from '../core/gatewayBook';
import { canHideList, listHiddenAfterToggle, listShown, SIDEBAR_WIDTH } from '../core/layout';
import {
  paneSheetTurn,
  sheetHeldElsewhere,
  canOpenBeside,
  closeSecondary,
  wideBack,
  cursorFollowsFocus,
  dismissApproval,
  dismissedIn,
  heldPane,
  keepSheetPane,
  listHiddenNow,
  NO_WAITING,
  pruneDismissals,
  reviewApproval,
  splitShortcuts,
  type Dismissals,
  type PaneFlags,
  dropChat,
  emptySplit,
  focusPane,
  forScope,
  openBeside,
  openBesideHidesList,
  openChat as openInPane,
  paneCenterX,
  splitFits,
  splitPossible,
  splitView,
  swapPanes,
  toggleFocus,
  type PaneSide,
  type SplitState,
} from '../core/splitChats';
import { rowPreview } from '../core/rowPreview';
import { UpdateNoticeLine, useUpdateNotices } from '../ui/UpdateNotices';
import { sessionRowLabel } from '../core/uiRules';
import { setAppearance, useAppearance } from '../platform/appearance';
import { useKeyCommands } from '../platform/keyCommands';
import { setListHidden, useListHidden } from '../platform/listHidden';
import { armVoiceFor, onPendingQuick, takePendingQuick } from '../platform/quickActions';
import { dictationAvailable } from '../platform/dictation';
import { useApprovalHost, useApprovalOwner, useChats, useGateway, useGatewayContext, useGatewayScope, useWatchedNeeds } from '../platform/GatewayProvider';
import { setHostFilter, useHostFilter } from '../platform/hostFilter';
import { useWatchedMarks } from '../platform/watchedMarks';
import { failedSwitchClears, watchedOpen, type WatchLine, type WatchedWaiting } from '../core/gatewayWatch';
import {
  ALL_GATEWAYS_LABEL,
  chatsAcross,
  inboxScope,
  hostFilterLabel,
  hostPill,
  needsQuickHost,
  newChatLabel,
  openListingRetry,
  otherGatewayEmpty,
  rowActions,
  rowMenu,
  rowTap,
  searchPlaceholder,
  type AcrossView,
  type RowMenuId,
} from '../core/chatsAcross';
import type { HostFilter, HostMark, MergedRow, WaitingRow } from '../core/multiGateway';
import { Button } from '../ui/Button';
import { ChatPane, type BesideChoice, type ComposerHandle } from '../ui/ChatPane';
import { GateGlyph } from '../ui/GateGlyph';
import { haptic } from '../ui/haptics';
import { ComposeIcon } from '../ui/Icons';
import { useTextPrompt } from '../ui/TextPrompt';
import { closeSwipeRows, SwipeRow, swipeJustHappened } from '../ui/SwipeRow';
import { themed, useTheme, font, largeTitle, mono, radius } from '../ui/theme';
import { settleSpring, useReduceMotion } from '../ui/motion';
import { useHover } from '../ui/useHover';
import { useMenuGuard } from '../ui/useMenuGuard';
import { useLayout } from '../ui/useLayout';
import { useTasksOffered } from '../ui/ChatTasks';

function pushChat(id: string, title: string | null) {
  router.push({ pathname: '/chat/[id]', params: { id, title: title ?? '' } });
}

/**
 * A row of the Chats list: a section or day heading, or a chat. With two or more gateways saved (D123) a chat
 * row carries its gateway and that gateway's mark, and its id is the row key (`rowKey`), so two gateways' chats
 * with the same id never collide.
 */
type ListRow =
  | { kind: 'header'; id: string; title: string }
  | { kind: 'item'; id: string; item: SessionSummary; pinned?: boolean; gatewayId?: string; host?: HostMark; /** A scheduled job's run, under Inbox (D145). */ job?: true };

/**
 * The Chats list. On a wide window it is a sidebar with the open chat beside
 * it (D15); otherwise opening a chat pushes it full screen. Crossing the
 * threshold either way (rotation, Split View, Stage Manager, folding) keeps
 * the same chat open.
 */
/**
 * Keyed on the gateway in use (D102): a switch starts the list over, so the
 * open chat, search and anything else held here from one gateway is never
 * shown on, or sent to, another.
 */
export default function Sessions() {
  const scope = useGatewayScope();
  return <ChatsScreen key={scope ?? 'none'} scope={scope} />;
}

function ChatsScreen({ scope }: { scope: string | null }) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const gateway = useGateway();
  const tasksOffered = useTasksOffered(gateway.server?.tasks);
  const updates = useUpdateNotices(gateway);
  const chats = useChats();
  // Everything under Needs you waits on the gateway in use: the section names it, by saved name only (D111),
  // and only while the store this screen was opened with is the open gateway's.
  const needsHost = useApprovalHost(useApprovalOwner(chats));
  const focused = useIsFocused();
  const { mode, width } = useLayout();
  const twoPane = mode === 'twoPane';
  const appearance = useAppearance();
  const params = useLocalSearchParams<{ open?: string; title?: string; scope?: string }>();
  // The latest chat handed over to another gateway's list, recorded when its tap was made (the params change only
  // at the next render), so a switch that fails takes back its own handover and never a later tap's.
  const handoverRef = useRef<{ sessionId: string; scope: string } | null>(null);
  // A chat handed over from the full-screen route names the gateway it belongs to. The route's params outlive a
  // switch (D102), so a chat id from another gateway, or another address, is never opened, or sent to, here.
  const handedOver = handedOverChat(params, scope);
  // The open chat, or two side by side on a wide enough window (1.3, D114): src/core/splitChats.ts has the rules.
  // Belongs to this gateway and address only; this screen starts over on a switch anyway (keyed on scope).
  const [splitState, setSplitState] = useState<SplitState>(() => (handedOver ? openInPane(emptySplit(scope), handedOver) : emptySplit(scope)));
  const split = forScope(splitState, scope);
  // Every change starts from this scope's state, never another gateway's.
  const setSplit = useCallback(
    (next: SplitState | ((s: SplitState) => SplitState)) =>
      setSplitState((st) => {
        const cur = forScope(st, scope);
        return typeof next === 'function' ? next(cur) : next;
      }),
    [scope],
  );
  // Titles handed in when a chat is opened, for one the list has not named yet (a new chat, a handover).
  const openedTitles = useRef(new Map<string, string>(handedOver && params.title ? [[handedOver, params.title]] : []));
  const noteTitle = (id: string, title: string | null | undefined) => {
    if (title) openedTitles.current.set(id, title);
  };
  const chatOpen = split.primary !== null;
  const searchRef = useRef<ComponentRef<typeof TextInput>>(null);
  // Hide the Chats list beside an open chat (1.3): remembered per device, and back whenever no chat is open.
  // Open beside can hide it to make room (D114) for this screen only, never saved, so a relaunch shows the list
  // as the person left it; closing the second chat gives it back, unless the person showed or hid it since.
  const savedListHidden = useListHidden();
  const [listHiddenForSplit, setListHiddenForSplit] = useState<boolean | null>(null);
  const showList = listShown(mode, listHiddenNow(savedListHidden, listHiddenForSplit), chatOpen);
  const offerListToggle = canHideList(mode, chatOpen);
  // Room for two chats now, and on this window at all (with the list hidden).
  const besidePossible = twoPane && splitPossible(width);
  // Each pane says whether its approval sheet is on screen (D114). While one is, a narrowing window keeps that
  // pane rather than the focused one, nothing moves its chat, and the two-chat shortcuts are withdrawn.
  const [sheetsShown, setSheetsShown] = useState<PaneFlags>(NO_WAITING);
  const reportSheet = useMemo(
    () => ({
      primary: (on: boolean) => setSheetsShown((cur) => (cur.primary === on ? cur : { ...cur, primary: on })),
      secondary: (on: boolean) => setSheetsShown((cur) => (cur.secondary === on ? cur : { ...cur, secondary: on })),
    }),
    [],
  );
  const sheetPane = heldPane(sheetsShown);
  const sheetPaneRef = useRef(sheetPane);
  sheetPaneRef.current = sheetPane;
  const view = splitView(split, twoPane && splitFits(width, showList), sheetPane);
  const toggleList = useCallback(() => {
    setListHiddenForSplit(null);
    setListHidden(listHiddenAfterToggle(showList));
  }, [showList]);
  // A change the person makes to the panes: ignored while it would move the chat whose sheet is up.
  const changePanes = useCallback(
    (change: (s: SplitState) => SplitState) => setSplit((st) => keepSheetPane(st, change(st), sheetPaneRef.current)),
    [setSplit],
  );
  // Android back on a wide window steps out one level at a time (D131): second chat, hidden list, open chat, then the app.
  useEffect(() => {
    // Only while this screen is on top: Settings, Files or a sheet above it take their own Back.
    if (Platform.OS !== 'android' || !twoPane || !focused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const step = wideBack({ split, listShown: showList, sheetUp: sheetPane !== null });
      if (step === 'system') return false;
      if (step === 'closeSecondary') changePanes(closeSecondary);
      else if (step === 'showList') toggleList();
      else {
        setSplit(emptySplit(scope));
        router.setParams({ open: undefined, title: undefined, scope: undefined });
      }
      return true;
    });
    return () => sub.remove();
  }, [twoPane, focused, split, showList, sheetPane, changePanes, toggleList, setSplit, scope]);
  const reduceMotion = useReduceMotion();
  const sidebarWidth = useRef(new Animated.Value(showList ? SIDEBAR_WIDTH : 0)).current;
  useEffect(() => {
    const toValue = showList ? SIDEBAR_WIDTH : 0;
    if (reduceMotion) {
      sidebarWidth.setValue(toValue);
      return;
    }
    // Width is a layout property, so this runs on the JS side; the spring settles without overshoot.
    const anim = Animated.spring(sidebarWidth, { toValue, ...settleSpring, overshootClamping: true, useNativeDriver: false });
    anim.start();
    return () => anim.stop();
  }, [showList, reduceMotion, sidebarWidth]);
  const composeRef = useRef<ComponentRef<typeof Pressable>>(null);

  // A full-screen chat handed over after the window widened, or a chat branched from a pane: it opens in the focused pane.
  useEffect(() => {
    if (!handedOver) return;
    noteTitle(handedOver, params.title);
    setSplit((st) => openInPane(st, handedOver));
  }, [handedOver, params.title]);

  // The window narrowed to a phone's width with a chat open beside the list: keep the focused chat open, full
  // screen. The Chats list is a screen of its own there, so a second chat closes, as a selection always has (D114).
  useEffect(() => {
    const shown = split.focus === 'secondary' ? split.secondary : split.primary;
    if (mode !== 'compact' || !shown) return;
    pushChat(shown, titleOf(shown) || openedTitles.current.get(shown) || null);
    setSplit(emptySplit(scope));
    router.setParams({ open: undefined, title: undefined, scope: undefined });
    // Only a change of mode should move the open chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const openChat = useCallback(
    (id: string, title: string | null) => {
      if (twoPane) {
        noteTitle(id, title);
        setSplit((st) => openInPane(st, id));
      } else pushChat(id, title);
    },
    [twoPane, setSplit],
  );
  // Open beside (D114): the second pane. Hides the list first when that is what makes room.
  const openChatBeside = (id: string, title: string | null) => {
    if (!besidePossible) return openChat(id, title);
    noteTitle(id, title);
    if (openBesideHidesList(width, showList)) setListHiddenForSplit(true);
    haptic.light();
    changePanes((st) => openBeside(st, id));
  };
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  // Scheduled jobs' runs for the Inbox filter (D145); null when the gateway's rows never say where a chat came from.
  // A failed job listing keeps the last runs read, marked failed, and never reads as "no results" (`nextInbox`).
  const [inbox, setInbox] = useState<InboxListing<SessionSummary> | null>(null);
  const inboxRef = useRef<InboxListing<SessionSummary> | null>(null);
  // Another gateway's runs are not this one's: its Inbox starts over.
  useEffect(() => {
    inboxRef.current = null;
    setInbox(null);
  }, [gateway]);
  const [error, setError] = useState<string | null>(null);
  // A short "Copied chat ID" under the title: a copy from a menu has no button to change.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  // A Home Screen quick action's one-line answer, such as "Nothing needs you right now" (D96).
  const [quickNote, setQuickNote] = useState<string | null>(null);
  // New chat by voice from the Android launcher (D136): a button, so the tap that starts the microphone is the person's.
  const [voiceOffer, setVoiceOffer] = useState(false);
  useEffect(() => {
    if (!quickNote) return;
    const timer = setTimeout(() => setQuickNote(null), 2400);
    return () => clearTimeout(timer);
  }, [quickNote]);
  const listRef = useRef<FlatList<ListRow>>(null);
  const [lookForNeeds, setLookForNeeds] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SessionSummary[] | null>(null);
  const { state, book, switchTo, watched, watchedChats } = useGatewayContext();
  const gatewayName = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway.name : null;
  // The gateway actually open (not the demo), whose chats this screen's store holds.
  const openId = state.status === 'ready' && state.open.target !== 'demo' ? state.open.target.id : null;
  // The gateway filter (D123): every gateway, or one; kept on this device.
  const hostChoice = useHostFilter();
  // The watched gateways' pins, Done and read marks, each its held chat store's own, for their rows (D123).
  const watchedMarks = useWatchedMarks(watchedChats);
  const canSearch = typeof gateway.searchSessions === 'function';

  // Search runs on the dashboard (D11); a short pause after typing keeps it to one request.
  useEffect(() => {
    const q = query.trim();
    if (!canSearch || q === '') {
      setResults(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      gateway.searchSessions!(q).then(
        (found) => {
          if (!live) return;
          setResults(found);
          // A run found by search opens with Reply, not a message box Hermes would refuse (D145).
          chats.noteJobResults(found);
          // A search that works again clears the message a failed one left behind.
          setError(null);
        },
        (e: Error) => live && setError(e.message),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, canSearch, gateway, chats]);

  // One listing at a time: returning from a chat both refocuses this list and asks for a listing (D109).
  // Refreshing shares a listing in flight; closing a chat queues one behind it (`ListingQueue`).
  const listings = useMemo(
    () =>
      new ListingQueue(async () => {
        // A listing queued behind one in flight can start after Forget or a switch: never call the old
        // gateway again or write its marks back.
        if (!chats.alive) return false;
        try {
          // Job runs are listed apart (D145); a gateway without that listing, or one that refuses it, shows no Inbox.
          const [listed, jobRows] = await Promise.all([
            gateway.listSessions(),
            gateway.listJobResults ? gateway.listJobResults().catch(() => 'failed' as const) : Promise.resolve(null),
          ]);
          if (!chats.alive) return false;
          const { chats: list, inbox: runs, listing } = nextInbox(inboxRef.current, listed, jobRows);
          inboxRef.current = listing;
          setSessions(list);
          setInbox(listing);
          // A full job listing replaces the runs the store knew; a failed one leaves them as they were.
          if (jobRows !== 'failed') chats.replaceJobResults(runs);
          // A run that came in the chat listing (a gateway that ignored exclude_sources) is still a run.
          chats.noteJobResults(listed);
          chats.marks.prune([...list, ...runs]);
          chats.seen.noteList([...list, ...runs]);
          setError(null);
          // The chats most likely opened next read ahead, in memory only and never resuming a run (1.2.x).
          chats.prefetch(prefetchOrder(list, chats.marks.pinnedIds()));
          return true;
        } catch (e) {
          setError((e as Error).message);
          return false;
        }
      }),
    [gateway, chats],
  );
  const load = useCallback((): Promise<boolean> => listings.run(), [listings]);

  // Closing a chat (a phone going back, or another chat taking the pane) lists again, so Unread takes the
  // closed chat as it ended up, and nothing that arrives later (D109). That listing starts after the close:
  // one already in flight may have read the chat before the person's reply landed.
  useEffect(() => chats.seen.listWith(() => listings.run(true)), [chats, listings]);

  useFocusEffect(
    useCallback(() => {
      void load();
      void chats.resync();
      void chats.marks.refreshMutes(gateway.hostAlerts);
    }, [load, chats, gateway]),
  );
  const [showDone, setShowDone] = useState(false);
  // All, Unread, Working or one Project (1.3, D110, D118). Needs you shows above the list under every filter.
  const [chosenFilter, setChosenFilter] = useState<ChatFilter>('all');
  // Inbox (D145) is a filter like the others, one at a time: choosing any other filter leaves it.
  const [inboxChosen, setInboxChosen] = useState(false);
  const setFilter = (next: ChatFilter) => {
    setInboxChosen(false);
    setChosenFilter(next);
  };

  // In two-pane mode the list stays on screen: refresh it when an open chat's
  // run starts or ends, so its title and preview follow the conversation.
  const selectedLive = view.panes.map((p) => (chats.isLive(p.id) ? '1' : '0')).join('');
  useEffect(() => {
    if (twoPane && chatOpen) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLive]);

  useEffect(() => {
    if (split.secondary === null) setListHiddenForSplit(null);
  }, [split.secondary]);

  // One approval sheet at a time across the two panes (D114): each pane says whether it has one waiting, and
  // the one on screen stays until it is answered or put off. The pane asking takes the focus, so the bar under
  // its title points at the chat the sheet belongs to.
  // Panes report only while two chats are on screen (the callback is given only then), and the record starts
  // over whenever they are not, so an approval answered in a collapsed pane never holds the sheet (`splitWaiting`).
  const [approvalsWaiting, setApprovalsWaiting] = useState<PaneFlags>(NO_WAITING);
  useEffect(() => {
    if (!view.split) setApprovalsWaiting(NO_WAITING);
  }, [view.split]);
  const reportWaiting = useMemo(
    () => ({
      primary: (w: boolean) => setApprovalsWaiting((cur) => (cur.primary === w ? cur : { ...cur, primary: w })),
      secondary: (w: boolean) => setApprovalsWaiting((cur) => (cur.secondary === w ? cur : { ...cur, secondary: w })),
    }),
    [],
  );
  const sheetTurnRef = useRef<PaneSide | null>(null);
  // Widening from one pane to two with a sheet up, the panes have not reported again yet: the turn starts from
  // the sheet already up (`paneSheetTurn`), so it stays on screen rather than dropping for a frame.
  const sheetTurn = paneSheetTurn({ current: sheetTurnRef.current, reported: approvalsWaiting, split: view.split, held: sheetPane, focus: split.focus });
  sheetTurnRef.current = sheetTurn;
  useEffect(() => {
    if (sheetTurn) setSplit((st) => focusPane(st, sheetTurn));
  }, [sheetTurn]);
  // The same for a sheet kept on screen while the window is too narrow for two: the pane kept is the focused
  // one, so answering it never brings the other chat back in its place.
  useEffect(() => {
    if (sheetPane) setSplit((st) => focusPane(st, sheetPane));
  }, [sheetPane]);

  // The text cursor goes with the focused pane (D114), so what is typed and what Cmd-Return sends are the same
  // chat: when focus moves (Cmd-\, or an approval taking it), the cursor moves too, but only if the other pane's
  // message box had it, so no keyboard pops up unasked. Under a sheet it comes back when the sheet closes.
  const composers = useRef<Record<PaneSide, ComposerHandle | null>>({ primary: null, secondary: null });
  const registerComposer = useMemo(
    () => ({
      primary: (h: ComposerHandle | null) => {
        composers.current.primary = h;
      },
      secondary: (h: ComposerHandle | null) => {
        composers.current.secondary = h;
      },
    }),
    [],
  );
  const lastFocus = useRef(split.focus);
  useEffect(() => {
    if (lastFocus.current === split.focus) return;
    lastFocus.current = split.focus;
    const c = composers.current;
    const cursor: PaneSide | null = c.primary?.hasCursor() ? 'primary' : c.secondary?.hasCursor() ? 'secondary' : null;
    const move = cursorFollowsFocus(cursor, split.focus, sheetPane !== null || sheetTurn !== null);
    if (move.blur) c[move.blur]?.blur();
    if (move.focus) c[move.focus]?.focus();
    if (move.owe) c[move.owe]?.owe();
  }, [split.focus, sheetPane, sheetTurn]);

  // Decide later, by chat, so a swap or a collapse keeps an approval put off (D114). A chat that leaves both
  // panes forgets, as a single pane always has, so opening it again shows the sheet.
  const [dismissals, setDismissals] = useState<Dismissals>(new Map());
  useEffect(() => setDismissals((m) => pruneDismissals(m, [split.primary, split.secondary])), [split.primary, split.secondary]);
  const decideLaterFor = (chat: string) => ({
    dismissed: dismissedIn(dismissals, chat),
    dismiss: (item: string) => setDismissals((m) => dismissApproval(m, chat, item)),
    review: (item: string) => setDismissals((m) => reviewApproval(m, chat, item)),
  });

  // What a new chat opens with is read after the server answers, not before: the window may have rotated, or the
  // list shown or hidden, while it was being created.
  const opener = useRef({ openChat, openChatBeside, twoPane });
  opener.current = { openChat, openChatBeside, twoPane };
  // One chat per press: a second tap, or Cmd+N held down, while the server answers must not create another.
  const creating = useRef(false);
  const [creatingChat, setCreatingChat] = useState(false);
  async function newChat(beside = false, voice = false) {
    if (creating.current) return;
    creating.current = true;
    setCreatingChat(true);
    try {
      // A new chat takes the gateway's starting instruction as it is now (D148).
      const s = await chats.createChat();
      haptic.light();
      if (voice) armVoiceFor(s.id);
      const now = opener.current;
      if (beside) now.openChatBeside(s.id, 'New chat');
      else now.openChat(s.id, 'New chat');
      if (now.twoPane) void load();
    } catch (e) {
      haptic.error();
      setError((e as Error).message);
    } finally {
      creating.current = false;
      setCreatingChat(false);
    }
  }

  const [renamePrompt, askName] = useTextPrompt();
  function rename(s: SessionSummary) {
    askName({
      title: 'Rename chat',
      value: s.title ?? '',
      onSave: (title) => gateway.renameSession(s.id, title).then(load, (e: Error) => setError(e.message)),
    });
  }

  function confirmDelete(s: SessionSummary) {
    Alert.alert('Delete chat?', 'This deletes it on your gateway too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          gateway.deleteSession(s.id).then(() => {
            // A deleted chat leaves its pane; the other chat, if any, takes the first pane.
            setSplit((st) => dropChat(st, s.id));
            // A deleted chat keeps no pin. (The other way round never happens: unpinning deletes nothing.)
            chats.marks.unpin(s.id);
            // Nor its copy of the starting instruction (D148).
            chats.starts.drop(s.id);
            return load();
          }, (e: Error) => setError(e.message)),
      },
    ]);
  }

  const shortcuts = splitShortcuts({ twoPane, secondary: split.secondary !== null, listToggle: offerListToggle, sheetUp: sheetPane !== null });
  useKeyCommands(
    [
      { input: 'n', modifiers: ['cmd'], title: 'New chat', run: () => void newChat() },
      {
        input: 'f',
        modifiers: ['cmd'],
        title: 'Search chats',
        run: () => {
          // Searching needs the list: bring it back first.
          if (!showList) {
            setListHiddenForSplit(null);
            setListHidden(false);
          }
          searchRef.current?.focus();
        },
      },
      // While an approval sheet is up none of these are offered (D114): the card never moves under a finger.
      ...(shortcuts.listToggle
        ? [{ input: 'l', modifiers: ['cmd' as const, 'shift' as const], title: showList ? 'Hide chat list' : 'Show chat list', run: toggleList }]
        : []),
      ...(shortcuts.switchChat
        ? [
            // Two chats (D114): move the keyboard to the other one; on a window too narrow for both, show it instead.
            { input: '\\', modifiers: ['cmd' as const], title: 'Switch chat', run: () => changePanes(toggleFocus) },
          ]
        : []),
      ...(shortcuts.closeSecond
        ? [{ input: 'w', modifiers: ['cmd' as const, 'shift' as const], title: 'Close second chat', run: () => changePanes(closeSecondary) }]
        : []),
      { input: ',', modifiers: ['cmd'], title: 'Settings', run: () => router.push('/settings') },
      { input: 'r', modifiers: ['cmd'], title: 'Refresh', run: () => void load() },
    ],
    focused,
  );

  const titleOf = (id: string) => chats.get(id).title || (sessions?.find((s) => s.id === id)?.title ?? inbox?.runs.find((s) => s.id === id)?.title ?? null);
  const paneTitle = (id: string) => titleOf(id) || openedTitles.current.get(id) || 'Chat';
  // One row per chat that needs the person: the exact command or question when this
  // app is watching the run, and a plain "waiting" row when the server reports one it is not.
  const needs: Need[] = [];
  const waiting = chats.waitingChats();
  // The command is shown the way the approval sheet shows it (D41), hidden characters marked.
  for (const p of chats.pendingApprovals()) needs.push({ key: p.itemId, sessionId: p.sessionId, detail: p.approval.command ? revealHidden(p.approval.command).text : 'Wants to run a command', code: !!p.approval.command, action: 'Review' });
  for (const p of chats.pendingPrompts()) {
    const q = p.prompt;
    const detail = q.kind === 'clarify' ? (q.questions?.[0]?.question ?? 'Has a question for you') : q.kind === 'sudo' ? 'Needs the administrator password' : q.kind === 'secret' ? 'Needs a value from you' : 'Is waiting for you';
    needs.push({ key: p.itemId, sessionId: p.sessionId, detail, code: false, action: 'Answer' });
  }
  for (const id of waiting) if (!needs.some((n) => n.sessionId === id)) needs.push({ key: `waiting-${id}`, sessionId: id, detail: 'Is waiting for you', code: false, action: 'Open' });
  const pending = needs;
  const searching = results !== null;
  // Watched gateways (1.3, D122): their waiting chats under the open gateway's, each marked with its gateway, and a
  // quiet line for one signed out or out of reach. Only with two or more gateways saved; never an approval in place.
  const watchedNeeds = useWatchedNeeds(hostChoice);
  // A tap switches by the usual path, then the Chats list of that gateway opens the chat, where an approval
  // appears as it does today. The chat is handed over under the scope it will have, so no other list opens it.
  // The same for a row of another gateway in the merged Chats list (D123). On iPad the panes belong to the gateway
  // in use (D114): the switch starts this screen over, and the chat opens in the first pane of the new one.
  // While an approval sheet is up (iPad) a switch would take both panes, the sheet's chat included, off screen:
  // another gateway's row does nothing then (`rowTap`), and says why.
  const openOnGateway = (gatewayId: string, sessionId: string, title: string | null) => {
    if (rowTap(gatewayId, openId, sheetPaneRef.current !== null) === 'ignore') {
      haptic.error();
      // Said on screen too, under the header, not only to VoiceOver. The line is a live region on Android, which
      // reads it there; iOS has no live regions, so VoiceOver is told.
      setQuickNote('Answer the approval first, or choose Decide later.');
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility('Answer the approval first, or choose Decide later.');
      return;
    }
    const target = watchedOpen(book, gatewayId, sessionId);
    if (!target) return;
    handoverRef.current = target;
    router.setParams({ open: target.sessionId, title: title ?? '', scope: target.scope });
    switchTo(target.gatewayId).catch(() => {
      // Only this tap's handover is taken back: a later tap may have recorded its own while this switch was failing.
      if (failedSwitchClears(handoverRef.current, target)) {
        handoverRef.current = null;
        router.setParams({ open: undefined, title: undefined, scope: undefined });
      }
      Alert.alert('Not switched', 'Couldn’t open that gateway. Unlock this device and try again.');
    });
  };
  const openWatched = (row: WaitingRow<WatchedWaiting>) => openOnGateway(row.gatewayId, row.sessionId, row.item.title);

  // Home Screen quick actions (D96), handed over in memory by src/app/quick.tsx once the gateway
  // is ready; never read from a route param, which any app could put in a link. New chat creates
  // nothing: it puts focus on the New chat button and says so, and the person taps it. Needs you
  // clears a search and brings the section into view.
  const [quickTick, setQuickTick] = useState(0);
  useEffect(() => onPendingQuick(() => setQuickTick((n) => n + 1)), []);
  useEffect(() => {
    const q = takePendingQuick();
    if (!q) return;
    setQuery('');
    // Without dictation here (Android 12 and older, no speech service) it is plain New chat.
    if (q === 'new-chat-voice' && dictationAvailable()) {
      setVoiceOffer(true);
      return;
    }
    if (q === 'new-chat' || q === 'new-chat-voice') {
      setQuickNote('Tap New chat to start one.');
      // findNodeHandle throws on web.
      const node = Platform.OS !== 'web' && composeRef.current ? findNodeHandle(composeRef.current) : null;
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
      return;
    }
    // The rows it points at are the gateway in use's: a filter showing only another gateway goes back to every
    // gateway, so they are on screen (`needsQuickHost`).
    if (openId !== null) {
      const host = needsQuickHost(hostChoice, openId);
      if (host !== hostChoice) setHostFilter(host);
    }
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setLookForNeeds(true);
  }, [quickTick]);
  useEffect(() => {
    if (!lookForNeeds || sessions === null) return;
    setLookForNeeds(false);
    // What Needs you shows: the gateway in use's rows and the watched gateways' (both under the filter now set).
    const shown = (openShown ? pending.length : 0) + watchedNeeds.rows.length;
    if (shown === 0) setQuickNote('Nothing needs you right now.');
    else AccessibilityInfo.announceForAccessibility(`${shown} ${shown === 1 ? 'chat needs' : 'chats need'} you.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookForNeeds, sessions]);
  // Pinned chats lead the list in pin order (1.2.x); one waiting on the person shows under Needs you instead, once.
  // Filters (1.3) narrow the pinned chats and the list the same way; src/core/chatFilters.ts has the rules.
  // Inbox (D145): the runs are the gateway in use's, so it is offered wherever that gateway's chats show, under every
  // gateway too, and only when its rows say where chats came from. Runs leave All only where the Inbox holds them.
  const inboxOffered = inbox !== null && inboxOfferedIn(true, inboxScope(book.gateways, openId, hostChoice));
  const listedForAll = useMemo(() => (sessions === null ? null : chatsForAll({ chats: sessions, inbox: inbox?.runs ?? [] }, inboxOffered)), [sessions, inbox, inboxOffered]);
  const groupInput: GroupInput<SessionSummary> = {
    sessions: listedForAll ?? [],
    pinnedIds: chats.marks.pinnedIds(),
    waiting: (id) => waiting.has(id),
    working: (id) => chats.statusOf(id) === 'working',
    done: (s) => chats.marks.isDone(s, chats.statusOf(s.id) === 'needs'),
    unread: (s) => chats.seen.isUnread(s),
  };
  // Project is offered only when the list rows carry folders (Hermes 1.0 dashboard). Its counts leave out
  // Needs you, as the filter does; recomputed only when the listing or the set of waiting chats changes.
  const waitingKey = [...waiting].sort().join('\n');
  const projects = useMemo(
    () => projectChoices(listedForAll ?? [], (id) => waiting.has(id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listedForAll, waitingKey],
  );
  const filter = keepFilter(chosenFilter, projects);
  // A chosen folder that leaves the listing falls back to All, and stays there when it comes back.
  // An empty listing (an odd reply reads as none, D109) changes nothing.
  const projectGone = sessions !== null && sessions.length > 0 && typeof chosenFilter === 'object' && filter === 'all';
  useEffect(() => {
    if (projectGone) setFilter('all');
  }, [projectGone]);
  const groups = chatGroups(groupInput, filter);
  // With two or more gateways saved: one list across them, by last activity, each row marked (D123). Null with
  // one gateway saved, in the demo or signed out, and the list below is exactly as before.
  const across: AcrossView | null = chatsAcross({ gateways: book.gateways, openId, open: groupInput, watched, marks: watchedMarks.get, filter, host: hostChoice });
  const counts = across ? across.counts : filterCounts(groupInput);
  // The filter on screen: a Project is shown only while the gateway filter is the gateway in use.
  const shownFilter: ChatFilter = across ? across.filter : filter;
  // Needs you from the gateway in use shows unless the gateway filter is another gateway.
  const openShown = !across || across.host === 'all' || across.host.gatewayId === openId;
  const inboxShown = inboxChosen && inboxOffered && !searching;
  // Unread runs on the Inbox chip, spoken in its label (D145).
  const inboxChipNow = inboxChip(inboxOffered ? (inbox?.runs.filter((s) => chats.seen.isUnread(s)).length ?? 0) : 0);
  const asRow = (r: MergedRow<SessionSummary>, pinned = false): Extract<ListRow, { kind: 'item' }> => ({ kind: 'item', id: r.key, item: r.session, pinned, gatewayId: r.gatewayId, host: r.host });
  const pinnedChats = searching ? [] : groups.pinned;
  const doneChats = searching ? [] : groups.done;
  const rest = searching ? results : groups.rest;
  const doneRows: Extract<ListRow, { kind: 'item' }>[] = across && !searching ? across.done.map((r) => asRow(r)) : doneChats.map((item) => ({ kind: 'item', id: item.id, item }));
  // Picking a gateway in the filter: a Project chosen on the gateway in use does not carry to another.
  const chooseHost = (next: HostFilter) => {
    haptic.tap();
    if (typeof chosenFilter === 'object') setFilter('all');
    setHostFilter(next);
  };
  // The title bar's Open beside menu (D114): the chats at the top of the list, pinned first, none already on screen.
  const besideChoices: BesideChoice[] = [...groups.pinned, ...groups.rest]
    .filter((c) => canOpenBeside(split, c.id, true))
    .slice(0, 8)
    .map((c) => ({ id: c.id, title: titleOf(c.id) ?? '' }));

  function markDone(s: SessionSummary) {
    // Needs you outranks Done (D87): a waiting chat is never tidied away.
    if (chats.statusOf(s.id) === 'needs' || waiting.has(s.id)) {
      Alert.alert('This chat is waiting on you', 'Answer it first.');
      return;
    }
    // Done is not offered on a pinned chat; the store refuses it too. Done also marks the chat read.
    if (!chats.markDone(s)) return;
    haptic.light();
  }

  function togglePin(s: SessionSummary) {
    haptic.light();
    chats.togglePin(s.id);
  }

  // The stored chat id, the one the app opens the chat by (not a run's id).
  function copyId(s: SessionSummary) {
    Clipboard.setStringAsync(s.id).then(
      () => {
        haptic.tap();
        setCopied(true);
        AccessibilityInfo.announceForAccessibility('Chat ID copied');
      },
      () => haptic.error(),
    );
  }

  function mute(s: SessionSummary, choice: MuteChoice) {
    if (chats.marks.canMute === false) {
      Alert.alert('Mute needs phone alerts', 'Set up phone alerts on your gateway, from Settings > Alerts, to use mute.');
      return;
    }
    chats.marks.mute(gateway.hostAlerts, s.id, muteSeconds(choice, new Date())).then(
      () => haptic.light(),
      (e: Error) => setError(e.message),
    );
  }

  function unmute(s: SessionSummary) {
    chats.marks.unmute(gateway.hostAlerts, s.id).catch((e: Error) => setError(e.message));
  }

  // Another gateway's row (D123): Open switches first; pin, Done and Copy chat ID stay on the phone; nothing that
  // acts on that gateway (rename, delete, mute) or needs its chat here (Open beside) is offered (`rowActions`).
  const watchedRowFor = (item: SessionSummary, done: boolean, pinned: boolean, gatewayId: string, host: HostMark) => {
    const can = rowActions(gatewayId, openId);
    return (
      <SessionRow
        item={item}
        menu={rowMenu(can, { pinned, muted: false, besideRoom: false })}
        pinned={pinned}
        host={host.text}
        switches={can.switches}
        title={item.title}
        status={across?.working(gatewayId, item.id) ? 'working' : null}
        unread={across?.unread(gatewayId, item) ?? false}
        draft={false}
        preview={rowPreview(item, [])}
        selected={false}
        mutedUntil={null}
        done={done}
        onOpen={() => openOnGateway(gatewayId, item.id, item.title)}
        onDone={() => {
          if (done) watchedMarks.undoDone(gatewayId, item.id);
          else if (watchedMarks.markDone(gatewayId, item)) haptic.light();
        }}
        onPin={() => {
          haptic.light();
          watchedMarks.togglePin(gatewayId, item.id);
        }}
        onCopyId={can.copyId ? () => copyId(item) : undefined}
      />
    );
  };

  const rowFor = (item: SessionSummary, done: boolean, pinned = false, gatewayId?: string, host?: HostMark) =>
    gatewayId !== undefined && host && gatewayId !== openId ? (
      watchedRowFor(item, done, pinned, gatewayId, host)
    ) : (
    <SessionRow
      item={item}
      // A chat with an agent other than the gateway's own keeps its title: Hermes finds that agent's chat by it (D150).
      menu={rowMenu(rowActions(gatewayId ?? openId, openId), { pinned, muted: chats.marks.mutedUntil(item.id) !== null, besideRoom: canOpenBeside(split, item.id, besidePossible) }).filter(
        (id) => id !== 'rename' || chats.canCopyOrRename(item.id),
      )}
      pinned={pinned}
      host={host?.text}
      title={titleOf(item.id)}
      status={chats.statusOf(item.id)}
      unread={chats.seen.isUnread(item)}
      draft={chats.hasDraft(item.id)}
      preview={rowPreview(item, chats.get(item.id).items)}
      selected={twoPane && view.panes.some((p) => p.id === item.id)}
      mutedUntil={chats.marks.mutedUntil(item.id)}
      done={done}
      onOpen={() => openChat(item.id, titleOf(item.id))}
      onOpenBeside={canOpenBeside(split, item.id, besidePossible) ? () => openChatBeside(item.id, titleOf(item.id)) : undefined}
      onRename={() => rename(item)}
      onDelete={() => confirmDelete(item)}
      onDone={() => (done ? chats.marks.undo(item.id) : markDone(item))}
      onPin={() => togglePin(item)}
      onCopyId={() => copyId(item)}
      onMute={(choice) => mute(item, choice)}
      onUnmute={() => unmute(item)}
    />
    );

  // A scheduled job's run under Inbox (D145): titled with the job's name. It is a chat on the gateway in use, so it
  // opens, opens beside, copies its ID and deletes like one. Pin, Done and mute are left out (a run shows only under
  // Inbox, where they would change nothing), and so is Rename (the job names the run).
  const jobRowFor = (item: SessionSummary) => (
    <SessionRow
      item={item}
      menu={rowMenu(rowActions(openId, openId), { pinned: false, muted: false, besideRoom: canOpenBeside(split, item.id, besidePossible) }).filter((id) => id !== 'rename' && id !== 'pin' && id !== 'done' && id !== 'mute')}
      pinned={false}
      title={jobRowTitle(item)}
      status={chats.statusOf(item.id)}
      unread={chats.seen.isUnread(item)}
      draft={false}
      preview={rowPreview(item, chats.get(item.id).items)}
      selected={twoPane && view.panes.some((p) => p.id === item.id)}
      mutedUntil={null}
      done={false}
      onOpen={() => openChat(item.id, item.title ?? jobRowTitle(item))}
      onOpenBeside={canOpenBeside(split, item.id, besidePossible) ? () => openChatBeside(item.id, item.title ?? jobRowTitle(item)) : undefined}
      onDelete={() => confirmDelete(item)}
      onDone={() => undefined}
      onPin={() => undefined}
      onCopyId={() => copyId(item)}
    />
  );

  const doneFooter =
    doneRows.length > 0 && !inboxShown ? (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showDone }}
          accessibilityLabel={`Done, ${doneRows.length} ${doneRows.length === 1 ? 'chat' : 'chats'}`}
          onPress={() => setShowDone((v) => !v)}
          style={styles.doneToggle}
        >
          <Text style={styles.sectionLabel}>
            Done ({doneRows.length}) {showDone ? '▾' : '▸'}
          </Text>
        </Pressable>
        {showDone
          ? doneRows.map((r, i) => (
              <View key={r.id}>
                {i > 0 ? <View style={styles.separator} /> : null}
                {rowFor(r.item, true, false, r.gatewayId, r.host)}
              </View>
            ))
          : null}
      </View>
    ) : undefined;
  const rows: ListRow[] = inboxShown
    ? withDayHeaders(inbox?.runs ?? [], new Date()).map((g): ListRow => (g.kind === 'header' ? g : { ...g, job: true }))
    : searching
    ? // Search looks on the gateway in use only; its rows carry that gateway's mark once two or more are saved.
      rest.map((item) => ({ kind: 'item', id: item.id, item, gatewayId: across ? (openId ?? undefined) : undefined, host: across?.openMark }))
    : across
      ? [
          ...(across.pinned.length > 0 ? [{ kind: 'header' as const, id: 'header-pinned', title: 'Pinned' }] : []),
          ...across.pinned.map((r) => asRow(r, true)),
          ...withDayHeaders(
            across.rest.map((r) => ({ id: r.key, lastActive: r.session.lastActive, row: r })),
            new Date(),
          ).map((g): ListRow => (g.kind === 'header' ? g : asRow(g.item.row))),
        ]
      : [
          ...(pinnedChats.length > 0 ? [{ kind: 'header' as const, id: 'header-pinned', title: 'Pinned' }] : []),
          ...pinnedChats.map((item) => ({ kind: 'item' as const, id: item.id, item, pinned: true })),
          ...withDayHeaders(rest, new Date()),
        ];
  const listedCount = across ? across.counts.all : (listedForAll?.length ?? 0);
  const openRetry = searching ? null : openListingRetry({ failed: sessions === null && error !== null, rows: rows.length, openShown, openMark: across?.openMark ?? null });

  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.largeTitle} maxFontSizeMultiplier={1.5}>
          Chats
        </Text>
        <GatewaySwitcher reconnecting={chats.anyReconnecting()} across={across} onHost={chooseHost}>
          {/* Its dot is the gateway in use's connection: under another gateway's filter it names that one too. */}
          <StatusPill demo={gateway.kind === 'demo'} name={across ? hostPill(across.host, across.marks, across.openMark).text : gatewayName} reconnecting={chats.anyReconnecting()} />
        </GatewaySwitcher>
      </View>
      {canSearch ? (
        <TextInput
          ref={searchRef}
          value={query}
          onChangeText={setQuery}
          placeholder={searchPlaceholder(across?.openMark ?? null)}
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
          accessibilityLabel={searchPlaceholder(across?.openMark ?? null)}
          style={styles.search}
        />
      ) : null}
      {!searching && sessions !== null && (listedCount > 0 || shownFilter !== 'all' || inboxShown || (inboxOffered && (inbox?.runs.length ?? 0) > 0)) ? (
        <View accessibilityRole="tablist" style={styles.filters}>
          {CHAT_FILTERS.map((f) => {
            const on = !inboxShown && shownFilter === f.id;
            const count = f.id === 'all' ? null : counts[f.id];
            return (
              <Pressable
                key={f.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={count === null ? f.label : `${f.label}, ${count}`}
                onPress={() => {
                  haptic.tap();
                  setFilter(f.id);
                }}
                style={styles.filterTarget}
              >
                <Text style={[styles.filterChip, on && styles.filterChipOn]} maxFontSizeMultiplier={1.6}>
                  {f.label}
                  {count ? ` ${count}` : ''}
                </Text>
              </Pressable>
            );
          })}
          {/* Project is the gateway in use's only (D118): offered while the gateway filter is that gateway. */}
          {projects && (!across || across.projectOffered) ? (
            <ProjectMenu
              choices={projects}
              chosen={!inboxShown && typeof shownFilter === 'object' ? shownFilter.project : undefined}
              onChoose={(project) => {
                haptic.tap();
                setFilter({ project });
              }}
            />
          ) : null}
          {inboxOffered ? (
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: inboxShown }}
              accessibilityLabel={inboxChipNow.label}
              onPress={() => {
                haptic.tap();
                setInboxChosen(true);
              }}
              style={styles.filterTarget}
            >
              <Text style={[styles.filterChip, inboxShown && styles.filterChipOn]} maxFontSizeMultiplier={1.6}>
                {inboxChipNow.text}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <UpdateNoticeLine notices={updates} onPress={() => router.push('/settings')} />
      {inboxShown && inbox?.failed && inbox.runs.length > 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.copied}>
          {INBOX_STALE}
        </Text>
      ) : null}
      {copied ? (
        <Text accessibilityLiveRegion="polite" style={styles.copied}>
          Copied chat ID
        </Text>
      ) : null}
      {quickNote ? (
        <Text accessibilityLiveRegion="polite" style={styles.copied}>
          {quickNote}
        </Text>
      ) : null}
      {voiceOffer ? (
        <View style={styles.voiceOffer}>
          <Button
            label="New chat by voice"
            compact
            busy={creatingChat}
            accessibilityLabel={`${newChatLabel(across?.openMark ?? null)}, then start dictating`}
            onPress={() => {
              if (creating.current) return;
              setVoiceOffer(false);
              void newChat(false, true);
            }}
          />
          <Button label="Not now" variant="secondary" compact onPress={() => setVoiceOffer(false)} />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}
      {/* The gateway in use's listing failed while other gateways' rows fill the list, so the empty state that
          offers Try again never shows: offer it here. */}
      {openRetry ? (
        <View style={styles.retryLine}>
          <Text style={styles.retryText}>{openRetry}</Text>
          <Button label="Try again" variant="secondary" compact onPress={() => void load()} />
        </View>
      ) : null}
      {!searching && ((openShown && pending.length > 0) || watchedNeeds.rows.length > 0 || watchedNeeds.lines.length > 0) ? (
        <View style={styles.section}>
          <View accessible accessibilityRole="header" style={styles.sectionHead}>
            <Text style={[styles.sectionLabel, { color: t.amberText }]}>Needs you</Text>
            {/* The heading names the gateway in use, whose rows come first; watched rows carry their own mark. */}
            {needsHost && openShown && pending.length > 0 ? (
              <Text numberOfLines={1} style={styles.sectionHost}>
                {needsHost.text}
              </Text>
            ) : null}
          </View>
          {(openShown ? pending : []).map((p) => (
            <NeedsYouRow key={p.key} need={p} title={titleOf(p.sessionId)} onOpen={openChat} />
          ))}
          {watchedNeeds.rows.map((row) => (
            <WatchedNeedRow key={row.key} row={row} onOpen={openWatched} />
          ))}
          {watchedNeeds.lines.map((line) => (
            <WatchLineRow key={line.gatewayId} line={line} />
          ))}
        </View>
      ) : null}
    </View>
  );

  const listPane = (
    <View style={twoPane ? styles.sidebar : styles.screen}>
      {sessions === null && !error ? (
        <ActivityIndicator style={{ marginTop: 32 }} color={t.accent} />
      ) : (
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(r) => r.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: 24 + insets.bottom }}
          onScrollBeginDrag={closeSwipeRows}
          refreshControl={
            <RefreshControl
              tintColor={t.muted}
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await Promise.all([load(), chats.resync()]);
                setRefreshing(false);
              }}
            />
          }
          ListEmptyComponent={
            inboxShown ? (
              <Text style={styles.empty}>{inboxEmptyText(inbox)}</Text>
            ) : !searching && (shownFilter === 'unread' || shownFilter === 'working') && sessions !== null ? (
              <Text style={styles.empty}>{shownFilter === 'unread' ? 'No unread chats.' : 'No chats are working.'}</Text>
            ) : doneRows.length > 0 ? (
              <Text style={styles.empty}>All caught up.</Text>
            ) : !searching && across && across.host !== 'all' && across.host.gatewayId !== openId ? (
              // Another gateway's chats arrive with its next check, about once a minute (D122); signed out or out of
              // reach, the text says what brings them back rather than "yet" beside its quiet line.
              <Text style={styles.empty}>
                {otherGatewayEmpty(hostFilterLabel(across.host, across.marks), watched.get(across.host.gatewayId), watchedMarks.get(across.host.gatewayId) !== undefined, watchedNeeds.rows.length)}
              </Text>
            ) : !searching && typeof shownFilter === 'object' && sessions !== null ? (
              // Its chats are all under Needs you, or the listing moved on since it was chosen.
              <Text style={styles.empty}>Nothing else in this project.</Text>
            ) : searching ? (
              <Text style={styles.empty}>No chats match.</Text>
            ) : sessions === null ? (
              // The list never arrived: "No chats yet" would be untrue. The reason is in the message above.
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Couldn’t load your chats</Text>
                <Text style={styles.emptyBody}>Check the connection to your gateway, then try again.</Text>
                <Button label="Try again" variant="secondary" compact onPress={() => void load()} style={{ marginTop: 8 }} />
              </View>
            ) : pending.length === 0 && watchedNeeds.rows.length === 0 ? (
              <View style={styles.emptyBox}>
                <GateGlyph size={56} />
                <Text style={styles.emptyTitle}>No chats yet</Text>
                <Text style={styles.emptyBody}>Start one and your agent gets to work on your gateway.</Text>
              </View>
            ) : undefined
          }
          ItemSeparatorComponent={({ leadingItem }: { leadingItem: ListRow }) =>
            leadingItem.kind === 'item' ? <View style={styles.separator} /> : null
          }
          renderItem={({ item: row }) =>
            row.kind === 'header' ? (
              <Text accessibilityRole="header" style={[styles.sectionLabel, styles.dayHeader]}>
                {row.title}
              </Text>
            ) : row.job ? (
              jobRowFor(row.item)
            ) : (
              rowFor(row.item, false, row.pinned, row.gatewayId, row.host)
            )
          }
          ListFooterComponent={doneFooter}
        />
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      {renamePrompt}
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerActions}>
            <Pressable
              ref={composeRef}
              accessibilityRole="button"
              accessibilityLabel={newChatLabel(across?.openMark ?? null)}
              accessibilityState={{ busy: creatingChat, disabled: creatingChat }}
              disabled={creatingChat}
              onPress={() => void newChat()}
              style={({ pressed }) => [styles.composeButton, pressed && styles.composePressed]}
            >
              {creatingChat ? <ActivityIndicator size="small" color={t.link} /> : <ComposeIcon color={t.link} size={23} />}
            </Pressable>
            <MenuView
              actions={[
                // New chat starts on the gateway in use, named once two or more are saved (D123).
                { id: 'new', title: newChatLabel(across?.openMark ?? null), image: 'square.and.pencil' },
                {
                  id: 'appearance',
                  title: 'Appearance',
                  image: 'circle.lefthalf.filled',
                  subactions: APPEARANCE_CHOICES.map((c) => ({
                    id: `appearance.${c.id}`,
                    title: c.label,
                    state: c.id === appearance ? ('on' as const) : ('off' as const),
                  })),
                },
                // 1.4 Agents (D150): each profile with its own chat. The API server says it has none to list.
                { id: 'agents', title: 'Agents', image: 'person.2' },
                // D82: the Gateway section lives in Settings; this stays as the one-tap way to the gateway's health.
                ...(gateway.server ? [{ id: 'server', title: 'Gateway status', image: 'server.rack' }] : []),
                // 1.4 (D76, D82): the Kanban board, without a tab of its own; only where the gateway has one (D141).
                ...(tasksOffered ? [{ id: 'tasks', title: 'Tasks', image: 'checklist' }] : []),
                { id: 'settings', title: 'Settings', image: 'gearshape' },
              ]}
              onPressAction={({ nativeEvent }) => {
                const id = nativeEvent.event;
                if (id === 'new') void newChat();
                else if (id === 'agents') router.push('/agents');
                else if (id === 'server') router.push('/server');
                else if (id === 'tasks') router.push('/server/tasks');
                else if (id === 'settings') router.push('/settings');
                else if (id.startsWith('appearance.')) setAppearance(parseAppearance(id.slice('appearance.'.length)));
              }}
            >
              <View accessible accessibilityRole="button" accessibilityLabel="Menu" style={styles.headerButton}>
                <Text style={styles.headerDots} maxFontSizeMultiplier={1.4}>
                  •••
                </Text>
              </View>
            </MenuView>
            </View>
          ),
        }}
      />
      {twoPane ? (
        <View style={styles.split}>
          <Animated.View
            style={[styles.sidebarClip, { width: sidebarWidth }]}
            pointerEvents={showList ? 'auto' : 'none'}
            accessibilityElementsHidden={!showList}
            importantForAccessibility={showList ? 'auto' : 'no-hide-descendants'}
          >
            {listPane}
          </Animated.View>
          <View style={styles.detail}>
            {view.panes.length > 0 ? (
              view.panes.map((p, i) => (
                // Keyed on the side, so the first pane stays put while a second one opens or closes beside it.
                <PaneEnter key={p.side} animate={i > 0} style={[styles.pane, i > 0 && styles.paneDivider]}>
                  <ChatPane
                    id={p.id}
                    title={paneTitle(p.id)}
                    showTitleBar
                    onOpenChat={openChat}
                    decideLater={decideLaterFor(p.id)}
                    onSheetShown={reportSheet[p.side]}
                    listToggle={i === 0 && offerListToggle ? { hidden: !showList, onToggle: toggleList } : undefined}
                    split={
                      besidePossible || split.secondary !== null
                        ? {
                            side: p.side,
                            shown: view.split,
                            focused: p.focused,
                            onFocus: () => setSplit((st) => focusPane(st, p.side)),
                            sheetTurn: !view.split || sheetTurn === p.side,
                            sheetElsewhere: sheetHeldElsewhere(p.side, sheetPane, sheetTurn),
                            // Given only while two chats are on screen, so the pane reports again each time they are.
                            onApprovalWaiting: view.split ? reportWaiting[p.side] : undefined,
                            registerComposer: registerComposer[p.side],
                            sheetCenterX: paneCenterX(width, showList, p.side, view.split),
                            onClose: p.side === 'secondary' ? () => changePanes(closeSecondary) : undefined,
                            onSwap: p.side === 'secondary' ? () => changePanes(swapPanes) : undefined,
                            beside: besidePossible && split.secondary === null ? { choices: besideChoices, onPick: (id) => openChatBeside(id, titleOf(id)), onNew: () => void newChat(true) } : undefined,
                          }
                        : undefined
                    }
                  />
                </PaneEnter>
              ))
            ) : (
              <View style={styles.detailEmpty}>
                <GateGlyph size={64} />
                <Text style={styles.emptyTitle}>Pick a chat</Text>
                <Text style={styles.emptyBody}>Or start a new one. Anything waiting on you shows under Needs you.</Text>
              </View>
            )}
          </View>
        </View>
      ) : (
        listPane
      )}
    </View>
  );
}

/**
 * A pane arriving beside the open chat slides in a little and fades up, on the settle spring; with Reduce
 * Motion on it is simply there. The first pane never animates: it was already on screen.
 */
function PaneEnter({ animate, style, children }: { animate: boolean; style: StyleProp<ViewStyle>; children: ReactNode }) {
  const reduceMotion = useReduceMotion();
  const enter = useRef(new Animated.Value(animate && !reduceMotion ? 0 : 1)).current;
  useEffect(() => {
    if (!animate || reduceMotion) return;
    const anim = Animated.spring(enter, { toValue: 1, ...settleSpring, useNativeDriver: true });
    anim.start();
    return () => anim.stop();
    // Only the first mount enters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const translateX = enter.interpolate({ inputRange: [0, 1], outputRange: [32, 0] });
  return <Animated.View style={[style, { opacity: enter, transform: [{ translateX }] }]}>{children}</Animated.View>;
}

interface Need {
  key: string;
  sessionId: string;
  detail: string;
  /** A command, drawn in the mono face. */
  code: boolean;
  action: 'Review' | 'Answer' | 'Open';
}

function SessionRow({
  item,
  menu,
  pinned,
  host,
  switches,
  title,
  preview,
  status,
  unread,
  draft,
  selected,
  mutedUntil,
  done,
  onOpen,
  onOpenBeside,
  onRename,
  onDelete,
  onDone,
  onPin,
  onCopyId,
  onMute,
  onUnmute,
}: {
  item: SessionSummary;
  /**
   * What the row offers, in order (`rowMenu`, from `rowActions`): the long-press menu, the swipe and VoiceOver's
   * actions are drawn from this alone, so another gateway's row never offers what acts on that gateway (D123).
   */
  menu: readonly RowMenuId[];
  /** Pinned (1.2.x): Done is not offered, Unpin is. */
  pinned: boolean;
  /** The row's gateway, by its mark, once two or more gateways are saved (D123). */
  host?: string;
  /** Opening it switches to its gateway first (D123). */
  switches?: boolean;
  title: string | null;
  preview: string | null;
  status: ChatStatus | null;
  /** Moved since it was last on screen here (1.3, D109). */
  unread: boolean;
  draft: boolean;
  selected: boolean;
  mutedUntil: Date | null;
  done: boolean;
  onOpen(): void;
  /** Two chats side by side (D114): offered only on a window with room for two, for a chat not already on screen. */
  onOpenBeside?(): void;
  onRename?(): void;
  /** Offered only where the row's gateway is the one in use (D123), as are mute and rename. */
  onDelete?(): void;
  onDone(): void;
  onPin(): void;
  onCopyId?(): void;
  onMute?(choice: MuteChoice): void;
  onUnmute?(): void;
}) {
  const styles = useStyles();
  const t = useTheme();
  const [hovered, hover] = useHover();
  const guard = useMenuGuard();
  const when = shortWhen(item.lastActive, new Date());
  // The gateway's mark leads the quiet line under the preview, so VoiceOver reads it with the row (D123).
  const facts = host ? [host, ...rowFacts(item)] : rowFacts(item);
  const muted = mutedUntil ? mutedLabel(mutedUntil) : null;
  const doneLabel = done ? 'Not done' : 'Mark done';
  const has = (id: RowMenuId) => menu.includes(id);
  const pick = (id: string) => {
    if (id !== 'open' && !id.startsWith('mute.') && !has(id as RowMenuId)) return;
    if (id.startsWith('mute.') && !has('mute')) return;
    if (id === 'delete') onDelete?.();
    else if (id === 'rename') onRename?.();
    else if (id === 'done') onDone();
    else if (id === 'pin') onPin();
    else if (id === 'copyId') onCopyId?.();
    else if (id === 'unmute') onUnmute?.();
    else if (id === 'beside') onOpenBeside?.();
    else if (id.startsWith('mute.')) onMute?.(id.slice('mute.'.length) as MuteChoice);
    else onOpen();
  };
  return (
    // Swipe left for the quick path. Long press on touch, or a secondary click with a trackpad or mouse, opens a native menu.
    <SwipeRow
      actions={[
        ...(pinned ? [{ label: 'Unpin', onPress: onPin }] : has('done') ? [{ label: done ? 'Not done' : 'Done', onPress: onDone }] : []),
        ...(has('delete') && onDelete ? [{ label: 'Delete', destructive: true, onPress: onDelete }] : []),
      ]}
    >
    <MenuView
      {...guard.menu}
      shouldOpenOnLongPress
      actions={menu.map((id) => {
        if (id === 'beside') return { id, title: 'Open beside', image: 'rectangle.split.2x1' };
        if (id === 'pin') return pinned ? { id, title: 'Unpin', image: 'pin.slash' } : { id, title: 'Pin', image: 'pin' };
        if (id === 'done') return { id, title: doneLabel, image: 'checkmark.circle' };
        if (id === 'unmute') return { id, title: 'Unmute alerts', image: 'bell' };
        if (id === 'mute')
          return { id, title: 'Mute alerts', image: 'bell.slash', subtitle: 'Still shows under Needs you', subactions: MUTE_CHOICES.map((c) => ({ id: `mute.${c.id}`, title: c.label })) };
        if (id === 'rename') return { id, title: 'Rename' };
        if (id === 'copyId') return { id, title: 'Copy chat ID', image: 'doc.on.doc' };
        if (id === 'delete') return { id, title: 'Delete', attributes: { destructive: true } };
        return { id, title: 'Open' };
      })}
      onPressAction={({ nativeEvent }) => pick(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[sessionRowLabel({ title, status, draft, when, preview, unread, facts }), pinned ? 'pinned' : null, muted].filter(Boolean).join(', ')}
        accessibilityState={{ selected }}
        accessibilityActions={menu.flatMap((id) => {
          if (id === 'open') return [];
          if (id === 'beside') return [{ name: id, label: 'Open beside' }];
          if (id === 'pin') return [{ name: id, label: pinned ? 'Unpin chat' : 'Pin chat' }];
          if (id === 'done') return [{ name: id, label: done ? 'Not done' : 'Mark chat done' }];
          if (id === 'unmute') return [{ name: id, label: 'Unmute alerts' }];
          if (id === 'mute') return MUTE_CHOICES.map((c) => ({ name: `mute.${c.id}`, label: `Mute alerts ${c.label.toLowerCase()}` }));
          if (id === 'rename') return [{ name: id, label: 'Rename chat' }];
          if (id === 'copyId') return [{ name: id, label: 'Copy chat ID' }];
          return [{ name: id, label: 'Delete chat' }];
        })}
        onAccessibilityAction={(e) => pick(e.nativeEvent.actionName)}
        accessibilityHint={switches ? 'Switches to that gateway' : undefined}
        onPress={() => (swipeJustHappened() ? undefined : guard.press(onOpen))}
        {...hover}
        style={({ pressed }) => [
          styles.row,
          (hovered || pressed) && { backgroundColor: t.surface },
          selected && { backgroundColor: t.raised },
        ]}
      >
        <View style={styles.rowTop}>
          {unread ? <View style={styles.unreadDot} /> : null}
          <Text numberOfLines={1} style={[styles.rowTitle, unread && styles.rowTitleUnread]}>
            {title || 'Untitled chat'}
          </Text>
          {status === 'needs' ? (
            <Text style={[styles.statusChip, styles.statusNeeds]}>Needs you</Text>
          ) : status === 'working' ? (
            <Text style={[styles.statusChip, styles.statusWorking]}>Working</Text>
          ) : null}
          {draft ? <Text style={styles.draft}>Draft</Text> : null}
          <Text style={styles.meta}>{when}</Text>
        </View>
        {muted ? (
          <Text numberOfLines={1} style={styles.muted}>
            {muted}
          </Text>
        ) : null}
        {preview ? (
          <Text numberOfLines={2} style={styles.preview}>
            {preview}
          </Text>
        ) : null}
        {facts.length > 0 ? (
          <Text numberOfLines={1} style={styles.facts}>
            {facts.join(' · ')}
          </Text>
        ) : null}
      </Pressable>
    </MenuView>
    </SwipeRow>
  );
}

/**
 * Project (D118): a chip beside All, Unread and Working that opens a menu of the
 * folders the listed chats work in, by last part, the whole path underneath.
 * Choosing one is a filter like the others, one at a time. The paths come from
 * the listing on screen and are never saved.
 */
function ProjectMenu({
  choices,
  chosen,
  onChoose,
}: {
  choices: readonly ProjectChoice[];
  /** The project on screen: a folder key, null for Folder not known, undefined when another filter is. */
  chosen: string | null | undefined;
  onChoose(project: string | null): void;
}) {
  const styles = useStyles();
  const on = chosen !== undefined;
  const current = on ? choices.find((c) => c.key === chosen) : undefined;
  // Every string here is built in core (projectChoices, projectMenuItem): the menu draws a subtitle on iOS only.
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  return (
    <MenuView
      title="Show one project"
      actions={choices.map((c, i) => ({
        id: `project.${i}`,
        ...projectMenuItem(c, platform),
        state: on && c.key === chosen ? ('on' as const) : ('off' as const),
      }))}
      onPressAction={({ nativeEvent }) => {
        const i = Number(nativeEvent.event.slice('project.'.length));
        const c = choices[i];
        if (c) onChoose(c.key);
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityLabel={current ? `Project: ${current.fullPath ?? current.title}` : 'Project'}
        accessibilityHint="Shows the chats in one folder"
        style={styles.filterTarget}
      >
        <Text numberOfLines={1} style={[styles.filterChip, on && styles.filterChipOn]} maxFontSizeMultiplier={1.6}>
          {current ? current.chip : 'Project'} ▾
        </Text>
      </View>
    </MenuView>
  );
}

/**
 * The gateway name in the Chats header opens a menu of the saved gateways
 * (D102). Choosing one closes this gateway's connection and opens that one.
 *
 * With two or more gateways saved and one in use (D123) it is the gateway
 * filter: All gateways or one gateway, the one in use marked In use; switching
 * moves under Switch gateway, beside Manage gateways.
 */
function GatewaySwitcher({
  children,
  reconnecting,
  across,
  onHost,
}: {
  children: ReactNode;
  reconnecting: boolean;
  across: AcrossView | null;
  onHost(next: HostFilter): void;
}) {
  const styles = useStyles();
  const { book, state, switchTo } = useGatewayContext();
  if (book.gateways.length === 0) return <>{children}</>;
  const activeId = state.status === 'ready' && state.profile.mode === 'hermes' ? state.profile.gateway.id : null;
  const current = book.gateways.find((g) => g.id === activeId);
  const switchOn = (target: string) => {
    if (target === activeId) return;
    haptic.tap();
    switchTo(target).catch(() => Alert.alert('Not switched', 'Couldn’t open that gateway. Unlock this device and try again.'));
  };
  if (across) {
    const pill = hostPill(across.host, across.marks, across.openMark);
    const markOf = (id: string) => across.marks.get(id)?.text ?? '';
    const chosen = (id: string) => across.host !== 'all' && across.host.gatewayId === id;
    return (
      <MenuView
        title="Show chats from"
        actions={[
          { id: 'filter.all', title: ALL_GATEWAYS_LABEL, state: across.host === 'all' ? ('on' as const) : ('off' as const) },
          ...book.gateways.map((g) => ({
            id: `filter.${g.id}`,
            title: markOf(g.id),
            subtitle: g.id === activeId ? 'In use' : undefined,
            state: chosen(g.id) ? ('on' as const) : ('off' as const),
          })),
          {
            id: 'switch',
            title: 'Switch gateway',
            image: 'arrow.left.arrow.right',
            subactions: book.gateways.filter((g) => g.id !== activeId).map((g) => ({ id: `gateway.${g.id}`, title: markOf(g.id) })),
          },
          { id: 'manage', title: 'Manage gateways', image: 'slider.horizontal.3' },
        ]}
        onPressAction={({ nativeEvent }) => {
          const id = nativeEvent.event;
          if (id === 'manage') return router.push('/settings');
          if (id === 'filter.all') return onHost('all');
          if (id.startsWith('filter.')) return onHost({ gatewayId: id.slice('filter.'.length) });
          if (id.startsWith('gateway.')) switchOn(id.slice('gateway.'.length));
        }}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${pill.label}${reconnecting ? ', reconnecting' : ''}`}
          accessibilityLiveRegion={reconnecting ? 'polite' : 'none'}
          accessibilityHint="Opens a menu to show one gateway’s chats or switch gateways"
          style={styles.pillTarget}
        >
          {children}
        </View>
      </MenuView>
    );
  }
  return (
    <MenuView
      title="Gateway"
      actions={[
        ...book.gateways.map((g) => ({
          id: `gateway.${g.id}`,
          title: g.name,
          subtitle: hostOf(g.baseUrl),
          state: g.id === activeId ? ('on' as const) : ('off' as const),
        })),
        { id: 'manage', title: 'Manage gateways', image: 'slider.horizontal.3' },
      ]}
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        if (id === 'manage') return router.push('/settings');
        const target = id.startsWith('gateway.') ? id.slice('gateway.'.length) : null;
        if (!target || target === activeId) return;
        haptic.tap();
        switchTo(target).catch(() => Alert.alert('Not switched', 'Couldn’t open that gateway. Unlock this device and try again.'));
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        // The wrapper is one element to VoiceOver, so the pill's "Reconnecting…" has to be in its label.
        accessibilityLabel={`${current ? `Gateway: ${current.name}` : 'Gateway'}${reconnecting ? ', reconnecting' : ''}`}
        accessibilityLiveRegion={reconnecting ? 'polite' : 'none'}
        accessibilityHint="Opens a menu to switch gateways"
        style={styles.pillTarget}
      >
        {children}
      </View>
    </MenuView>
  );
}

function StatusPill({ demo, name, reconnecting }: { demo: boolean; name: string | null; reconnecting: boolean }) {
  const styles = useStyles();
  const t = useTheme();
  if (reconnecting) {
    return (
      <View style={styles.pill} accessibilityLiveRegion="polite">
        <View style={[styles.pillDot, { backgroundColor: t.amberOutline }]} />
        <Text style={styles.pillText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          Reconnecting…
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.pill}>
      <View style={[styles.pillDot, { backgroundColor: demo ? t.accent : t.success }]} />
      <Text style={styles.pillText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
        {demo ? 'Demo' : (name ?? 'Connected')}
      </Text>
    </View>
  );
}

function NeedsYouRow({ need, title, onOpen }: { need: Need; title: string | null; onOpen(id: string, title: string | null): void }) {
  const styles = useStyles();
  return (
    <View style={styles.needs}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={styles.needsTitle}>
          {title || 'Chat'}
        </Text>
        <Text numberOfLines={need.code ? 1 : 2} style={[styles.needsCommand, need.code && mono]}>
          {need.detail}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${need.action} ${title || 'this chat'}`}
        onPress={() => onOpen(need.sessionId, title)}
        style={({ pressed }) => [styles.review, pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={styles.reviewText}>{need.action}</Text>
      </Pressable>
    </View>
  );
}

/**
 * A chat waiting on a watched gateway (D122): its title, the gateway it is on, and Open, which switches to that
 * gateway and opens the chat. What it waits for is not shown here: the watch never reads an approval.
 */
function WatchedNeedRow({ row, onOpen }: { row: WaitingRow<WatchedWaiting>; onOpen(row: WaitingRow<WatchedWaiting>): void }) {
  const styles = useStyles();
  const title = row.item.title || 'Chat';
  return (
    <View style={styles.needs}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={styles.needsTitle}>
          {title}
        </Text>
        <Text numberOfLines={1} style={styles.needsCommand}>
          {`Is waiting for you · ${row.host.text}`}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${title} on ${row.host.text}`}
        accessibilityHint="Switches to that gateway"
        onPress={() => onOpen(row)}
        style={({ pressed }) => [styles.review, pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={styles.reviewText}>Open</Text>
      </Pressable>
    </View>
  );
}

/** A watched gateway that is signed out or out of reach (D122): one quiet line, to Settings, where it can be fixed. */
function WatchLineRow({ line }: { line: WatchLine }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens Settings"
      onPress={() => router.push('/settings')}
      style={({ pressed }) => [styles.watchLine, pressed && { opacity: 0.6 }]}
    >
      <Text numberOfLines={1} style={styles.watchLineText}>
        {line.text}
      </Text>
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  header: { paddingHorizontal: 20, paddingBottom: 4, gap: 14 },
  titleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  largeTitle: { ...largeTitle, color: t.text },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: Platform.OS === 'web' ? 20 : 0 },
  headerButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-end' },
  composeButton: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 22 },
  composePressed: { opacity: 0.6, transform: [{ scale: 0.94 }] },
  headerDots: { fontFamily: font.bold, fontSize: 18, letterSpacing: 1, color: t.link },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: t.raised,
  },
  pillTarget: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  pillDot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontFamily: font.semibold, fontSize: 13, color: t.muted, maxWidth: 200, flexShrink: 1 },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  sectionHost: { flexShrink: 1, fontFamily: font.medium, fontSize: 13, color: t.muted },
  sectionLabel: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
  needs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    paddingLeft: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: t.amberBorder,
    backgroundColor: t.amberBg,
  },
  needsTitle: { fontFamily: font.bold, fontSize: 16, color: t.text },
  retryLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  retryText: { flex: 1, fontFamily: font.regular, fontSize: 14, color: t.muted },
  watchLine: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  watchLineText: { fontFamily: font.medium, fontSize: 13, color: t.muted },
  needsCommand: { fontSize: 13, color: t.needsCommand },
  review: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: t.reviewBg, justifyContent: 'center' },
  reviewText: { fontFamily: font.bold, fontSize: 15, color: t.reviewText },
  row: { paddingHorizontal: 20, paddingVertical: 14, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowTitle: { flex: 1, fontFamily: font.semibold, fontSize: 16, color: t.text },
  rowTitleUnread: { fontFamily: font.bold },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent, marginLeft: -14, marginRight: -4 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  filterTarget: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  filterChip: {
    fontFamily: font.semibold,
    fontSize: 14,
    color: t.muted,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: t.surface,
  },
  filterChipOn: { color: t.bg, backgroundColor: t.text },
  statusChip: { fontFamily: font.bold, fontSize: 12, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  statusNeeds: { color: t.amberText, backgroundColor: t.amberBg },
  statusWorking: { color: t.accent, borderWidth: 1, borderColor: t.accent, paddingVertical: 1 },
  meta: { fontSize: 13, color: t.muted },
  draft: { fontFamily: font.bold, fontSize: 12, color: t.accent },
  muted: { fontSize: 13, color: t.muted },
  doneToggle: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, paddingTop: 18 },
  dayHeader: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 4 },
  preview: { fontSize: 14, lineHeight: 20, color: t.muted },
  facts: { fontSize: 13, color: t.muted },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: t.divider, marginLeft: 20 },
  empty: { textAlign: 'center', marginTop: 48, fontSize: 15, color: t.muted },
  emptyBox: { alignItems: 'center', gap: 8, marginTop: 56, paddingHorizontal: 32 },
  emptyTitle: { fontFamily: font.heavy, fontSize: 20, color: t.text, textAlign: 'center', marginTop: 4 },
  emptyBody: { fontSize: 15, lineHeight: 22, color: t.muted, textAlign: 'center', maxWidth: 360 },
  split: { flex: 1, flexDirection: 'row' },
  sidebar: { width: SIDEBAR_WIDTH, backgroundColor: t.bg, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: t.divider },
  sidebarClip: { overflow: 'hidden' },
  detail: { flex: 1, flexDirection: 'row' },
  pane: { flex: 1, minWidth: 0 },
  paneDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: t.divider },
  detailEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32 },
  error: { fontSize: 14, lineHeight: 20, color: t.error },
    search: {
      borderWidth: 1,
      borderColor: t.controlBorder,
      borderRadius: radius.input,
      backgroundColor: t.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontSize: 16,
      color: t.text,
    },
  copied: { fontFamily: font.semibold, fontSize: 13, color: t.muted },
  voiceOffer: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  }),
);
