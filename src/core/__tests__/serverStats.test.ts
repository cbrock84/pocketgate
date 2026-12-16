import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import { DemoGateway } from '../demoGateway';
import type { FetchLike } from '../hermesClient';
import {
  attentionOf,
  formatAgo,
  formatBytes,
  formatCost,
  formatTokens,
  formatUptime,
  parseCronJobs,
  parseStatus,
  parseSystemStats,
  parseUsage,
  pushSample,
} from '../serverStats';

const GiB = 1024 ** 3;

// Shape of hermes_cli/web_routers/status.py get_system_stats().
const SYSTEM = {
  system: 'Linux',
  hostname: 'srv1',
  hermes_version: '0.21.1',
  cpu_count: 2,
  cpu_percent: 53.2,
  load_avg: [1.1, 1.12, 1.18],
  memory: { total: 8 * GiB, available: 6 * GiB, used: 1.7 * GiB, percent: 22 },
  disk: { total: 100 * GiB, used: 36 * GiB, free: 64 * GiB, percent: 36 },
  uptime_seconds: 3852151,
  process: { pid: 7, rss: 1, create_time: 1, num_threads: 9 },
  psutil: true,
};

// Shape of analytics.py _get_usage_analytics() over usage_analytics.py's SQL aliases.
const USAGE = {
  daily: [
    { day: '2026-11-29', input_tokens: 1000, output_tokens: 400, cache_read_tokens: 2000, reasoning_tokens: 0, estimated_cost: 0.5, actual_cost: 0, sessions: 3, api_calls: 9 },
    { day: '2026-11-30', input_tokens: 3000, output_tokens: 600, cache_read_tokens: 0, reasoning_tokens: 50, estimated_cost: 0.25, actual_cost: 0.3, sessions: 1, api_calls: 4 },
  ],
  by_model: [
    { model: 'small', input_tokens: 10, output_tokens: 5, estimated_cost: 0.01, sessions: 1 },
    { model: 'grok-4.6', input_tokens: 4000, output_tokens: 1000, estimated_cost: 0.74, sessions: 4 },
  ],
  by_task: [],
  totals: { total_input: 4000, total_output: 1000, total_cache_read: 2000, total_estimated_cost: 0.75, total_actual_cost: 0, total_sessions: 4, total_api_calls: 13 },
  period_days: 7,
  skills: {},
  tools: [
    { tool: 'web_search', count: 4, percentage: 20 },
    { tool: 'terminal', count: 16, percentage: 80 },
  ],
};

// Fields of /api/status as read live from Hermes 0.21.1 on 2026-11-30.
const STATUS = { version: '0.21.1', gateway_running: true, gateway_state: 'running', active_sessions: 0, auth_required: true, overall: 'ok' };

describe('parsers', () => {
  it('reads system stats', () => {
    const s = parseSystemStats(SYSTEM);
    expect(s.cpuPercent).toBe(53.2);
    expect(s.cpuCount).toBe(2);
    expect(s.memory).toEqual({ used: 1.7 * GiB, total: 8 * GiB, percent: 22 });
    expect(s.disk?.percent).toBe(36);
    expect(s.uptimeSeconds).toBe(3852151);
    expect(s.loadAvg).toEqual([1.1, 1.12, 1.18]);
  });

  it('degrades to nulls on a body from another version, without throwing', () => {
    const s = parseSystemStats({ memory: { used: 'x' }, disk: { used: 1, total: 0 }, load_avg: 'n/a' });
    expect(s).toMatchObject({ cpuPercent: null, memory: null, disk: null, loadAvg: null, uptimeSeconds: null });
    expect(parseUsage(null).days).toEqual([]);
    expect(parseCronJobs('nope')).toEqual([]);
    expect(parseStatus([]).gatewayRunning).toBe(false);
  });

  it('works out a percent when psutil leaves it out', () => {
    expect(parseSystemStats({ memory: { used: 2, total: 8 } }).memory?.percent).toBe(25);
  });

  it('reads usage: days, totals, models and tools ranked', () => {
    const u = parseUsage(USAGE);
    expect(u.periodDays).toBe(7);
    expect(u.days).toHaveLength(2);
    expect(u.days[0]).toMatchObject({ day: '2026-11-29', input: 1000, output: 400, cacheRead: 2000, cost: 0.5 });
    // A day with a real billed cost uses it over the estimate.
    expect(u.days[1]!.cost).toBe(0.3);
    expect(u.totals).toEqual({ tokens: 5000, cost: 0.75, sessions: 4, apiCalls: 13 });
    expect(u.models.map((m) => m.model)).toEqual(['grok-4.6', 'small']);
    expect(u.tools.map((t) => t.tool)).toEqual(['terminal', 'web_search']);
  });

  it('reads cron jobs as a list or wrapped, and tells their health', () => {
    const rows = [
      { id: 'a', name: 'Brief', schedule_display: 'Daily 7:00', state: 'scheduled', last_status: 'ok', last_run_at: '2026-11-30T07:00:00Z' },
      { id: 'b', name: 'Inbox', state: 'scheduled', last_status: 'error', last_error: 'timeout', next_run_at: 1796080000 },
      { id: 'c', name: 'Digest', enabled: false, last_status: 'ok' },
      { name: 'no id' },
    ];
    const jobs = parseCronJobs(rows);
    expect(jobs.map((j) => j.health)).toEqual(['ok', 'failed', 'paused']);
    expect(jobs[0]!.lastRunAt).toBe(Date.parse('2026-11-30T07:00:00Z'));
    expect(jobs[1]!.nextRunAt).toBe(1796080000 * 1000);
    expect(jobs[1]!.lastError).toBe('timeout');
    expect(parseCronJobs({ jobs: rows })).toHaveLength(3);
  });

  it('reads status', () => {
    expect(parseStatus(STATUS)).toEqual({ version: '0.21.1', gatewayRunning: true, activeSessions: 0, overall: 'ok' });
  });
});

describe('attentionOf', () => {
  const stats = parseSystemStats(SYSTEM);
  const ok = parseStatus(STATUS);

  it('is quiet when all is well', () => {
    expect(attentionOf(stats, ok, [])).toBeNull();
  });

  it('puts a stopped gateway first', () => {
    const down = parseStatus({ ...STATUS, gateway_running: false });
    const failed = parseCronJobs([{ id: 'x', name: 'X', last_status: 'error' }]);
    expect(attentionOf(stats, down, failed)).toBe('The gateway is not running');
  });

  it('names one failed job, counts several', () => {
    expect(attentionOf(stats, ok, parseCronJobs([{ id: 'x', name: 'Inbox', last_status: 'error' }]))).toBe(
      'Scheduled job "Inbox" failed',
    );
    expect(
      attentionOf(stats, ok, parseCronJobs([{ id: 'x', last_status: 'error' }, { id: 'y', state: 'error' }])),
    ).toBe('2 scheduled jobs failed');
  });

  it('flags a disk or memory at 90% or more, not below', () => {
    const full = parseSystemStats({ ...SYSTEM, disk: { used: 91, total: 100, percent: 91 } });
    expect(attentionOf(full, ok, [])).toBe('Disk is 91% full');
    const edge = parseSystemStats({ ...SYSTEM, disk: { used: 90, total: 100, percent: 90 } });
    expect(attentionOf(edge, ok, [])).toBe('Disk is 90% full');
    const almost = parseSystemStats({ ...SYSTEM, disk: { used: 89, total: 100, percent: 89 } });
    expect(attentionOf(almost, ok, [])).toBeNull();
    const mem = parseSystemStats({ ...SYSTEM, memory: { used: 95, total: 100, percent: 95 } });
    expect(attentionOf(mem, ok, [])).toBe('Memory is 95% used');
  });
});

describe('samples and formatting', () => {
  it('keeps the newest samples only', () => {
    let s: number[] = [];
    for (let i = 0; i < 5; i++) s = pushSample(s, i, 3);
    expect(s).toEqual([2, 3, 4]);
  });

  it('formats', () => {
    expect(formatBytes(36 * GiB)).toBe('36 GB');
    expect(formatBytes(1.7 * GiB)).toBe('1.7 GB');
    expect(formatBytes(612 * 1024 ** 2)).toBe('612 MB');
    expect(formatUptime(3852151)).toBe('44 d 14 h');
    expect(formatUptime(3700)).toBe('1 h 1 min');
    expect(formatTokens(4_812_000)).toBe('4.8M');
    expect(formatTokens(184_400)).toBe('184K');
    expect(formatTokens(950)).toBe('950');
    expect(formatCost(11.364)).toBe('$11.36');
    expect(formatCost(0.004)).toBe('<$0.01');
    expect(formatCost(0)).toBe('$0.00');
    expect(formatAgo(1_000_000 - 41 * 60_000, 1_000_000)).toBe('41 min ago');
    expect(formatAgo(1_000_000 - 20_000, 1_000_000)).toBe('just now');
  });
});

describe('DashboardClient.server', () => {
  type Seen = { method: string; url: string; auth: string };
  function fetcher(routes: Record<string, { status: number; body: unknown }>, seen: Seen[]): FetchLike {
    return async (url, init) => {
      seen.push({ method: init.method ?? 'GET', url, auth: init.headers.Authorization ?? '' });
      const path = url.replace('https://dash.example.com', '').split('?')[0]!;
      const r = routes[path] ?? { status: 404, body: { detail: 'Not Found' } };
      return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body), body: null };
    };
  }
  const make = (fetch: FetchLike) =>
    new DashboardClient({ baseUrl: 'https://dash.example.com', token: 'tok', fetch, openSocket: () => { throw new Error('no socket'); } });

  it('reads all four with GET and the bearer, and nothing else', async () => {
    const seen: Seen[] = [];
    const c = make(
      fetcher(
        {
          '/api/system/stats': { status: 200, body: SYSTEM },
          '/api/analytics/usage': { status: 200, body: USAGE },
          '/api/cron/jobs': { status: 200, body: [{ id: 'a', name: 'A', last_status: 'ok' }] },
          '/api/status': { status: 200, body: STATUS },
        },
        seen,
      ),
    );
    expect((await c.server.getSystemStats())?.cpuPercent).toBe(53.2);
    expect((await c.server.getUsage(30))?.totals.tokens).toBe(5000);
    expect(await c.server.getCronJobs()).toHaveLength(1);
    expect((await c.server.getStatus())?.version).toBe('0.21.1');
    expect(seen.every((s) => s.method === 'GET' && s.auth === 'Bearer tok')).toBe(true);
    expect(seen[1]!.url).toBe('https://dash.example.com/api/analytics/usage?days=30');
  });

  it('clamps the usage window to what Hermes accepts', async () => {
    const seen: Seen[] = [];
    const c = make(fetcher({ '/api/analytics/usage': { status: 200, body: USAGE } }, seen));
    await c.server.getUsage(9999);
    await c.server.getUsage(0);
    expect(seen.map((s) => s.url.split('?')[1])).toEqual(['days=365', 'days=1']);
  });

  it('turns a 404 into null so the card is hidden', async () => {
    const c = make(fetcher({}, []));
    expect(await c.server.getSystemStats()).toBeNull();
    expect(await c.server.getCronJobs()).toBeNull();
  });

  it('still throws on a server error', async () => {
    const c = make(fetcher({ '/api/status': { status: 500, body: { detail: 'boom' } } }, []));
    await expect(c.server.getStatus()).rejects.toThrow('boom');
  });
});

describe('demo', () => {
  it('serves every card, labeled demo data, offline', async () => {
    const g = new DemoGateway({ stepMs: 0, now: () => 1_796_000_000 });
    const s = await g.server.getSystemStats();
    expect(s?.hostname).toBe('demo-server');
    const u = await g.server.getUsage(30);
    expect(u?.days).toHaveLength(30);
    expect(u?.totals.tokens).toBeGreaterThan(0);
    expect((await g.server.getCronJobs())?.map((j) => j.health)).toEqual(['ok', 'ok', 'paused', 'finished']);
    expect(attentionOf(s, await g.server.getStatus(), await g.server.getCronJobs())).toBeNull();
  });
});
