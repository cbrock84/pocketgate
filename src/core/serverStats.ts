/**
 * Server tab data: host stats, token usage, scheduled jobs and gateway status
 * from the Hermes dashboard (Phase 1 of the Server dashboard, D43).
 *
 * Shapes are read from Hermes source (hermes_cli/web_routers/status.py,
 * analytics.py, cron.py; persistence/sqlite/conversation/usage_analytics.py).
 * `/api/status` was checked live on 0.21.1; the authenticated three were
 * confirmed to exist on 0.21.1 (401 without a sign-in) but their bodies have
 * not been read live. Every parser is tolerant: a missing field becomes
 * `null`, never a throw, so a different Hermes version degrades to empty cards.
 */

import type { KanbanSource } from './kanban';
import type { CronJobsSource } from './cronJobs';
import type { GatewayInfoSource } from './gatewayInfo';

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface Usage {
  used: number;
  total: number;
  /** 0–100. */
  percent: number;
}

export interface SystemStats {
  hostname: string | null;
  hermesVersion: string | null;
  cpuCount: number | null;
  /** 0–100, sampled over 100 ms on the server. */
  cpuPercent: number | null;
  loadAvg: number[] | null;
  memory: Usage | null;
  /** The disk that holds the Hermes home. */
  disk: Usage | null;
  uptimeSeconds: number | null;
}

export interface UsageDay {
  /** YYYY-MM-DD in the server's local time. */
  day: string;
  input: number;
  output: number;
  cacheRead: number;
  reasoning: number;
  cost: number;
  sessions: number;
}

export interface ModelUsage {
  model: string;
  tokens: number;
  cost: number;
  sessions: number;
}

export interface ToolUsage {
  tool: string;
  count: number;
}

export interface UsageReport {
  periodDays: number;
  days: UsageDay[];
  totals: { tokens: number; cost: number; sessions: number; apiCalls: number };
  models: ModelUsage[];
  tools: ToolUsage[];
}

/** `finished`: a one-shot or counted job that ran its last time (Hermes state "completed"). */
export type JobHealth = 'ok' | 'failed' | 'paused' | 'finished' | 'unknown';

export interface CronJob {
  id: string;
  name: string;
  schedule: string | null;
  health: JobHealth;
  /** Unix ms, or null. */
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastError: string | null;
  /** The Hermes profile holding the job, as the dashboard annotates it; passed back on the job's own calls. */
  profile: string | null;
}

export interface GatewayStatus {
  version: string | null;
  gatewayRunning: boolean;
  activeSessions: number | null;
  /** "ok" | "degraded" | …, as Hermes reports it. */
  overall: string | null;
}

/** What the Server tab reads. Each call resolves `null` when this Hermes lacks the endpoint. */
export interface ServerSource {
  getSystemStats(): Promise<SystemStats | null>;
  getUsage(days: number): Promise<UsageReport | null>;
  getCronJobs(): Promise<CronJob[] | null>;
  getStatus(): Promise<GatewayStatus | null>;
  /** Scheduled jobs in full, and the changes to them (1.4). Absent where jobs can only be listed. */
  readonly jobs?: CronJobsSource;
  /** Providers, models, skills, connectors, logs and plan limits (1.4, D82). Absent in Basic mode. */
  readonly info?: GatewayInfoSource;
  /** Tasks on the Hermes Kanban board (1.4, D76). Absent in Basic mode; `offered()` says whether this gateway has it. */
  readonly tasks?: KanbanSource;
}

// ── Parsers ──────────────────────────────────────────────────────────────────

function usageOf(v: unknown): Usage | null {
  const o = obj(v);
  const used = num(o.used);
  const total = num(o.total);
  if (used === null || total === null || total <= 0) return null;
  return { used, total, percent: num(o.percent) ?? (used / total) * 100 };
}

export function parseSystemStats(body: unknown): SystemStats {
  const b = obj(body);
  const load = arr(b.load_avg).map(num).filter((n): n is number => n !== null);
  return {
    hostname: str(b.hostname),
    hermesVersion: str(b.hermes_version),
    cpuCount: num(b.cpu_count),
    cpuPercent: num(b.cpu_percent),
    loadAvg: load.length > 0 ? load : null,
    memory: usageOf(b.memory),
    disk: usageOf(b.disk),
    uptimeSeconds: num(b.uptime_seconds),
  };
}

export function parseUsage(body: unknown): UsageReport {
  const b = obj(body);
  const days = arr(b.daily)
    .map((r): UsageDay | null => {
      const o = obj(r);
      const day = str(o.day);
      if (!day) return null;
      return {
        day,
        input: num(o.input_tokens) ?? 0,
        output: num(o.output_tokens) ?? 0,
        cacheRead: num(o.cache_read_tokens) ?? 0,
        reasoning: num(o.reasoning_tokens) ?? 0,
        cost: num(o.actual_cost) || num(o.estimated_cost) || 0,
        sessions: num(o.sessions) ?? 0,
      };
    })
    .filter((d): d is UsageDay => d !== null);
  const t = obj(b.totals);
  const models = arr(b.by_model)
    .map((r): ModelUsage | null => {
      const o = obj(r);
      const model = str(o.model);
      if (!model) return null;
      return {
        model,
        tokens: (num(o.input_tokens) ?? 0) + (num(o.output_tokens) ?? 0),
        cost: num(o.estimated_cost) ?? 0,
        sessions: num(o.sessions) ?? 0,
      };
    })
    .filter((m): m is ModelUsage => m !== null)
    .sort((a, b2) => b2.tokens - a.tokens);
  const tools = arr(b.tools)
    .map((r): ToolUsage | null => {
      const o = obj(r);
      const tool = str(o.tool) ?? str(o.tool_name) ?? str(o.name);
      const count = num(o.count);
      return tool && count !== null ? { tool, count } : null;
    })
    .filter((x): x is ToolUsage => x !== null)
    .sort((a, b2) => b2.count - a.count);
  return {
    periodDays: num(b.period_days) ?? days.length,
    days,
    totals: {
      tokens: (num(t.total_input) ?? 0) + (num(t.total_output) ?? 0),
      cost: num(t.total_actual_cost) || num(t.total_estimated_cost) || 0,
      sessions: num(t.total_sessions) ?? 0,
      apiCalls: num(t.total_api_calls) ?? 0,
    },
    models,
    tools,
  };
}

/** ISO string or Unix seconds/ms → Unix ms. */
function timeOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

/** A job record's health, from its enabled flag, state and last status. */
export function healthOf(o: Json): JobHealth {
  const state = str(o.state);
  // Hermes retires a job that ran its last time as enabled: false, state "completed"
  // (cron/jobs.py _complete_job_record): finished, not paused, and it cannot be resumed.
  if (state === 'completed') return 'finished';
  // "error" is kept over enabled: false too (cron/jobs.py derived state): failed, not paused.
  if (state === 'error') return 'failed';
  if (o.enabled === false || o.paused === true || state === 'paused') return 'paused';
  const last = str(o.last_status);
  if (state === 'error' || last === 'error' || last === 'failed') return 'failed';
  if (last === 'ok' || last === 'success' || state === 'scheduled') return 'ok';
  return 'unknown';
}

export function parseCronJobs(body: unknown): CronJob[] {
  const rows = Array.isArray(body) ? body : arr(obj(body).jobs);
  return rows
    .map((r): CronJob | null => {
      const o = obj(r);
      const id = str(o.id) ?? str(o.job_id);
      if (!id) return null;
      return {
        id,
        name: str(o.name) ?? id,
        schedule: str(o.schedule_display) ?? str(o.schedule),
        health: healthOf(o),
        lastRunAt: timeOf(o.last_run_at),
        nextRunAt: timeOf(o.next_run_at),
        lastError: str(o.last_error),
        profile: str(o.profile) ?? str(o.profile_name),
      };
    })
    .filter((j): j is CronJob => j !== null);
}

export function parseStatus(body: unknown): GatewayStatus {
  const b = obj(body);
  return {
    version: str(b.version),
    gatewayRunning: b.gateway_running === true,
    activeSessions: num(b.active_sessions),
    overall: str(b.overall),
  };
}

// ── What the screen says ─────────────────────────────────────────────────────

/** The one thing worth a "Needs you" strip, or null. Amber is reserved for this (D5). */
export function attentionOf(stats: SystemStats | null, status: GatewayStatus | null, jobs: CronJob[] | null): string | null {
  if (status && !status.gatewayRunning) return 'The gateway is not running';
  const failed = jobs?.filter((j) => j.health === 'failed') ?? [];
  if (failed.length === 1) return `Scheduled job "${failed[0]!.name}" failed`;
  if (failed.length > 1) return `${failed.length} scheduled jobs failed`;
  if (stats?.disk && stats.disk.percent >= 90) return `Disk is ${Math.round(stats.disk.percent)}% full`;
  if (stats?.memory && stats.memory.percent >= 90) return `Memory is ${Math.round(stats.memory.percent)}% used`;
  return null;
}

/** A bounded ring of samples taken while the screen is open; the dashboard keeps no CPU history. */
export function pushSample(samples: readonly number[], value: number, max = 60): number[] {
  const next = [...samples, value];
  return next.length > max ? next.slice(next.length - max) : next;
}

// ── Formatting ───────────────────────────────────────────────────────────────

const GiB = 1024 ** 3;

export function formatBytes(n: number): string {
  if (n >= GiB) return `${(n / GiB).toFixed(n >= 10 * GiB ? 0 : 1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.round(n / 1024)} KB`;
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

export function formatTokens(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}

export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}

export function formatAgo(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
