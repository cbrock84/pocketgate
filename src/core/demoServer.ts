/**
 * Canned Server tab data for demo mode (D18). Built as the raw Hermes response
 * shapes and run through the same parsers, so the demo exercises the real path.
 * Every figure is invented and the screen labels it as a demo.
 */

import { parseCronJobs, parseStatus, parseSystemStats, parseUsage, type ServerSource } from './serverStats';

const GiB = 1024 ** 3;

/** `now` returns Unix seconds, like DemoGateway's clock. */
export function demoServer(now: () => number): ServerSource {
  let tick = 0;
  return {
    async getSystemStats() {
      tick += 1;
      return parseSystemStats({
        hostname: 'demo-server',
        hermes_version: '0.21.1',
        cpu_count: 2,
        // A gentle wobble so the live sparkline moves in the demo.
        cpu_percent: 12 + 6 * Math.sin(tick / 2) + (tick % 3),
        load_avg: [0.31, 0.28, 0.25],
        memory: { total: 8 * GiB, used: 1.9 * GiB, available: 6.1 * GiB, percent: 23.8 },
        disk: { total: 100 * GiB, used: 36 * GiB, free: 64 * GiB, percent: 36 },
        uptime_seconds: 44 * 86400 + 14 * 3600,
      });
    },
    async getUsage(days: number) {
      const n = Math.max(1, Math.min(days, 90));
      const today = new Date(now() * 1000);
      const daily = Array.from({ length: n }, (_, i) => {
        const d = new Date(today);
        d.setDate(today.getDate() - (n - 1 - i));
        const k = 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45));
        const weekend = d.getDay() === 0 || d.getDay() === 6 ? 0.45 : 1;
        const total = Math.round(180_000 * k * weekend);
        return {
          day: d.toISOString().slice(0, 10),
          input_tokens: Math.round(total * 0.42),
          output_tokens: Math.round(total * 0.18),
          cache_read_tokens: Math.round(total * 0.4),
          reasoning_tokens: 0,
          estimated_cost: +(total * 0.0000024).toFixed(4),
          actual_cost: 0,
          sessions: Math.max(1, Math.round(9 * k * weekend)),
        };
      });
      const sum = (key: 'input_tokens' | 'output_tokens' | 'estimated_cost' | 'sessions') =>
        daily.reduce((a, r) => a + r[key], 0);
      return parseUsage({
        period_days: n,
        daily,
        totals: {
          total_input: sum('input_tokens'),
          total_output: sum('output_tokens'),
          total_estimated_cost: sum('estimated_cost'),
          total_sessions: sum('sessions'),
          total_api_calls: sum('sessions') * 6,
        },
        by_model: [
          { model: 'demo-large', input_tokens: sum('input_tokens') * 0.8, output_tokens: sum('output_tokens') * 0.8, estimated_cost: sum('estimated_cost') * 0.75, sessions: sum('sessions') },
          { model: 'demo-small (compression)', input_tokens: sum('input_tokens') * 0.2, output_tokens: sum('output_tokens') * 0.2, estimated_cost: sum('estimated_cost') * 0.25, sessions: 0 },
        ],
        tools: [
          { tool: 'terminal', count: 41 * n },
          { tool: 'web_search', count: 13 * n },
          { tool: 'file_edit', count: 10 * n },
        ],
      });
    },
    async getCronJobs() {
      const t = now();
      return parseCronJobs([
        { id: 'demo-brief', name: 'Morning briefing', schedule_display: 'Daily at 7:00', state: 'scheduled', last_status: 'ok', last_run_at: t - 15 * 3600, next_run_at: t + 9 * 3600 },
        { id: 'demo-inbox', name: 'Inbox triage', schedule_display: 'Every 2 hours', state: 'scheduled', last_status: 'ok', last_run_at: t - 41 * 60, next_run_at: t + 79 * 60 },
        { id: 'demo-digest', name: 'Weekly repo digest', schedule_display: 'Mondays at 9:00', enabled: false, state: 'paused' },
      ]);
    },
    async getStatus() {
      return parseStatus({ version: '0.21.1', gateway_running: true, active_sessions: 0, overall: 'ok' });
    },
  };
}
