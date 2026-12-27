/**
 * Client for the Hermes dashboard (D11): bearer REST for lists and transcripts,
 * JSON-RPC over `wss://…/api/ws` for chat, approvals and stop.
 *
 * Wire shapes are read from Hermes source (tui_gateway/contracts, hermes_cli/
 * web_routers) at commit 254349e4; see docs/dashboard-plan.md. Not yet run
 * against a live dashboard.
 *
 * A chat turn: `session.resume` (stored id → runtime id), `prompt.submit`, then
 * events for that runtime id until `message.complete`. Approvals arrive as
 * server requests and are answered with a JSON-RPC response. When the socket
 * drops, the client reconnects and asks `session.events.since` for what it
 * missed; when the server no longer has those events, it re-attaches and the
 * stored transcript is reloaded when the turn ends (as D9 does).
 *
 * Hermes 1.0's default `dashboard.sessions: gateway` relays the socket to the
 * gateway (D86). There prompts carry `prompt_id` and are answered with
 * `approval.respond` / `clarify.respond` naming the run's `execution_generation`,
 * a resume lists what waits as `prompts`, and a replay may say `snapshot_required`.
 * Read from hermes-agent main c8187f24 (canonical_sessions.py), not run live.
 */

import { locateReply, locateTurn, parseTranscriptRows, type EditTarget, type ReplyAddress, type ReplyTarget, type TranscriptRow, type TurnAddress } from './editResend';
import { parseApprovalPolicy, type ApprovalPolicy } from './approvalPolicy';
import {
  branchMutateParams,
  branchReceipt,
  branchRefusalText,
  newBranchRequestId,
  NO_ROW_TO_COPY,
  refusalFences,
  refusalReason,
  refusalStopsBranching,
  snapshotFences,
  type BranchFences,
} from './gatewayBranch';
import { editRefusalText, editWentStale, newEditRequestId, readEditSnapshot, withEditIdentity, type EditIdentity } from './sessionEdit';
import { completionWord, parsePathItems, type PathItem } from './atPaths';
import { joinFolder, usableFolder, parseFileText, parseListing, type FileContent, type FolderEntry } from './chatFiles';
import { parseTodos } from './todos';
import { readableAnswer } from './questions';
import { parseEffort, type Effort, type EffortReading } from './modelPicker';
import { parseContextUsage, type ContextUsage } from './contextUsage';
import { checkDashboard } from './diagnostics';
import { logsPath, parseConnectors, parseLimits, parseLogs, parseModels, parseProviders, parseSkills, type GatewayInfoSource } from './gatewayInfo';
import { parseAlertsView, parseCapabilities, versionAtLeast, type HostAlertsSource } from './hostAlerts';
import type {
  ApprovalChoice,
  ApprovalRequest,
  ChatEvent,
  ClarifyQuestion,
  PromptAnswer,
  PromptKind,
  PromptRequest,
  TerminalStatus,
} from './events';
import type {
  Attachment,
  CheckStep,
  ConnectionReport,
  Gateway,
  HistoryMessage,
  LiveSession,
  ModelChoice,
  ModelList,
  SessionSummary,
  SteerResult,
  StreamHandle,
} from './gateway';
import { SignInExpired, type DashboardLogin } from './dashboardAuth';
import { waitLineFor } from './waitLine';
import type { GatewayVersions } from './updates';
import { FOLDER_CHANGE_UNAVAILABLE, folderChangeRefusal, gatewayFolders, planFolderChange, type GatewayFolder } from './folderChange';
import { parseProfileRoster, type ProfileRoster } from './hermesProfiles';
import { canonicalChatId, CANONICAL_CHAT_TITLE, parseAgentRoster, shownTitle, type Agent, type AgentRoster } from './agents';
import { ChatProfiles, type ChatProfileStore } from './chatProfiles';
import { JOB_READ_ONLY_CODE } from './jobInbox';
import { HermesError, Waker, toHistoryMessage, toSessionSummary, type FetchLike } from './hermesClient';
import {
  parseCronJobs,
  parseStatus,
  parseSystemStats,
  parseUsage,
  type ServerSource,
} from './serverStats';
import {
  ControlUnavailable,
  createBody,
  parseCancel,
  parseDeliveryTargets,
  parseJob,
  parseJobList,
  parseJobRuns,
  profileQuery,
  jobNotFound,
  NOT_JSON,
  notJsonPage,
  routeMissing,
  UPDATABLE_FIELDS,
  type CronJobDetail,
  type CronJobsSource,
  type JobRef,
} from './cronJobs';
import {
  boardQuery,
  boardRefusal,
  createTaskBody,
  KANBAN_OFF,
  kanbanMissing,
  kanbanTurnedOff,
  parseBoard,
  parseBoards,
  parseOrchestration,
  parseReturnedTask,
  parseTaskDetail,
  TASK_GONE,
  taskNotFound,
  taskPatchProblem,
  type KanbanOrchestration,
  type KanbanSource,
  type KanbanTask,
} from './kanban';
import { BLOCKED_COMMANDS, parseCatalog, parseDirective, parseRoutes, resolveRoute, splitCommand, type CommandResult, type CommandRoutes, type SlashCommand } from './slashCommands';
import { startsAsCommand, withInstruction } from './startInstruction';
import { RpcError, RpcRefused, RpcSocket, type OpenSocket, type RpcEvent, type ServerRequest } from './rpcSocket';

/** Kanban's offer and orchestration settings, read together (D141, D144). */
interface KanbanProbe {
  at: number;
  offered: Promise<boolean>;
  orchestration: Promise<KanbanOrchestration | null>;
}

export interface DashboardClientOptions {
  baseUrl: string;
  /**
   * The dashboard's deployment session token, for a dashboard bound to loopback
   * (behind `tailscale serve`). Sent only to `baseUrl`.
   */
  token?: string;
  /** A signed-in session, for a gated dashboard (D13). Takes the place of `token`. */
  login?: DashboardLogin;
  fetch: FetchLike;
  openSocket: OpenSocket;
  retryDelaysMs?: readonly number[];
  timers?: { readyMs: number; callMs: number };
  /** Where this gateway's chat-to-profile bindings are kept between launches (D150). Memory only without it. */
  chatProfiles?: ChatProfileStore;
}

/** A job call answered 404 "Job not found". */
const JOB_GONE = 'This job is no longer on the gateway. Pull to refresh the list.';
/** A Hermes older than the socket roster (no `profiles.list`). */
const AGENTS_UNAVAILABLE = 'This gateway’s Hermes doesn’t list its agents. Agents needs Hermes 1.0 or later.';
/** The dashboard did not say which profile is its own, and no earlier read did. */
const AGENTS_HOME_UNKNOWN =
  'Couldn’t load agents: your gateway didn’t say which agent is its own, so Pocketgate can’t tell which chats belong where. Pull to refresh to try again; if it keeps happening, check that the Hermes dashboard is running.';
/** A profile the gateway lists but does not serve: a frame naming it is refused (`profile_mismatch`). */
const AGENT_NOT_SERVED =
  'This agent isn’t running on your gateway, so its chat can’t be opened from Pocketgate. Start that profile on your gateway, then pull to refresh.';
/** A call on a client closed by a gateway switch or sign-out. */
const DISPOSED_MESSAGE = 'This gateway was closed. Open it again from Settings.';
const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const;
const MAX_RECONNECT_FAILURES = 45;
const APPROVAL_CHOICES: readonly ApprovalChoice[] = ['once', 'session', 'always', 'deny'];
/** A tool's arguments or output kept for the steps row; longer text is cut with a note. */
const DETAIL_LIMIT = 20000;
/** Uploads ride the socket as base64; a slow phone link needs longer than a normal call. */
const UPLOAD_TIMEOUT_MS = 120000;
/** A folder listing is advisory: give up quickly rather than hold the list open. */
const PATH_TIMEOUT_MS = 4000;
const PROMPT_KINDS: Readonly<Record<string, PromptKind>> = { clarify: 'clarify', secret: 'secret', sudo: 'sudo' };

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function terminalOf(status: unknown): TerminalStatus {
  if (status === 'error') return 'failed';
  if (status === 'interrupted') return 'interrupted';
  return 'completed';
}

function approvalOf(request: ServerRequest): ApprovalRequest {
  const p = request.params;
  const offered = Array.isArray(p.choices)
    ? p.choices.filter((c): c is ApprovalChoice => APPROVAL_CHOICES.includes(c as ApprovalChoice))
    : [];
  const approval: ApprovalRequest = {
    runId: str(p.session_id) ?? '',
    requestId: request.id,
    choices: offered.length > 0 ? offered : ['once', 'deny'],
  };
  const command = str(p.command);
  const description = str(p.description);
  if (command) approval.command = command;
  if (description) approval.description = description;
  return approval;
}

function clip(text: string | undefined): string | undefined {
  if (text === undefined || text === '') return undefined;
  return text.length > DETAIL_LIMIT ? `${text.slice(0, DETAIL_LIMIT)}\n… ${text.length - DETAIL_LIMIT} more characters on your gateway` : text;
}

function detailText(value: unknown): string | undefined {
  if (typeof value === 'string') return clip(value);
  if (value === null || value === undefined) return undefined;
  try {
    return clip(JSON.stringify(value, null, 2));
  } catch {
    return undefined;
  }
}

function questionsOf(p: Json): ClarifyQuestion[] {
  const rows = Array.isArray(p.questions) ? p.questions : [];
  const out: ClarifyQuestion[] = [];
  rows.forEach((raw, i) => {
    const q = obj(raw);
    const question = str(q.question);
    if (!question) return;
    out.push({
      qid: str(q.qid) ?? `q${i + 1}`,
      question,
      choices: Array.isArray(q.choices) ? q.choices.filter((c): c is string => typeof c === 'string') : [],
      multi: q.multi_select === true,
    });
  });
  // Older servers ask one question with flat fields.
  const single = str(p.question);
  if (out.length === 0 && single) {
    out.push({ qid: 'q1', question: single, choices: Array.isArray(p.choices) ? p.choices.filter((c): c is string => typeof c === 'string') : [], multi: false });
  }
  return out;
}

/**
 * The one `answer` string that `clarify.respond` carries (gateway sessions and
 * older event-style servers both take a single answer per prompt id). One
 * question sends its answer as typed or picked. Several questions in one prompt
 * send every answer, each after its question on its own line, instead of only
 * the first; one left blank says so. Nothing answered at all is the documented
 * skip: an empty string.
 */
export function singleAnswer(prompt: PromptRequest, answer: PromptAnswer): string {
  if (answer.kind === 'value') return answer.value;
  if (answer.kind !== 'clarify') return '';
  const questions = prompt.questions ?? [];
  if (questions.length <= 1) {
    const qid = questions[0]?.qid;
    return (qid !== undefined ? answer.answers[qid] : undefined) ?? Object.values(answer.answers)[0] ?? '';
  }
  const given = questions.map((q) => answer.answers[q.qid] ?? null);
  if (given.every((a) => a === null || a.trim() === '')) return '';
  // A multi-select part is sent alone as a JSON list (clarifyValue); inside this text it reads as words.
  return questions.map((q, i) => `${q.question}\n${readableAnswer(q, given[i]?.trim() ?? '') || '(no answer)'}`).join('\n\n');
}

/** A server request other than an approval, as the card the chat shows. */
export function promptOf(request: ServerRequest): PromptRequest {
  const p = request.params;
  const base = { runId: str(p.session_id) ?? '', requestId: request.id };
  const kind = PROMPT_KINDS[request.method];
  if (kind === 'clarify') {
    const questions = questionsOf(p);
    // A question frame with nothing to ask cannot be drawn; offer the way out instead.
    return questions.length > 0 ? { ...base, kind, questions } : { ...base, kind: 'unsupported', label: request.method };
  }
  if (kind === 'secret') {
    const prompt: PromptRequest = { ...base, kind };
    const label = str(p.prompt);
    const envVar = str(p.env_var);
    if (label) prompt.label = label;
    if (envVar) prompt.envVar = envVar;
    return prompt;
  }
  if (kind === 'sudo') {
    const prompt: PromptRequest = { ...base, kind };
    const command = str(p.command);
    if (command) prompt.label = command;
    return prompt;
  }
  return { ...base, kind: 'unsupported', label: request.method };
}

/** Map one dashboard event for the turn being watched. `null` means not shown. */
export function toTurnEvent(event: RpcEvent): ChatEvent | null {
  const p = event.payload;
  switch (event.type) {
    case 'message.delta': {
      const text = str(p.text);
      return text ? { type: 'assistant.delta', runId: event.sessionId, delta: text } : null;
    }
    case 'reasoning.delta':
    case 'reasoning.available': {
      const text = str(p.text);
      return text ? { type: 'assistant.reasoning', runId: event.sessionId, delta: text } : null;
    }
    case 'tool.start': {
      const started: ChatEvent = { type: 'tool.started', runId: event.sessionId, tool: str(p.name) ?? 'tool', preview: str(p.preview) ?? str(p.context) };
      const toolId = str(p.tool_id);
      const input = clip(str(p.args_text)) ?? (Object.keys(obj(p.args)).length > 0 ? detailText(p.args) : undefined);
      if (toolId) started.toolId = toolId;
      if (input) started.input = input;
      return started;
    }
    case 'tool.complete': {
      const completed: ChatEvent = {
        type: 'tool.completed',
        runId: event.sessionId,
        tool: str(p.name) ?? 'tool',
        preview: str(p.summary),
        failed: false,
      };
      const toolId = str(p.tool_id);
      const output = clip(str(p.inline_diff)) ?? clip(str(p.result_text)) ?? detailText(p.result);
      if (toolId) completed.toolId = toolId;
      if (output) completed.output = output;
      if (typeof p.duration_s === 'number') completed.seconds = p.duration_s;
      return completed;
    }
    case 'session.title': {
      // An agent's ongoing chat is shown by the agent's name, never its wire title (D150).
      const title = shownTitle(str(p.title));
      return title ? { type: 'session.title', title } : null;
    }
    case 'status.update': {
      const line = waitLineFor(str(p.kind) ?? 'status', str(p.text) ?? '');
      return line === null ? null : { type: 'status', runId: event.sessionId, line };
    }
    case 'thinking.delta': {
      const line = waitLineFor('thinking', str(p.text) ?? '');
      return line === null ? null : { type: 'status', runId: event.sessionId, line };
    }
    case 'todo.updated':
      return { type: 'todo.updated', todos: parseTodos(p.todos), revision: typeof p.revision === 'number' ? p.revision : 0 };
    case 'request.cancel': {
      const id = str(p.id);
      return id ? { type: 'prompt.cancelled', requestIds: [id] } : null;
    }
    case 'approval.cancelled': {
      const ids = Array.isArray(p.request_ids) ? p.request_ids.filter((x): x is string => typeof x === 'string') : [];
      return ids.length > 0 ? { type: 'prompt.cancelled', requestIds: ids } : null;
    }
    default:
      return null;
  }
}

interface Submit {
  text: string;
  attachments: readonly Attachment[];
  /** Replace from here: Hermes cuts the chat before this stored user row (destructive; confirmed by the person). */
  truncateBeforeRowId?: number;
  /** The prompt's own id (D147), sent as `submission_id` where the gateway keeps it; the same on a resend. */
  submissionId?: string;
  /** The chat's starting instruction (D148), sent as `api_text` to a gateway session only. */
  instruction?: string;
}

/** Prompts whose staging is remembered for a resend (D147). */
const STAGED_PROMPTS = 16;

/** How long a folder change waits after Hermes schedules an interrupted reply to continue (it waits up to 120 s). */
const CONTINUE_HOLD_MS = 150_000;

export class DashboardClient implements Gateway {
  readonly kind = 'hermes' as const;
  private readonly baseUrl: string;
  private readonly wsBase: string;
  private readonly retryDelays: readonly number[];
  private socket: RpcSocket | null = null;
  private connecting: Promise<RpcSocket> | null = null;
  /** Set by dispose(); a disposed client opens no socket, even one already on its way. */
  private disposed = false;
  /** Runs being watched (sent or attached), which use the socket until they end; `rest` leaves it open while any is. */
  private turns = 0;
  /**
   * Approvals that arrived as `approval.request` events (Hermes 0.21), by request id, with the
   * runtime session they belong to. They are answered with `approval.respond`, not a JSON-RPC response.
   */
  private readonly eventApprovals = new Map<string, string>();
  /** Older servers also send questions and secret prompts as events, answered with `<kind>.respond`. */
  private readonly eventPrompts = new Map<string, { sessionId: string; kind: PromptKind }>();
  /** Stored session id to the runtime id the server gave it, for calls outside a turn. */
  private readonly runtimeIds = new Map<string, string>();
  /** Chats in another profile than the dashboard's own, by stored id: every frame and session route for them names it (D150). */
  private readonly chatProfiles: ChatProfiles;
  /** The dashboard's own profile, as `/api/profiles/active` last said (D150). */
  private homeProfile: string | null = null;
  /** Each agent's ongoing chat this client made, by profile name, so a later open finds it even where a lookup can't. */
  private readonly agentChatsMade = new Map<string, string>();
  /** An agent's chat being found or made, by profile name: a second open joins it. */
  private readonly agentOpens = new Map<string, Promise<string>>();
  /**
   * D147: where each prompt id's files were staged before its submit went out, and the file references
   * that came back. Hermes keeps staged images per connection and, on that connection, replays a repeated
   * id's first admission (gateway/session_controls.py `submission`, `submit`); a new connection starts
   * with nothing staged (`_release`). Bounded: only the last few prompts can be resent.
   */
  private readonly stagedFor = new Map<string, { socket: RpcSocket; refs: string[]; images: boolean; noId?: boolean }>();
  /**
   * Hermes 1.0 gateway sessions (`dashboard.sessions: gateway`): prompts carry a `prompt_id` and are
   * answered with `approval.respond` / `clarify.respond` naming the run's execution generation.
   */
  private readonly gatewayPrompts = new Map<string, { sessionId: string; generation: number; kind: 'approval' | 'clarify' }>();
  /** Runtime id to its current execution generation. Only gateway sessions report one. */
  private readonly generations = new Map<string, number>();
  /** Runtime id to the session revision its last resume or branch receipt reported: `session.mutate`'s fence (D124). */
  private readonly revisions = new Map<string, number>();
  /** Stored ids whose gateway refused a branch in a way a second try would meet again (D124). */
  private readonly noBranch = new Set<string>();
  /** Each chat's working folder, as Hermes reported it when this socket resumed the chat. "@" lists only there. */
  private readonly sessionCwds = new Map<string, { cwd: string; socket: RpcSocket }>();
  /**
   * Folders this app moved a chat to with `session.cwd.set`, on the socket that did it (D115). Used
   * only while the stored row names no usable folder; forgotten when Hermes names the folder again.
   */
  private readonly movedFolders = new Map<string, { cwd: string; socket: RpcSocket }>();
  /**
   * Runtime ids whose resume answer said Hermes scheduled an interrupted reply to continue
   * (auto_continue), with when and on which socket. Hermes waits up to 120 s before it marks that
   * reply running (session_auto_continue.py), so a folder change is refused for CONTINUE_HOLD_MS.
   * Kept across a socket drop: Hermes's answer when re-attaching a live session has no auto_continue.
   */
  private readonly continuing = new Map<string, number>();
  /**
   * Runtime ids whose resume answer this app read, so their session mode (gateway or legacy) is known,
   * with the socket that read it. Dropped when that socket closes: a restarted Hermes may no longer hold the runtime.
   */
  private readonly snapshots = new Map<string, RpcSocket>();
  /** Where catalog names lead (aliases), read with the catalog. */
  private routes: CommandRoutes | null = null;
  /** Gateway sessions whose owner accepts `hold_queue` (owners that predate it refuse the key). */
  private readonly holdsQueue = new Set<string>();
  readonly attachments = true;

  constructor(private readonly options: DashboardClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    if (!/^https:\/\//i.test(this.baseUrl)) throw new HermesError('Pocketgate only connects over https:// (D4).');
    if (!options.login && !options.token) throw new HermesError('A dashboard needs a session token or a sign-in.');
    this.wsBase = `${this.baseUrl.replace(/^https:/i, 'wss:')}/api/ws`;
    this.retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.chatProfiles = new ChatProfiles(options.chatProfiles);
  }

  /** Stored id to runtime id; the runtime id also names the chat's profile from now on (D150). */
  private setRuntime(storedId: string, runtimeId: string): void {
    this.runtimeIds.set(storedId, runtimeId);
    this.chatProfiles.noteRuntime(storedId, runtimeId);
  }

  /**
   * A REST session route for a chat, with its profile when it is bound (D150). Waits for the saved
   * bindings first, so a chat opened from an alert after a restart never goes to the wrong profile.
   */
  private async sessionRoute(storedId: string, path: string): Promise<string> {
    await this.chatProfiles.ready;
    return this.chatProfiles.path(storedId, path);
  }

  // ── REST ───────────────────────────────────────────────────────────────────

  private bearer(): string {
    return this.options.login ? this.options.login.accessToken : (this.options.token ?? '');
  }

  private async send(method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.bearer()}`, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      return await this.options.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new HermesError(`Could not reach ${this.baseUrl}. Check that the dashboard is running and reachable from this device.`);
    }
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res = await this.send(method, path, body);
    // A signed-in session renews its expired access token once, then retries.
    if (res.status === 401 && this.options.login) {
      await this.options.login.renew();
      res = await this.send(method, path, body);
    }
    const text = await res.text();
    if (!res.ok) {
      if (res.status === 401) {
        throw this.options.login ? new SignInExpired() : new HermesError('The dashboard refused the session token.', 401);
      }
      let detail: string | undefined;
      try {
        const b = obj(JSON.parse(text));
        // FastAPI's validation refusals (422) carry a list of {msg}; the first says what is wrong.
        const first = Array.isArray(b.detail) ? str(obj(b.detail[0]).msg) : undefined;
        detail = str(b.detail) ?? first ?? str(obj(b.error).message);
      } catch {
        // Not JSON.
      }
      throw new HermesError(detail ?? `${method} ${path} failed with HTTP ${res.status}.`, res.status);
    }
    if (text === '') return {};
    try {
      return JSON.parse(text);
    } catch {
      // Kept apart from a refusal: an older Hermes answers an unknown /api/* GET with its web
      // app's page and 200 (routeMissing, D141).
      throw new HermesError(`${method} ${path} returned a response that is not JSON. Is this a Hermes dashboard?`, res.status, NOT_JSON);
    }
  }

  /**
   * Where the socket connects. A gated dashboard takes a single-use, 30-second
   * ticket, so no lasting credential is written into a URL; a loopback one takes
   * its session token.
   */
  private async socketUrl(): Promise<string> {
    if (!this.options.login) return `${this.wsBase}?token=${encodeURIComponent(this.options.token ?? '')}`;
    const ticket = str(obj(await this.request('POST', '/api/auth/ws-ticket', {})).ticket);
    if (!ticket) throw new HermesError('The dashboard did not issue a connection ticket.');
    return `${this.wsBase}?ticket=${encodeURIComponent(ticket)}`;
  }

  /**
   * GET-only reads for the Server tab (D43). A 404 means this Hermes, or the proxy in
   * front of it, does not serve that path: the card is hidden rather than shown as an error.
   * So does a page that is not JSON with a 2xx status: an older Hermes serves its web app's
   * page for any path it has no route for (D141).
   */
  private async optional<T>(path: string, parse: (body: unknown) => T): Promise<T | null> {
    try {
      return parse(await this.request('GET', path));
    } catch (e) {
      if (e instanceof HermesError && (e.status === 404 || notJsonPage(e.status, e.code))) return null;
      throw e;
    }
  }

  /**
   * A scheduled-job call. A route this Hermes lacks (404 unknown path, 405 no such method) becomes
   * ControlUnavailable so the screen hides that control; a missing job says so in plain words.
   */
  private async cronCall<T>(action: ConstructorParameters<typeof ControlUnavailable>[0], method: string, path: string, body: unknown, parse: (b: unknown) => T): Promise<T> {
    try {
      return parse(await this.request(method, path, body));
    } catch (e) {
      if (e instanceof HermesError && routeMissing(e.status, e.message, e.code)) throw new ControlUnavailable(action);
      if (e instanceof HermesError && jobNotFound(e.status, e.message)) throw new HermesError(JOB_GONE, 404);
      throw e;
    }
  }

  private jobPath(ref: JobRef, tail = ''): string {
    return `/api/cron/jobs/${encodeURIComponent(ref.id)}${tail}${profileQuery(ref.profile)}`;
  }

  private returnedJob(body: unknown): CronJobDetail {
    const job = parseJob(body);
    if (!job) throw new HermesError('The gateway made the change but did not send the job back. Pull to refresh.');
    return job;
  }

  /** Scheduled jobs (1.4). Wire shapes: hermes_cli/web_routers/cron.py at v1.0.0; see cronJobs.ts. */
  readonly cronJobs: CronJobsSource = {
    list: () => this.optional('/api/cron/jobs', parseJobList),
    get: async (ref) => {
      try {
        return parseJob(await this.request('GET', this.jobPath(ref)));
      } catch (e) {
        if (!(e instanceof HermesError)) throw e;
        if (routeMissing(e.status, e.message, e.code)) {
          // An older Hermes lists jobs but has no route for one: the list carries the whole record.
          const all = (await this.optional('/api/cron/jobs', parseJobList)) ?? [];
          const found = all.find((j) => j.id === ref.id);
          return found ? { ...found, listedOnly: true } : null;
        }
        // Only a missing job is "gone": a missing profile keeps the gateway's own words.
        if (jobNotFound(e.status, e.message)) return null;
        throw e;
      }
    },
    runs: (ref, limit = 20) =>
      this.cronCall('runs', 'GET', `/api/cron/jobs/${encodeURIComponent(ref.id)}/runs?limit=${Math.min(100, Math.max(1, Math.round(limit)))}${profileQuery(ref.profile, '&')}`, undefined, parseJobRuns),
    deliveryTargets: async (profile) => {
      try {
        return parseDeliveryTargets(await this.request('GET', `/api/cron/delivery-targets${profileQuery(profile)}`));
      } catch (e) {
        if (e instanceof HermesError && routeMissing(e.status, e.message, e.code)) return null;
        throw e;
      }
    },
    // delivery-targets sits beside the write routes in Hermes 1.0's web_routers/cron.py and is the cheapest
    // of them to read. That an older Hermes lacks all of them together is assumed: 0.23.6 was not read.
    offersChanges: async () => {
      try {
        await this.request('GET', '/api/cron/delivery-targets');
        return true;
      } catch (e) {
        return !(e instanceof HermesError && routeMissing(e.status, e.message, e.code));
      }
    },
    create: (draft, profile) => this.cronCall('create', 'POST', `/api/cron/jobs${profileQuery(profile)}`, createBody(draft), (b) => this.returnedJob(b)),
    update: (ref, updates) => {
      // Only the cronjob tool's own fields ever go out: Hermes refuses anything else, and bookkeeping must never be sent.
      const stray = Object.keys(updates).filter((k) => !UPDATABLE_FIELDS.has(k));
      if (stray.length > 0) return Promise.reject(new HermesError(`Pocketgate won’t send ${stray.join(', ')} to the gateway.`));
      return this.cronCall('save', 'PUT', this.jobPath(ref), { updates }, (b) => this.returnedJob(b));
    },
    pause: (ref) => this.cronCall('pause', 'POST', this.jobPath(ref, '/pause'), {}, (b) => this.returnedJob(b)),
    resume: (ref) => this.cronCall('resume', 'POST', this.jobPath(ref, '/resume'), {}, (b) => this.returnedJob(b)),
    trigger: (ref) => this.cronCall('run', 'POST', this.jobPath(ref, '/trigger'), {}, (b) => this.returnedJob(b)),
    cancel: (ref) => this.cronCall('cancel', 'POST', this.jobPath(ref, '/cancel'), {}, parseCancel),
    remove: async (ref) => {
      await this.cronCall('delete', 'DELETE', this.jobPath(ref), undefined, () => undefined);
    },
  };

  /** Kanban's offer, read once per client and kept for a while (D141): every chat asks it. */
  private kanbanOffer: KanbanProbe | null = null;

  /** The offer and the gateway's own moves, read together and kept for five minutes. */
  private kanbanProbe(): KanbanProbe {
    const hit = this.kanbanOffer;
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit;
    // A read that fails for another reason (offline) is not an answer: it is asked again next time.
    const offered = this.optional(`${this.kanbanBase}/boards`, () => true).then((v) => v === true);
    // Not readable (an older plugin, offline): null, and the confirms assume Hermes's default.
    const orchestration = offered.then((yes) => (yes ? this.optional(`${this.kanbanBase}/orchestration`, parseOrchestration) : null)).catch(() => null);
    const probe = { at: Date.now(), offered, orchestration };
    this.kanbanOffer = probe;
    offered.catch(() => {
      if (this.kanbanOffer === probe) this.kanbanOffer = null;
    });
    return probe;
  }

  private readonly kanbanBase = '/api/plugins/kanban';

  /** A Kanban call that changes the board: a gone task and a plugin turned off say so in plain words. */
  private async kanbanCall<T>(method: string, path: string, body: unknown, parse: (b: unknown) => T): Promise<T> {
    try {
      return parse(await this.request(method, `${this.kanbanBase}${path}`, body));
    } catch (e) {
      if (e instanceof HermesError && taskNotFound(e.status, e.message)) throw new HermesError(TASK_GONE, 404);
      if (e instanceof HermesError && (kanbanTurnedOff(e.status, e.message) || notJsonPage(e.status, e.code))) {
        this.kanbanOffer = null;
        throw new HermesError(KANBAN_OFF, 404);
      }
      throw e;
    }
  }

  private returnedTask(body: unknown): KanbanTask {
    const task = parseReturnedTask(body);
    if (!task) throw new HermesError('The gateway made the change but did not send the task back. Pull to refresh.');
    return task;
  }

  /** Tasks on the Hermes Kanban board (1.4, D76). Wire shapes: plugins/kanban/dashboard/plugin_api.py at v1.0.0; see kanban.ts. */
  readonly kanban: KanbanSource = {
    offered: () => this.kanbanProbe().offered,
    orchestration: () => this.kanbanProbe().orchestration,
    boards: () => this.optional(`${this.kanbanBase}/boards`, parseBoards),
    board: async (board) => {
      try {
        return parseBoard(await this.request('GET', `${this.kanbanBase}/board${boardQuery(board)}`));
      } catch (e) {
        // Only Kanban itself missing hides the board; "board 'x' is archived" and the like are said as they are.
        if (e instanceof HermesError && (kanbanMissing(e.status, e.message) || notJsonPage(e.status, e.code))) return null;
        if (e instanceof HermesError && e.status === 404) throw new HermesError(boardRefusal(e.message), 404);
        throw e;
      }
    },
    task: async (id, board) => {
      try {
        return parseTaskDetail(await this.request('GET', `${this.kanbanBase}/tasks/${encodeURIComponent(id)}${boardQuery(board)}`));
      } catch (e) {
        if (e instanceof HermesError && taskNotFound(e.status, e.message)) return null;
        if (e instanceof HermesError && (kanbanTurnedOff(e.status, e.message) || notJsonPage(e.status, e.code))) throw new HermesError(KANBAN_OFF, 404);
        throw e;
      }
    },
    create: (draft, board) => this.kanbanCall('POST', `/tasks${boardQuery(board)}`, createTaskBody(draft), (b) => this.returnedTask(b)),
    update: (id, edits, board) => {
      // Only title, description, priority, a move and a Done move's note ever go out: assignee, model and the rest stay as the gateway has them.
      const problem = taskPatchProblem(edits);
      if (problem) return Promise.reject(new HermesError(problem));
      return this.kanbanCall('PATCH', `/tasks/${encodeURIComponent(id)}${boardQuery(board)}`, edits, (b) => this.returnedTask(b));
    },
    archive: async (id, board) => {
      await this.kanbanCall('PATCH', `/tasks/${encodeURIComponent(id)}${boardQuery(board)}`, { status: 'archived' }, () => undefined);
    },
    remove: async (id, board) => {
      await this.kanbanCall('DELETE', `/tasks/${encodeURIComponent(id)}${boardQuery(board)}`, undefined, () => undefined);
    },
  };

  readonly server: ServerSource = {
    getSystemStats: () => this.optional('/api/system/stats', parseSystemStats),
    getUsage: (days) =>
      this.optional(`/api/analytics/usage?days=${Math.min(365, Math.max(1, Math.round(days)))}`, parseUsage),
    getCronJobs: () => this.optional('/api/cron/jobs', parseCronJobs),
    getStatus: () => this.optional('/api/status', parseStatus),
    jobs: this.cronJobs,
    info: this.gatewayInfo(),
    tasks: this.kanban,
  };

  /** One /api/model/options answer serves Providers, Models and the plan limits; it is slow, so it is shared for a short while. */
  private modelOptions: { at: number; body: Promise<unknown | null> } | null = null;

  private readModelOptions(): Promise<unknown | null> {
    const hit = this.modelOptions;
    if (hit && Date.now() - hit.at < 30_000) return hit.body;
    const body = this.optional('/api/model/options', (b) => b);
    this.modelOptions = { at: Date.now(), body };
    body.catch(() => {
      if (this.modelOptions?.body === body) this.modelOptions = null;
    });
    return body;
  }

  /** The Gateway section's read-only parts (1.4, D82). Routes and shapes: gatewayInfo.ts. Only GETs and one read-only socket call. */
  private gatewayInfo(): GatewayInfoSource {
    return {
      providers: async () => {
        const [options, accounts] = await Promise.all([this.readModelOptions(), this.optional('/api/providers/oauth', (b) => b).catch(() => null)]);
        return options === null && accounts === null ? null : parseProviders(options, accounts);
      },
      models: async () => {
        const options = await this.readModelOptions();
        return options === null ? null : parseModels(options);
      },
      limits: async () => {
        const options = await this.readModelOptions();
        return options === null ? null : parseLimits(options);
      },
      skills: () => this.optional('/api/skills', parseSkills),
      connectors: async () => {
        const [config, status] = await Promise.all([
          this.optional('/api/mcp/servers', (b) => b),
          // Cached state only: Hermes never connects or starts a sign-in for this call (methods_tools.py).
          this.connection()
            .then((socket) => socket.call('mcp.servers.status', {}, 5000))
            .catch(() => null),
        ]);
        return config === null && status === null ? null : parseConnectors(status, config);
      },
      logs: ({ file, level }) => this.optional(logsPath(file, level), (b) => parseLogs(b, file, level)),
    };
  }

  /** The Pocketgate plugin's routes (D59). Behind the same sign-in as every other dashboard call. */
  readonly hostAlerts: HostAlertsSource = {
    capabilities: () => this.optional('/api/plugins/pocketgate/capabilities', parseCapabilities),
    get: async () => parseAlertsView(await this.request('GET', '/api/plugins/pocketgate/alerts')),
    update: async (change) => parseAlertsView(await this.request('PUT', '/api/plugins/pocketgate/alerts', change)),
    sendTest: async () => parseAlertsView(await this.request('POST', '/api/plugins/pocketgate/alerts/test', {})),
  };

  /** Hermes from /api/health, the plugin from its capabilities route (null when not installed). */
  async versions(): Promise<GatewayVersions> {
    const [health, caps] = await Promise.all([
      this.request('GET', '/api/health').then(obj, () => ({}) as Json),
      this.hostAlerts.capabilities().catch(() => null),
    ]);
    return { hermes: str(health.version) ?? caps?.hermesVersion ?? null, plugin: caps?.version ?? null };
  }

  async testConnection(): Promise<ConnectionReport> {
    try {
      await this.request('GET', '/api/health');
      await this.request('GET', '/api/sessions?limit=1');
      const socket = await this.connection();
      void socket;
    } catch (e) {
      return { ok: false, features: {}, missing: [], message: (e as Error).message };
    }
    return { ok: true, features: { dashboard: true }, missing: [], message: 'Connected to the dashboard.' };
  }

  async listSessions(): Promise<SessionSummary[]> {
    const [body, replies] = await Promise.all([
      this.request('GET', '/api/sessions?order=recent&limit=100&exclude_sources=cron').then(obj),
      this.lastReplies(),
    ]);
    const rows = Array.isArray(body.sessions) ? body.sessions : [];
    return rows
      .map(toSessionSummary)
      .filter((s): s is SessionSummary => s !== null)
      .map((s) => {
        const reply = replies.get(s.id);
        return reply ? { ...s, lastReply: reply } : s;
      });
  }

  /**
   * Scheduled jobs' runs (D145): the rows `listSessions` leaves out, as the desktop app lists them
   * (`source=cron`, hermes_cli/web_routers/sessions.py at v1.0.0). `splitInbox` keeps only rows whose
   * own `source` is `cron`, so a gateway that ignores the parameter shows no runs rather than every chat.
   */
  async listJobResults(): Promise<SessionSummary[]> {
    const body = obj(await this.request('GET', '/api/sessions?order=recent&limit=50&source=cron'));
    const rows = Array.isArray(body.sessions) ? body.sessions : [];
    return rows.map(toSessionSummary).filter((s): s is SessionSummary => s !== null);
  }

  /**
   * The newest reply per chat, from a Hermes 1.0 gateway's stored listing
   * (`session.list` with `picker`). Asked only on a socket that is already
   * open, never waits long, and is empty on a gateway that does not offer it.
   */
  private async lastReplies(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const socket = this.socket;
    if (!socket || socket.closed) return out;
    try {
      const body = obj(await socket.call('session.list', { scope: 'stored', picker: true, limit: 100 }, 3000));
      for (const raw of Array.isArray(body.sessions) ? body.sessions : []) {
        const o = obj(raw);
        const id = str(o.session_id) ?? str(o.id);
        const reply = str(o.last_reply)?.trim();
        if (id && reply) out.set(id, reply);
      }
    } catch {
      // Legacy dashboards refuse the parameters; the first prompt stays the preview.
    }
    return out;
  }

  /** Full-text search across stored sessions (titles, ids, message text). */
  async searchSessions(query: string): Promise<SessionSummary[]> {
    const q = query.trim();
    if (q === '') return [];
    const body = obj(await this.request('GET', `/api/sessions/search?q=${encodeURIComponent(q)}&limit=30`));
    const rows = Array.isArray(body.results) ? body.results : [];
    return rows
      .map((r) => {
        const o = obj(r);
        return toSessionSummary({ ...o, id: o.id ?? o.session_id, preview: o.preview ?? o.snippet });
      })
      .filter((s): s is SessionSummary => s !== null);
  }

  /** Chats created here that the server has not stored yet. */
  private readonly unsaved = new Set<string>();

  async createSession(title?: string, like?: string): Promise<SessionSummary> {
    const socket = await this.connection();
    // Made like another chat (Edit as a new chat, Regenerate on its first message): in that chat's profile (D150).
    const profile = like ? this.chatProfiles.profileOf(like) : null;
    const result = obj(await socket.call('session.create', { ...(title ? { title } : {}), ...(profile ? { profile } : {}) }));
    const id = str(result.stored_session_id) ?? str(result.session_id);
    if (!id) throw new HermesError('The dashboard created a session but did not return its id.');
    this.unsaved.add(id);
    if (profile) this.chatProfiles.bind(id, profile);
    return { id, title: title ?? null, preview: null, lastActive: Date.now() / 1000, messageCount: 0 };
  }

  async renameSession(id: string, title: string): Promise<void> {
    const path = `/api/sessions/${encodeURIComponent(id)}`;
    const edited = await this.editStored(id, 'rename', (identity) => this.request('PATCH', path, this.chatProfiles.body(id, { title, ...identity })));
    if (!edited) throw new HermesError(editRefusalText('not_found', 'rename')!, 404);
  }

  /**
   * One edit of a stored chat, with the identity Hermes 1.0 requires (sessionEdit.ts) or, on an
   * older dashboard, without. A chat that changed between the snapshot and the edit gets one fresh
   * try; the refused one wrote nothing. False when the gateway holds no such chat.
   */
  private async editStored(id: string, edit: 'rename' | 'delete', send: (identity: EditIdentity | null) => Promise<unknown>): Promise<boolean> {
    const snapshotPath = await this.sessionRoute(id, `/api/sessions/${encodeURIComponent(id)}/mutation-snapshot`);
    for (let retried = false; ; retried = true) {
      let body: unknown;
      try {
        body = await this.request('GET', snapshotPath);
      } catch (e) {
        if (!(e instanceof HermesError) || !routeMissing(e.status, e.message, e.code)) throw e;
        await send(null);
        return true;
      }
      const snapshot = readEditSnapshot(body, newEditRequestId());
      if (snapshot.kind === 'absent') return false;
      if (snapshot.kind === 'unreadable') throw new HermesError(`Your gateway didn’t say which version of this chat it holds, so Pocketgate didn’t ${edit} it. Pull down to refresh, then try again.`);
      try {
        await send(snapshot.identity);
        return true;
      } catch (e) {
        if (!(e instanceof HermesError)) throw e;
        if (!retried && editWentStale(e.status, e.message)) continue;
        const text = editRefusalText(e.message, edit);
        throw text ? new HermesError(text, e.status) : e;
      }
    }
  }

  async deleteSession(id: string): Promise<void> {
    const path = await this.sessionRoute(id, `/api/sessions/${encodeURIComponent(id)}`);
    // A chat the gateway no longer holds is already deleted, as Hermes's own delete answers it.
    await this.editStored(id, 'delete', (identity) => this.request('DELETE', identity ? withEditIdentity(path, identity) : path));
    this.chatProfiles.forget(id);
    this.unsaved.delete(id);
    for (const [name, made] of this.agentChatsMade) if (made === id) this.agentChatsMade.delete(name);
  }

  /**
   * Never resumes a chat just to read: resuming builds an agent, can evict idle
   * sessions and can auto-continue an interrupted turn. A chat this app has not
   * opened live shows the gateway's default until a level is picked.
   */
  async getEffort(sessionId: string): Promise<EffortReading | null> {
    const socket = await this.connection();
    const known = this.runtimeIds.get(sessionId);
    try {
      const body = obj(await socket.call('config.get', known ? { key: 'reasoning', session_id: known } : { key: 'reasoning' }));
      const level = parseEffort(body.value);
      return level ? { level, scope: known ? 'chat' : 'default' } : null;
    } catch (e) {
      if (e instanceof RpcError) return null; // An older Hermes without session reasoning.
      throw e;
    }
  }

  /** Session-scoped on the server: a pick here never rewrites config.yaml. */
  async setEffort(sessionId: string, effort: Effort): Promise<void> {
    const socket = await this.connection();
    const set = async (fresh: boolean) => {
      const id = await this.runtime(socket, sessionId, fresh);
      // An empty session id makes Hermes write the global default: refuse rather than send it.
      if (!id) throw new HermesError('This chat has no live session on the gateway yet. Send a message, then try again.');
      await socket.call('config.set', { key: 'reasoning', value: effort, session_id: id });
    };
    try {
      await set(false);
    } catch (e) {
      if (!(e instanceof RpcError) || !this.runtimeIds.has(sessionId)) throw e;
      await set(true); // The server restarted and forgot the runtime id.
    }
  }

  /**
   * "@" lookups in the chat's own folder. Uses only a runtime id this app already
   * holds: resuming just to list files could auto-continue an interrupted turn.
   */
  async completePath(sessionId: string, query: string): Promise<PathItem[] | null> {
    const word = completionWord(query);
    if (word === null) return [];
    const known = this.runtimeIds.get(sessionId);
    const where = this.sessionCwds.get(sessionId);
    // Only a folder Hermes named for this chat on the open socket: after a restart Hermes falls back
    // to its launch folder for an unknown session, and the phone would list that as the chat's.
    if (!known || !where || where.socket !== this.socket || where.socket.closed) return null;
    const body = await where.socket.call('complete.path', { word, session_id: known, cwd: where.cwd, cwd_explicit: true }, PATH_TIMEOUT_MS);
    return parsePathItems(body);
  }

  /**
   * The chat's folder: the stored session's own cwd (GET /api/sessions/{id}); else a move this app
   * made on the socket that is still open; else the folder Hermes named when this app resumed it on
   * that socket. Every file route below goes through joinFolder, so nothing outside this folder is asked for.
   */
  async chatFolder(sessionId: string): Promise<string | null> {
    let rowCwd: string | null = null;
    try {
      rowCwd = str(obj(await this.request('GET', await this.sessionRoute(sessionId, `/api/sessions/${encodeURIComponent(sessionId)}`))).cwd)?.trim() || null;
    } catch (e) {
      if (!(e instanceof HermesError) || e.status !== 404) throw e;
    }
    // session.cwd.set writes the stored chat before it answers (D115), so the row is current, and it
    // also follows a move another client made since; what this app remembers would go stale.
    const fromRow = usableFolder(rowCwd);
    if (fromRow) return fromRow;
    // No saved row (a chat Hermes has not written yet), or none with a folder: a move made on this open socket.
    const moved = this.movedFolders.get(sessionId);
    if (moved && moved.socket === this.socket && !moved.socket.closed) return usableFolder(moved.cwd);
    if (rowCwd) return null; // The row names a folder Pocketgate won't use: never swap in another.
    // The same guard as completePath: only a folder Hermes named on the socket that is open now.
    // After a restart Hermes no longer holds this chat's runtime, and the old folder may not be where it works.
    const where = this.sessionCwds.get(sessionId);
    if (!where || where.socket !== this.socket || where.socket.closed) return null;
    return usableFolder(where.cwd);
  }

  /** A file route; a 404 means the file is gone or the gateway predates Hermes 1.0's file routes. */
  private async fsRequest(path: string): Promise<unknown> {
    try {
      return await this.request('GET', path);
    } catch (e) {
      if (e instanceof HermesError && e.status === 404) {
        throw new HermesError('Hermes couldn’t find this, or the gateway is older than Hermes 1.0 and doesn’t share files.');
      }
      throw e;
    }
  }

  private async filePath(sessionId: string, rel: string): Promise<string> {
    const folder = await this.chatFolder(sessionId);
    if (!folder) throw new HermesError('Hermes did not say which folder this chat works in.');
    const path = joinFolder(folder, rel);
    if (!path) throw new HermesError('That path is outside the chat’s folder.');
    return path;
  }

  async listFolder(sessionId: string, rel: string): Promise<FolderEntry[]> {
    const folder = await this.chatFolder(sessionId);
    const path = folder ? joinFolder(folder, rel) : null;
    if (!folder || path === null) throw new HermesError('That folder is outside the chat’s folder.');
    // Hermes resolves the folder in the chat's own profile (hermes_cli/web_routers/files.py `fs_list`), so a bound chat names it (D150).
    const raw = obj(await this.fsRequest(await this.sessionRoute(sessionId, `/api/fs/list?path=${encodeURIComponent(path)}`)));
    if (str(raw.error)) throw new HermesError(raw.error === 'ENOENT' ? 'This folder is gone.' : `Hermes could not read this folder (${str(raw.error)}).`);
    return parseListing(raw, folder);
  }

  async readFile(sessionId: string, rel: string): Promise<FileContent> {
    const path = await this.filePath(sessionId, rel);
    const content = parseFileText(
      // Hermes checks the chat is the profile's own (`_fs_owned_session`), so a bound chat names it (D150).
      await this.fsRequest(await this.sessionRoute(sessionId, `/api/fs/read-text?path=${encodeURIComponent(path)}&session_id=${encodeURIComponent(sessionId)}`)),
    );
    if (!content) throw new HermesError('Hermes sent this file in a shape Pocketgate does not know.');
    return content;
  }

  async fileDataUrl(sessionId: string, rel: string): Promise<string> {
    const path = await this.filePath(sessionId, rel);
    const url = str(
      obj(await this.fsRequest(await this.sessionRoute(sessionId, `/api/fs/read-data-url?path=${encodeURIComponent(path)}&session_id=${encodeURIComponent(sessionId)}`))).dataUrl,
    );
    if (!url || !/^data:[\w.+-]+\/[\w.+-]+(;[\w.+-]+=[\w.+-]+)*;base64,/.test(url)) throw new HermesError('Hermes did not send this file.');
    return url;
  }

  private noteCwd(storedId: string, socket: RpcSocket, resumed: Json): void {
    const cwd = str(obj(resumed.info).cwd);
    if (cwd) this.sessionCwds.set(storedId, { cwd, socket });
    else this.sessionCwds.delete(storedId);
    // Hermes has just named the chat's folder itself: that is newer than a move remembered here.
    this.movedFolders.delete(storedId);
  }

  /**
   * Hermes announces a chat's folder with `session.info` after any move (`session.cwd.set`,
   * `session.workspace.move`, tui_gateway/methods_session.py), from this app or another client.
   * That is newer than a move remembered here, so it replaces it.
   */
  private noteSessionInfo(socket: RpcSocket, e: RpcEvent): void {
    if (e.type !== 'session.info') return;
    const cwd = str(e.payload.cwd);
    if (!cwd) return;
    for (const [storedId, runtimeId] of this.runtimeIds) {
      if (runtimeId !== e.sessionId) continue;
      this.sessionCwds.set(storedId, { cwd, socket });
      this.movedFolders.delete(storedId);
    }
  }

  /** Folders directly inside `path`, for the Change folder picker. Never the root, never a relative path. */
  async gatewayFolders(path: string): Promise<GatewayFolder[]> {
    const folder = usableFolder(path);
    if (!folder) throw new HermesError('Pocketgate doesn’t list that folder.');
    const raw = obj(await this.fsRequest(`/api/fs/list?path=${encodeURIComponent(folder)}`));
    if (str(raw.error)) throw new HermesError(raw.error === 'ENOENT' ? 'This folder is gone.' : `Hermes could not read this folder (${str(raw.error)}).`);
    return gatewayFolders(raw, folder);
  }

  canSetFolder(sessionId: string): boolean {
    // Gateway sessions have no session.cwd.set; their move is session.mutate `workspace`, not built yet (D115).
    const known = this.runtimeIds.get(sessionId);
    return !(known && this.generations.has(known));
  }

  /**
   * Whether this chat's session mode can be moved, asked when the Change folder sheet opens. Answers
   * only from what this app already holds and sends nothing: a cold `session.resume` runs Hermes's
   * auto-continue (tui_gateway/session_auto_continue.py), which can re-submit a crash-interrupted
   * prompt, and opening a sheet must never start a turn. A held gateway-mode answer is false; a held
   * legacy answer, or none (mode unknown), is true, and setChatFolder refuses a gateway session at confirm (D115).
   */
  async folderChangeAvailable(sessionId: string): Promise<boolean> {
    const known = this.runtimeIds.get(sessionId);
    if (!known) return true; // Never resumed here: unknown.
    // A generation marks a gateway session, from a held resume answer or the session's own events.
    return !this.generations.has(known);
  }

  /** The chat's runtime id, resumed first when this app never saw its resume answer (an id from the live list says nothing about its session mode). */
  private async modeKnownRuntime(socket: RpcSocket, storedId: string): Promise<string> {
    const known = this.runtimeIds.get(storedId);
    if (known && this.snapshots.has(known)) return known;
    return this.runtime(socket, storedId, known !== undefined);
  }

  /**
   * Move the chat with Hermes's `session.cwd.set` (tui_gateway/methods_session.py): Hermes refuses
   * while a turn runs (4009) and when the folder does not exist (4017), persists the new folder on the
   * stored chat and pins it so the agent's own `cd` does not drag it elsewhere.
   */
  async setChatFolder(sessionId: string, path: string): Promise<string> {
    const plan = planFolderChange(null, path);
    if (!plan.ok) throw new HermesError('Pocketgate won’t move a chat to that folder. Pick a folder inside one the gateway listed.');
    const socket = await this.connection();
    const move = async (fresh: boolean) => {
      const id = fresh ? await this.runtime(socket, sessionId, true) : await this.modeKnownRuntime(socket, sessionId);
      if (this.generations.has(id)) throw new HermesError(FOLDER_CHANGE_UNAVAILABLE);
      // Hermes marks a continued reply as running only after its agent builds, so session.cwd.set
      // could slip in first and the continued reply would run in the new folder. Refuse instead.
      if (this.stillContinuing(id)) throw new HermesError('This chat is picking up a reply that was interrupted. Try again once it finishes.');
      return obj(await socket.call('session.cwd.set', { session_id: id, cwd: plan.to }));
    };
    let body: Json;
    try {
      body = await move(false);
    } catch (e) {
      if (!(e instanceof RpcError)) throw e;
      // 4001: Hermes no longer holds that runtime id (restarted or reaped); resume and try once more.
      if (e.code !== 4001 || !this.runtimeIds.has(sessionId)) throw new HermesError(folderChangeRefusal(e.code));
      try {
        body = await move(true);
      } catch (again) {
        if (again instanceof RpcError) throw new HermesError(folderChangeRefusal(again.code));
        throw again;
      }
    }
    const cwd = usableFolder(str(body.cwd));
    if (!cwd) throw new HermesError('Your gateway didn’t say which folder the chat is in now. Open Files to check before sending.');
    this.movedFolders.set(sessionId, { cwd, socket });
    this.sessionCwds.set(sessionId, { cwd, socket });
    return cwd;
  }

  /**
   * The gateway's Hermes profiles (D116): three GET routes, the last two optional. A gateway older
   * than the profile routes (404) has none to show.
   */
  async profiles(): Promise<ProfileRoster> {
    let list: unknown;
    try {
      list = await this.request('GET', '/api/profiles');
    } catch (e) {
      if (e instanceof HermesError && e.status === 404) return { profiles: [], shown: null };
      throw e;
    }
    const [active, totals] = await Promise.all([
      this.request('GET', '/api/profiles/active').catch(() => null),
      // limit=0 still returns rows: _pinned_window (hermes_cli/web_routers/profiles.py) appends every
      // profile's pinned chats. exclude_pinned is not sent: it makes Hermes read every row and count
      // only the unpinned ones, so the counts would be wrong. The rows are dropped here, unread (D116).
      this.request('GET', '/api/profiles/sessions?profile=all&limit=0&min_messages=1').then(
        (body) => ({ profile_totals: obj(body).profile_totals }),
        () => null,
      ),
    ]);
    return parseProfileRoster(list, active, totals);
  }

  /**
   * The agents (1.4, D150): socket `profiles.list`, whose rows carry each profile's ongoing chat;
   * REST `/api/profiles` does not. The dashboard's own profile is read from `/api/profiles/active`;
   * when that read fails, the last one this client read stands, and with none it fails rather than
   * guess which agent's chats need no profile named.
   */
  async agents(): Promise<AgentRoster> {
    const socket = await this.connection();
    const [list, active] = await Promise.all([
      socket.call('profiles.list', {}).catch((e: unknown) => {
        if (e instanceof RpcError && e.code === -32601) throw new HermesError(AGENTS_UNAVAILABLE);
        throw e;
      }),
      this.request('GET', '/api/profiles/active').then(
        (body) => str(obj(body).current)?.trim() || null,
        () => null,
      ),
    ]);
    if (active) this.homeProfile = active;
    if (!this.homeProfile) throw new HermesError(AGENTS_HOME_UNKNOWN);
    const roster = parseAgentRoster(list, this.homeProfile);
    // A home the roster does not list (`current` falls back to 'custom', hermes_cli/web_routers/profiles.py)
    // marks no agent as home, so every chat would name a profile: fail rather than guess.
    if (!roster.agents.some((a) => a.isHome)) throw new HermesError(AGENTS_HOME_UNKNOWN);
    return roster;
  }

  /**
   * The agent's ongoing chat, as Hermes's own client finds or makes it
   * (tui_gateway/hosted_room_server_rpc.py): the roster's id; else `session.list` by its title,
   * hidden rows included; else `session.create` with that title, hidden and following the profile's
   * config. Every later call for the chat names the agent's profile (D150).
   *
   * Only a gateway without the lookup (-32601) goes straight to create; any other refusal is shown,
   * because a legacy dashboard's create is lazy and titles there are not unique
   * (tui_gateway/methods_session.py), so a create after a failed lookup could make a second chat.
   * A chat this client made is remembered per profile, and two opens at once share one request.
   */
  openAgentChat(agent: Agent): Promise<string> {
    if (!agent.reachable) return Promise.reject(new HermesError(AGENT_NOT_SERVED));
    const profile = agent.isHome ? null : agent.name;
    if (agent.chat) {
      const id = agent.chat.id;
      return this.chatProfiles.ready.then(() => {
        this.chatProfiles.bind(id, profile);
        return id;
      });
    }
    const pending = this.agentOpens.get(agent.name);
    if (pending) return pending;
    const opening = this.findOrMakeAgentChat(agent.name, profile).finally(() => this.agentOpens.delete(agent.name));
    this.agentOpens.set(agent.name, opening);
    return opening;
  }

  agentOf(sessionId: string): string | null {
    return this.chatProfiles.profileOf(sessionId);
  }

  private async findOrMakeAgentChat(name: string, profile: string | null): Promise<string> {
    const socket = await this.connection();
    const named = profile ? { profile } : {};
    // A chat this client made is reused only while it is still unsaved (Hermes's lazy create has no row to find yet);
    // once saved, or deleted, the lookup finds the current one (Codex on PR 58).
    const made = this.agentChatsMade.get(name);
    if (made && !this.unsaved.has(made)) this.agentChatsMade.delete(name);
    let id: string | null = made && this.unsaved.has(made) ? made : null;
    if (!id) {
      try {
        id = canonicalChatId(await socket.call('session.list', { ...named, title: CANONICAL_CHAT_TITLE, include_hidden: true }));
      } catch (e) {
        // Only a gateway without the lookup goes on to make the chat; any other refusal could hide one that exists.
        if (!(e instanceof RpcError) || e.code !== -32601) throw e;
      }
    }
    if (!id) {
      const created = obj(await socket.call('session.create', { ...named, title: CANONICAL_CHAT_TITLE, hidden: true, follow_profile_config: true }));
      id = str(created.stored_session_id) ?? str(created.session_id) ?? null;
      if (!id) throw new HermesError('The gateway made the agent’s chat but did not say which it is. Open Agents again.');
      this.unsaved.add(id);
      this.agentChatsMade.set(name, id);
    }
    this.chatProfiles.bind(id, profile);
    return id;
  }

  async locateTurn(sessionId: string, target: EditTarget, text: string): Promise<TurnAddress | null> {
    return locateTurn(await this.branchRows(sessionId), target, text);
  }

  async locateReply(sessionId: string, target: ReplyTarget): Promise<ReplyAddress | null> {
    return locateReply(await this.branchRows(sessionId), target);
  }

  canFork(sessionId: string): boolean {
    // Legacy sessions fork with session.branch, gateway sessions with session.mutate (D124).
    return !this.noBranch.has(sessionId);
  }

  /** The display transcript with compacted turns, oldest first: what session.branch counts over. */
  private async branchRows(sessionId: string): Promise<TranscriptRow[]> {
    const rows: TranscriptRow[] = [];
    const page = 500;
    for (let offset = 0; offset < page * 40; offset += page) {
      const body = await this.request(
        'GET',
        await this.sessionRoute(sessionId, `/api/sessions/${encodeURIComponent(sessionId)}/messages?include_compacted=true&order=oldest&inline_images=false&limit=${page}&offset=${offset}`),
      );
      const got = parseTranscriptRows(body);
      rows.push(...got);
      if (got.length < page) break;
    }
    return rows;
  }

  async forkChat(sessionId: string, count: number, throughRowId: number | null = null): Promise<{ sessionId: string; title: string }> {
    const socket = await this.connection();
    // Resuming here is what the next send would do anyway: the person has asked to act on this chat.
    const runtimeId = await this.runtime(socket, sessionId);
    // Gateway sessions (Hermes 1.0's default) refuse session.branch: they branch through session.mutate.
    if (this.generations.has(runtimeId)) return this.branchGatewaySession(socket, sessionId, runtimeId, throughRowId);
    const body = obj(await socket.call('session.branch', { session_id: runtimeId, count }));
    const stored = str(body.stored_session_id);
    const runtime = str(body.session_id);
    if (!stored || !runtime) throw new HermesError('The gateway did not say which chat it made. Pull to refresh the chat list.');
    this.chatProfiles.inherit(stored, sessionId);
    this.setRuntime(stored, runtime);
    this.noteCwd(stored, socket, body);
    return { sessionId: stored, title: shownTitle(str(body.title)) ?? 'Edited chat' };
  }

  /**
   * Branch a gateway-mode session through a stored row with `session.mutate` (D124; wire in
   * src/core/gatewayBranch.ts). Fenced by the revision and generation of the last resume; a stale
   * refusal carries fresh ones, so it is retried once with them and the same request id.
   */
  private async branchGatewaySession(
    socket: RpcSocket,
    storedId: string,
    runtimeId: string,
    throughRowId: number | null,
  ): Promise<{ sessionId: string; title: string }> {
    // Null only for a row Hermes would refuse: none, or not a positive whole number. Said before
    // any fence lookup, so a compressed row costs no extra resume and gets its own sentence.
    if (throughRowId === null) throw new HermesError(NO_ROW_TO_COPY);
    let fences = this.fences(runtimeId);
    if (!fences) {
      runtimeId = await this.runtime(socket, storedId, true);
      fences = this.fences(runtimeId);
    }
    if (!fences) throw new HermesError('Your gateway didn’t say which version of this chat it holds, so it can’t copy it safely. Pull down to reload the chat, then try again.');
    const requestId = newBranchRequestId();
    let body: unknown;
    for (let attempt = 0; ; attempt++) {
      // Null for a row id that is not a positive whole number, or a fence that is not whole.
      const params = branchMutateParams(runtimeId, requestId, fences, throughRowId);
      if (!params) throw new HermesError(NO_ROW_TO_COPY);
      try {
        body = await socket.call('session.mutate', params);
        break;
      } catch (e) {
        if (!(e instanceof RpcError)) throw e;
        const reason = e.code === -32601 ? 'unknown_method' : refusalReason(e.data, e.message);
        const fresh = attempt === 0 ? refusalFences(e.data) : null;
        if (fresh) {
          fences = fresh;
          this.noteFences(runtimeId, fresh);
          continue;
        }
        if (refusalStopsBranching(reason)) this.noBranch.add(storedId);
        throw new HermesError(branchRefusalText(reason));
      }
    }
    const child = branchReceipt(body);
    if (!child) throw new HermesError('The gateway did not say which chat it made. Pull to refresh the chat list.');
    // The branch is made in the chat's own profile, so its frames name that profile too (D150).
    this.chatProfiles.inherit(child, storedId);
    const receipt = obj(body);
    if (typeof receipt.revision === 'number' && Number.isInteger(receipt.revision)) this.revisions.set(runtimeId, receipt.revision);
    // Hermes attached the new chat to this socket. A resume reads its title, folder and fences, as a send would.
    let title = 'Branched chat';
    try {
      const resumed = obj(await socket.call('session.resume', { session_id: child, omit_messages: true }));
      this.noteCwd(child, socket, resumed);
      const id = str(resumed.session_id) ?? child;
      this.setRuntime(child, id);
      this.noteSnapshot(socket, id, resumed);
      title = shownTitle(str(obj(resumed.info).title)) ?? title;
    } catch {
      // Any failure here (a refusal, a timeout, a dropped connection) still leaves the chat made:
      // opening it beats an error the person would answer by tapping again into a duplicate.
      // Nothing is cached for it, so the next call resumes it and learns whether it is a gateway session
      // (a cached id with no generation would send a later Branch down the legacy path).
    }
    return { sessionId: child, title };
  }

  private fences(runtimeId: string): BranchFences | null {
    const revision = this.revisions.get(runtimeId);
    const generation = this.generations.get(runtimeId);
    return revision === undefined || generation === undefined ? null : { revision, generation };
  }

  private noteFences(runtimeId: string, fences: BranchFences): void {
    this.revisions.set(runtimeId, fences.revision);
    this.generations.set(runtimeId, fences.generation);
  }

  async canReplace(sessionId: string): Promise<boolean> {
    // A gateway session refuses submit parameters it does not know (gateway/session_controls.py).
    const known = this.runtimeIds.get(sessionId);
    if (known && this.generations.has(known)) return false;
    const v = await this.versions().catch(() => null);
    return !!v?.hermes && v.hermes !== '0.0.0' && versionAtLeast(v.hermes, '1.0.0') === true;
  }

  async getApprovalPolicy(): Promise<ApprovalPolicy> {
    const socket = await this.connection();
    try {
      return parseApprovalPolicy(obj(await socket.call('config.get', { key: 'approvals.mode' })).value);
    } catch (e) {
      if (e instanceof RpcError) return 'unknown'; // An older Hermes without this key.
      throw e;
    }
  }

  async exportSession(sessionId: string): Promise<string> {
    try {
      const body = await this.request('GET', await this.sessionRoute(sessionId, `/api/sessions/${encodeURIComponent(sessionId)}/export`));
      return JSON.stringify(body, null, 2);
    } catch (e) {
      // FastAPI's own answer for a route it does not have is exactly "Not Found"; a missing chat says "Session not found".
      if (e instanceof HermesError && ((e.status === 404 && e.message === 'Not Found') || e.status === 405)) {
        throw new HermesError('This gateway’s Hermes is too old to export a full record. Export as text instead, or update Hermes.', e.status);
      }
      throw e;
    }
  }

  async getMessages(sessionId: string): Promise<HistoryMessage[]> {
    let body: Record<string, unknown>;
    try {
      body = obj(await this.request('GET', await this.sessionRoute(sessionId, `/api/sessions/${encodeURIComponent(sessionId)}/messages?inline_images=false`)));
    } catch (e) {
      // Hermes stores no row for a new chat until its first message, so the read 404s.
      if (this.unsaved.has(sessionId) && e instanceof HermesError && e.status === 404) return [];
      throw e;
    }
    this.unsaved.delete(sessionId);
    const rows = Array.isArray(body.messages) ? body.messages : [];
    return rows
      .map((r, i) => {
        const o = obj(r);
        // Projected rows carry `text`; stored rows carry `content`.
        return toHistoryMessage({ ...o, content: o.content ?? o.text, tool_name: o.tool_name ?? o.name }, i);
      })
      .filter((m): m is HistoryMessage => m !== null);
  }

  // ── WebSocket ──────────────────────────────────────────────────────────────

  /** The shared socket, opened (or reopened) on demand. */
  private connection(): Promise<RpcSocket> {
    // A closed client never opens another socket: a call after a switch or sign-out fails instead.
    if (this.disposed) return Promise.reject(new HermesError(DISPOSED_MESSAGE));
    // No frame goes before the saved chat bindings are read: one for another agent's chat would reach the home profile (D150).
    if (!this.chatProfiles.isLoaded) return this.chatProfiles.ready.then(() => this.connection());
    if (this.socket && !this.socket.closed) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    this.connecting = this.socketUrl().then(
      (url) => {
        if (this.disposed) {
          this.connecting = null;
          throw new HermesError(DISPOSED_MESSAGE);
        }
        const socket = new RpcSocket(this.options.openSocket(url), this.options.timers, (params) => this.chatProfiles.scope(params));
        return socket.ready.then(
          () => {
            this.connecting = null;
            // Closed while this socket was opening: it must not stay open behind the next gateway.
            if (this.disposed) {
              socket.close();
              throw new HermesError(DISPOSED_MESSAGE);
            }
            this.socket = socket;
            socket.onEvent((e) => this.noteSessionInfo(socket, e));
            socket.onClose(() => this.forgetSnapshots(socket));
            return socket;
          },
          (e: Error) => {
            this.connecting = null;
            socket.close();
            throw e;
          },
        );
      },
      (e: Error) => {
        this.connecting = null;
        throw e;
      },
    );
    return this.connecting;
  }

  /**
   * Close the socket if nothing is using it (D122): a watched gateway checks once a minute and
   * rests between checks. Unlike dispose, the next call opens a socket again. Left open while a
   * run is watched on it or a call is out. A socket still being opened is not `this.socket` yet
   * (it is set once ready, and only while the client is not disposed), so it is never cut here.
   */
  rest(): void {
    const socket = this.socket;
    if (!socket || this.turns > 0 || socket.busy) return;
    this.socket = null;
    socket.close();
  }

  /** Close the socket. Called when the person switches gateways or signs out. */
  dispose(): void {
    this.disposed = true;
    this.chatProfiles.dispose();
    this.socket?.close();
    this.socket = null;
  }

  async stopRun(runId: string): Promise<void> {
    const socket = await this.connection();
    const generation = this.generations.get(runId);
    // A gateway session names the run it stops; `hold_queue` keeps queued messages queued, as a person's
    // Stop should, but only an owner that reported `queue_held` accepts it.
    const params: Json = generation === undefined ? { session_id: runId } : { session_id: runId, execution_generation: generation };
    if (generation !== undefined && this.holdsQueue.has(runId)) params.hold_queue = true;
    await socket.call('session.interrupt', params);
  }

  async steer(runId: string, text: string): Promise<SteerResult> {
    const socket = await this.connection();
    const generation = this.generations.get(runId);
    let result: Json;
    try {
      result = obj(
        await socket.call(
          'session.steer',
          generation === undefined ? { session_id: runId, text } : { session_id: runId, execution_generation: generation, text },
        ),
      );
    } catch (e) {
      if (e instanceof RpcError && e.code === 4010) {
        throw new HermesError('This agent can’t take a note mid-turn. Queue it for after the turn instead.');
      }
      throw e;
    }
    if (result.status === 'queued' || result.status === 'redirected') return 'accepted';
    // Legacy sessions reject only when no turn was running. A gateway session may reject after
    // delivery, so only an explicit `delivered: false` is safe to send again.
    if (result.status === 'rejected') return generation === undefined || result.delivered === false ? 'ended' : 'unknown';
    return 'unknown';
  }

  async commands(): Promise<SlashCommand[]> {
    const socket = await this.connection();
    const raw = await socket.call('commands.catalog', {});
    this.routes = parseRoutes(raw);
    return parseCatalog(raw);
  }

  async runCommand(storedId: string, name: string, arg: string): Promise<CommandResult> {
    const socket = await this.connection();
    let sessionId = await this.runtime(socket, storedId);
    const typed = arg ? `/${name} ${arg}` : `/${name}`;
    // A gateway-mode session resolves aliases itself before running (gateway/session_commands.py
    // _resolve_alias), so the end of the chain is checked here, from the catalog, first.
    if (!this.routes) await this.commands().catch(() => undefined);
    // A runtime id learned from the live list carries no snapshot: resume once to learn whether it is gateway-mode.
    if (!this.generations.has(sessionId)) sessionId = await this.runtime(socket, storedId, true);
    const gatewayMode = this.generations.has(sessionId);
    if (!this.routes && gatewayMode) throw new HermesError('Couldn’t read your gateway’s command list, so Pocketgate didn’t run that. Try again.');
    const route = resolveRoute(this.routes ?? { canon: {}, quick: {} }, name);
    if ('blocked' in route) throw new HermesError(`/${name} leads to /${route.blocked}. Pocketgate doesn’t run it: approvals stay a press and hold.`);
    if ('unknown' in route && gatewayMode) {
      throw new HermesError(`Pocketgate can’t see where /${name} leads, so it doesn’t run it. Give it the default description in Hermes, or run it there.`);
    }
    let target = name;
    let rest = arg;
    // One alias hop at most: a quick-command alias names another command.
    for (let hop = 0; hop < 2; hop++) {
      if (BLOCKED_COMMANDS.has(target)) throw new HermesError(`Pocketgate doesn’t run /${target}. Approvals stay a press and hold.`);
      let raw: unknown;
      try {
        raw = await socket.call('slash.exec', { session_id: sessionId, command: rest ? `/${target} ${rest}` : `/${target}` });
      } catch (e) {
        // Skills, bundles and commands that wait for input go through command.dispatch (Hermes answers 4018).
        if (!(e instanceof RpcError) || e.code !== 4018) throw e;
        raw = await socket.call('command.dispatch', { name: target, arg: rest, session_id: sessionId });
      }
      const result = parseDirective(raw, typed);
      if (result.kind !== 'alias') return result;
      const next = splitCommand(result.target.startsWith('/') ? result.target : `/${result.target}`);
      if (!next) return { kind: 'none' };
      target = next.name;
      rest = [next.arg, rest].filter(Boolean).join(' ');
    }
    return { kind: 'none' };
  }

  async resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void> {
    if (!approval.requestId) throw new HermesError('This approval has no request id to answer.');
    const socket = await this.connection();
    const gatewayPrompt = this.gatewayPrompts.get(approval.requestId);
    if (gatewayPrompt?.kind === 'approval') {
      await socket.call('approval.respond', {
        session_id: gatewayPrompt.sessionId,
        execution_generation: gatewayPrompt.generation,
        prompt_id: approval.requestId,
        choice,
      });
      this.gatewayPrompts.delete(approval.requestId);
      return;
    }
    const sessionId = this.eventApprovals.get(approval.requestId);
    if (sessionId !== undefined) {
      await socket.call('approval.respond', { session_id: sessionId, choice, request_id: approval.requestId });
      this.eventApprovals.delete(approval.requestId);
      return;
    }
    socket.respond(approval.requestId, { choice });
  }

  async answerPrompt(prompt: PromptRequest, answer: PromptAnswer): Promise<'expired' | void> {
    const socket = await this.connection();
    const gatewayPrompt = this.gatewayPrompts.get(prompt.requestId);
    if (gatewayPrompt?.kind === 'clarify') {
      // One `answer` per prompt id: picks on a pick-any question go as a JSON list (clarifyValue), several
      // questions as one answer with each after its question (singleAnswer). An empty answer is the documented skip.
      const result = obj(
        await socket.call('clarify.respond', {
          session_id: gatewayPrompt.sessionId,
          execution_generation: gatewayPrompt.generation,
          prompt_id: prompt.requestId,
          answer: singleAnswer(prompt, answer),
        }),
      );
      this.gatewayPrompts.delete(prompt.requestId);
      // The wait ran out, or another viewer answered, before this answer arrived (session_pending_controls.py:104).
      if (result.status === 'already_resolved') return 'expired';
      return;
    }
    const legacy = this.eventPrompts.get(prompt.requestId);
    if (legacy) {
      const base = { session_id: legacy.sessionId, request_id: prompt.requestId };
      if (legacy.kind === 'clarify') {
        // The same single `answer` field as a gateway session: every question's answer goes, not only the first.
        await socket.call('clarify.respond', { ...base, answer: answer.kind === 'clarify' ? singleAnswer(prompt, answer) : '' });
      } else if (legacy.kind === 'sudo') {
        await socket.call('sudo.respond', { ...base, password: answer.kind === 'value' ? answer.value : '' });
      } else {
        await socket.call('secret.respond', { ...base, value: answer.kind === 'value' ? answer.value : '' });
      }
      this.eventPrompts.delete(prompt.requestId);
      return;
    }
    if (prompt.kind === 'unsupported') {
      socket.respondError(prompt.requestId, -32601, 'Skipped in Pocketgate');
      return;
    }
    if (prompt.kind === 'clarify') {
      // No `answers` cancels every question.
      socket.respond(prompt.requestId, answer.kind === 'clarify' ? { answers: answer.answers } : {});
      return;
    }
    // An empty value is how the server reads "skipped".
    socket.respond(prompt.requestId, { value: answer.kind === 'value' ? answer.value : '' });
  }

  async liveSessions(): Promise<LiveSession[]> {
    const socket = await this.connection();
    let body: Json;
    try {
      body = obj(await socket.call('session.active_list', {}));
    } catch (e) {
      if (e instanceof RpcError) return []; // An older dashboard without the call.
      throw e;
    }
    const out: LiveSession[] = [];
    for (const raw of Array.isArray(body.sessions) ? body.sessions : []) {
      const o = obj(raw);
      const sessionId = str(o.session_key);
      const runtimeId = str(o.id);
      if (!sessionId || o.status === 'idle') continue;
      if (runtimeId) this.setRuntime(sessionId, runtimeId);
      out.push({ sessionId, waiting: o.status === 'waiting' });
    }
    return out;
  }

  /** The runtime id for calls outside a turn; resuming the session when the server has not seen it yet. */
  private async runtime(socket: RpcSocket, storedId: string, fresh = false): Promise<string> {
    const known = this.runtimeIds.get(storedId);
    if (known && !fresh) return known;
    const resumed = obj(await socket.call('session.resume', { session_id: storedId, omit_messages: true }));
    this.noteCwd(storedId, socket, resumed);
    const id = str(resumed.session_id) ?? storedId;
    this.setRuntime(storedId, id);
    this.noteSnapshot(socket, id, resumed);
    return id;
  }

  async listModels(sessionId: string): Promise<ModelList> {
    const socket = await this.connection();
    const known = this.runtimeIds.get(sessionId);
    const body = obj(await socket.call('model.options', known ? { session_id: known } : {}));
    const choices: ModelChoice[] = [];
    const current = str(body.model) ?? '';
    const currentProvider = str(body.provider) ?? '';
    let catalogUnknown = false;
    for (const raw of Array.isArray(body.providers) ? body.providers : []) {
      const p = obj(raw);
      const provider = str(p.slug);
      // A cold catalog cache lists the provider with no models: unknown, not "your model is gone".
      if (provider === currentProvider && (!Array.isArray(p.models) || p.models.length === 0)) catalogUnknown = true;
      // A provider nobody signed in to cannot run a turn; leave it out rather than offer a dead end.
      if (!provider || p.authenticated === false) continue;
      const pricing = obj(p.pricing);
      const unavailable = new Set(Array.isArray(p.unavailable_models) ? p.unavailable_models : []);
      for (const m of Array.isArray(p.models) ? p.models : []) {
        if (typeof m !== 'string' || unavailable.has(m)) continue;
        const price = obj(pricing[m]);
        const choice: ModelChoice = { model: m, provider, providerName: str(p.name) ?? provider, current: m === current && provider === currentProvider };
        if (price.free === true) choice.price = 'Free';
        else if (str(price.input) && str(price.output)) choice.price = `${str(price.input)} in · ${str(price.output)} out`;
        choices.push(choice);
      }
    }
    return { model: current, provider: currentProvider, choices, forChat: !!known, ...(catalogUnknown ? { catalogUnknown } : {}) };
  }

  /**
   * Switch this chat's model. `--session` keeps the change to this chat: the phone
   * never rewrites the server's default (no admin writes, D2).
   */
  async setModel(sessionId: string, choice: Pick<ModelChoice, 'model' | 'provider'>, confirmExpensive = false): Promise<{ needsConfirm?: string; warning?: string }> {
    const socket = await this.connection();
    const value = `${choice.model} --provider ${choice.provider} --session`;
    const set = async (fresh: boolean) =>
      obj(await socket.call('config.set', { key: 'model', value, session_id: await this.runtime(socket, sessionId, fresh), confirm_expensive_model: confirmExpensive }));
    let result: Json;
    try {
      result = await set(false);
    } catch (e) {
      if (!(e instanceof RpcError) || !this.runtimeIds.has(sessionId)) throw e;
      result = await set(true); // The server restarted and forgot the runtime id.
    }
    if (result.confirm_required === true) return { needsConfirm: str(result.confirm_message) ?? 'This model costs more than usual. Switch anyway?' };
    const warning = str(result.warning);
    return warning ? { warning } : {};
  }

  /**
   * Context figures for a chat this app already ran or resumed. Never resumes a
   * session just to ask, so opening an old chat leaves the gateway alone.
   */
  async contextUsage(sessionId: string): Promise<ContextUsage | null> {
    const known = this.runtimeIds.get(sessionId);
    if (!known) return null;
    const socket = await this.connection();
    try {
      return parseContextUsage(await socket.call('session.usage', { session_id: known }));
    } catch (e) {
      if (e instanceof RpcError) return null; // An older gateway, or the server forgot the session.
      throw e;
    }
  }

  // No compress() yet: Hermes gives the chat a new session id when it compresses
  // (tui_gateway/session_compression.py, _sync_session_key_after_compress), and
  // this client keys every chat by the old one. Add it with that re-mapping, tested
  // on a live gateway (D81).

  diagnose(): Promise<CheckStep[]> {
    return checkDashboard({
      baseUrl: this.baseUrl,
      fetch: this.options.fetch,
      bearer: () => this.bearer(),
      renew: this.options.login ? () => this.options.login!.renew().then(() => undefined) : undefined,
      openLive: async () => {
        const socket = await this.connection();
        try {
          // Any answer, even a refusal, proves the socket carries traffic both ways.
          await socket.call('client.capabilities', { server_requests: true }, 8000);
        } catch (e) {
          if (e instanceof RpcError) return;
          // Open but silent: drop it so the next use reconnects.
          socket.close();
          if (this.socket === socket) this.socket = null;
          throw e;
        }
      },
    });
  }

  sendMessage(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    attachments?: readonly Attachment[],
    options?: { truncateBeforeRowId?: number; submissionId?: string; instruction?: string },
  ): StreamHandle {
    return this.watchTurn(
      sessionId,
      {
        text,
        attachments: attachments ?? [],
        truncateBeforeRowId: options?.truncateBeforeRowId,
        submissionId: options?.submissionId,
        instruction: options?.instruction || undefined,
      },
      onEvent,
    );
  }

  /**
   * A gateway session (Hermes 1.0's default relay, D86) admits a prompt once per sign-in, chat and
   * `submission_id`: the same id again returns the admission it already made (gateway/session_authority.py,
   * persistence/sqlite/authority/_admission_store.py). A legacy in-process dashboard refuses the unknown key
   * (tui_gateway/contracts/base.py `extra="forbid"`), so the id is sent only to a gateway session, and only
   * there is a resend safe. Known once this chat has been resumed on this connection.
   */
  repeatSafe(sessionId: string, submissionId?: string): boolean {
    const known = this.runtimeIds.get(sessionId);
    if (known === undefined || !this.generations.has(known)) return false;
    // Images staged on a connection that has since closed go again without the id (see the submit): a second copy is possible.
    const staged = submissionId !== undefined ? this.stagedFor.get(submissionId) : undefined;
    return !(staged?.noId || (staged?.images && !this.sameConnection(staged.socket)));
  }

  private sameConnection(socket: RpcSocket): boolean {
    return socket === this.socket && !socket.closed;
  }

  /** Watch a run this app did not start, or lost when it was closed. Ends at once when nothing is running. */
  attach(sessionId: string, onEvent: (event: ChatEvent) => void): StreamHandle {
    return this.watchTurn(sessionId, null, onEvent);
  }

  private watchTurn(sessionId: string, submit: Submit | null, onEvent: (event: ChatEvent) => void): StreamHandle {
    let stopped = false;
    const waker = new Waker();
    let detach: (() => void) | null = null;
    this.turns += 1;
    const done = this.runTurn(sessionId, submit, onEvent, waker, () => stopped, (d) => (detach = d)).finally(() => {
      this.turns -= 1;
    });
    return {
      done,
      abort: () => {
        stopped = true;
        detach?.();
        waker.wake();
      },
      wake: () => waker.wake(),
    };
  }

  private delay(failures: number): number {
    return this.retryDelays[Math.min(failures, this.retryDelays.length) - 1] ?? 0;
  }

  /** Queue each file on the live session; a staged file comes back as a reference to add to the message. */
  private async upload(socket: RpcSocket, runtimeId: string, attachments: readonly Attachment[]): Promise<string[]> {
    const refs: string[] = [];
    for (const a of attachments) {
      if (a.kind === 'image') {
        await socket.call('image.attach_bytes', { session_id: runtimeId, content_base64: a.base64, filename: a.name }, UPLOAD_TIMEOUT_MS);
      } else if (a.kind === 'pdf') {
        await socket.call('pdf.attach', { session_id: runtimeId, content_base64: a.base64, filename: a.name }, UPLOAD_TIMEOUT_MS);
      } else {
        const staged = obj(
          await socket.call('file.attach', { session_id: runtimeId, data_url: `data:${a.mime};base64,${a.base64}`, name: a.name }, UPLOAD_TIMEOUT_MS),
        );
        const ref = str(staged.ref_text);
        if (ref) refs.push(ref);
      }
    }
    return refs;
  }

  /** Show one open server request, once. */
  private surface(request: ServerRequest, onEvent: (event: ChatEvent) => void, surfaced: Set<string>): void {
    if (surfaced.has(request.id)) return;
    // A gateway session can send the same prompt as an event and as a server request; show it once.
    const named = str(request.params.prompt_id) ?? str(request.params.request_id);
    if (named && named !== request.id && (surfaced.has(named) || this.gatewayPrompts.has(named))) return;
    surfaced.add(request.id);
    if (request.method === 'approval') onEvent({ type: 'approval.request', approval: approvalOf(request) });
    else onEvent({ type: 'prompt.request', prompt: promptOf(request) });
  }

  private async runTurn(
    storedId: string,
    submit: Submit | null,
    onEvent: (event: ChatEvent) => void,
    waker: Waker,
    isStopped: () => boolean,
    setDetach: (d: () => void) => void,
  ): Promise<void> {
    const surfaced = new Set<string>();
    let lastSeq = 0;
    let stale = false;
    let finished = false;
    let runtimeId = '';

    try {
      let socket = await this.connection();
      const resumed = obj(await socket.call('session.resume', { session_id: storedId, omit_messages: true }));
      this.noteCwd(storedId, socket, resumed);
      runtimeId = str(resumed.session_id) ?? storedId;
      const todoState = obj(resumed.todo_state);
      if (Array.isArray(todoState.todos)) {
        const revision = typeof todoState.revision === 'number' ? todoState.revision : 0;
        onEvent({ type: 'todo.updated', todos: parseTodos(todoState.todos), revision, snapshot: true });
      }
      this.setRuntime(storedId, runtimeId);
      this.noteSnapshot(socket, runtimeId, resumed);
      if (!submit) {
        // Attaching: anything to watch? An idle session with nothing open ends here.
        const status = str(resumed.status);
        const running = resumed.running === true || obj(resumed.inflight).streaming === true || status === 'waiting' || status === 'working' || status === 'starting';
        const open = Array.isArray(resumed.open_requests) ? resumed.open_requests : [];
        const pendingApproval = obj(resumed.pending_approval);
        const gatewayWaiting = Array.isArray(resumed.prompts) && resumed.prompts.length > 0;
        if (!running && open.length === 0 && !str(pendingApproval.request_id) && !gatewayWaiting) {
          onEvent({ type: 'done' });
          return;
        }
        // Events before this moment were never seen, so the stored transcript is reloaded at the end.
        stale = true;
      }
      onEvent({ type: 'run.started', runId: runtimeId, sessionId: storedId });

      // Ends the current watch at once, as a detach does (D147: a resend the gateway already had).
      let endWatch = () => undefined as void;
      // Settled by message.complete, or by the socket closing.
      const watch = (s: RpcSocket) =>
        new Promise<'complete' | 'closed'>((resolve) => {
          const offEvent = s.onEvent((e) => {
            if (e.sessionId !== runtimeId) return;
            if (e.seq !== null) {
              if (e.seq <= lastSeq) return; // already applied (replay overlap)
              lastSeq = e.seq;
            }
            if (this.applyEvent(e, onEvent)) {
              finished = true;
              cleanup();
              resolve('complete');
            }
          });
          const offRequest = s.onRequest((r) => {
            if (str(r.params.session_id) !== runtimeId) return false;
            this.surface(r, onEvent, surfaced);
            return true;
          });
          const offClose = s.onClose(() => {
            cleanup();
            resolve('closed');
          });
          const cleanup = () => {
            offEvent();
            offRequest();
            offClose();
          };
          endWatch = () => {
            cleanup();
            resolve('closed');
          };
          setDetach(endWatch);
        });

      const firstWatch = watch(socket);
      if (submit) {
        // D147: the gateway's idempotency key, only where it is known (a legacy dashboard refuses an unknown key).
        const key = submit.submissionId && this.generations.has(runtimeId) ? submit.submissionId : undefined;
        let sid = key;
        const before = key ? this.stagedFor.get(key) : undefined;
        const staged = (a: Attachment) => a.kind === 'image' || a.kind === 'pdf';
        const images = submit.attachments.some(staged);
        let refs: string[];
        if (before && before.socket === socket) {
          // A resend on the connection the first copy's files were staged on: Hermes replays the first
          // admission's images, or still holds them if it never admitted it. Staging them again would
          // leave the new copies for the next prompt.
          refs = before.refs;
          if (before.noId) {
            // An earlier resend went without the id (below), so this one does too. Without an id there is no
            // replay: if that copy was admitted it used its images, so they go again rather than the resend
            // arriving without them (Codex P2). The confirm already warned of a second copy.
            sid = undefined;
            if (before.images) await this.upload(socket, runtimeId, submit.attachments.filter(staged));
          }
        } else if (before) {
          // A new connection staged nothing yet: images go again. A text file's reference names a file the
          // gateway keeps, so the text stays the same. Without the id, since a conflict (the first copy
          // is there) would strand the new images for the next prompt; the confirm warned of a second copy.
          await this.upload(socket, runtimeId, submit.attachments.filter(staged));
          refs = before.refs;
          if (before.images) sid = undefined;
        } else refs = await this.upload(socket, runtimeId, submit.attachments);
        const text = refs.length > 0 ? [submit.text, ...refs].filter((part) => part !== '').join('\n') : submit.text;
        if (submit.truncateBeforeRowId !== undefined && this.generations.has(runtimeId)) {
          throw new HermesError('Replace from here isn’t available on this gateway’s session setup. Send the edit as a new chat instead.');
        }
        const cut =
          submit.truncateBeforeRowId !== undefined ? { truncate_before_row_id: submit.truncateBeforeRowId, confirm_truncate: true } : {};
        const id = sid ? { submission_id: sid } : {};
        // D148: a gateway session takes `api_text`, the model-facing text of this one turn, while the stored message
        // stays `text` (gateway/session_cli_turn.py, run_turn_runner.py `_prepare_turn_message`). A legacy dashboard
        // session has no such field and refuses an unknown key, so there the instruction is not sent, and said so.
        // Hermes sets the turn's message to `api_text` (run_turn_runner.py:1059-1065) after its inbound step built it
        // (run_inbound.py `_prepare_inbound_message_text`): with an image or PDF staged (a PDF goes as page images),
        // that text holds the image's description for a model without vision, so `api_text` would drop it. Such a
        // message goes without the instruction. So does a message that starts with "/": the inbound step rewrites
        // /skill, /queue, /steer, /init, /moa, /learn, /plan, /blueprint and quick commands, among others, into the turn's text (run_inbound.py, run_inbound_moa.py), and
        // `api_text` would replace that rewrite (QC round 2). Decided from this send's own files and typed text
        // only, which a resend repeats (D147), so the same message always carries the same payload. A text file's
        // `@file:` reference is kept: Hermes expands the references in `api_text` too (session_context_refs.py
        // `turn_references`).
        const gatewaySession = this.generations.has(runtimeId);
        const withheld = !gatewaySession ? undefined : images ? 'attachment' : startsAsCommand(submit.text) ? 'command' : undefined;
        const told = submit.instruction && gatewaySession && !withheld ? { api_text: withInstruction(submit.instruction, text) } : {};
        if (submit.instruction) {
          onEvent(withheld ? { type: 'instruction.carried', carried: false, withheld } : { type: 'instruction.carried', carried: gatewaySession });
        }
        if (key && !sid) {
          // Remember the new connection's staging, so a second resend on it stages nothing again (QC round 2).
          this.stagedFor.delete(key);
          this.stagedFor.set(key, { socket, refs, images, noId: true });
        }
        if (sid) {
          this.stagedFor.delete(sid);
          this.stagedFor.set(sid, { socket, refs, images });
          while (this.stagedFor.size > STAGED_PROMPTS) this.stagedFor.delete(this.stagedFor.keys().next().value!);
        }
        let status: string | undefined;
        try {
          status = str(obj(await socket.call('prompt.submit', { session_id: runtimeId, text, ...cut, ...id, ...told })).status);
        } catch (e) {
          // The same id with another payload: the first copy is the one on the gateway, in a state not said.
          if (!sid || !(e instanceof RpcError) || refusalReason(e.data, e.message) !== 'admission_conflict') throw e;
          status = 'conflict';
        }
        // The gateway answered the submit: it has the prompt, whatever happens to this socket next.
        onEvent({ type: 'prompt.accepted' });
        if (sid && (status === 'terminal' || status === 'unknown' || status === 'conflict')) {
          // A resend answered with the first copy: settled, or in a state this stream can't follow. No events
          // are sure to come, so this watch ends now; the stored chat has what happened, and the chat store
          // asks the gateway for a run to watch after a resend (a first copy still queued or running).
          finished = true;
          stale = true;
          endWatch();
        }
      } else {
        const partial = str(obj(resumed.inflight).assistant);
        if (partial) onEvent({ type: 'assistant.delta', runId: runtimeId, delta: partial });
        for (const r of Array.isArray(resumed.open_requests) ? resumed.open_requests : []) {
          const o = obj(r);
          const id = str(o.id);
          const method = str(o.method);
          if (id && method) this.surface({ id, method, params: { session_id: runtimeId, ...obj(o.params) } }, onEvent, surfaced);
        }
        const waitingApproval = obj(resumed.pending_approval);
        const approvalId = str(waitingApproval.request_id);
        if (approvalId && !surfaced.has(approvalId)) {
          this.applyEvent({ type: 'approval.request', sessionId: runtimeId, seq: null, payload: waitingApproval }, onEvent);
        }
        // A gateway session lists what waits on the person as `prompts` (the alert-to-approval path).
        this.reopenGatewayPrompts(resumed.prompts, runtimeId, onEvent, surfaced);
      }
      let outcome = await firstWatch;

      let failures = 0;
      let reconnecting = false;
      while (outcome === 'closed' && !finished && !isStopped()) {
        if (!reconnecting) {
          reconnecting = true;
          onEvent({ type: 'connection', state: 'reconnecting' });
        }
        failures += 1;
        if (failures > MAX_RECONNECT_FAILURES) {
          onEvent({ type: 'error', message: 'Lost the connection to the dashboard. The agent may still be working; pull to refresh later.' });
          stale = true;
          break;
        }
        await waker.sleep(this.delay(failures));
        if (isStopped()) break;
        try {
          socket = await this.connection();
        } catch (e) {
          if (e instanceof RpcRefused || e instanceof SignInExpired) throw e;
          continue;
        }
        failures = 0;
        reconnecting = false;
        onEvent({ type: 'connection', state: 'live' });
        const next = watch(socket);
        const caughtUp = await this.catchUp(socket, runtimeId, storedId, lastSeq, onEvent, surfaced);
        if (caughtUp.runtimeId !== runtimeId) {
          // Re-attached under a new runtime id: events before it are lost, so the transcript is the record.
          runtimeId = caughtUp.runtimeId;
          this.setRuntime(storedId, runtimeId);
          lastSeq = 0;
          stale = true;
        }
        if (caughtUp.lastSeq > lastSeq) lastSeq = caughtUp.lastSeq;
        if (caughtUp.stale) stale = true;
        if (caughtUp.finished) {
          finished = true;
          break;
        }
        outcome = await next;
      }
    } catch (e) {
      // D147: an answer that turns the request down is a refusal, not a connection that may have lost the prompt.
      const refused = e instanceof RpcError || e instanceof RpcRefused || e instanceof SignInExpired;
      if (!isStopped()) onEvent({ type: 'error', message: (e as Error).message, ...(refused ? { refused: true as const } : {}) });
    }
    if (stale) onEvent({ type: 'history.reload' });
    onEvent({ type: 'done' });
  }

  /** Gateway sessions report the run's execution generation; legacy dashboards never do. */
  /** A resume snapshot: its generation, and whether the owner knows `hold_queue` (it reports `queue_held`). */
  private noteSnapshot(socket: RpcSocket, runtimeId: string, resumed: Json): void {
    this.snapshots.set(runtimeId, socket);
    if (resumed.auto_continue && typeof resumed.auto_continue === 'object') this.continuing.set(runtimeId, Date.now());
    this.noteGeneration(runtimeId, resumed.execution_generation);
    const fences = snapshotFences(resumed);
    if (fences) this.revisions.set(runtimeId, fences.revision);
    if (typeof resumed.queue_held === 'boolean') this.holdsQueue.add(runtimeId);
  }

  private forgetSnapshots(socket: RpcSocket): void {
    for (const [runtimeId, readOn] of this.snapshots) if (readOn === socket) this.snapshots.delete(runtimeId);
  }

  private stillContinuing(runtimeId: string): boolean {
    const seen = this.continuing.get(runtimeId);
    if (seen === undefined) return false;
    if (Date.now() - seen < CONTINUE_HOLD_MS) return true;
    this.continuing.delete(runtimeId);
    return false;
  }

  private noteGeneration(runtimeId: string, value: unknown): void {
    if (typeof value === 'number' && Number.isFinite(value)) this.generations.set(runtimeId, value);
  }

  /** Show one gateway-session prompt (`prompt_id`), once. */
  private surfaceGatewayPrompt(
    kind: 'approval' | 'clarify',
    payload: Json,
    sessionId: string,
    eventGeneration: number | undefined,
    onEvent: (event: ChatEvent) => void,
    surfaced?: Set<string>,
  ): void {
    const promptId = str(payload.prompt_id);
    if (!promptId || this.gatewayPrompts.has(promptId) || surfaced?.has(promptId)) return;
    const generation =
      typeof payload.execution_generation === 'number' ? payload.execution_generation : (eventGeneration ?? this.generations.get(sessionId));
    if (generation === undefined) return; // Cannot be answered without it; the resume snapshot will carry it.
    this.noteGeneration(sessionId, generation);
    this.gatewayPrompts.set(promptId, { sessionId, generation, kind });
    surfaced?.add(promptId);
    if (kind === 'approval') {
      onEvent({ type: 'approval.request', approval: { ...approvalOf({ id: promptId, method: 'approval', params: payload }), runId: sessionId } });
      return;
    }
    const prompt = promptOf({ id: promptId, method: 'clarify', params: { ...payload, session_id: sessionId } });
    if (prompt.questions?.length === 1 && payload.multi_select === true) prompt.questions[0]!.multi = true;
    // How long the gateway waits before the agent carries on without an answer (dashboard turns only).
    const wait = payload.timeout_s;
    if (typeof wait === 'number' && Number.isFinite(wait) && wait > 0) prompt.waitSeconds = wait;
    onEvent({ type: 'prompt.request', prompt });
  }

  private reopenGatewayPrompts(prompts: unknown, sessionId: string, onEvent: (event: ChatEvent) => void, surfaced: Set<string>): void {
    for (const raw of Array.isArray(prompts) ? prompts : []) {
      const p = obj(raw);
      const kind = p.kind === 'clarify' ? 'clarify' : p.kind === 'approval' ? 'approval' : null;
      if (kind) this.surfaceGatewayPrompt(kind, p, sessionId, undefined, onEvent, surfaced);
    }
  }

  /** Apply one event; true when it ended the turn. */
  private applyEvent(e: RpcEvent, onEvent: (event: ChatEvent) => void): boolean {
    if (e.generation !== undefined) this.noteGeneration(e.sessionId, e.generation);
    if (e.type === 'approval.settled' || e.type === 'clarify.settled') {
      // A gateway session settled the prompt (answered elsewhere, timed out, or the run moved on).
      const id = str(e.payload.prompt_id);
      if (id) {
        this.gatewayPrompts.delete(id);
        onEvent({ type: 'prompt.cancelled', requestIds: [id] });
      }
      return false;
    }
    if ((e.type === 'approval.request' || e.type === 'clarify.request') && !str(e.payload.request_id) && str(e.payload.prompt_id)) {
      this.surfaceGatewayPrompt(e.type === 'approval.request' ? 'approval' : 'clarify', e.payload, e.sessionId, e.generation, onEvent);
      return false;
    }
    if (e.type === 'message.complete') {
      const p = e.payload;
      // A refusal the gateway describes itself (`error_surface`, session_settlement_recovery.completion_payload),
      // such as a message typed into a scheduled job's run (`cron_session_read_only`, D145).
      const code = str(obj(p.error_surface).code);
      const content = typeof p.text === 'string' ? p.text : '';
      // That refusal's sentence comes as the turn's text: it is the gateway speaking, never the agent's reply.
      if (content && p.response_reused !== true && code !== JOB_READ_ONLY_CODE) onEvent({ type: 'assistant.completed', runId: e.sessionId, content });
      const usage = parseContextUsage(p.usage);
      if (usage) onEvent({ type: 'session.usage', runId: e.sessionId, usage });
      const status = terminalOf(p.status);
      const error = str(p.error) ?? str(p.failure_reason);
      onEvent({ type: 'run.terminal', runId: e.sessionId, status, ...(error ? { error } : {}), ...(code ? { code } : {}) });
      return true;
    }
    if (e.type === 'error') {
      // A refused or failed turn ends here: no message.complete follows, and the composer must unlock.
      onEvent({ type: 'error', message: str(e.payload.message) ?? 'Your gateway reported an error.' });
      return true;
    }
    if (e.type === 'clarify.request' || e.type === 'secret.request' || e.type === 'sudo.request') {
      // Older servers send prompts as events, paired with a `<kind>.respond` call.
      const requestId = str(e.payload.request_id);
      const method = e.type.slice(0, e.type.indexOf('.'));
      if (requestId && !this.eventPrompts.has(requestId)) {
        const prompt = promptOf({ id: requestId, method, params: { ...e.payload, session_id: e.sessionId } });
        this.eventPrompts.set(requestId, { sessionId: e.sessionId, kind: prompt.kind });
        onEvent({ type: 'prompt.request', prompt });
      }
      return false;
    }
    if (e.type === 'approval.request') {
      // Hermes 0.21 sends the approval as an event; newer builds send an `approval` server request.
      const requestId = str(e.payload.request_id);
      if (requestId && !this.eventApprovals.has(requestId)) {
        this.eventApprovals.set(requestId, e.sessionId);
        onEvent({ type: 'approval.request', approval: { ...approvalOf({ id: requestId, method: 'approval', params: e.payload }), runId: e.sessionId } });
      }
      return false;
    }
    const mapped = toTurnEvent(e);
    if (mapped) onEvent(mapped);
    return false;
  }

  /** After a reconnect: replay missed events, or re-attach when the server no longer has them. */
  private async catchUp(
    socket: RpcSocket,
    runtimeId: string,
    storedId: string,
    lastSeq: number,
    onEvent: (event: ChatEvent) => void,
    surfaced: Set<string>,
  ): Promise<{ runtimeId: string; lastSeq: number; stale: boolean; finished: boolean }> {
    let seq = lastSeq;
    const reopen = (requests: unknown, sessionId: string) => {
      for (const r of Array.isArray(requests) ? requests : []) {
        const o = obj(r);
        const id = str(o.id);
        const method = str(o.method);
        if (id && method) this.surface({ id, method, params: { session_id: sessionId, ...obj(o.params) } }, onEvent, surfaced);
      }
    };
    try {
      const since = obj(await socket.call('session.events.since', { session_id: runtimeId, last_seen: lastSeq }));
      // Hermes 1.0 gateway sessions say `snapshot_required` when the replay cannot be trusted.
      if (since.truncated !== true && since.snapshot_required !== true) {
        for (const raw of Array.isArray(since.events) ? since.events : []) {
          const p = obj(raw);
          const s = typeof p.seq === 'number' ? p.seq : null;
          if (s !== null && s <= seq) continue;
          if (s !== null) seq = s;
          const event: RpcEvent = { type: str(p.type) ?? '', sessionId: runtimeId, seq: s, payload: obj(p.payload) };
          if (typeof p.execution_generation === 'number') event.generation = p.execution_generation;
          if (this.applyEvent(event, onEvent)) return { runtimeId, lastSeq: seq, stale: false, finished: true };
        }
        reopen(since.open_requests, runtimeId);
        return { runtimeId, lastSeq: seq, stale: false, finished: false };
      }
    } catch {
      // Unknown runtime id after a server restart: fall through to re-attach.
    }
    const resumed = obj(await socket.call('session.resume', { session_id: storedId, omit_messages: true }));
    this.noteCwd(storedId, socket, resumed);
    const nextId = str(resumed.session_id) ?? storedId;
    this.noteSnapshot(socket, nextId, resumed);
    reopen(resumed.open_requests, nextId);
    this.reopenGatewayPrompts(resumed.prompts, nextId, onEvent, surfaced);
    const running =
      resumed.running === true || obj(resumed.inflight).streaming === true || (Array.isArray(resumed.prompts) && resumed.prompts.length > 0);
    if (!running) {
      onEvent({ type: 'run.terminal', runId: nextId, status: 'completed' });
      return { runtimeId: nextId, lastSeq: 0, stale: true, finished: true };
    }
    return { runtimeId: nextId, lastSeq: 0, stale: true, finished: false };
  }
}
