import { MenuView } from '@react-native-menu/menu';
import { router, useFocusEffect } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ListViewToken,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { folderForApproval, readApprovalFolder, type ApprovalFolder, type FolderReading } from '../core/chatFiles';
import { MAX_QUEUED } from '../core/chatStore';
import { suggestions } from '../core/slashCommands';
import { statusSlot } from '../core/contextUsage';
import { isNearBottom, readableInset, stillFollowing } from '../core/layout';
import { composerTakesFocus, cursorBackAfterSheet, cursorOwedOnClose, splitPaneLabel, type PaneSide } from '../core/splitChats';
import { admit, MAX_ATTACHMENTS, sizeLabel } from '../core/attachmentRules';
import { detectLongPaste, pastedFile, putBack, removePasted, type PastedSpan } from '../core/longPaste';
import { withQuote } from '../core/quote';
import { chatActions, JOB_CHAT_NOTE, jobName, jobResultText, replySeed } from '../core/jobInbox';
import { finalReplyIds, toRows } from '../core/rows';
import { stopSpeaking } from '../platform/speech';
import { modelNotice } from '../core/modelPicker';
import { cachedModels } from './modelCache';
import { useLimitNear } from './planLimits';
import { TaskList } from './TaskList';
import { visibleTodos } from '../core/todos';
import { ChatTasks } from './ChatTasks';
import { confirmAllow } from '../platform/allowLock';
import { pickFile, pickPhoto, type Picked } from '../platform/attachments';
import { takeVoiceFor } from '../platform/quickActions';
import { dictationAvailable, useDictation } from '../platform/dictation';
import { useKeyCommands } from '../platform/keyCommands';
import { useApprovalHost, useApprovalOwner, useChats, useGateway, useGatewayScope } from '../platform/GatewayProvider';
import { FileLinksContext, type FileLinks } from './fileLinks';
import { ApprovalSheet } from './ApprovalSheet';
import { Button } from './Button';
import { ChatItemView } from './ChatItemView';
import { questionNumber } from '../core/questions';
import { allowWhenConfirmed, approvalPlace, dockPrompt, QUEUED_APPROVAL, draftFor, isShrunk, itemCardKey, mayAnswer, restore, saveDraft, sheetChoiceTarget, shrink, type CardItem, type QuestionDraft } from '../core/cardShrink';
import type { ChatItem } from '../core/transcript';
import { readShrink, updateShrink, useShrink } from '../platform/cardShrinkStore';
import { ShrunkPill } from './ShrunkPill';
import { DeliveryNotice } from './DeliveryNotice';
import { StartNote } from './StartNote';
import { resendWarning } from '../core/deliveryCheck';
import { ActiveChatsSheet, ContextSheet, StatusSlotBar } from './ChatStatus';
import { haptic } from './haptics';
import { CloseIcon, MicIcon, PlusIcon, SidebarIcon, SplitIcon, StopIcon, SwapIcon } from './Icons';
import { useScreenReader } from './motion';
import { usePathSuggestions } from './usePathSuggestions';
import { applyPathItem, type PathItem } from '../core/atPaths';
import { themed, useTheme, font, radius } from './theme';

/** A paste sent to a file: enough to match its chip and put the text back. `after` is the draft right after the paste was taken out. */
interface PasteRecord {
  name: string;
  base64: string;
  text: string;
  at: number;
  after: string;
}

interface Props {
  id: string;
  title: string;
  /** Two-pane mode draws its own title bar; the stack header does it otherwise. */
  showTitleBar?: boolean;
  /** Open another chat from the active-chats sheet. */
  onOpenChat?(id: string, title: string | null): void;
  /** Two-pane mode: show or hide the Chats list beside this chat (1.3). Leaving it out draws no button. */
  listToggle?: { hidden: boolean; onToggle(): void };
  /** A window wide enough for two chats side by side (1.3, D114). Leaving it out keeps the pane as it was. */
  split?: SplitPane;
  /**
   * Two-pane mode: approvals put off with Decide later, kept by the Chats screen per chat, so they stay put off
   * when the chat changes sides (D114). Left out, the pane keeps them itself.
   */
  decideLater?: { dismissed: ReadonlySet<string>; dismiss(itemId: string): void; review(itemId: string): void };
  /** Two-pane mode: tells the screen whether this pane's approval sheet is on screen. */
  onSheetShown?(shown: boolean): void;
}

/** A pane's message box, for the Chats screen to move the text cursor with the focused pane (D114). */
export interface ComposerHandle {
  /** Whether the message box has the text cursor. */
  hasCursor(): boolean;
  focus(): void;
  blur(): void;
  /** Take the cursor once this pane's approval sheet has closed. */
  owe(): void;
}

/** A chat offered in the title bar's Open beside menu. */
export interface BesideChoice {
  id: string;
  title: string;
}

/** What a pane needs to know and do when two chats can sit side by side (src/core/splitChats.ts has the rules). */
export interface SplitPane {
  side: PaneSide;
  /** Two panes on screen now. */
  shown: boolean;
  /** The pane the keyboard types into. Only the focused pane takes shortcuts. */
  focused: boolean;
  onFocus(): void;
  /** Whether this pane's approval may be on screen: one sheet at a time (`approvalTurn`). */
  sheetTurn: boolean;
  /** The other pane holds the approval sheet (`sheetHeldElsewhere`): this pane leaves the focus and the cursor alone. */
  sheetElsewhere?: boolean;
  /**
   * Tells the screen whether this pane has an approval waiting to be shown. Given only while two chats are on
   * screen; the pane reports again whenever it is given anew, so nothing reported before a collapse lingers.
   */
  onApprovalWaiting?(waiting: boolean): void;
  /** Lets the screen move the text cursor between the panes' message boxes. */
  registerComposer?(handle: ComposerHandle | null): void;
  /** The middle of this pane in window points, so its approval card sits over it. */
  sheetCenterX?: number;
  /** The second pane's close control. */
  onClose?(): void;
  /** Swap the two chats' sides. */
  onSwap?(): void;
  /** One chat on screen with room for two: the title bar's Open beside menu. */
  beside?: { choices: BesideChoice[]; onPick(id: string): void; onNew(): void };
}

/** SF Symbols exist on iOS only; Android menus go without icons. */
const symbol = (name: string) => (Platform.OS === 'ios' ? name : undefined);

const STARTERS = ['What can you do on this computer?', 'How much disk space is free?', 'What ran in the last hour?'];

/**
 * One conversation: transcript, composer and the approval gate. Used full screen
 * on phones and as the right-hand pane on wide windows (D15), so everything it
 * keeps across a fold or resize lives in the ChatStore, not here.
 */
export function ChatPane({ id, title, showTitleBar, onOpenChat, listToggle, split, decideLater, onSheetShown }: Props) {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const gateway = useGateway();
  // The chat's folder on the gateway: file paths in replies open from it (1.2), and every approval names it (1.3).
  // `chatFolder` is the last folder read for this chat, for file links. `folderReading` is tagged with the
  // gateway, chat and approval it was read for, so an approval only ever shows its own folder (see folderForApproval).
  const [chatFolder, setChatFolder] = useState<string | null>(null);
  const [folderReading, setFolderReading] = useState<FolderReading | null>(null);
  useEffect(() => setChatFolder(null), [gateway, id]);
  // "~" only when the gateway itself reports its home; otherwise the path stays in full.
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    setHome(null);
    if (!gateway.homeFolder) return;
    let live = true;
    gateway.homeFolder().then(
      (got) => live && setHome(got),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [gateway]);
  const fileLinks = useMemo<FileLinks | null>(
    () =>
      chatFolder && gateway.readFile ? { folder: chatFolder, open: (rel) => router.push({ pathname: '/file', params: { id, rel } }) } : null,
    [chatFolder, gateway, id],
  );
  const chats = useChats();
  const scope = useGatewayScope() ?? '';
  // One card per gateway, chat and run (D146): the request id when the gateway sent one, else the row.
  const shrinkKey = (item: CardItem) => itemCardKey(scope, id, item);
  const shrinkKeyRef = useRef(shrinkKey);
  shrinkKeyRef.current = shrinkKey;
  // The gateway every approval in this chat runs on (D111): the pane keeps the store of the gateway it was
  // opened for, so once another gateway is in use (a full-screen chat outlives a switch) this is null, and no
  // approval is named or shown. Never read from an approval.
  const host = useApprovalHost(useApprovalOwner(chats));
  const screenReader = useScreenReader();
  const [draft, setDraftState] = useState(() => chats.draft(id));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Decide later: kept by the Chats screen per chat in two-pane mode, so a swap keeps it (D114); here otherwise.
  const [ownDismissed, setOwnDismissed] = useState<ReadonlySet<string>>(new Set());
  const dismissed = decideLater?.dismissed ?? ownDismissed;
  const dismiss = (itemId: string) => (decideLater ? decideLater.dismiss(itemId) : setOwnDismissed((d) => new Set(d).add(itemId)));
  const review = (itemId: string) => {
    // Review in the transcript brings a shrunk approval back too (D146).
    const item = chats.get(id).items.find((i) => i.id === itemId);
    if (item?.kind === 'approval') updateShrink((s) => restore(s, shrinkKeyRef.current(item)));
    reviewSheet(itemId);
  };
  const reviewSheet = (itemId: string) =>
    decideLater
      ? decideLater.review(itemId)
      : setOwnDismissed((d) => {
          const next = new Set(d);
          next.delete(itemId);
          return next;
        });
  const [paneWidth, setPaneWidth] = useState(0);
  const [following, setFollowing] = useState(true);
  const list = useRef<FlatList>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const followingRef = useRef(true);
  // Web has no drag events for a wheel or trackpad, so every scroll there counts as the reader's.
  const readerScrolling = useRef(Platform.OS === 'web');
  const [refreshing, setRefreshing] = useState(false);
  // Which rows are on screen, so a waiting question scrolled out of view can dock above the composer. Null until the list reports.
  const [visibleRows, setVisibleRows] = useState<ReadonlySet<string> | null>(null);
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) =>
    setVisibleRows(new Set(viewableItems.map((v) => String(v.key)))),
  ).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 20 }).current;
  const [promptFocus, setPromptFocus] = useState<{ id: string; signal: number } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'active' | 'context' | null>(null);
  const dictation = useDictation();
  const canDictate = useMemo(dictationAvailable, []);
  const canAttach = gateway.attachments === true;
  const files = chats.files(id);
  // A long paste waiting for the person to choose file or text (1.2.x), and pastes they sent to a file, which can come back as text until sent.
  // Kept per chat, so a chat's attached paste keeps "Put back as text" while two-pane mode switches chats here. On a phone, leaving
  // the chat closes this pane and the records go with it: the file stays attached, but it can no longer be put back as text.
  const [pasteOffer, setPasteOffer] = useState<PastedSpan | null>(null);
  const [pastesByChat, setPastesByChat] = useState<ReadonlyMap<string, PasteRecord[]>>(new Map());
  const pastes = pastesByChat.get(id) ?? [];
  const setPastes = (chatId: string, update: (p: PasteRecord[]) => PasteRecord[]) =>
    setPastesByChat((m) => {
      const next = new Map(m);
      const list = update(m.get(chatId) ?? []);
      if (list.length > 0) next.set(chatId, list);
      else next.delete(chatId);
      return next;
    });

  // Switching chats in two-pane mode reuses this component.
  const cancelDictation = dictation.cancel;
  // Reading a reply aloud ends when the chat closes or another chat opens here.
  useEffect(() => () => stopSpeaking(), [id]);

  useEffect(() => {
    setDraftState(chats.draft(id));
    setOwnDismissed(new Set());
    setFileError(null);
    setPasteOffer(null);
    setVisibleRows(null);
    setPromptFocus(null);
    followingRef.current = true;
    setFollowing(true);
    // Dictation started in one chat must not keep writing into the next one's message box.
    return cancelDictation;
  }, [chats, id, cancelDictation]);

  // With the keyboard up there is no home indicator under the composer, so its safe-area padding would be a gap.
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const setDraft = (text: string) => {
    setDraftState(text);
    chats.setDraft(id, text);
  };

  // Typing in the box. One change that adds a lot of text at once is a long paste: offer to send it
  // as a file, and only on a gateway that takes files. The clipboard is never read.
  const onChangeDraft = (next: string) => {
    const span = canAttach && chats.files(id).length < MAX_ATTACHMENTS ? detectLongPaste(draft, next) : null;
    setDraft(next);
    if (span) {
      haptic.tap();
      setPasteOffer(span);
      // Android reads the offer out through its live region; iOS has none, so say it.
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility('Long paste. Attach it as a file, or keep it as text?');
    }
  };

  const attachPaste = () => {
    const offer = pasteOffer;
    setPasteOffer(null);
    const cut = offer ? removePasted(draft, offer) : null;
    if (!offer || !cut) return;
    const got = admit(pastedFile(offer.text, chats.files(id).map((f) => f.name)), chats.files(id).length);
    if (!got.ok) {
      haptic.error();
      setFileError(got.reason);
      return;
    }
    haptic.light();
    setFileError(null);
    chats.addFile(id, got.file);
    setPastes(id, (p) => [...p, { name: got.file.name, base64: got.file.base64, text: offer.text, at: cut.at, after: cut.draft }]);
    setDraft(cut.draft);
  };

  const keepPasteAsText = () => {
    haptic.tap();
    setPasteOffer(null);
  };

  /** The attached paste this chip stands for, if it was one. */
  const pasteFor = (f: { name: string; base64: string }) => pastes.find((p) => p.name === f.name && p.base64 === f.base64);

  const putPasteBack = (index: number) => {
    const f = chats.files(id)[index];
    const paste = f ? pasteFor(f) : undefined;
    if (!f || !paste) return;
    haptic.light();
    chats.removeFile(id, index);
    setPastes(id, (p) => p.filter((x) => x !== paste));
    setDraft(putBack(draft, paste.text, paste.at, paste.after));
    input.current?.focus();
  };

  // The store keeps the stream when this pane closes, so a waiting run
  // shows under "Needs you" on the Chats list instead of being interrupted.
  useEffect(() => {
    void chats.load(id);
    void chats.refreshUsage(id);
  }, [chats, id]);
  // While shown, this chat is never forgotten to make room for another.
  useEffect(() => chats.showing(id), [chats, id]);

  const state = chats.get(id);
  const loadError = chats.loadError(id);
  const start = chats.starts.of(id);
  // A scheduled job's run takes no messages on the gateway (cron_session_read_only), and a branch of it refuses too:
  // Reply starts a new chat with the result quoted in its message box, unsent (D145).
  const job = chats.jobResult(id);
  const [replying, setReplying] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  useEffect(() => setReplyError(null), [id]);
  // Quote a message (from its menu) to quote it in place of the run's last reply.
  // A list row can hold an older render's closure: the ref stops a second new chat while one is being made.
  const replyingRef = useRef(false);
  async function replyToJob(quoted?: string) {
    if (!job || replyingRef.current) return;
    replyingRef.current = true;
    setReplying(true);
    setReplyError(null);
    try {
      // A new chat: it takes the gateway's starting instruction; the quote below is unchanged (D148).
      const made = await chats.createChat();
      // Only a reply read from the transcript is quoted: a row's preview is often the job's prompt, not its result.
      const result = quoted ?? (chats.isLoaded(id) ? jobResultText(state.items) : null);
      // Whatever was typed in the run and refused or never sent goes under the quote (D145).
      chats.startJobReply(id, made.id, replySeed({ job: jobName(job), result, folder: job.folder ?? null }));
      haptic.light();
      if (onOpenChat) onOpenChat(made.id, 'New chat');
      else router.push({ pathname: '/chat/[id]', params: { id: made.id, title: 'New chat' } });
    } catch (e) {
      haptic.error();
      setReplyError(`Couldn’t start a new chat: ${(e as Error).message}`);
    } finally {
      replyingRef.current = false;
      setReplying(false);
    }
  }
  const rows = useMemo(() => toRows(state.items), [state.items]);
  const finalReplies = useMemo(() => finalReplyIds(rows, state.busy), [rows, state.busy]);
  // Edit and resend (D75): the newest message gets a visible Edit; any message opens it with a long press.
  // A job's run offers none of it, nor Branch, and Quote starts a Reply (D145, `chatActions`).
  const acts = chatActions({
    job: !!job,
    loaded: chats.isLoaded(id),
    loadFailed: !!loadError,
    edit: typeof gateway.locateTurn === 'function' && !state.busy,
    branch: true,
    regenerate: true,
    draftChoices: !state.busy,
    replying,
  });
  const canEdit = acts.edit;
  // Review choices go only under the newest reply, and only once the turn has ended.
  const lastReplyId = useMemo(() => {
    // Only when that reply is the last thing in the chat: after a failed turn or a newer message, the choices go away.
    const last = rows[rows.length - 1];
    return last && last.kind === 'assistant' ? last.id : null;
  }, [rows]);
  // Branch from here and Regenerate as new chat (D96): long-press choices on agent replies, one at a time.
  const forking = useRef(false);
  const newChatFrom = (itemId: string, how: 'branch' | 'regenerate') => {
    if (forking.current) return;
    forking.current = true;
    const made = how === 'branch' ? chats.branchFrom(id, itemId) : chats.regenerateAsNewChat(id, itemId);
    made
      .then(
        (fork) => {
          haptic.success();
          router.push({ pathname: '/chat/[id]', params: { id: fork.sessionId, title: fork.title } });
        },
        (e: Error) => {
          haptic.error();
          Alert.alert('Couldn’t start a new chat', e.message);
        },
      )
      .finally(() => {
        forking.current = false;
      });
  };
  const lastUserId = useMemo(() => {
    for (let i = state.items.length - 1; i >= 0; i--) {
      const it = state.items[i]!;
      if (it.kind === 'user' && !it.steer) return it.id;
    }
    return null;
  }, [state.items]);

  const pending = state.items.find(
    (i) => i.kind === 'approval' && (i.status === 'pending' || i.status === 'sending'),
  );
  const pendingApproval = pending?.kind === 'approval' ? pending : null;
  // Shrunk to a pill (D146): the sheet leaves and the pill above the message box brings it back. Kept per
  // gateway, chat and run outside the pane, so a swap (D114) or leaving the chat keeps it.
  const shrinkState = useShrink();
  const approvalKey = pendingApproval ? shrinkKey(pendingApproval) : null;
  const approvalShrunk = !!(approvalKey && isShrunk(shrinkState, approvalKey));
  const sheetItem = pendingApproval && !dismissed.has(pendingApproval.id) && !approvalShrunk ? pendingApproval : null;
  // A card no longer waiting loses its pill and what was typed, and a new one brings every shrunk card in its
  // chat back, from every chat the store holds, open or not (`ShrinkStore.follow`, in the gateway provider).
  // Two chats on screen: the screen hands the one approval sheet to one pane at a time (D114).
  // The pane reports whenever it is asked anew (two chats back on screen), not only when this changes, so a
  // report from before a collapse never holds the sheet.
  const sheetWaiting = !!(host && sheetItem);
  const onWaiting = split?.onApprovalWaiting;
  useEffect(() => {
    onWaiting?.(sheetWaiting);
  }, [onWaiting, sheetWaiting]);
  useEffect(() => (onWaiting ? () => onWaiting(false) : undefined), [onWaiting]);
  const sheetAllowed = split ? split.sheetTurn : true;
  const sheetShown = !!(host && sheetAllowed && sheetItem);
  // The pill stays while the approval is shrunk; one not shrunk while the other pane holds the one sheet (D114)
  // shows a plain note that it waits its turn, not a pill whose tap could do nothing.
  const approvalWhere = approvalPlace({
    host: !!host,
    status: pendingApproval ? (pendingApproval.status as 'pending' | 'sending') : null,
    dismissed: !!pendingApproval && dismissed.has(pendingApproval.id),
    shrunk: approvalShrunk,
    sheetAllowed,
  });
  const approvalPill = approvalWhere === 'pill';
  useEffect(() => {
    onSheetShown?.(sheetShown);
  }, [onSheetShown, sheetShown]);
  useEffect(() => (onSheetShown ? () => onSheetShown(false) : undefined), [onSheetShown]);

  // The text cursor goes with the focused pane (D114): the screen moves it through this handle, and the message
  // box takes it back after this pane's sheet closes if it had it, or was owed it, when the sheet opened. Only
  // with two chats on screen: a single pane never takes the cursor after a sheet, as it never has.
  const inputFocused = useRef(false);
  const cursorOwed = useRef(false);
  const cursorAtSheet = useRef(false);
  const cursorBack = useRef(false);
  const sheetWasShown = useRef(false);
  const splitShown = !!split?.shown;
  const cursorPane = { split: splitShown, focused: !!split?.focused, sheetElsewhere: !!split?.sheetElsewhere };
  useEffect(() => {
    if (sheetShown && !sheetWasShown.current) cursorAtSheet.current = splitShown && inputFocused.current;
    if (!sheetShown && sheetWasShown.current) {
      cursorBack.current = cursorOwedOnClose({ split: splitShown, hadCursor: cursorAtSheet.current, owed: cursorOwed.current });
      cursorAtSheet.current = false;
      cursorOwed.current = false;
    }
    sheetWasShown.current = sheetShown;
    // Taken only as the sheet opens and closes, from whether two chats are on screen at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetShown]);
  const registerComposer = split?.registerComposer;
  useEffect(() => {
    if (!registerComposer) return;
    registerComposer({
      hasCursor: () => inputFocused.current,
      focus: () => input.current?.focus(),
      blur: () => input.current?.blur(),
      owe: () => {
        cursorOwed.current = true;
      },
    });
    return () => registerComposer(null);
  }, [registerComposer]);
  // A resumed run can name a different folder than the stored chat did: read it again for each approval.
  const approvalId = pendingApproval?.id ?? null;
  useEffect(() => {
    const key = { gatewayKey: gateway, sessionId: id, approvalId };
    if (!gateway.chatFolder) {
      setFolderReading({ ...key, path: null });
      return;
    }
    const read = gateway.chatFolder.bind(gateway);
    // Past 4 s the row says "Not reported" rather than "…"; a failed read says "Couldn't read".
    return readApprovalFolder(
      key,
      () => read(id),
      (reading, answered) => {
        setFolderReading(reading);
        if (answered) setChatFolder(reading.path);
      },
      { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
    );
  }, [gateway, id, approvalId]);
  // Back on screen (after Change folder, D115, or anything else), file links follow the folder the gateway names now.
  // Approvals keep their own reading above, made for each approval.
  useFocusEffect(
    useCallback(() => {
      if (!gateway.chatFolder) return;
      let live = true;
      gateway.chatFolder(id).then(
        (got) => live && setChatFolder(got),
        () => undefined,
      );
      return () => {
        live = false;
      };
    }, [gateway, id]),
  );
  const sheetFolder = useMemo<ApprovalFolder | null>(
    () => (sheetItem ? folderForApproval(folderReading, { gatewayKey: gateway, sessionId: id, approvalId: sheetItem.id }) : null),
    [sheetItem, folderReading, gateway, id],
  );
  const othersNeeding = [...chats.waitingChats()].filter((other) => other !== id).length;
  // Say so when the gateway no longer offers this chat's model (1.2). Checked on open and when a run ends; never resumes the chat.
  // Only a chat's own model counts (forChat): the gateway default says nothing about this chat.
  const [modelMissing, setModelMissing] = useState<string | null>(null);
  const [chatProvider, setChatProvider] = useState<string | null>(null);
  // Another chat's provider says nothing about this one.
  useEffect(() => setChatProvider(null), [gateway, id]);
  useFocusEffect(
    useCallback(() => {
      setModelMissing(null);
      if (!gateway.listModels || state.busy) return;
      let live = true;
      cachedModels(gateway, id).then(
        (list) => {
          if (!live) return;
          setModelMissing(list.forChat && modelNotice(list) ? list.model : null);
          // A chat not yet live reports the gateway default, not its own provider: no provider then, so the
          // ring counts a limit on any provider (D143).
          setChatProvider(list.forChat ? list.provider || null : null);
        },
        () => undefined,
      );
      return () => {
        live = false;
      };
    }, [gateway, id, state.busy]),
  );
  // A plan limit near on the chat's provider puts a dot on the context ring (1.4).
  const limit = useLimitNear(gateway.server, chatProvider);
  const slot = statusSlot({ othersNeeding, usage: state.usage, modelMissing, limit });

  // Tell a screen reader when a reply finishes, once, not on every token.
  const wasBusy = useRef(state.busy);
  useEffect(() => {
    if (wasBusy.current && !state.busy && screenReader) {
      const last = state.items[state.items.length - 1];
      AccessibilityInfo.announceForAccessibility(
        last?.kind === 'notice' && last.tone === 'error' ? `Run ended. ${last.text}` : 'Your agent replied.',
      );
    }
    // A reply that finishes while this chat is on screen lands with one soft tap.
    if (wasBusy.current && !state.busy) {
      const last = state.items[state.items.length - 1];
      if (!(last?.kind === 'notice' && last.tone === 'error')) haptic.light();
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
      if (dictation.listening) dictation.stop();
      if (chats.send(id, text)) {
        setFileError(null);
        setPasteOffer(null);
        setPastes(id, () => []);
        haptic.light();
        setDraftState('');
        followingRef.current = true;
        setFollowing(true);
      }
    },
    [chats, id, draft, dictation],
  );

  const attach = async (pick: (count: number) => Promise<Picked>) => {
    const got = await pick(chats.files(id).length);
    if (got.ok) {
      haptic.light();
      setFileError(null);
      chats.addFile(id, got.file);
    } else if (got.reason) {
      haptic.error();
      setFileError(got.reason);
    }
  };

  // New chat by voice (D136): a chat the Chats list just made for it starts dictating once, on opening.
  useEffect(() => {
    if (dictationAvailable() && takeVoiceFor(id)) toggleDictation();
    // Once per chat opened; toggleDictation reads the draft at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleDictation = () => {
    if (dictation.listening) return dictation.stop();
    haptic.light();
    const base = draft.trim() === '' ? '' : `${draft.trimEnd()} `;
    stopSpeaking();
    void dictation.start((text) => setDraft(base + text));
  };

  const menuActions = [
    ...(canAttach
      ? [
          { id: 'photo', title: 'Photo', image: symbol('photo') },
          { id: 'file', title: 'File', image: symbol('doc') },
        ]
      : []),
    { id: 'options', title: 'Chat options', image: symbol('slider.horizontal.3') },
    ...(state.usage || gateway.compress || limit ? [{ id: 'context', title: 'Context', image: symbol('gauge.with.needle') }] : []),
  ];
  const onMenu = (action: string) => {
    if (action === 'photo') void attach(pickPhoto);
    else if (action === 'file') void attach(pickFile);
    else if (action === 'options') router.push({ pathname: '/chat-options', params: { id, title: state.title || title || '' } });
    else if (action === 'context') setSheet('context');
  };

  useKeyCommands([
    {
      input: 'enter',
      modifiers: ['cmd'],
      title: 'Send',
      run: () => {
        // Only the focused pane's message is ever sent from the keyboard (D114).
        if (split?.shown && !split.focused) return;
        if (chats.get(id).reconnecting && chats.queued(id).length === 0) holdDraft();
        else if (chats.get(id).busy) queueDraft();
        else send();
      },
    },
    { input: '.', modifiers: ['cmd'], title: 'Stop the run', run: () => void chats.stop(id) },
    { input: 'l', modifiers: ['cmd'], title: 'Focus message', run: () => input.current?.focus() },
    // With two chats on screen, only the focused one answers the keyboard (D114).
  ], split ? split.focused : true);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    const near = isNearBottom(contentOffset.y, layoutMeasurement.height, contentSize.height);
    const next = stillFollowing(followingRef.current, near, readerScrolling.current);
    followingRef.current = next;
    if (next !== following) setFollowing(next);
  };

  const stop = () => {
    haptic.light();
    // Stop hands queued messages back to the message box.
    void chats.stop(id).then(() => setDraftState(chats.draft(id)));
    setDraftState(chats.draft(id));
  };

  const queued = chats.queued(id);

  // "/" commands: read once per connection, offered while the first word is typed.
  useEffect(() => {
    void chats.loadCommands();
  }, [chats]);
  const offered = state.busy ? [] : suggestions(draft, chats.commands());
  const pickCommand = (name: string) => {
    haptic.tap();
    setDraft(`/${name} `);
    input.current?.focus();
  };
  // "@" files and folders, only inside this chat's folder (1.2).
  const paths = usePathSuggestions(gateway, id, draft, offered.length === 0);
  const pickPath = (item: PathItem) => {
    if (paths.kind !== 'items') return;
    haptic.tap();
    setDraft(applyPathItem(draft, paths.token, item));
    input.current?.focus();
  };
  // A command that fills the box (Hermes "prefill") lands in the store's draft.
  const storeDraft = chats.draft(id);
  useEffect(() => {
    if (storeDraft !== '' && storeDraft !== draft) setDraftState(storeDraft);
    // Only a change made in the store should pull the box along.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeDraft]);
  const [steerError, setSteerError] = useState<string | null>(null);
  const queueDraft = () => {
    if (!chats.queue(id, draft)) {
      haptic.error();
      setSteerError(`Up to ${MAX_QUEUED} messages can wait. Send one or take one back first.`);
      return;
    }
    haptic.light();
    setSteerError(null);
    setDraftState('');
  };
  const steerDraft = () => {
    const text = draft;
    haptic.light();
    setDraftState('');
    chats.steer(id, text).then(
      () => setSteerError(null),
      (e: Error) => {
        haptic.error();
        setSteerError(e.message);
        setDraftState(text);
      },
    );
  };
  // Type while reconnecting (1.2.x): one message waits for the connection, in memory only.
  const held = chats.heldMessage(id);
  const holdDraft = () => {
    if (!chats.holdUntilReconnected(id, draft)) {
      haptic.error();
      return;
    }
    haptic.light();
    setSteerError(null);
    setDraftState('');
  };
  const takeBackHeld = () => {
    haptic.tap();
    const text = chats.takeBackHeld(id);
    // Never drops what was typed meanwhile: the held message goes in front of it.
    if (text !== undefined) setDraft(draft.trim() === '' ? text : `${text}\n\n${draft}`);
    input.current?.focus();
  };

  // A sent message the gateway never showed it took (D147): Check, Resend or Edit. Nothing resends by itself.
  const delivery = chats.delivery(id);
  const checkDelivery = () => {
    haptic.tap();
    void chats.checkDelivery(id).then((found) => {
      if (found === 'arrived') AccessibilityInfo.announceForAccessibility('It reached your gateway. No reply yet.');
      else if (found === 'replied') AccessibilityInfo.announceForAccessibility('It reached your gateway, and the reply is in the chat.');
    });
  };
  const resendDelivery = () => {
    haptic.tap();
    Alert.alert('Send this message again?', resendWarning(delivery.repeatSafe), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Resend',
        onPress: () => {
          if (chats.resendUnconfirmed(id)) haptic.light();
          else haptic.error();
        },
      },
    ]);
  };
  const editDelivery = () => {
    haptic.tap();
    const text = chats.takeBackUnconfirmed(id);
    // Never drops what was typed meanwhile: the message goes in front of it.
    if (text !== undefined) setDraft(draft.trim() === '' ? text : `${text}\n\n${draft}`);
    input.current?.focus();
  };

  const rowsExtra = useMemo(() => [acts.quote, shrinkState.shrunk], [acts.quote, shrinkState.shrunk]);
  const questionShrinkFor = (item: Extract<ChatItem, { kind: 'prompt' }>) => {
    const key = shrinkKey(item);
    return {
      shrunk: isShrunk(shrinkState, key),
      onShrink: () => {
        haptic.light();
        updateShrink((s) => shrink(s, key, 'question'));
      },
      onRestore: () => updateShrink((s) => restore(s, key)),
      draft: draftFor(shrinkState, key),
      onDraft: (d: QuestionDraft) => updateShrink((s) => saveDraft(s, key, d)),
    };
  };

  // A question waiting on the person stays reachable while they read further up (1.2.x).
  // Answer goes to a question in full view before a shrunk one (D146).
  const waitingPrompts = state.items.filter(
    (i): i is Extract<ChatItem, { kind: 'prompt' }> => i.kind === 'prompt' && (i.status === 'pending' || i.status === 'sending'),
  );
  const waitingPrompt = dockPrompt(waitingPrompts, (p) => isShrunk(shrinkState, shrinkKey(p)));
  const promptIndex = waitingPrompt ? rows.findIndex((r) => r.id === waitingPrompt.id) : -1;
  const goToPrompt = () => {
    if (!waitingPrompt || promptIndex < 0) return;
    haptic.tap();
    updateShrink((s) => restore(s, shrinkKey(waitingPrompt)));
    list.current?.scrollToIndex({ index: promptIndex, animated: true, viewPosition: 0.2 });
    // Focus once the scroll has brought the card on screen.
    const target = waitingPrompt.id;
    setTimeout(() => setPromptFocus({ id: target, signal: Date.now() }), 350);
  };

  const takeBack = (index: number) => {
    haptic.tap();
    const text = chats.unqueue(id, index);
    if (text !== undefined && draft.trim() === '') setDraft(text);
  };

  const jumpToLatest = () => {
    haptic.tap();
    followingRef.current = true;
    setFollowing(true);
    list.current?.scrollToEnd({ animated: true });
  };

  const side = readableInset(paneWidth, 16);
  const composerSide = readableInset(paneWidth, 12);
  const canSend = draft.trim() !== '' || files.length > 0;
  // The offer goes away once the pasted text is no longer in the box whole.
  const offer = pasteOffer && canAttach && removePasted(draft, pasteOffer) ? pasteOffer : null;
  const loaded = chats.isLoaded(id);
  const empty = loaded && rows.length === 0 && !loadError && !state.busy;
  const showDock = !empty && promptIndex >= 0 && visibleRows !== null && !!waitingPrompt && !visibleRows.has(waitingPrompt.id);
  // A chat opened from memory refreshes behind the transcript; it says so only when that is slow.
  const showRefreshing = chats.isRefreshing(id) && !refreshing && !empty;

  return (
    <FileLinksContext.Provider value={fileLinks}>
    <KeyboardAvoidingView
      style={styles.screen}
      // SDK 58 draws edge to edge on Android, so the window no longer resizes for the keyboard there either.
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
      onLayout={(e: LayoutChangeEvent) => setPaneWidth(e.nativeEvent.layout.width)}
      // A touch anywhere in a pane that is not focused focuses it, without taking the touch from what is under it.
      onTouchStart={split?.shown && !split.focused ? split.onFocus : undefined}
    >
      {showTitleBar ? (
        <View style={[styles.titleBar, (listToggle || split) && styles.titleBarWithToggle]}>
          {listToggle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={listToggle.hidden ? 'Show chat list' : 'Hide chat list'}
              onPress={() => {
                haptic.tap();
                listToggle.onToggle();
              }}
              style={({ pressed }) => [styles.listToggle, pressed && { opacity: 0.6 }]}
            >
              <SidebarIcon color={t.link} size={22} />
            </Pressable>
          ) : null}
          {split?.shown ? (
            // Tap the title, or anywhere in the pane, to type into this chat. The bar under the title marks the focused one.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={splitPaneLabel(split.side, split.focused, title || 'Chat')}
              accessibilityState={{ selected: split.focused }}
              accessibilityHint={split.focused ? undefined : 'Types into this chat'}
              onPress={split.onFocus}
              style={styles.titleTarget}
            >
              <Text accessibilityRole="header" numberOfLines={1} style={[styles.titleBarText, !split.focused && styles.titleBarTextQuiet]}>
                {title || 'Chat'}
              </Text>
              <View style={[styles.focusBar, split.focused && styles.focusBarOn]} />
            </Pressable>
          ) : (
            <Text accessibilityRole="header" numberOfLines={1} style={[styles.titleBarText, (listToggle || split) && { flex: 1 }]}>
              {title || 'Chat'}
            </Text>
          )}
          {split?.beside && !split.shown ? (
            <MenuView
              title="Open beside"
              actions={[
                { id: 'new', title: 'New chat', image: symbol('square.and.pencil') },
                ...split.beside.choices.map((c) => ({ id: `chat.${c.id}`, title: c.title || 'Untitled chat' })),
              ]}
              onPressAction={({ nativeEvent }) => {
                const picked = nativeEvent.event;
                if (picked === 'new') split.beside?.onNew();
                else if (picked.startsWith('chat.')) split.beside?.onPick(picked.slice('chat.'.length));
              }}
            >
              <View accessible accessibilityRole="button" accessibilityLabel="Open beside" accessibilityHint="Opens another chat next to this one" style={styles.listToggle}>
                <SplitIcon color={t.link} size={22} />
              </View>
            </MenuView>
          ) : null}
          {split?.shown && split.onSwap ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Swap sides"
              onPress={() => {
                haptic.tap();
                split.onSwap?.();
              }}
              style={({ pressed }) => [styles.listToggle, pressed && { opacity: 0.6 }]}
            >
              <SwapIcon color={t.link} size={20} />
            </Pressable>
          ) : null}
          {split?.shown && split.onClose ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close second chat"
              accessibilityHint="The chat stays on your gateway"
              onPress={() => {
                haptic.tap();
                split.onClose?.();
              }}
              style={({ pressed }) => [styles.listToggle, pressed && { opacity: 0.6 }]}
            >
              <CloseIcon color={t.link} size={20} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {gateway.kind === 'demo' ? <Text style={styles.banner}>Demo mode · replies are scripted</Text> : null}
      {state.reconnecting ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.reconnecting}>
          <View style={styles.reconnectingDot} />
          <Text style={styles.reconnectingText}>Connection lost. Reconnecting… your run keeps going on your gateway.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop waiting and unlock the message box"
            hitSlop={10}
            onPress={() => chats.release(id)}
            style={({ pressed }) => [styles.reconnectingAction, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.reconnectingActionText}>Stop waiting</Text>
          </Pressable>
        </View>
      ) : null}
      {slot ? <StatusSlotBar slot={slot} onPress={() =>
            slot.kind === 'model'
              ? router.push({ pathname: '/model', params: { id } })
              : setSheet(slot.kind === 'needs' ? 'active' : 'context')
          } /> : null}
      {/* The list's own box, so "Latest" sits just above the composer whatever its height and with the keyboard up. */}
      <View style={styles.body}>
      {empty ? (
        // Scrolls, so large text or the keyboard on a small phone never clips the starters.
        <ScrollView
          contentContainerStyle={[styles.empty, { paddingHorizontal: side }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        >
          {start ? <StartNote start={start} /> : null}
          <Text accessibilityRole="header" style={styles.emptyTitle}>
            What should your agent do?
          </Text>
          <Text style={styles.emptyBody}>It runs on your gateway. Anything risky waits for you to allow it.</Text>
          <View style={styles.starters}>
            {STARTERS.map((s) => (
              <Pressable
                key={s}
                accessibilityRole="button"
                accessibilityHint="Puts this in the message box"
                onPress={() => {
                  haptic.tap();
                  setDraft(s);
                  input.current?.focus();
                }}
                style={({ pressed }) => [styles.starter, pressed && { opacity: 0.75 }]}
              >
                <Text style={styles.starterText}>{s}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : (
        <FlatList
          ref={list}
          data={rows}
          // Rows redraw when Quote's place changes (a run's Reply loading or starting, D145), and when a card
          // shrinks or comes back (D146); a question's draft is read as its card mounts, so typing redraws no rows.
          extraData={rowsExtra}
          keyExtractor={(r) => r.id}
          contentContainerStyle={[styles.list, { paddingHorizontal: side }]}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          onScroll={onScroll}
          scrollEventThrottle={64}
          // Only the reader's own drag or fling may stop the transcript following a reply.
          onScrollBeginDrag={() => {
            readerScrolling.current = true;
          }}
          onScrollEndDrag={(e) => {
            if (Math.abs(e.nativeEvent.velocity?.y ?? 0) < 0.05) readerScrolling.current = false;
          }}
          onMomentumScrollEnd={() => {
            readerScrolling.current = false;
          }}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onScrollToIndexFailed={(info) => {
            // Rows not drawn yet have no measured place: get near, then land on it.
            list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
            setTimeout(() => list.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.2 }), 250);
          }}
          refreshControl={
            <RefreshControl
              tintColor={t.muted}
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await chats.refresh(id);
                setRefreshing(false);
              }}
            />
          }
          // Follow a streaming reply only while the reader is at the bottom.
          onContentSizeChange={() => {
            if (followingRef.current) list.current?.scrollToEnd({ animated: false });
          }}
          // The keyboard opening shrinks the list; keep the newest message in view.
          onLayout={() => {
            if (followingRef.current) list.current?.scrollToEnd({ animated: false });
          }}
          // Why a running turn is quiet: rate limited, retrying, compacting, thinking.
          ListFooterComponent={
            state.busy && state.waitLine ? (
              <View accessibilityLiveRegion="polite" style={styles.waitLine}>
                <ActivityIndicator size="small" color={t.muted} />
                <Text numberOfLines={2} style={styles.waitLineText}>
                  {state.waitLine}
                </Text>
              </View>
            ) : undefined
          }
          ListHeaderComponent={
            loadError || start ? (
              <>
                {loadError ? <Text style={[styles.banner, { color: t.error }]}>{loadError}</Text> : null}
                {/* The chat's own copy of its starting instruction, as it was when the chat started (D148). */}
                {start ? <StartNote start={start} /> : null}
              </>
            ) : undefined
          }
          // A chat that is still being read from the server says so instead of showing a blank screen.
          ListEmptyComponent={
            !loaded && !loadError ? <ActivityIndicator accessibilityLabel="Loading chat" style={styles.loading} color={t.accent} /> : undefined
          }
          renderItem={({ item }) => {
            const choices = item.kind === 'assistant' ? chats.replyChoices(id, item.id) : null;
            return (
              <ChatItemView
                row={item}
                chatId={id}
                actions={finalReplies.has(item.id)}
                onEdit={canEdit ? (itemId) => router.push({ pathname: '/edit-message', params: { id, item: itemId } }) : undefined}
                editAction={item.id === lastUserId}
                onQuote={
                  // In a job's run Quote is Reply with that message quoted: offered only when Reply could start (D145).
                  acts.quote === 'reply'
                    ? (text) => void replyToJob(text)
                    : acts.quote === 'composer'
                      ? (text) => {
                          // Read the box as it is now: a list cell can hold an older render's closure.
                          setDraft(withQuote(draftRef.current, text));
                          input.current?.focus();
                        }
                      : undefined
                }
                onDraft={
                  item.id === lastReplyId && acts.draftChoices
                    ? (text) => {
                        // Never throw away what the person already typed: add the choice after it.
                        setDraft(draft.trim() === '' ? text : `${draft.trimEnd()}\n\n${text}`);
                        input.current?.focus();
                      }
                    : undefined
                }
                onBranch={choices?.branch && acts.branch ? (itemId) => newChatFrom(itemId, 'branch') : undefined}
                onRegenerate={choices?.regenerate && acts.regenerate ? (itemId) => newChatFrom(itemId, 'regenerate') : undefined}
                onAnswer={(itemId, answer) => void chats.answer(id, itemId, answer)}
                focusSignal={promptFocus && promptFocus.id === item.id ? promptFocus.signal : undefined}
                questionNumber={item.kind === 'prompt' ? questionNumber(state.items, item.id) : undefined}
                questionShrink={item.kind === 'prompt' && item.prompt.kind === 'clarify' ? questionShrinkFor(item) : undefined}
                host={host?.text}
                onReview={review}
              />
            );
          }}
        />
      )}
      {showRefreshing ? (
        <View accessibilityLiveRegion="polite" style={styles.refreshHint}>
          <ActivityIndicator size="small" color={t.muted} />
          <Text style={styles.refreshHintText}>Refreshing</Text>
        </View>
      ) : null}
      {!following && !empty ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Jump to latest" hitSlop={6} onPress={jumpToLatest} style={styles.jump}>
          <Text style={styles.jumpText}>↓ Latest</Text>
        </Pressable>
      ) : null}
      </View>
      <View style={[styles.composerWrap, { paddingBottom: keyboardUp ? 10 : Math.max(insets.bottom, 10), paddingHorizontal: composerSide }]}>
        {approvalPill && approvalKey ? <ShrunkPill kind="approval" onRestore={() => updateShrink((s) => restore(s, approvalKey))} /> : null}
        {approvalWhere === 'queued' ? (
          <View accessibilityLiveRegion="polite" style={styles.dock}>
            <View style={styles.dockDot} />
            <Text style={styles.dockText}>{QUEUED_APPROVAL}</Text>
          </View>
        ) : null}
        {showDock ? (
          <View accessibilityLiveRegion="polite" style={styles.dock}>
            <View style={styles.dockDot} />
            <Text numberOfLines={1} style={styles.dockText}>
              Your agent is paused on a question
            </Text>
            <Button label="Answer" variant="amber" compact onPress={goToPrompt} accessibilityLabel="Answer: go to the agent’s question" />
          </View>
        ) : null}
        {gateway.server?.tasks ? <ChatTasks source={gateway.server.tasks} chatId={id} title={title} /> : null}
        {visibleTodos(state) ? <TaskList items={state.todos!.items} /> : null}
        {fileError || dictation.error ? (
          <Text accessibilityLiveRegion="polite" style={styles.composerError}>
            {fileError ?? dictation.error}
          </Text>
        ) : null}
        {offer ? (
          <View accessibilityLiveRegion="polite" style={styles.pasteOffer}>
            <Text style={styles.pasteOfferText}>
              Long paste ({offer.text.length.toLocaleString('en-US')} characters). Send it as a file?
            </Text>
            <View style={styles.pasteOfferActions}>
              <Button label="Keep as text" variant="secondary" compact onPress={keepPasteAsText} />
              <Button label="Attach as file" compact onPress={attachPaste} />
            </View>
          </View>
        ) : null}
        {files.length > 0 ? (
          <View style={styles.files}>
            {files.map((f, i) => (
              <View key={`${i}-${f.name}`} style={styles.file}>
                <Text numberOfLines={1} style={styles.fileName}>
                  {f.name}
                </Text>
                <Text style={styles.fileSize}>{sizeLabel(f.bytes)}</Text>
                {pasteFor(f) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Put ${f.name} back in the message as text`}
                    hitSlop={8}
                    onPress={() => putPasteBack(i)}
                    style={({ pressed }) => [styles.putBack, pressed && { opacity: 0.6 }]}
                  >
                    <Text style={styles.putBackText}>Put back as text</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${f.name}`}
                  hitSlop={12}
                  onPress={() => {
                    haptic.tap();
                    chats.removeFile(id, i);
                  }}
                >
                  <Text style={styles.fileRemove}>✕</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        {offered.length > 0 ? (
          <View style={styles.commands} accessibilityRole="menu" accessibilityLabel="Commands">
            {offered.map((c) => (
              <Pressable
                key={c.name}
                accessibilityRole="menuitem"
                accessibilityLabel={`/${c.name}${c.own ? ', your command' : ''}${c.description ? `, ${c.description}` : ''}`}
                onPress={() => pickCommand(c.name)}
                style={({ pressed }) => [styles.command, pressed && { backgroundColor: t.raised }]}
              >
                <Text style={styles.commandName}>/{c.name}</Text>
                <Text numberOfLines={1} style={styles.commandDesc}>
                  {c.description}
                </Text>
                {c.own ? <Text style={styles.commandOwn}>Yours</Text> : null}
              </Pressable>
            ))}
          </View>
        ) : null}
        {paths.kind === 'items' && paths.items.length > 0 ? (
          <ScrollView
            style={[styles.commands, styles.paths]}
            keyboardShouldPersistTaps="handled"
            accessibilityRole="menu"
            accessibilityLabel="Files in this chat's folder"
          >
            {paths.items.map((p) => (
              <Pressable
                key={p.insert}
                accessibilityRole="menuitem"
                accessibilityLabel={`${p.isDir ? 'Folder' : 'File'} ${p.path}`}
                onPress={() => pickPath(p)}
                style={({ pressed }) => [styles.command, pressed && { backgroundColor: t.raised }]}
              >
                <Text style={styles.commandName}>{p.label}</Text>
                <Text numberOfLines={1} ellipsizeMode="head" style={styles.commandDesc}>
                  {p.path.replace(/\/$/, '').includes('/') ? p.path : ''}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : paths.kind === 'needs-session' ? (
          <Text accessibilityLiveRegion="polite" style={styles.pathHint}>Send a message first. Then type @ to pick files from this chat’s folder.</Text>
        ) : paths.kind === 'outside' ? (
          <Text accessibilityLiveRegion="polite" style={styles.pathHint}>@ lists files inside this chat’s folder only.</Text>
        ) : null}
        {queued.length > 0 ? (
          <View style={styles.queued} accessibilityLabel={`${queued.length} queued`}>
            {queued.map((q, i) => (
              <View key={`${i}-${q}`} style={styles.queuedRow}>
                <Text style={styles.queuedLabel}>Queued</Text>
                <Text numberOfLines={1} style={styles.queuedText}>
                  {q}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Take back queued message: ${q}`}
                  hitSlop={12}
                  onPress={() => takeBack(i)}
                  style={styles.queuedRemove}
                >
                  <Text style={styles.fileRemove}>✕</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        <DeliveryNotice delivery={delivery} onCheck={checkDelivery} onResend={resendDelivery} onEdit={editDelivery} />
        {held !== undefined ? (
          <View style={styles.queuedRow}>
            <Text style={styles.queuedLabel}>Sends when reconnected</Text>
            <Text numberOfLines={1} style={styles.queuedText}>
              {held}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Take back the message waiting to send: ${held}`}
              hitSlop={12}
              onPress={takeBackHeld}
              style={styles.queuedRemove}
            >
              <Text style={styles.fileRemove}>✕</Text>
            </Pressable>
          </View>
        ) : null}
        {state.reconnecting ? (
          <View accessibilityLiveRegion="polite" style={styles.keptLine}>
            <View style={styles.reconnectingDot} />
            <Text style={styles.keptText}>Reconnecting… your message is kept</Text>
          </View>
        ) : null}
        {steerError ? (
          <Text accessibilityRole="alert" style={styles.composerError}>
            {steerError}
          </Text>
        ) : null}
        {state.busy && canSend && state.reconnecting ? (
          // The connection is down: no steering over it. One message can wait for it instead.
          // Picked files can't wait with it (D90): the plain reconnecting line shows, and they send once it's back.
          held !== undefined || (files.length > 0 && queued.length === 0) ? null : queued.length > 0 ? (
            // Messages already queued go first, so this one joins them instead of jumping ahead.
            <View style={styles.busyActions}>
              <Text style={styles.busyHint}>Connection is down</Text>
              <Button label="Queue" compact onPress={queueDraft} accessibilityLabel="Queue: send after the messages already waiting" />
            </View>
          ) : (
            <View style={styles.busyActions}>
              <Text style={styles.busyHint}>Connection is down</Text>
              <Button label="Send when reconnected" compact onPress={holdDraft} accessibilityLabel="Send when reconnected: sends once the connection is back and the agent is free" />
            </View>
          )
        ) : state.busy && canSend ? (
          <View style={styles.busyActions}>
            <Text style={styles.busyHint}>While it works</Text>
            {chats.canSteer ? (
              <Button
                label="Steer"
                variant="secondary"
                compact
                onPress={steerDraft}
                accessibilityLabel="Steer: add this to the running turn without stopping it"
              />
            ) : null}
            <Button label="Queue" compact onPress={queueDraft} accessibilityLabel="Queue: send after this turn" />
          </View>
        ) : null}
        {!acts.composer ? (
          <View style={styles.jobReply}>
            <Text style={styles.jobReplyText}>{JOB_CHAT_NOTE}</Text>
            {replyError ? (
              <Text accessibilityRole="alert" style={styles.composerError}>
                {replyError}
              </Text>
            ) : null}
            <Button
              label="Reply"
              busy={replying}
              disabled={!acts.replyReady || replying}
              onPress={() => void replyToJob()}
              accessibilityLabel={acts.replyReady ? 'Reply in a new chat with this result quoted' : 'Reply, waiting for the result to load'}
            />
          </View>
        ) : (
        <View style={styles.composer}>
          <MenuView actions={menuActions} onPressAction={({ nativeEvent }) => onMenu(nativeEvent.event)}>
            <View accessible accessibilityRole="button" accessibilityLabel="Attach, model, context and share" style={styles.more}>
              <PlusIcon color={t.text} />
            </View>
          </MenuView>
          <TextInput
            ref={input}
            value={draft}
            onChangeText={onChangeDraft}
            placeholder={dictation.listening ? 'Listening…' : 'Message your agent'}
            placeholderTextColor={t.muted}
            accessibilityLabel="Message your agent"
            onFocus={() => {
              inputFocused.current = true;
              // Typing into a chat makes it the focused one, so Cmd-Return sends what is being typed; never while the
              // other pane's sheet is up, which keeps the focus until it closes.
              if (split && composerTakesFocus(cursorPane)) split.onFocus();
            }}
            onBlur={() => {
              inputFocused.current = false;
            }}
            multiline
            style={styles.input}
          />
          {state.busy ? (
            <Button label="Stop" compact onPress={stop} accessibilityLabel="Stop the run" />
          ) : dictation.listening || (canDictate && !canSend) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={dictation.listening ? 'Stop dictation' : 'Dictate a message'}
              accessibilityHint={dictation.listening ? undefined : 'Speech is turned into text on this device'}
              onPress={toggleDictation}
              style={({ pressed }) => [styles.mic, dictation.listening && styles.micOn, pressed && styles.pressed]}
            >
              {dictation.listening ? <StopIcon color={t.scheme === 'light' ? '#FFFFFF' : t.bg} /> : <MicIcon color={t.text} />}
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send"
              accessibilityState={{ disabled: !canSend }}
              disabled={!canSend}
              onPress={() => send()}
              style={({ pressed }) => [styles.send, { opacity: canSend ? 1 : 0.4 }, pressed && styles.pressed]}
            >
              <Text style={styles.sendArrow} maxFontSizeMultiplier={1.2}>
                ↑
              </Text>
            </Pressable>
          )}
        </View>
        )}
      </View>
      <ApprovalSheet
        approval={host && sheetAllowed ? (sheetItem?.approval ?? null) : null}
        sending={sheetItem?.status === 'sending'}
        host={host?.text ?? ''}
        folder={sheetFolder}
        home={home}
        chatId={id}
        chat={split?.shown ? title || 'Chat' : undefined}
        centerX={split?.shown ? split.sheetCenterX : undefined}
        onChoose={(choice, displayed) => {
          // Only this pane's sheet, while it may be on screen, and only the request it is showing (D114).
          // Never from a shrunk card, or a hold that lands as the card shrinks away (D146).
          const target = sheetChoiceTarget(displayed, sheetItem, sheetAllowed, readShrink(), shrinkKey);
          if (!target) return;
          // Allow already confirmed with its own haptic in the hold button.
          if (choice === 'deny') {
            haptic.light();
            return void chats.resolve(id, target.id, choice);
          }
          // D53: with the setting on, Allow goes to the server only after the device confirms who is holding it.
          // The card may shrink while the device check is up: asked again once it answers (D146).
          const item = target;
          void allowWhenConfirmed({
            confirm: confirmAllow,
            stillMayAnswer: () => mayAnswer(readShrink(), shrinkKey(item)),
            send: () => chats.resolve(id, item.id, choice),
            refused: () => haptic.error(),
          });
        }}
        onDismiss={() => sheetItem && dismiss(sheetItem.id)}
        onShrink={() => {
          if (!sheetItem) return;
          haptic.light();
          const key = shrinkKey(sheetItem);
          updateShrink((s) => shrink(s, key, 'approval'));
        }}
        onGone={() => {
          const owed = cursorBack.current;
          cursorBack.current = false;
          // Only while this pane is still the focused one and the other pane's sheet has not come up (D114).
          if (cursorBackAfterSheet({ ...cursorPane, owed })) input.current?.focus();
        }}
      />
      <ActiveChatsSheet
        visible={sheet === 'active'}
        currentId={id}
        onClose={() => setSheet(null)}
        onOpen={(other, otherTitle) => onOpenChat?.(other, otherTitle)}
      />
      <ContextSheet id={id} visible={sheet === 'context'} onClose={() => setSheet(null)} limit={limit} />
    </KeyboardAvoidingView>
    </FileLinksContext.Provider>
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
    titleBarWithToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 8, paddingRight: 8 },
    titleBarTextQuiet: { color: t.muted },
    titleTarget: { flex: 1, minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
    // Two chats on screen: a short accent bar under the focused chat's title; the other's title is quieter.
    focusBar: { position: 'absolute', left: 12, bottom: 2, width: 28, height: 3, borderRadius: 2, backgroundColor: 'transparent' },
    focusBarOn: { backgroundColor: t.accent },
    listToggle: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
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
    waitLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 4 },
    waitLineText: { flex: 1, fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.muted },
    reconnectingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amberOutline },
    reconnectingText: { flex: 1, fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.text },
    body: { flex: 1 },
    loading: { marginTop: 32 },
    empty: { flexGrow: 1, justifyContent: 'center', gap: 10, paddingVertical: 24 },
    emptyTitle: { fontFamily: font.heavy, fontSize: 24, lineHeight: 30, color: t.text, letterSpacing: -0.4 },
    emptyBody: { fontSize: 15, lineHeight: 22, color: t.muted },
    starters: { gap: 8, marginTop: 12 },
    starter: {
      alignSelf: 'flex-start',
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: radius.button,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.surface,
    },
    starterText: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    jump: {
      position: 'absolute',
      alignSelf: 'center',
      bottom: 12,
      minHeight: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      justifyContent: 'center',
      backgroundColor: t.raised,
      borderWidth: 1,
      borderColor: t.border,
    },
    jumpText: { fontFamily: font.bold, fontSize: 14, color: t.text },
    composerWrap: {
      paddingTop: 10,
      gap: 8,
      backgroundColor: t.bg,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.divider,
    },
    composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    busyActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 },
    busyHint: { flex: 1, fontSize: 13, color: t.muted },
    commands: { borderRadius: radius.card, backgroundColor: t.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.divider, overflow: 'hidden' },
    command: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 14 },
    commandName: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    commandDesc: { flex: 1, fontSize: 13, color: t.muted },
    commandOwn: { fontFamily: font.bold, fontSize: 11, color: t.accent },
    paths: { maxHeight: 44 * 6 },
    pathHint: { fontSize: 13, color: t.muted, paddingHorizontal: 4 },
    queued: { gap: 6 },
    keptLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
    keptText: { flex: 1, fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.muted },
    dock: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingLeft: 14,
      paddingRight: 6,
      paddingVertical: 6,
      borderRadius: radius.card,
      borderWidth: 1,
      borderColor: t.amberBorder,
      backgroundColor: t.amberBg,
    },
    dockDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.amber },
    dockText: { flex: 1, fontFamily: font.semibold, fontSize: 14, lineHeight: 20, color: t.text },
    refreshHint: {
      position: 'absolute',
      top: 8,
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: t.chipBg,
      pointerEvents: 'none',
    },
    refreshHintText: { fontFamily: font.medium, fontSize: 12, color: t.muted },
    queuedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, paddingLeft: 12, paddingRight: 4, borderRadius: 18, backgroundColor: t.chipBg },
    queuedLabel: { fontFamily: font.bold, fontSize: 12, color: t.muted },
    queuedText: { flex: 1, fontSize: 13, color: t.text },
    queuedRemove: { minWidth: 44, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
    composerError: { fontSize: 13, lineHeight: 18, color: t.error, paddingHorizontal: 4 },
    files: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    file: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      maxWidth: '100%',
      minHeight: 36,
      paddingLeft: 12,
      paddingRight: 10,
      borderRadius: 18,
      backgroundColor: t.chipBg,
    },
    fileName: { flexShrink: 1, fontFamily: font.semibold, fontSize: 13, color: t.text },
    fileSize: { fontSize: 13, color: t.muted },
    fileRemove: { fontSize: 13, color: t.muted },
    putBack: { minHeight: 36, justifyContent: 'center' },
    putBackText: { fontFamily: font.semibold, fontSize: 13, color: t.link },
    jobReply: { gap: 10, padding: 12, paddingLeft: 14, borderRadius: radius.card, backgroundColor: t.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.divider },
    jobReplyText: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.text },
    pasteOffer: { gap: 10, padding: 12, paddingLeft: 14, borderRadius: radius.card, backgroundColor: t.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.divider },
    pasteOfferText: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: t.text },
    pasteOfferActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 },
    more: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.raised,
    },
    mic: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: t.raised },
    micOn: { backgroundColor: t.accent },
    pressed: { opacity: 0.8, transform: [{ scale: 0.97 }] },
    reconnectingAction: { minHeight: 32, justifyContent: 'center' },
    reconnectingActionText: { fontFamily: font.bold, fontSize: 13, color: t.link },
    input: {
      flex: 1,
      maxHeight: 140,
      minHeight: 44,
      borderWidth: 1,
      borderColor: t.controlBorder,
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

