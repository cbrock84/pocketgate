/**
 * The seam between screens and a Hermes server.
 *
 * Three implementations: `DashboardClient` (the Hermes dashboard, D11),
 * `HermesClient` (the gateway API server, "Basic" mode), and `DemoGateway` (canned, offline, for App Review and first-run exploration).
 * Screens only see this interface, so demo mode exercises the same UI paths.
 */

import type { Effort, EffortReading } from './modelPicker';
import type { PathItem } from './atPaths';
import type { FileContent, FolderEntry } from './chatFiles';
import type { ApprovalPolicy } from './approvalPolicy';
import type { EditTarget, ReplyAddress, ReplyTarget, TurnAddress } from './editResend';
import type { CommandResult, SlashCommand } from './slashCommands';
import type { ContextUsage } from './contextUsage';
import type { HostAlertsSource } from './hostAlerts';
import type { GatewayVersions } from './updates';
import type { GatewayFolder } from './folderChange';
import type { ProfileRoster } from './hermesProfiles';
import type { Agent, AgentRoster } from './agents';

import type { ApprovalChoice, ApprovalRequest, ChatEvent, PromptAnswer, PromptRequest } from './events';
import type { ServerSource } from './serverStats';

export interface SessionSummary {
  id: string;
  title: string | null;
  preview: string | null;
  /** The newest reply, shortened, when the gateway reports it (Hermes 1.0 gateway sessions). */
  lastReply?: string;
  /** Unix seconds. */
  lastActive: number | null;
  messageCount: number | null;
  /**
   * Tool calls in the chat (Hermes's `tool_call_count`), when the list row carries it (Hermes 1.0;
   * not 0.23). For a compressed chat Hermes lists its current part, as it does `message_count` (D117).
   */
  toolCalls?: number;
  /** The chat's working folder (the row's `cwd`), only when it passes `usableFolder`. Held in memory only, never saved (D118). */
  folder?: string;
  /** Where the chat was started (the row's `source`), lower-cased, only when it is a plain platform word (D117). */
  source?: string;
}

export interface HistoryMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  toolName?: string;
  /**
   * A turn Hermes stored as failed (`display_kind: failed_turn`): its `error_surface` code, or '' when it names
   * none. Such a row is the failure's notice, not the agent's reply; a scheduled job's run stores its
   * `cron_session_read_only` refusal this way (D145).
   */
  failedCode?: string;
}

export interface ConnectionReport {
  ok: boolean;
  /** Feature flags from `/v1/capabilities`, when the server returned them. */
  features: Record<string, boolean>;
  missing: string[];
  message: string;
}

export interface StreamHandle {
  /** Resolves when the stream closes, for any reason. */
  done: Promise<void>;
  /** Stops watching. On the runs transport the run keeps going on the gateway. */
  abort(): void;
  /** Reconnect now instead of waiting out the retry delay (the app came to the foreground). */
  wake?(): void;
}

/** A session the server is running right now, whoever started it. */
export interface LiveSession {
  /** Stored session id, as the Chats list shows it. */
  sessionId: string;
  /** True when the run is waiting on the person. */
  waiting: boolean;
}

/** A file picked on the phone, sent with the next message. `base64` is the file's bytes. */
export interface Attachment {
  kind: 'image' | 'pdf' | 'file';
  name: string;
  mime: string;
  base64: string;
  bytes: number;
}

export interface ModelChoice {
  model: string;
  provider: string;
  providerName: string;
  current: boolean;
  /** "$3 in · $15 out" per million tokens, when the server knows it. */
  price?: string;
}

export interface ModelList {
  model: string;
  provider: string;
  choices: ModelChoice[];
  /** `model`/`provider` are this chat's own (its live session was asked), not the gateway default. */
  forChat?: boolean;
  /** The current provider's model list was not available (cold cache), so "missing" can't be judged. */
  catalogUnknown?: boolean;
}

export type CheckStatus = 'ok' | 'failed' | 'skipped';

/** One line of the connection check: what was tried, and what to do when it failed. */
export interface CheckStep {
  id: 'address' | 'reach' | 'hermes' | 'signin' | 'live';
  label: string;
  status: CheckStatus;
  /** Plain-language cause and fix, for a failed step. */
  detail?: string;
}

export type CompressResult = { ok: true; usage?: ContextUsage } | { ok: false; message: string };

export type SteerResult = 'accepted' | 'ended' | 'unknown';

export interface Gateway {
  readonly kind: 'hermes' | 'demo';
  testConnection(): Promise<ConnectionReport>;
  listSessions(): Promise<SessionSummary[]>;
  /**
   * Scheduled jobs' runs, newest first (1.4 Inbox, D145): Hermes's `source=cron` rows, which
   * `listSessions` leaves out. Absent on a gateway with no such listing (Basic, the API server).
   */
  listJobResults?(): Promise<SessionSummary[]>;
  /**
   * A new chat. `like` names a chat it is made from (Edit as a new chat or Regenerate on a first message):
   * the new one is made with that chat's agent and stays bound to it (D150). The API server ignores it.
   */
  createSession(title?: string, like?: string): Promise<SessionSummary>;
  renameSession(id: string, title: string): Promise<void>;
  deleteSession(id: string): Promise<void>;
  getMessages(sessionId: string): Promise<HistoryMessage[]>;
  sendMessage(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    attachments?: readonly Attachment[],
    /**
     * Replace from here (D75): cut the chat before this stored user row, then send. Only when canReplace() said yes.
     * `submissionId` (D147): the prompt's own id, the same on a resend, for a gateway that drops a copy it already has.
     * `instruction` (D148): the chat's starting instruction, sent only to this gateway, by its own mechanism
     * (the API server's `instructions`, a gateway session's `api_text`); never added to the visible message.
     * A client given one says `instruction.carried` before it submits.
     */
    options?: { truncateBeforeRowId?: number; submissionId?: string; instruction?: string },
  ): StreamHandle;
  /**
   * True when this gateway is known to drop a resent prompt it already has, by the id sent with it (D147):
   * Hermes's gateway sessions (`submission_id`) and the API server's runs (`Idempotency-Key`). Absent or false: a resend may arrive twice.
   * `submissionId`: the prompt to be resent, where that changes the answer (a dashboard prompt whose images were staged on a connection since closed).
   */
  repeatSafe?(sessionId: string, submissionId?: string): boolean;
  stopRun(runId: string): Promise<void>;
  /**
   * Add a note to the running turn without stopping it (Hermes `session.steer`): the agent
   * reads it with its next tool result. 'accepted' reached the turn; 'ended' means the turn
   * finished first and the text should go as the next message; 'unknown' means it may have
   * reached the agent and must not be sent again.
   */
  steer?(runId: string, text: string): Promise<SteerResult>;
  /** The "/" commands this gateway runs for a phone, own first, approving ones left out. */
  commands?(): Promise<SlashCommand[]>;
  /** Run one; the result says what to show or send next. */
  runCommand?(sessionId: string, name: string, arg: string): Promise<CommandResult>;
  resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void>;
  /** Close any open connection. Called when the person switches gateways or signs out. */
  dispose?(): void;
  /**
   * Close an idle connection to save the battery; the next call opens it again (D122). A watched
   * gateway rests between checks. Never cuts a run being watched or a call still out.
   */
  rest?(): void;
  /** How hard the agent thinks in this chat (Hermes `reasoning`), or null when the gateway can't say. Dashboard and demo only. */
  getEffort?(sessionId: string): Promise<EffortReading | null>;
  /** Set this chat's reasoning level; never the gateway's default. */
  setEffort?(sessionId: string, effort: Effort): Promise<void>;
  /**
   * Files and folders in this chat's working folder that match an "@" query (1.2).
   * Null when the chat has no live session yet (the folder is not known without one).
   * Rejects when the gateway has no path completion; the app then stops asking.
   */
  completePath?(sessionId: string, query: string): Promise<PathItem[] | null>;
  /** Where an edited user message sits in the stored chat (1.2 edit and resend), or null when it reads differently there. */
  locateTurn?(sessionId: string, target: EditTarget, text: string): Promise<TurnAddress | null>;
  /**
   * A new chat holding the first `count` visible messages of this one; the original is untouched (D75).
   * `throughRowId` is the stored row those messages end at: a Hermes 1.0 gateway-mode session
   * branches through it instead of counting (D124), and refuses without one.
   */
  forkChat?(sessionId: string, count: number, throughRowId?: number | null): Promise<{ sessionId: string; title: string }>;
  /** Where an agent reply and the message that produced it sit in the stored chat (1.2.x branch and regenerate), or null when they read differently there. */
  locateReply?(sessionId: string, target: ReplyTarget): Promise<ReplyAddress | null>;
  /**
   * Whether forkChat can work for this chat, as far as the app knows without asking: false once
   * its gateway refused a branch in a way a second try would meet again (D124).
   */
  canFork?(sessionId: string): boolean;
  /** Whether this chat can be replaced from a message on (Hermes 1.0 or later, not a gateway-mode session; D75). */
  canReplace?(sessionId: string): Promise<boolean>;
  /** The chat's working folder on the gateway (1.2 Files), or null when Hermes does not say. */
  chatFolder?(sessionId: string): Promise<string | null>;
  /**
   * The home folder of the account Hermes runs as, only when the gateway itself
   * reports it. Used for nothing but showing "~" in a folder path (1.3); a
   * gateway that does not say leaves this out, and paths stay in full.
   */
  homeFolder?(): Promise<string | null>;
  /**
   * Folders directly inside `path` on the gateway, for the Change folder picker (1.3, D115).
   * Refuses the root of the gateway or a drive, and anything that is not an absolute path.
   */
  gatewayFolders?(path: string): Promise<GatewayFolder[]>;
  /**
   * Move this chat to another working folder; the next turns run there (1.3, D115). Resolves
   * with the folder Hermes now reports. Refused while a turn runs, and on gateway-mode sessions.
   */
  setChatFolder?(sessionId: string, path: string): Promise<string>;
  /** Whether setChatFolder can work for this chat, as far as the app knows without asking (false once known to be a gateway-mode session). */
  canSetFolder?(sessionId: string): boolean;
  /**
   * Whether setChatFolder can work for this chat, asked when the Change folder sheet opens. Never
   * resumes or sends anything (a resume can auto-continue an interrupted turn): false only when a
   * resume answer already held says gateway mode; true when legacy or unknown, and setChatFolder refuses then.
   */
  folderChangeAvailable?(sessionId: string): Promise<boolean>;
  /** The Hermes profiles on this gateway and which one the Chats list shows (1.3, D116). Read-only. */
  profiles?(): Promise<ProfileRoster>;
  /**
   * The agents on this gateway: each Hermes profile with its own ongoing chat (1.4 Agents, D150).
   * Absent where the gateway can't list them (Basic, the API server).
   */
  agents?(): Promise<AgentRoster>;
  /**
   * The agent's ongoing chat, made when it has none yet; resolves with its stored id. From then on
   * every call for that chat names the agent's profile (D150).
   */
  openAgentChat?(agent: Agent): Promise<string>;
  /**
   * The agent a chat belongs to when it is not the gateway's own (D150), or null. Such a chat offers no
   * Branch, Edit as a new chat, Regenerate as a new chat or Rename: Chats lists only the gateway's own
   * agent's chats, so a copy could not be found again, and a rename would change the title Hermes finds
   * the agent's chat by.
   */
  agentOf?(sessionId: string): string | null;
  /** One folder inside the chat's folder; `rel` "" is the folder itself. Read-only. */
  listFolder?(sessionId: string, rel: string): Promise<FolderEntry[]>;
  /** A file inside the chat's folder, as text, or a note that it is binary. */
  readFile?(sessionId: string, rel: string): Promise<FileContent>;
  /** A file inside the chat's folder as a data: URL, within the gateway's size cap (images, PDFs, Save to Files). */
  fileDataUrl?(sessionId: string, rel: string): Promise<string>;
  /** How the gateway handles risky commands; read only, never set from the app (D69). */
  getApprovalPolicy?(): Promise<ApprovalPolicy>;
  /** The full stored record of one chat as JSON text (1.2 export). Dashboard and demo only. */
  exportSession?(sessionId: string): Promise<string>;
  /** Full-text search of stored sessions. Only the dashboard offers it (D11). */
  searchSessions?(query: string): Promise<SessionSummary[]>;
  /** Host stats, usage, scheduled jobs and status for the Server tab (D43). Dashboard and demo only. */
  readonly server?: ServerSource;
  /**
   * Answer a question, a secret or sudo request, or skip a prompt the app cannot draw. Resolves to
   * 'expired' when the gateway says it had already stopped waiting, so the answer never reached the agent.
   */
  answerPrompt?(prompt: PromptRequest, answer: PromptAnswer): Promise<'expired' | void>;
  /** Sessions the server is running now. Lets a reopened app find runs that wait on the person. */
  liveSessions?(): Promise<LiveSession[]>;
  /** Watch a run this app did not start (or lost when it was closed). Ends at once when nothing is running. */
  attach?(sessionId: string, onEvent: (event: ChatEvent) => void): StreamHandle;
  /** Models the server can use for this chat. */
  listModels?(sessionId: string): Promise<ModelList>;
  /** Switch this chat's model. Never changes the server's default. */
  setModel?(
    sessionId: string,
    choice: Pick<ModelChoice, 'model' | 'provider'>,
    confirmExpensive?: boolean,
  ): Promise<{ needsConfirm?: string; warning?: string }>;
  /** How full this chat's context is. Null when the gateway has no figures for it. */
  contextUsage?(sessionId: string): Promise<ContextUsage | null>;
  /** Ask the gateway to summarize older turns so the chat has room again. */
  compress?(sessionId: string): Promise<CompressResult>;
  /** True when messages can carry files. */
  readonly attachments?: boolean;
  /** Step-by-step connection check, each failure with its cause. */
  diagnose?(): Promise<CheckStep[]>;
  /** The Hermes and Pocketgate plugin versions the gateway reports, for the out-of-date notice. */
  versions?(): Promise<GatewayVersions>;
  /** The Pocketgate plugin's alert settings on the host (D59). Dashboard and demo only. */
  readonly hostAlerts?: HostAlertsSource;
}

/** Features the chat flow depends on. Missing ones are reported, not fatal. */
export const REQUIRED_FEATURES = ['session_chat_stream', 'run_approval', 'run_stop'] as const;
