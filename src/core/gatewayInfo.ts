/**
 * The read-only parts of the Gateway section in Settings (1.4, D82): providers,
 * models, skills, connectors, logs, and the plan limits the context ring warns
 * about. Nothing here writes to the gateway.
 *
 * Wire shapes are read from Hermes v1.0.0 source, never run:
 *   GET /api/model/options       hermes_cli/web_routers/models.py:175, payload from
 *                                hermes_cli/inventory.py build_model_options_payload (211),
 *                                _apply_limits (243), _apply_usage (276), plan_usage (887)
 *   GET /api/providers/oauth     hermes_cli/web_routers/oauth.py:683
 *   GET /api/skills              hermes_cli/web_routers/skills.py:366
 *   GET /api/mcp/servers         hermes_cli/web_routers/mcp.py:76, rows from
 *                                hermes_cli/web_server_mcp.py _mcp_server_summary (84)
 *   mcp.servers.status (socket)  tui_gateway/methods_tools.py:1477
 *   GET /api/logs                hermes_cli/web_routers/status.py:1055
 *
 * Secrets: every parser copies an allowlist of fields and drops the rest, so a
 * token preview, an env value, a URL or a command line never reaches UI state.
 * Log lines are redacted again here, on top of Hermes's own RedactingFormatter.
 */

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

// ── Shapes ───────────────────────────────────────────────────────────────────

export type ProviderAccess = 'signed-in' | 'key-set' | 'custom' | 'local' | 'not-set-up';

export interface ProviderRow {
  id: string;
  name: string;
  /** How the gateway reaches it: a sign-in, a key that is set (never its value), a custom endpoint, a local model. */
  access: ProviderAccess;
  /** The provider new chats use. */
  active: boolean;
  /** How many models the gateway lists for it, when it lists any. */
  models: number | null;
}

export interface ModelGroup {
  provider: string;
  name: string;
  active: boolean;
  models: string[];
}

export interface ModelsView {
  /** The default model new chats start on, or null when none is set. */
  current: { model: string; provider: string; providerName: string } | null;
  groups: ModelGroup[];
}

export type SkillSource = 'hub' | 'bundled' | 'external' | 'agent';

export interface SkillRow {
  name: string;
  description: string | null;
  category: string | null;
  enabled: boolean;
  source: SkillSource | null;
}

export type ConnectorState = 'connected' | 'connecting' | 'failed' | 'needs-sign-in' | 'off' | 'idle' | 'configured';

export interface ConnectorRow {
  name: string;
  /** Null when only the configuration was readable (no live state). */
  state: ConnectorState | null;
  tools: number | null;
  /** The plugin that adds it, when one does. */
  plugin: string | null;
  description: string | null;
}

export type LogFile = 'agent' | 'gateway' | 'errors';
export type LogLevel = 'ALL' | 'INFO' | 'WARNING' | 'ERROR';
export const LOG_FILES: ReadonlyArray<{ value: LogFile; label: string }> = [
  { value: 'agent', label: 'Agent' },
  { value: 'gateway', label: 'Gateway' },
  { value: 'errors', label: 'Errors' },
];
export const LOG_LEVELS: ReadonlyArray<{ value: LogLevel; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'INFO', label: 'Info' },
  { value: 'WARNING', label: 'Warnings' },
  { value: 'ERROR', label: 'Errors' },
];
/** Lines asked for. Hermes caps a read at 500 (status.py get_logs). */
export const LOG_REQUEST_LINES = 200;
/** Lines held in memory at most, and characters kept of one line. */
export const LOG_MAX_LINES = 300;
export const LOG_MAX_CHARS = 2000;

export interface LogLine {
  text: string;
  level: 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL' | null;
}

export interface LogView {
  file: LogFile;
  /** Newest first. */
  lines: LogLine[];
}

/** One allowance window a provider reports, such as a daily or weekly plan limit. */
export interface PlanWindow {
  provider: string;
  providerName: string;
  label: string;
  /** 0–100. */
  usedPercent: number;
  /** Unix ms, or null. */
  resetsAt: number | null;
  /**
   * Which of a pooled provider's accounts this is (usage.accounts), null for a
   * provider with one. The account's own label, or "Account 2" when it has none,
   * repeats another's, or looks like an email address (never shown). A fallback
   * name never takes a label another account really has. For display only:
   * `accountIndex` is the identity.
   */
  account: string | null;
  /**
   * The account's position in usage.accounts, null for a provider with one.
   * Unique per provider, unlike a name: what tells accounts apart (nearLimit, list keys).
   */
  accountIndex: number | null;
}

/** Why a provider cannot run now: a rate limit the gateway is waiting out, or a plan paused at the provider. */
export type PauseReason = 'rate-limit' | 'plan';

export interface PlanLimits {
  windows: PlanWindow[];
  /**
   * Providers that cannot run right now: paused by the gateway for a rate limit
   * (inventory.py _apply_limits), or on a plan the provider has paused
   * (plan_usage.paused_reason, inventory.py _attach_nous_plan_usage).
   */
  limited: Array<{ provider: string; providerName: string; resetsAt: number | null; reason: PauseReason }>;
}

/** What the Gateway section reads. Each call resolves `null` when this Hermes lacks the route. */
export interface GatewayInfoSource {
  providers(): Promise<ProviderRow[] | null>;
  models(): Promise<ModelsView | null>;
  skills(): Promise<SkillRow[] | null>;
  connectors(): Promise<ConnectorRow[] | null>;
  logs(query: { file: LogFile; level: LogLevel }): Promise<LogView | null>;
  limits(): Promise<PlanLimits | null>;
}

// ── Parsers ──────────────────────────────────────────────────────────────────

interface OptionRow {
  slug: string;
  name: string;
  current: boolean;
  authenticated: boolean;
  authType: string | null;
  userDefined: boolean;
  models: string[];
  total: number | null;
  raw: Json;
}

function optionRows(body: unknown): OptionRow[] {
  return arr(obj(body).providers)
    .map((r): OptionRow | null => {
      const o = obj(r);
      const slug = str(o.slug);
      if (!slug) return null;
      const unavailable = new Set(arr(o.unavailable_models).filter((m): m is string => typeof m === 'string'));
      return {
        slug,
        name: str(o.name) ?? slug,
        current: o.is_current === true,
        // A row without the flag is one Hermes listed because it can run (model_switch_providers.py).
        authenticated: o.authenticated !== false,
        authType: str(o.auth_type),
        userDefined: o.is_user_defined === true,
        models: arr(o.models).filter((m): m is string => typeof m === 'string' && m !== '' && !unavailable.has(m)),
        total: num(o.total_models),
        raw: o,
      };
    })
    .filter((r): r is OptionRow => r !== null);
}

/** GET /api/model/options → the default model and the models each ready provider offers. */
export function parseModels(body: unknown): ModelsView {
  const b = obj(body);
  const rows = optionRows(body);
  const model = str(b.model);
  const provider = str(b.provider);
  const currentRow = rows.find((r) => r.slug === provider) ?? rows.find((r) => r.current);
  return {
    current: model ? { model, provider: provider ?? currentRow?.slug ?? '', providerName: currentRow?.name ?? provider ?? '' } : null,
    groups: rows
      .filter((r) => r.authenticated && r.models.length > 0)
      .map((r) => ({ provider: r.slug, name: r.name, active: r.slug === (provider ?? currentRow?.slug), models: r.models })),
  };
}

function accessOf(r: OptionRow): ProviderAccess {
  if (!r.authenticated) return 'not-set-up';
  if (r.userDefined) return 'custom';
  if (r.authType === 'local' || r.raw.source === 'local-runtime') return 'local';
  if (r.authType && /oauth|device|external|pkce/i.test(r.authType)) return 'signed-in';
  return 'key-set';
}

/**
 * Providers from GET /api/model/options, joined with the sign-in accounts of
 * GET /api/providers/oauth. Only `id`, `name` and `status.logged_in` are read
 * from the accounts route: its `token_preview`, `source_label` and commands are
 * dropped here.
 */
export function parseProviders(options: unknown, accounts: unknown): ProviderRow[] {
  const b = obj(options);
  const activeSlug = str(b.provider);
  const out = new Map<string, ProviderRow>();
  for (const r of optionRows(options)) {
    out.set(r.slug, {
      id: r.slug,
      name: r.name,
      access: accessOf(r),
      active: activeSlug ? r.slug === activeSlug : r.current,
      models: r.total ?? (r.models.length > 0 ? r.models.length : null),
    });
  }
  for (const raw of arr(obj(accounts).providers)) {
    const o = obj(raw);
    const id = str(o.id);
    if (!id) continue;
    const signedIn = obj(o.status).logged_in === true;
    const known = out.get(id);
    if (known) {
      if (signedIn) known.access = 'signed-in';
      continue;
    }
    out.set(id, { id, name: str(o.name) ?? id, access: signedIn ? 'signed-in' : 'not-set-up', active: id === activeSlug, models: null });
  }
  const rank = (p: ProviderRow) => (p.active ? 0 : p.access === 'not-set-up' ? 2 : 1);
  return [...out.values()].sort((a, c) => rank(a) - rank(c) || a.name.localeCompare(c.name));
}

/** Something that reads as an email address: an account label like that is not put on screen. */
const EMAIL_RE = /\S+@\S+\.\S+/;

/** GET /api/model/options → every allowance window and current rate limit the providers report. */
export function parseLimits(body: unknown): PlanLimits {
  const windows: PlanWindow[] = [];
  const limited: PlanLimits['limited'] = [];
  for (const r of optionRows(body)) {
    const base = { provider: r.slug, providerName: r.name };
    const usage = obj(r.raw.usage);
    const wire = (w: unknown, account: string | null, accountIndex: number | null) => {
      const o = obj(w);
      const used = num(o.used_percent);
      if (used === null) return;
      windows.push({ ...base, label: str(o.label) ?? 'Plan', usedPercent: Math.max(0, Math.min(100, used)), resetsAt: timeOf(o.resets_at), account, accountIndex });
    };
    for (const w of arr(usage.windows)) wire(w, null, null);
    const accounts = arr(usage.accounts).map((a) => obj(a));
    // Each shown label keeps its first account; the rest get "Account N", skipping any N a real label holds.
    const kept = new Map<number, string>();
    const names = new Set<string>();
    accounts.forEach((acct, i) => {
      const label = str(acct.label);
      if (label && !EMAIL_RE.test(label) && !names.has(label)) {
        kept.set(i, label);
        names.add(label);
      }
    });
    accounts.forEach((acct, i) => {
      let name = kept.get(i);
      if (name === undefined) {
        let n = i + 1;
        while (names.has(`Account ${n}`)) n++;
        name = `Account ${n}`;
        names.add(name);
      }
      for (const w of arr(acct.windows)) wire(w, name, i);
    });
    // A window plan's gauges (Nous) ride in usage.windows too, except when an allowance is
    // already spent (inventory.py _attach_nous_plan_usage): read the gauges only then.
    if (arr(usage.windows).length === 0 && arr(usage.accounts).length === 0) {
      for (const g of arr(obj(r.raw.plan_usage).gauges)) {
        const o = obj(g);
        const left = num(o.left_fraction);
        if (left === null) continue;
        windows.push({
          ...base,
          label: str(o.title) ?? str(o.label) ?? 'Plan',
          usedPercent: Math.round(Math.max(0, Math.min(1, 1 - left)) * 10000) / 100,
          resetsAt: timeOf(o.resets_at_ms),
          account: null,
          accountIndex: null,
        });
      }
    }
    const limit = obj(r.raw.limit);
    if (limit.scope === 'account') limited.push({ ...base, resetsAt: timeOf(limit.resets_at), reason: 'rate-limit' });
    else if (str(obj(r.raw.plan_usage).paused_reason)) limited.push({ ...base, resetsAt: null, reason: 'plan' });
  }
  return { windows, limited };
}

const SKILL_SOURCES = new Set<SkillSource>(['hub', 'bundled', 'external', 'agent']);

/** GET /api/skills: a bare array of {name, description, category, enabled, provenance, ...}. */
export function parseSkills(body: unknown): SkillRow[] {
  const rows = Array.isArray(body) ? body : arr(obj(body).skills);
  return rows
    .map((r): SkillRow | null => {
      const o = obj(r);
      const name = str(o.name);
      if (!name) return null;
      const source = str(o.provenance) as SkillSource | null;
      return {
        name,
        description: str(o.description),
        category: str(o.category),
        enabled: o.enabled !== false,
        source: source && SKILL_SOURCES.has(source) ? source : null,
      };
    })
    .filter((s): s is SkillRow => s !== null)
    .sort((a, b) => (a.category ?? '').localeCompare(b.category ?? '') || a.name.localeCompare(b.name));
}

function connectorState(o: Json): ConnectorState | null {
  if (o.needs_auth === true) return 'needs-sign-in';
  switch (str(o.status)) {
    case 'connected':
      return 'connected';
    case 'connecting':
      return 'connecting';
    case 'failed':
      return 'failed';
    case 'disabled':
      return 'off';
    case 'lazy':
      return 'idle';
    case 'configured':
      return 'configured';
    default:
      if (o.disabled === true) return 'off';
      if (o.connected === true) return 'connected';
      return null;
  }
}

/**
 * Connectors (MCP servers): live state from the socket's `mcp.servers.status`
 * where it answers, configuration from GET /api/mcp/servers. Only name, state,
 * tool count, plugin and description are kept: `url`, `command`, `args`, `env`
 * and `auth` are dropped here.
 */
export function parseConnectors(status: unknown, config: unknown): ConnectorRow[] {
  const out = new Map<string, ConnectorRow>();
  for (const raw of arr(obj(config).servers)) {
    const o = obj(raw);
    const name = str(o.name);
    if (!name) continue;
    out.set(name, {
      name,
      state: o.enabled === false ? 'off' : null,
      tools: null,
      plugin: str(o.plugin),
      description: str(o.description),
    });
  }
  for (const raw of arr(obj(status).servers)) {
    const o = obj(raw);
    const name = str(o.name);
    if (!name) continue;
    const known = out.get(name);
    const row: ConnectorRow = known ?? { name, state: null, tools: null, plugin: str(o.plugin), description: null };
    row.state = connectorState(o) ?? row.state;
    row.tools = num(o.tools) ?? row.tools;
    out.set(name, row);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const LEVEL_RE = /\s(DEBUG|INFO|WARNING|ERROR|CRITICAL)\s/;
const LEVEL_ORDER: Record<NonNullable<LogLine['level']>, number> = { DEBUG: 0, INFO: 1, WARNING: 2, ERROR: 3, CRITICAL: 4 };

/**
 * Credential-shaped text in a log line, replaced before it is held. Hermes
 * already redacts on write (hermes_logging.py RedactingFormatter); this is the
 * second lock, for an older Hermes or a line printed around the formatter.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{12,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bhf_[A-Za-z0-9]{20,}/g,
  /\bnvapi-[A-Za-z0-9_-]{20,}/g,
  // Telegram bot token, bare or in an api.telegram.org/bot<token>/ path.
  /\b(?:bot)?\d{6,12}:[A-Za-z0-9_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];
/** The user and password in scheme://user:pw@host. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@?#]+@/gi;
/** A signature or key in a query string. */
const QUERY_SECRET = /([?&](?:key|api_key|apikey|sig|signature|token|access_token|refresh_token|password)=)[^&\s#"']+/gi;
/**
 * key=value and "key": "value" where the key IS a credential word or ends in
 * one after _ or - (OPENAI_API_KEY, client_secret, X-Api-Key), so
 * prompt_tokens=, max_tokens: and tokenizer= are left alone. A quoted value is
 * hidden to its closing quote, spaces and all; an unquoted one to the next
 * space or separator.
 */
const SECRET_PAIR =
  /\b((?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|apikey|key|token|secret|password|passwd|pwd|authorization|cookie|credentials?))(?![A-Za-z0-9_])(["']?\s*[:=]\s*)(?:"([^"]*)"|'([^']*)'|(?![{[])([^\s"',;&]+))/gi;
const PASSWORD_IS = /\b(password|passphrase|passcode)(\s+is\s+)(\S+)/gi;

function kept(value: string): boolean {
  return value === '' || value === '[hidden]' || /^\*+$/.test(value) || /^(Bearer|Basic)$/i.test(value);
}

export function redactLine(line: string): string {
  let out = line;
  for (const re of SECRET_PATTERNS) out = out.replace(re, (m) => (/^(Bearer|Basic)\s/i.test(m) ? `${m.split(/\s+/)[0]} [hidden]` : '[hidden]'));
  out = out.replace(URL_USERINFO, '$1[hidden]@');
  out = out.replace(QUERY_SECRET, '$1[hidden]');
  out = out.replace(SECRET_PAIR, (m, key: string, sep: string, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
    const value = dq ?? sq ?? bare ?? '';
    if (kept(value)) return m;
    const q = dq !== undefined ? '"' : sq !== undefined ? "'" : '';
    return `${key}${sep}${q}[hidden]${q}`;
  });
  out = out.replace(PASSWORD_IS, (m, word: string, is: string, value: string) => (kept(value) ? m : `${word}${is}[hidden]`));
  return out;
}

function levelOf(line: string): LogLine['level'] {
  const m = LEVEL_RE.exec(line);
  return m ? (m[1] as LogLine['level']) : null;
}

/**
 * GET /api/logs → newest first, redacted, at most LOG_MAX_LINES lines of at most
 * LOG_MAX_CHARS each. The level filter is applied here as well, for a Hermes that
 * ignores the parameter; a line with no level (a traceback's continuation) stays.
 */
export function parseLogs(body: unknown, file: LogFile, level: LogLevel = 'ALL'): LogView {
  const min = level === 'ALL' ? -1 : LEVEL_ORDER[level];
  const raw = arr(obj(body).lines).filter((l): l is string => typeof l === 'string');
  const lines: LogLine[] = [];
  for (let i = raw.length - 1; i >= 0 && lines.length < LOG_MAX_LINES; i--) {
    const text = raw[i]!.replace(/\s+$/, '');
    if (text === '') continue;
    const lvl = levelOf(text);
    if (lvl && LEVEL_ORDER[lvl] < min) continue;
    // Redact the whole line first: a cut through a key would leave a piece too short to be recognized.
    const safe = redactLine(text);
    lines.push({ text: safe.length > LOG_MAX_CHARS ? `${safe.slice(0, LOG_MAX_CHARS)}…` : safe, level: lvl });
  }
  return { file, lines };
}

/** The query string GET /api/logs takes. */
export function logsPath(file: LogFile, level: LogLevel): string {
  return `/api/logs?file=${file}&lines=${LOG_REQUEST_LINES}${level === 'ALL' ? '' : `&level=${level}`}`;
}

// ── The near-limit rule (context ring dot) ──────────────────────────────────

/**
 * A plan window more than this share used puts a dot on the context ring.
 * Hermes turns its own gauge red when less than 20% is left (model_picker_usage.py
 * _RED_BELOW = 0.2, `left < _RED_BELOW`), so exactly 80% used is not yet near.
 */
export const LIMIT_NEAR_PERCENT = 80;

export interface LimitNear {
  provider: string;
  providerName: string;
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  /** The provider cannot run now: a rate limit the gateway is waiting out, or a paused plan. */
  paused: boolean;
  pauseReason: PauseReason | null;
}

/** True when a window counts as near: strictly more than the threshold used. */
export function isNear(usedPercent: number, threshold = LIMIT_NEAR_PERCENT): boolean {
  return usedPercent > threshold;
}

/**
 * The plan limit worth a dot, or null. A paused provider outranks any window;
 * otherwise the fullest window more than the threshold used.
 *
 * A pooled provider (usage.accounts) is near only when every account that
 * reports windows is: Hermes rotates to a sibling account when one runs out
 * (inventory.py _apply_usage), so one full account does not stop the chat. Its
 * figure is then the account with the most room left.
 *
 * When `activeProvider` is given, only that provider's limits count: a limit on
 * a provider the chat does not use is not near for it.
 */
export function nearLimit(limits: PlanLimits | null, opts: { activeProvider?: string | null; threshold?: number } = {}): LimitNear | null {
  if (!limits) return null;
  const threshold = opts.threshold ?? LIMIT_NEAR_PERCENT;
  const mine = (p: string) => !opts.activeProvider || p === opts.activeProvider;
  const paused = limits.limited.find((l) => mine(l.provider));
  if (paused) {
    return {
      provider: paused.provider,
      providerName: paused.providerName,
      label: paused.reason === 'plan' ? 'Plan' : 'Rate limit',
      usedPercent: 100,
      resetsAt: paused.resetsAt,
      paused: true,
      pauseReason: paused.reason,
    };
  }
  const candidates: PlanWindow[] = [];
  // Per provider, per account: each account's fullest window.
  // Keyed by accountIndex, never by name: two accounts may be shown alike.
  const pooled = new Map<string, Map<number, PlanWindow>>();
  for (const w of limits.windows) {
    if (!mine(w.provider)) continue;
    if (w.accountIndex === null) {
      if (isNear(w.usedPercent, threshold)) candidates.push(w);
      continue;
    }
    const accounts = pooled.get(w.provider) ?? new Map<number, PlanWindow>();
    const prev = accounts.get(w.accountIndex);
    if (!prev || w.usedPercent > prev.usedPercent) accounts.set(w.accountIndex, w);
    pooled.set(w.provider, accounts);
  }
  for (const accounts of pooled.values()) {
    const fullest = [...accounts.values()];
    if (!fullest.every((w) => isNear(w.usedPercent, threshold))) continue;
    candidates.push(fullest.reduce((a, b) => (b.usedPercent < a.usedPercent ? b : a)));
  }
  let best: PlanWindow | null = null;
  for (const w of candidates) if (!best || w.usedPercent > best.usedPercent) best = w;
  return best
    ? { provider: best.provider, providerName: best.providerName, label: best.label, usedPercent: best.usedPercent, resetsAt: best.resetsAt, paused: false, pauseReason: null }
    : null;
}

function resetsIn(ms: number, now: number): string {
  const s = Math.max(0, Math.round((ms - now) / 1000));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

/** The one line under the ring: "Weekly limit on Nous Portal: 86% used · resets in 2 d". */
export function limitLine(near: LimitNear, now: number): string {
  const reset = near.resetsAt && near.resetsAt > now ? ` · resets in ${resetsIn(near.resetsAt, now)}` : '';
  if (near.paused) return near.pauseReason === 'plan' ? `${near.providerName}: your plan is paused` : `${near.providerName} is paused for a rate limit${reset}`;
  const label = /limit$/i.test(near.label) ? near.label : `${near.label} limit`;
  return `${label} on ${near.providerName}: ${Math.round(near.usedPercent)}% used${reset}`;
}

/** A window's own line on the Usage screen. */
export function windowLine(w: PlanWindow, now: number): string {
  const reset = w.resetsAt && w.resetsAt > now ? ` · resets in ${resetsIn(w.resetsAt, now)}` : '';
  return `${Math.round(w.usedPercent)}% used${reset}`;
}
