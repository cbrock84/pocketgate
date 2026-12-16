import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import { demoInfo } from '../demoServer';
import {
  LIMIT_NEAR_PERCENT,
  LOG_MAX_CHARS,
  LOG_MAX_LINES,
  limitLine,
  logsPath,
  nearLimit,
  parseConnectors,
  parseLimits,
  parseLogs,
  parseModels,
  parseProviders,
  parseSkills,
  redactLine,
  type PlanLimits,
} from '../gatewayInfo';
import type { FetchLike } from '../hermesClient';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const inHours = (h: number) => new Date(NOW + h * 3600_000).toISOString();

// Shape of hermes_cli/inventory.py build_model_options_payload (v1.0.0), with the secret-shaped
// fields a provider row or account card can carry, so the tests can prove they are dropped.
const OPTIONS = {
  model: 'claude-opus',
  provider: 'anthropic',
  providers: [
    {
      slug: 'anthropic', name: 'Anthropic', is_current: true, is_user_defined: false, auth_type: 'oauth_external',
      models: ['claude-opus', 'claude-haiku', 'claude-old'], unavailable_models: ['claude-old'], total_models: 3,
      key_env: 'ANTHROPIC_API_KEY', api_key: 'sk-ant-should-never-show-1234567890',
      usage: { windows: [{ label: '5-hour', used_percent: 42, resets_at: inHours(3), scope: 'account' }, { label: 'Weekly', used_percent: 86.4, resets_at: inHours(50), scope: 'account' }] },
    },
    { slug: 'openrouter', name: 'OpenRouter', is_current: false, auth_type: 'api_key', models: ['a/b', 'c/d'], total_models: 120 },
    { slug: 'lab', name: 'Lab box', is_current: false, is_user_defined: true, base_url: 'http://user:pw@10.0.0.2/v1', models: ['llama'], total_models: 1 },
    { slug: 'zai', name: 'Z.AI', is_current: false, authenticated: false, auth_type: 'api_key', models: [], total_models: 0 },
    {
      slug: 'codex', name: 'Codex', is_current: false, auth_type: 'oauth_device_code', models: ['gpt-x'],
      usage: { accounts: [{ id: 'acct-1', label: 'work', windows: [{ label: 'Weekly', used_percent: 95, resets_at: inHours(10), scope: 'account' }], state: 'ready' }] },
    },
    {
      slug: 'nous', name: 'Nous Portal', is_current: false, auth_type: 'oauth_device_code', models: ['hermes-4'],
      plan_usage: { kind: 'usage_window', plan: 'Plus', gauges: [{ label: 'day', title: 'Today', left_fraction: 0, resets_at_ms: NOW + 3600_000, scope: 'all' }] },
    },
    { slug: 'groq', name: 'Groq', is_current: false, auth_type: 'api_key', models: ['g1'], limit: { scope: 'account', resets_at: inHours(1) } },
  ],
};

// Shape of hermes_cli/web_routers/oauth.py list_oauth_providers.
const ACCOUNTS = {
  providers: [
    { id: 'anthropic', name: 'Anthropic', flow: 'external', cli_command: 'claude login', status: { logged_in: true, token_preview: 'tok…SECRET9', source_label: '/home/me/.claude/.credentials.json' } },
    { id: 'qwen-oauth', name: 'Qwen', flow: 'device_code', status: { logged_in: false } },
    { id: 'minimax', name: 'MiniMax', flow: 'device_code', status: { logged_in: true, token_preview: 'mm…SECRET8' } },
  ],
};

describe('parseModels', () => {
  it('names the default model and lists each ready provider’s models, without unavailable ones', () => {
    const v = parseModels(OPTIONS);
    expect(v.current).toEqual({ model: 'claude-opus', provider: 'anthropic', providerName: 'Anthropic' });
    const anthropic = v.groups.find((g) => g.provider === 'anthropic')!;
    expect(anthropic).toEqual({ provider: 'anthropic', name: 'Anthropic', active: true, models: ['claude-opus', 'claude-haiku'] });
    expect(v.groups.some((g) => g.provider === 'zai')).toBe(false);
    expect(v.groups.filter((g) => g.active)).toHaveLength(1);
  });

  it('says no default when none is set', () => {
    expect(parseModels({ providers: [] }).current).toBeNull();
    expect(parseModels(null)).toEqual({ current: null, groups: [] });
  });
});

describe('parseProviders', () => {
  it('says how each provider is reached and which one is active', () => {
    const rows = parseProviders(OPTIONS, ACCOUNTS);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(rows[0]!.id).toBe('anthropic');
    expect(by.anthropic).toMatchObject({ access: 'signed-in', active: true, models: 3 });
    expect(by.openrouter).toMatchObject({ access: 'key-set', active: false, models: 120 });
    expect(by.lab!.access).toBe('custom');
    expect(by.zai!.access).toBe('not-set-up');
    expect(by.minimax).toEqual({ id: 'minimax', name: 'MiniMax', access: 'signed-in', active: false, models: null });
    expect(by['qwen-oauth']!.access).toBe('not-set-up');
    // Not set up comes last.
    expect(rows.slice(-2).every((r) => r.access === 'not-set-up')).toBe(true);
  });

  it('keeps no token, key, path, address or command', () => {
    const held = JSON.stringify([parseProviders(OPTIONS, ACCOUNTS), parseModels(OPTIONS), parseLimits(OPTIONS)]);
    for (const secret of ['SECRET', 'sk-ant', 'ANTHROPIC_API_KEY', 'credentials', 'claude login', 'user:pw', '10.0.0.2']) expect(held).not.toContain(secret);
  });

  it('works from either route alone', () => {
    expect(parseProviders(null, ACCOUNTS).map((r) => r.id)).toEqual(['anthropic', 'minimax', 'qwen-oauth']);
    expect(parseProviders(OPTIONS, null)).toHaveLength(OPTIONS.providers.length);
  });
});

describe('parseLimits', () => {
  it('reads usage windows, per-account windows, a spent plan gauge and a rate limit', () => {
    const l = parseLimits(OPTIONS);
    expect(l.windows).toContainEqual({ provider: 'anthropic', providerName: 'Anthropic', label: 'Weekly', usedPercent: 86.4, resetsAt: NOW + 50 * 3600_000, account: null });
    expect(l.windows).toContainEqual(expect.objectContaining({ provider: 'codex', usedPercent: 95, account: 'work' }));
    expect(l.windows).toContainEqual(expect.objectContaining({ provider: 'nous', label: 'Today', usedPercent: 100, resetsAt: NOW + 3600_000 }));
    expect(l.limited).toEqual([{ provider: 'groq', providerName: 'Groq', resetsAt: NOW + 3600_000 }]);
  });

  it('does not count a plan gauge twice when usage windows carry it', () => {
    const row = { ...OPTIONS.providers[5]!, usage: { windows: [{ label: 'Today', used_percent: 40, resets_at: inHours(1) }] } };
    expect(parseLimits({ providers: [row] }).windows).toHaveLength(1);
  });

  it('is empty when nothing is reported', () => {
    expect(parseLimits({ providers: [{ slug: 'x', models: ['m'] }] })).toEqual({ windows: [], limited: [] });
  });
});

describe('nearLimit (the context ring dot)', () => {
  const at = (usedPercent: number, provider = 'p'): PlanLimits => ({
    windows: [{ provider, providerName: 'P', label: 'Weekly', usedPercent, resetsAt: NOW + 86400_000, account: null }],
    limited: [],
  });

  it('puts a dot at the threshold and not below it', () => {
    expect(LIMIT_NEAR_PERCENT).toBe(80);
    expect(nearLimit(at(80))).toMatchObject({ usedPercent: 80, paused: false });
    expect(nearLimit(at(79.9))).toBeNull();
  });

  it('shows no dot when nothing is reported', () => {
    expect(nearLimit(null)).toBeNull();
    expect(nearLimit({ windows: [], limited: [] })).toBeNull();
  });

  it('picks the fullest window, and a rate-limit pause over any window', () => {
    const l = parseLimits(OPTIONS);
    expect(nearLimit({ ...l, limited: [] })).toMatchObject({ provider: 'nous', usedPercent: 100 });
    expect(nearLimit(l)).toMatchObject({ provider: 'groq', paused: true });
  });

  it('counts only the chat’s provider when it is known', () => {
    const l = parseLimits(OPTIONS);
    expect(nearLimit(l, { activeProvider: 'anthropic' })).toMatchObject({ provider: 'anthropic', label: 'Weekly', usedPercent: 86.4 });
    expect(nearLimit(l, { activeProvider: 'openrouter' })).toBeNull();
  });

  it('says it in one line', () => {
    expect(limitLine(nearLimit(at(86.4))!, NOW)).toBe('Weekly limit on P: 86% used · resets in 1 d');
    expect(limitLine(nearLimit(parseLimits(OPTIONS))!, NOW)).toBe('Groq is paused for a rate limit · resets in 1 h');
    expect(limitLine({ ...nearLimit(at(90))!, resetsAt: null }, NOW)).toBe('Weekly limit on P: 90% used');
  });
});

describe('parseSkills', () => {
  it('keeps name, description, category, enabled and where it came from', () => {
    const rows = parseSkills([
      { name: 'mail', description: 'Sorts mail', category: 'productivity', enabled: true, provenance: 'hub', usage: 4, locked: false },
      { name: 'arxiv', description: '', category: 'research', enabled: false, provenance: 'bundled' },
      { name: 'odd', provenance: 'elsewhere' },
      { description: 'no name' },
    ]);
    expect(rows).toEqual([
      { name: 'odd', description: null, category: null, enabled: true, source: null },
      { name: 'mail', description: 'Sorts mail', category: 'productivity', enabled: true, source: 'hub' },
      { name: 'arxiv', description: null, category: 'research', enabled: false, source: 'bundled' },
    ]);
  });
});

describe('parseConnectors', () => {
  const CONFIG = {
    servers: [
      { name: 'github', transport: 'http', url: 'https://mcp.example.com/?key=SECRETURL', auth: 'header', env: {}, enabled: true, tools: { include: ['x'] }, source: 'config' },
      { name: 'files', transport: 'stdio', command: 'npx', args: ['--token', 'SECRETARG'], env: { API_KEY: 'sk-…SECRETENV' }, enabled: false, description: 'Your files' },
    ],
  };
  const STATUS = { servers: [{ name: 'github', transport: 'http', tools: 24, connected: false, disabled: false, status: 'failed', needs_auth: true }, { name: 'plug', tools: 3, connected: true, status: 'connected', plugin: 'p1' }] };

  it('joins live state and tool counts to the configuration', () => {
    expect(parseConnectors(STATUS, CONFIG)).toEqual([
      { name: 'files', state: 'off', tools: null, plugin: null, description: 'Your files' },
      { name: 'github', state: 'needs-sign-in', tools: 24, plugin: null, description: null },
      { name: 'plug', state: 'connected', tools: 3, plugin: 'p1', description: null },
    ]);
  });

  it('works with the configuration alone, and keeps no address, command, argument or env value', () => {
    const rows = parseConnectors(null, CONFIG);
    expect(rows.map((r) => r.state)).toEqual(['off', null]);
    const held = JSON.stringify(rows);
    for (const secret of ['SECRET', 'npx', 'mcp.example.com', 'API_KEY', 'header']) expect(held).not.toContain(secret);
  });
});

describe('parseLogs', () => {
  it('puts the newest line first and asks Hermes for the level', () => {
    const v = parseLogs({ file: 'agent', lines: ['2026 INFO a: one\n', '2026 ERROR b: two\n', '\n'] }, 'agent');
    expect(v.lines).toEqual([{ text: '2026 ERROR b: two', level: 'ERROR' }, { text: '2026 INFO a: one', level: 'INFO' }]);
    expect(logsPath('agent', 'ALL')).toBe('/api/logs?file=agent&lines=200');
    expect(logsPath('errors', 'WARNING')).toBe('/api/logs?file=errors&lines=200&level=WARNING');
  });

  it('filters by level itself too, keeping lines that have none', () => {
    const v = parseLogs({ lines: ['x INFO a: one', 'x WARNING a: two', 'Traceback (most recent call last):', 'x DEBUG a: three'] }, 'agent', 'WARNING');
    expect(v.lines.map((l) => l.text)).toEqual(['Traceback (most recent call last):', 'x WARNING a: two']);
  });

  it('holds at most LOG_MAX_LINES lines of at most LOG_MAX_CHARS characters', () => {
    const many = Array.from({ length: 450 }, (_, i) => `x INFO a: line ${i}`);
    const v = parseLogs({ lines: many }, 'agent');
    expect(v.lines).toHaveLength(LOG_MAX_LINES);
    expect(v.lines[0]!.text).toBe('x INFO a: line 449');
    const long = parseLogs({ lines: ['y'.repeat(LOG_MAX_CHARS * 3)] }, 'agent');
    expect(long.lines[0]!.text).toHaveLength(LOG_MAX_CHARS + 1);
  });

  it('hides credential-shaped text', () => {
    const v = parseLogs({ lines: ['x INFO http: Authorization: Bearer abcdefghijklmnop sent; api_key=sk-proj-abcdefghijklmnop1234 token="zz9988776655"'] }, 'agent');
    expect(v.lines[0]!.text).not.toMatch(/abcdefghijklmnop|zz9988776655/);
    expect(v.lines[0]!.text).toContain('[hidden]');
  });
});

describe('redactLine', () => {
  it('hides keys, tokens and key=value secrets, and leaves plain lines alone', () => {
    expect(redactLine('using sk-ant-api03-abcdefghijklmnopqrstuvwxyz now')).toBe('using [hidden] now');
    expect(redactLine('ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('[hidden]');
    expect(redactLine('Bearer abcdefgh.ijk')).toBe('Bearer [hidden]');
    expect(redactLine('OPENAI_API_KEY=abcd1234efgh')).toBe('OPENAI_API_KEY=[hidden]');
    expect(redactLine('password: hunter22')).toBe('password: [hidden]');
    expect(redactLine('Ran "Morning briefing" in 48 s with 6 steps')).toBe('Ran "Morning briefing" in 48 s with 6 steps');
    expect(redactLine('token=***')).toBe('token=***');
  });
});

describe('DashboardClient gateway info', () => {
  function dashboard(routes: Record<string, { status: number; body: unknown }>, calls: string[]) {
    const fetch: FetchLike = async (url, init) => {
      const method = init.method ?? 'GET';
      const path = url.replace('https://dash.example.com', '');
      calls.push(`${method} ${path}`);
      const r = routes[path.split('?')[0]!] ?? { status: 404, body: { detail: `No such API endpoint: ${path}` } };
      return { ok: r.status < 400, status: r.status, text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)), body: null };
    };
    return new DashboardClient({ baseUrl: 'https://dash.example.com', token: 'tok', fetch, openSocket: () => { throw new Error('no socket'); }, retryDelaysMs: [0] }).server.info!;
  }

  it('reads every part with GETs only, and shares one model options read', async () => {
    const calls: string[] = [];
    const info = dashboard(
      {
        '/api/model/options': { status: 200, body: OPTIONS },
        '/api/providers/oauth': { status: 200, body: ACCOUNTS },
        '/api/skills': { status: 200, body: [{ name: 'mail', enabled: true }] },
        '/api/mcp/servers': { status: 200, body: { servers: [{ name: 'files', enabled: true }] } },
        '/api/logs': { status: 200, body: { file: 'gateway', lines: ['x ERROR a: b'] } },
      },
      calls,
    );
    expect((await info.models())!.current!.model).toBe('claude-opus');
    expect((await info.providers())!.length).toBeGreaterThan(0);
    expect(nearLimit(await info.limits())).not.toBeNull();
    expect(await info.skills()).toHaveLength(1);
    // No socket here: the configuration alone still lists the connector.
    expect(await info.connectors()).toEqual([{ name: 'files', state: null, tools: null, plugin: null, description: null }]);
    expect((await info.logs({ file: 'gateway', level: 'ERROR' }))!.lines).toHaveLength(1);
    expect(calls.every((c) => c.startsWith('GET '))).toBe(true);
    expect(calls.filter((c) => c.startsWith('GET /api/model/options'))).toHaveLength(1);
    expect(calls).toContain('GET /api/logs?file=gateway&lines=200&level=ERROR');
  });

  it('hides each part an older Hermes lacks, with null', async () => {
    const info = dashboard({ '/api/skills': { status: 200, body: '<!doctype html><title>Hermes</title>' } }, []);
    expect(await info.models()).toBeNull();
    expect(await info.providers()).toBeNull();
    expect(await info.limits()).toBeNull();
    expect(await info.skills()).toBeNull();
    expect(await info.connectors()).toBeNull();
    expect(await info.logs({ file: 'agent', level: 'ALL' })).toBeNull();
  });

  it('keeps a real failure as an error', async () => {
    const info = dashboard({ '/api/skills': { status: 500, body: { detail: 'boom' } } }, []);
    await expect(info.skills()).rejects.toThrow();
  });
});

describe('demo Gateway section', () => {
  it('shows every part, and the ring’s dot, for App Review', async () => {
    const info = demoInfo(() => NOW / 1000);
    expect((await info.providers())!.some((p) => p.active)).toBe(true);
    expect((await info.models())!.current).not.toBeNull();
    expect((await info.skills())!.length).toBeGreaterThan(0);
    expect((await info.connectors())!.some((c) => c.tools)).toBe(true);
    expect((await info.logs({ file: 'agent', level: 'ALL' }))!.lines.length).toBeGreaterThan(0);
    expect((await info.logs({ file: 'agent', level: 'ERROR' }))!.lines.every((l) => l.level === 'ERROR')).toBe(true);
    expect(nearLimit(await info.limits(), { activeProvider: 'demo-provider' })).toMatchObject({ label: 'Weekly', usedPercent: 84 });
  });
});
