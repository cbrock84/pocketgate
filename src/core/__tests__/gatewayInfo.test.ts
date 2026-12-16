import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import { DemoGateway } from '../demoGateway';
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
    expect(l.windows).toContainEqual({ provider: 'anthropic', providerName: 'Anthropic', label: 'Weekly', usedPercent: 86.4, resetsAt: NOW + 50 * 3600_000, account: null, accountIndex: null });
    expect(l.windows).toContainEqual(expect.objectContaining({ provider: 'codex', usedPercent: 95, account: 'work' }));
    expect(l.windows).toContainEqual(expect.objectContaining({ provider: 'nous', label: 'Today', usedPercent: 100, resetsAt: NOW + 3600_000 }));
    expect(l.limited).toEqual([{ provider: 'groq', providerName: 'Groq', resetsAt: NOW + 3600_000, reason: 'rate-limit' }]);
  });

  it('counts only an account-wide rate limit as a pause, not one on some models', () => {
    const row = { slug: 'g', name: 'G', models: ['m'], limit: { scope: 'models', models: { m: inHours(1) } } };
    expect(parseLimits({ providers: [row] }).limited).toEqual([]);
  });

  it('counts a plan the provider has paused as a pause', () => {
    const row = { ...OPTIONS.providers[5]!, plan_usage: { ...OPTIONS.providers[5]!.plan_usage, paused_reason: 'payment_failed' } };
    const l = parseLimits({ providers: [row] });
    expect(l.limited).toEqual([{ provider: 'nous', providerName: 'Nous Portal', resetsAt: null, reason: 'plan' }]);
    const near = nearLimit({ windows: [], limited: l.limited })!;
    expect(near).toMatchObject({ provider: 'nous', paused: true, pauseReason: 'plan' });
    expect(limitLine(near, NOW)).toBe('Nous Portal: your plan is paused');
  });

  it('never puts an email address on screen as an account name, and keeps accounts apart', () => {
    const row = {
      slug: 'codex', name: 'Codex', models: ['m'],
      usage: { accounts: [
        { id: 'me@example.com', label: 'me@example.com', windows: [{ label: 'Weekly', used_percent: 10 }] },
        { id: 'acct-2', label: 'work', windows: [{ label: 'Weekly', used_percent: 20 }] },
        { id: 'acct-3', label: 'work', windows: [{ label: 'Weekly', used_percent: 30 }] },
        { id: 'acct-4', windows: [{ label: 'Weekly', used_percent: 40 }] },
      ] },
    };
    const l = parseLimits({ providers: [row] });
    expect(l.windows.map((w) => w.account)).toEqual(['Account 1', 'work', 'Account 3', 'Account 4']);
    expect(JSON.stringify(l)).not.toContain('example.com');
  });

  it('never gives a fallback name that another account really has as its label', () => {
    const row = {
      slug: 'codex', name: 'Codex', models: ['m'],
      usage: { accounts: [
        { id: 'a', label: 'Account 2', windows: [{ label: 'Weekly', used_percent: 10 }] },
        { id: 'b', windows: [{ label: 'Weekly', used_percent: 100 }] },
        { id: 'c', label: 'Account 3', windows: [{ label: 'Weekly', used_percent: 20 }] },
      ] },
    };
    const l = parseLimits({ providers: [row] });
    expect(l.windows.map((w) => w.account)).toEqual(['Account 2', 'Account 4', 'Account 3']);
    expect(l.windows.map((w) => w.accountIndex)).toEqual([0, 1, 2]);
    // One full account among three: Hermes rotates, so the chat is not near.
    expect(nearLimit(l)).toBeNull();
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
    windows: [{ provider, providerName: 'P', label: 'Weekly', usedPercent, resetsAt: NOW + 86400_000, account: null, accountIndex: null }],
    limited: [],
  });

  it('puts a dot only past the threshold, as Hermes goes red only under 20% left', () => {
    expect(LIMIT_NEAR_PERCENT).toBe(80);
    expect(nearLimit(at(80.1))).toMatchObject({ usedPercent: 80.1, paused: false });
    expect(nearLimit(at(80))).toBeNull();
    expect(nearLimit(at(79.9))).toBeNull();
  });

  it('counts a pooled provider only when every account with windows is past the threshold', () => {
    const pool = (...used: number[]): PlanLimits => ({
      windows: used.map((u, i) => ({ provider: 'codex', providerName: 'Codex', label: 'Weekly', usedPercent: u, resetsAt: null, account: `Account ${i + 1}`, accountIndex: i })),
      limited: [],
    });
    // One full account: Hermes rotates to the other, so the chat is not near.
    expect(nearLimit(pool(100, 20))).toBeNull();
    // Every account past it: near, at the account with the most room left.
    expect(nearLimit(pool(100, 85))).toMatchObject({ provider: 'codex', usedPercent: 85 });
    // An account's fullest window is the one that counts for it.
    const mixed = pool(90, 10);
    mixed.windows.push({ ...mixed.windows[1]!, label: '5-hour', usedPercent: 95 });
    expect(nearLimit(mixed)).toMatchObject({ usedPercent: 90 });
  });

  it('tells pooled accounts apart by index, not by the name shown', () => {
    const same: PlanLimits = {
      windows: [100, 10].map((u, i) => ({ provider: 'codex', providerName: 'Codex', label: 'Weekly', usedPercent: u, resetsAt: null, account: 'Account 2', accountIndex: i })),
      limited: [],
    };
    // Merged by name, the 100% account would stand for both and the pool would read as near.
    expect(nearLimit(same)).toBeNull();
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

  it('redacts before it cuts, so a key across the cut leaves no piece of itself', () => {
    const key = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const line = `${'x'.repeat(LOG_MAX_CHARS - 10)} ${key} tail`;
    const text = parseLogs({ lines: [line] }, 'agent').lines[0]!.text;
    expect(text).not.toContain('sk-proj');
    expect(text).toContain('[hidden]');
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

  it('hides a quoted value to its closing quote, and short values', () => {
    expect(redactLine('{"password": "my pass word", "user": "me"}')).toBe('{"password": "[hidden]", "user": "me"}');
    expect(redactLine("secret='a b'")).toBe("secret='[hidden]'");
    expect(redactLine('password: abc')).toBe('password: [hidden]');
    expect(redactLine('client_secret=x1')).toBe('client_secret=[hidden]');
  });

  it('hides the user and password in a URL', () => {
    expect(redactLine('connecting to postgres://admin:s3cret@db.local:5432/app')).toBe('connecting to postgres://[hidden]@db.local:5432/app');
    expect(redactLine('GET https://example.com/a@b')).toBe('GET https://example.com/a@b');
  });

  it('hides provider key shapes: Telegram, AWS, Hugging Face, NVIDIA', () => {
    const tg = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ';
    expect(redactLine(`POST https://api.telegram.org/bot${tg}/sendMessage`)).toBe('POST https://api.telegram.org/[hidden]/sendMessage');
    expect(redactLine(`token ${tg}`)).toBe('token [hidden]');
    expect(redactLine('aws AKIAIOSFODNN7EXAMPLE used')).toBe('aws [hidden] used');
    expect(redactLine('hf hf_abcdefghijklmnopqrstuvwxyz12 used')).toBe('hf [hidden] used');
    expect(redactLine('nv nvapi-abcdefghijklmnopqrstuvwxyz-12 used')).toBe('nv [hidden] used');
  });

  it('hides signatures and keys in a query string', () => {
    expect(redactLine('GET /x?sig=abc&id=7&key=k9 200')).toBe('GET /x?sig=[hidden]&id=7&key=[hidden] 200');
    expect(redactLine('GET /cb?code=1&signature=zz&access_token=tt')).toBe('GET /cb?code=1&signature=[hidden]&access_token=[hidden]');
  });

  it('hides "password is X"', () => {
    expect(redactLine('the password is hunter2')).toBe('the password is [hidden]');
  });

  it('leaves token counts and tokenizer names alone', () => {
    for (const line of ['usage prompt_tokens=15234 completion_tokens=812', 'max_tokens: 4096', 'tokenizer=cl100k_base', 'input_tokens: 12, total_tokens: 30']) {
      expect(redactLine(line)).toBe(line);
    }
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
  it('shows the ring’s dot in a demo chat, on the provider the demo chat runs on', async () => {
    const { provider } = await new DemoGateway().listModels();
    expect(provider).toBeTruthy();
    const info = demoInfo(() => NOW / 1000);
    expect(nearLimit(await info.limits(), { activeProvider: provider })).toMatchObject({ label: 'Weekly', usedPercent: 84 });
  });

  it('lists a connector that needs sign-in with no tools, as Hermes does for one not live', async () => {
    const rows = (await demoInfo(() => NOW / 1000).connectors())!;
    expect(rows.find((c) => c.state === 'needs-sign-in')).toMatchObject({ tools: 0 });
  });

  it('shows every part, and the ring’s dot, for App Review', async () => {
    const info = demoInfo(() => NOW / 1000);
    expect((await info.providers())!.some((p) => p.active)).toBe(true);
    expect((await info.models())!.current).not.toBeNull();
    expect((await info.skills())!.length).toBeGreaterThan(0);
    expect((await info.connectors())!.some((c) => c.tools)).toBe(true);
    expect((await info.logs({ file: 'agent', level: 'ALL' }))!.lines.length).toBeGreaterThan(0);
    expect((await info.logs({ file: 'agent', level: 'ERROR' }))!.lines.every((l) => l.level === 'ERROR')).toBe(true);
    expect(nearLimit(await info.limits())).toMatchObject({ label: 'Weekly', usedPercent: 84 });
  });
});
