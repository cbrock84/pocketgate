import { describe, expect, it } from 'vitest';

import { agentLine, canonicalChatId, CANONICAL_CHAT_TITLE, parseAgentRoster, shownTitle } from '../agents';
import { ChatProfiles, MAX_BOUND_CHATS, readSavedBindings, writeSavedBindings, type ChatProfileStore, type SavedBindings } from '../chatProfiles';
import { DashboardClient } from '../dashboardClient';
import { DemoGateway } from '../demoGateway';
import { ChatStore } from '../chatStore';
import { toSessionSummary } from '../hermesClient';
import { client, collect, FakeServer, okFetch, tick } from './fakeDashboard';

/** A gateway-mode `profiles.list` (gateway/session_group_controls.py `_profiles`): the served profile first, a served sibling, and a metadata-only one. */
const ROSTER = {
  profiles: [
    { name: 'default', display_name: '', is_default: true, last_session: null, worker_session: null, canonical_session: null },
    {
      name: 'research',
      display_name: 'Research',
      last_session: { id: 'x', title: 'Other' },
      worker_session: null,
      canonical_session: { id: 'bc-1', resolved_id: 'bc-2', root_title: CANONICAL_CHAT_TITLE, title: CANONICAL_CHAT_TITLE, preview: 'Two **new** preprints\nsince Monday', last_active: 1700000000 },
    },
    { name: 'ops', display_name: 'Ops', is_default: false, model: '', description: '' },
    { name: 'research', display_name: 'Again' },
    'nonsense',
  ],
  bot_mode_protocol: true,
};

describe('agents roster (1.4, D150)', () => {
  it('reads each profile as an agent with its ongoing chat, the newest part of a compressed one', () => {
    const { agents } = parseAgentRoster(ROSTER, 'default');
    expect(agents.map((a) => a.name)).toEqual(['default', 'research', 'ops']);
    expect(agents[0]).toEqual({ name: 'default', label: 'default', isHome: true, reachable: true, chat: null });
    expect(agents[1]).toEqual({
      name: 'research',
      label: 'Research',
      isHome: false,
      reachable: true,
      chat: { id: 'bc-2', preview: 'Two new preprints since Monday', lastActive: 1700000000 },
    });
  });

  it('lists a profile the gateway does not serve, but never as one that can be opened', () => {
    const ops = parseAgentRoster(ROSTER, 'default').agents.find((a) => a.name === 'ops')!;
    expect(ops).toMatchObject({ reachable: false, chat: null });
    expect(agentLine(ops)).toBe('Not running on this gateway');
  });

  it('marks as home only the profile the dashboard named, wherever it sits, and never guesses one', () => {
    expect(parseAgentRoster(ROSTER, 'research').agents[0]).toMatchObject({ name: 'research', isHome: true });
    // A home no row names (`current: 'custom'`, profiles.py) marks none: not the first row.
    expect(parseAgentRoster(ROSTER, 'custom').agents.some((a) => a.isHome)).toBe(false);
  });

  it('reads nothing from a shape it does not know', () => {
    expect(parseAgentRoster(null, 'default').agents).toEqual([]);
    expect(parseAgentRoster({ profiles: {} }, 'x').agents).toEqual([]);
  });

  it('never shows the wire title of an agent’s chat: the agent’s name stands in', () => {
    expect(shownTitle(CANONICAL_CHAT_TITLE)).toBeNull();
    expect(shownTitle(' Bot Chat ')).toBeNull();
    expect(shownTitle('Bot Chat notes')).toBe('Bot Chat notes');
    expect(toSessionSummary({ id: 's', title: CANONICAL_CHAT_TITLE })!.title).toBeNull();
    expect(agentLine({ name: 'a', label: 'A', isHome: true, reachable: true, chat: null })).toBe('No messages yet');
  });

  it('finds the ongoing chat in a title lookup', () => {
    expect(canonicalChatId({ sessions: [{ id: 'root', resolved_id: 'tip', title: CANONICAL_CHAT_TITLE }] })).toBe('tip');
    expect(canonicalChatId({ sessions: [] })).toBeNull();
    expect(canonicalChatId(null)).toBeNull();
  });
});

describe('a chat’s profile binding (D150)', () => {
  it('adds the profile to a frame naming a bound chat by stored or runtime id, and to nothing else', () => {
    const p = new ChatProfiles();
    p.noteRuntime('bc-2', 'rt-9');
    expect(p.scope({ session_id: 'bc-2' })).toEqual({ session_id: 'bc-2' });
    p.bind('bc-2', 'research');
    expect(p.scope({ session_id: 'bc-2', omit_messages: true })).toEqual({ session_id: 'bc-2', omit_messages: true, profile: 'research' });
    expect(p.scope({ session_id: 'rt-9', text: 'hi' })).toEqual({ session_id: 'rt-9', text: 'hi', profile: 'research' });
    expect(p.scope({ session_id: 'rt-other' })).toEqual({ session_id: 'rt-other' });
    expect(p.scope({ key: 'reasoning' })).toEqual({ key: 'reasoning' });
    // A frame that already names a profile keeps it.
    expect(p.scope({ session_id: 'bc-2', profile: 'x' })).toEqual({ session_id: 'bc-2', profile: 'x' });
  });

  it('keeps every runtime id a chat was resumed to, so a frame for an older one still names the profile', () => {
    const p = new ChatProfiles();
    p.bind('bc-2', 'research');
    p.noteRuntime('bc-2', 'rt-1');
    // A reconnect resumes the chat under a new runtime id; a late frame for the old one must not go to the home profile.
    p.noteRuntime('bc-2', 'rt-2');
    expect(p.scope({ session_id: 'rt-1' })).toEqual({ session_id: 'rt-1', profile: 'research' });
    expect(p.scope({ session_id: 'rt-2' })).toEqual({ session_id: 'rt-2', profile: 'research' });
  });

  it('lets go of a chat’s runtime ids when its binding is forgotten or evicted', () => {
    const p = new ChatProfiles();
    p.bind('gone', 'research');
    p.noteRuntime('gone', 'rt-gone');
    p.forget('gone');
    // Bound again later, the deleted chat's old runtime id names nothing: it was dropped with the binding.
    p.bind('gone', 'ops');
    expect(p.scope({ session_id: 'rt-gone' })).toEqual({ session_id: 'rt-gone' });

    p.bind('old', 'research');
    p.noteRuntime('old', 'rt-old');
    for (let i = 0; i < MAX_BOUND_CHATS; i++) p.bind(`c${i}`, 'research');
    expect(p.profileOf('old')).toBeNull();
    p.bind('old', 'ops');
    expect(p.scope({ session_id: 'rt-old' })).toEqual({ session_id: 'rt-old' });
  });

  it('names the profile on REST session routes, and a branch inherits it; the home profile is unbound', () => {
    const p = new ChatProfiles();
    p.bind('a', 'research');
    expect(p.path('a', '/api/sessions/a')).toBe('/api/sessions/a?profile=research');
    expect(p.path('a', '/api/sessions/a/messages?inline_images=false')).toBe('/api/sessions/a/messages?inline_images=false&profile=research');
    expect(p.body('a', { title: 'T' })).toEqual({ title: 'T', profile: 'research' });
    p.inherit('child', 'a');
    expect(p.profileOf('child')).toBe('research');
    p.bind('a', null);
    expect(p.path('a', '/api/sessions/a')).toBe('/api/sessions/a');
    expect(p.body('b', { title: 'T' })).toEqual({ title: 'T' });
  });
});

describe('saved chat bindings (D150)', () => {
  function memoryStore(initial: SavedBindings = []) {
    const saves: SavedBindings[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const store: ChatProfileStore = { load: () => gate.then(() => initial), save: (b) => void saves.push(b) };
    return { store, saves, release };
  }

  it('reads them back, applies a binding made before they arrive on top, and saves the result', async () => {
    const { store, saves, release } = memoryStore([['old', 'research']]);
    const p = new ChatProfiles(store);
    expect(p.isLoaded).toBe(false);
    p.bind('new', 'ops');
    expect(saves).toEqual([]);
    release();
    await p.ready;
    expect(p.profileOf('old')).toBe('research');
    expect(p.profileOf('new')).toBe('ops');
    expect(saves.at(-1)).toEqual([
      ['old', 'research'],
      ['new', 'ops'],
    ]);
  });

  it('keeps at most 300, the oldest going first, and a chat opened again counts as new', async () => {
    const saved: [string, string][] = Array.from({ length: MAX_BOUND_CHATS }, (_, i) => [`c${i}`, 'research']);
    const { store, saves, release } = memoryStore(saved);
    release();
    const p = new ChatProfiles(store);
    await p.ready;
    p.bind('c0', 'research');
    p.bind('extra', 'research');
    expect(p.profileOf('c0')).toBe('research');
    expect(p.profileOf('c1')).toBeNull();
    expect(saves.at(-1)).toHaveLength(MAX_BOUND_CHATS);
  });

  it('drops a deleted chat’s binding, and writes nothing once disposed', async () => {
    const { store, saves, release } = memoryStore([['a', 'research']]);
    release();
    const p = new ChatProfiles(store);
    await p.ready;
    p.forget('a');
    expect(saves.at(-1)).toEqual([]);
    p.dispose();
    p.bind('b', 'research');
    expect(saves).toHaveLength(1);
  });

  it('reads only well-formed entries back', () => {
    expect(readSavedBindings(JSON.parse(writeSavedBindings([['a', 'research']])))).toEqual([['a', 'research']]);
    expect(readSavedBindings({ chats: [['a', 'r'], ['', 'r'], ['b', 3], 'x'] })).toEqual([['a', 'r']]);
    expect(readSavedBindings('nonsense')).toEqual([]);
  });
});

describe('agents on a dashboard (D150)', () => {
  function seenFetch(seen: { url: string; init: unknown }[], bodies: Record<string, unknown> = {}) {
    const base = okFetch({ '/api/profiles/active': { current: 'default' }, ...bodies });
    const fetch: typeof base = async (url, init) => {
      seen.push({ url: url.replace('https://dash.example.com', ''), init });
      return base(url, init);
    };
    return fetch;
  }

  it('reads the roster over the socket and the dashboard’s own profile over REST', async () => {
    const server = new FakeServer();
    server.handlers['profiles.list'] = () => ROSTER;
    const roster = await client(server, seenFetch([])).agents();
    expect(roster.agents.map((a) => [a.name, a.isHome, a.reachable])).toEqual([
      ['default', true, true],
      ['research', false, true],
      ['ops', false, false],
    ]);
    expect(server.last.sent.find((f) => f.method === 'profiles.list')?.params).toEqual({});
  });

  it('says plainly when the gateway’s Hermes has no socket roster', async () => {
    const server = new FakeServer();
    await expect(client(server, seenFetch([])).agents()).rejects.toThrow('Agents needs Hermes 1.0 or later');
  });

  it('sends every frame and session route for another agent’s chat with its profile: resume, submit, approval, stop, history, rename, delete', async () => {
    const server = new FakeServer();
    const seen: { url: string; init: unknown }[] = [];
    server.handlers['profiles.list'] = () => ROSTER;
    server.handlers['session.resume'] = () => ({ session_id: 'rt-9', running: false });
    server.handlers['approval.respond'] = () => ({ resolved: 1 });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('approval.request', 'rt-9', 1, { request_id: 'ap-1', command: 'ls', choices: ['once', 'deny'] });
      return {};
    };
    const c = client(server, seenFetch(seen));
    const research = (await c.agents()).agents.find((a) => a.name === 'research')!;
    const id = await c.openAgentChat(research);
    expect(id).toBe('bc-2');

    const { events, on } = collect();
    const handle = c.sendMessage(id, 'hi', on);
    await tick();
    await tick();
    await tick();
    const approval = events.find((e) => e.type === 'approval.request');
    expect(approval).toBeDefined();
    await c.resolveApproval((approval as Extract<typeof approval, { type: 'approval.request' }>)!.approval, 'deny');
    await c.stopRun('rt-9');
    server.last.event('message.complete', 'rt-9', 9, { text: 'ok', status: 'complete' });
    await handle.done;
    await c.getMessages(id);
    await c.renameSession(id, 'Notes');
    await c.deleteSession(id);

    const frames = server.last.sent.filter((f) => typeof f.method === 'string');
    for (const method of ['session.resume', 'prompt.submit', 'approval.respond', 'session.interrupt']) {
      const frame = frames.find((f) => f.method === method);
      expect(frame, method).toBeDefined();
      expect((frame!.params as Record<string, unknown>).profile, method).toBe('research');
    }
    expect(seen.some((s) => s.url.startsWith('/api/sessions/bc-2/messages?') && s.url.endsWith('&profile=research'))).toBe(true);
    const renamed = seen.find((s) => s.url === '/api/sessions/bc-2' && (s.init as { method: string }).method === 'PATCH')?.init as { body: string };
    expect(JSON.parse(renamed.body)).toMatchObject({ title: 'Notes', profile: 'research' });
    expect(seen.some((s) => s.url.startsWith('/api/sessions/bc-2?profile=research&') && (s.init as { method: string }).method === 'DELETE')).toBe(true);
  });

  it('keeps a branch of another agent’s chat in that agent’s profile', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = (p) => ({ session_id: p.session_id === 'child' ? 'rt-c' : 'rt-9', running: false });
    server.handlers['session.branch'] = () => ({ stored_session_id: 'child', session_id: 'rt-c', title: 'Branch' });
    const c = client(server, seenFetch([]));
    const id = await c.openAgentChat({ name: 'research', label: 'Research', isHome: false, reachable: true, chat: { id: 'bc-2', preview: null, lastActive: null } });
    const made = await c.forkChat(id, 1);
    await c.getMessages(made.sessionId).catch(() => undefined);
    await c.contextUsage(made.sessionId).catch(() => undefined);
    const branch = server.last.sent.find((f) => f.method === 'session.branch');
    expect((branch!.params as Record<string, unknown>).profile).toBe('research');
    const usage = server.last.sent.find((f) => f.method === 'session.usage');
    expect((usage!.params as Record<string, unknown>)).toEqual({ session_id: 'rt-c', profile: 'research' });
  });

  it('leaves the dashboard’s own chats exactly as before: no profile on their frames', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return {};
    };
    const c = client(server, seenFetch([]));
    await c.sendMessage('s1', 'hi', collect().on).done;
    expect(server.last.sent.filter((f) => typeof f.method === 'string').some((f) => 'profile' in ((f.params as object) ?? {}))).toBe(false);
  });

  it('finds an agent’s ongoing chat by its title, as Hermes’s own client does, before making one', async () => {
    const server = new FakeServer();
    const listed: Record<string, unknown>[] = [];
    server.handlers['session.list'] = (p) => {
      listed.push(p);
      return { sessions: [{ id: 'old', resolved_id: 'tip', title: CANONICAL_CHAT_TITLE }] };
    };
    server.handlers['session.create'] = () => {
      throw new Error('must not create');
    };
    const c = client(server, seenFetch([]));
    const id = await c.openAgentChat({ name: 'research', label: 'Research', isHome: false, reachable: true, chat: null });
    expect(id).toBe('tip');
    expect(listed).toEqual([{ profile: 'research', title: CANONICAL_CHAT_TITLE, include_hidden: true }]);
  });

  it('makes the ongoing chat hidden and following the profile’s config when there is none', async () => {
    const server = new FakeServer();
    const created: Record<string, unknown>[] = [];
    server.handlers['session.list'] = () => ({ sessions: [] });
    server.handlers['session.create'] = (p) => {
      created.push(p);
      return { session_id: `rt-${created.length}`, stored_session_id: `st-${created.length}` };
    };
    const c = client(server, seenFetch([]));
    const research = { name: 'research', label: 'Research', isHome: false, reachable: true, chat: null };
    expect(await c.openAgentChat(research)).toBe('st-1');
    expect(created).toEqual([{ profile: 'research', title: CANONICAL_CHAT_TITLE, hidden: true, follow_profile_config: true }]);
    expect(c.agentOf('st-1')).toBe('research');
  });

  it('makes the chat only where the gateway has no lookup; any other refusal is shown, with nothing made', async () => {
    const server = new FakeServer();
    let creates = 0;
    server.handlers['session.list'] = () => {
      throw Object.assign(new Error('database is locked'), { code: 5000 });
    };
    server.handlers['session.create'] = () => {
      creates += 1;
      return { session_id: 'rt-1', stored_session_id: 'st-1' };
    };
    const c = client(server, seenFetch([]));
    const research = { name: 'research', label: 'Research', isHome: false, reachable: true, chat: null };
    await expect(c.openAgentChat(research)).rejects.toThrow('database is locked');
    expect(creates).toBe(0);
    // A gateway without the lookup at all (-32601) still gets its chat made.
    delete server.handlers['session.list'];
    expect(await c.openAgentChat(research)).toBe('st-1');
    expect(creates).toBe(1);
  });

  it('forgets the chat it made once that chat is deleted, so the next open finds or makes the current one (Codex on PR 58)', async () => {
    const server = new FakeServer();
    let creates = 0;
    server.handlers['session.create'] = () => {
      creates += 1;
      return { session_id: `rt-${creates}`, stored_session_id: `st-${creates}` };
    };
    const c = client(server, okFetch({}));
    const research = { name: 'research', label: 'Research', isHome: false, reachable: true, chat: null };
    expect(await c.openAgentChat(research)).toBe('st-1');
    await c.deleteSession('st-1');
    expect(await c.openAgentChat(research)).toBe('st-2');
  });

  it('remembers the chat it made, and two opens at once make one chat (legacy create is lazy and titles are not unique)', async () => {
    const server = new FakeServer();
    let creates = 0;
    // A legacy dashboard: no lookup by title, and a chat made but not yet stored is not found again.
    server.handlers['session.create'] = () => {
      creates += 1;
      return { session_id: `rt-${creates}`, stored_session_id: `st-${creates}` };
    };
    const c = client(server, seenFetch([]));
    const research = { name: 'research', label: 'Research', isHome: false, reachable: true, chat: null };
    const [a, b] = await Promise.all([c.openAgentChat(research), c.openAgentChat(research)]);
    expect(a).toBe('st-1');
    expect(b).toBe('st-1');
    expect(await c.openAgentChat(research)).toBe('st-1');
    expect(creates).toBe(1);
  });

  it('keeps the last known home agent when the gateway can’t say, and with none known fails plainly rather than guess', async () => {
    const server = new FakeServer();
    server.handlers['profiles.list'] = () => ROSTER;
    let activeUp = true;
    const base = okFetch({ '/api/profiles/active': { current: 'research' } });
    const fetch: typeof base = async (url, init) =>
      url.includes('/api/profiles/active') && !activeUp ? { ok: false, status: 503, text: async () => '{}', body: null } : base(url, init);
    const c = client(server, fetch);
    expect((await c.agents()).agents.find((a) => a.isHome)?.name).toBe('research');
    activeUp = false;
    // Not the first row ('default'): the home this client last read.
    expect((await c.agents()).agents.find((a) => a.isHome)?.name).toBe('research');
    const fresh = client(server, fetch);
    await expect(fresh.agents()).rejects.toThrow(/didn’t say which agent is its own.*Pull to refresh/);
  });

  it('makes Edit as a new chat or Regenerate on a first message in the source chat’s agent, and binds it', async () => {
    const server = new FakeServer();
    const created: Record<string, unknown>[] = [];
    server.handlers['session.create'] = (p) => {
      created.push(p);
      return { session_id: 'rt-new', stored_session_id: 'st-new' };
    };
    server.handlers['session.resume'] = () => ({ session_id: 'rt-new', running: false });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-new', 1, { text: 'ok', status: 'complete' });
      return {};
    };
    const c = client(server, seenFetch([]));
    const id = await c.openAgentChat({ name: 'research', label: 'Research', isHome: false, reachable: true, chat: { id: 'bc-2', preview: null, lastActive: null } });
    const made = await c.createSession(undefined, id);
    expect(created).toEqual([{ profile: 'research' }]);
    expect(c.agentOf(made.id)).toBe('research');
    await c.sendMessage(made.id, 'again', collect().on).done;
    const resume = server.last.sent.find((f) => f.method === 'session.resume' && (f.params as Record<string, unknown>).session_id === 'st-new');
    expect((resume!.params as Record<string, unknown>).profile).toBe('research');
    // A home chat's copy names no profile.
    await c.createSession(undefined, 'home-chat');
    expect(created[1]).toEqual({});
  });

  it('waits for saved bindings before any frame or session route, so a chat opened from an alert after a restart names its agent', async () => {
    const server = new FakeServer();
    const seen: { url: string; init: unknown }[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const saves: SavedBindings[] = [];
    const c = new DashboardClient({
      baseUrl: 'https://dash.example.com/',
      token: 't',
      fetch: seenFetch(seen),
      openSocket: server.open,
      retryDelaysMs: [0],
      timers: { readyMs: 200, callMs: 200 },
      chatProfiles: { load: () => gate.then(() => [['bc-2', 'research']] as const), save: (b) => void saves.push(b) },
    });
    server.handlers['session.resume'] = () => ({ session_id: 'rt-9', running: false });
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-9', 1, { text: 'ok', status: 'complete' });
      return {};
    };
    const messages = c.getMessages('bc-2');
    const live = c.sendMessage('bc-2', 'from an alert', collect().on).done;
    await tick();
    await tick();
    expect(seen).toEqual([]);
    expect(server.sockets).toHaveLength(0);
    release();
    await messages;
    await live;
    expect(seen.some((s) => s.url.startsWith('/api/sessions/bc-2/messages?') && s.url.endsWith('&profile=research'))).toBe(true);
    const resume = server.last.sent.find((f) => f.method === 'session.resume');
    expect((resume!.params as Record<string, unknown>).profile).toBe('research');
    expect(c.agentOf('bc-2')).toBe('research');
    // Deleting the chat drops its binding from the saved ones.
    await c.deleteSession('bc-2');
    expect(saves.at(-1)).toEqual([]);
  });

  it('names the profile on a bound chat’s file routes, as Hermes checks the chat is that profile’s own', async () => {
    const server = new FakeServer();
    const seen: { url: string; init: unknown }[] = [];
    const c = client(
      server,
      seenFetch(seen, {
        '/api/sessions/bc-2': { cwd: '/srv/research' },
        '/api/fs/list': { entries: [] },
        '/api/fs/read-text': { text: 'hi', byteSize: 2 },
        '/api/fs/read-data-url': { dataUrl: 'data:text/plain;base64,aGk=' },
      }),
    );
    await c.openAgentChat({ name: 'research', label: 'Research', isHome: false, reachable: true, chat: { id: 'bc-2', preview: null, lastActive: null } });
    await c.listFolder('bc-2', '');
    await c.readFile('bc-2', 'a.txt');
    await c.fileDataUrl('bc-2', 'a.txt');
    const fs = seen.filter((s) => s.url.startsWith('/api/fs/')).map((s) => s.url);
    expect(fs).toEqual([
      '/api/fs/list?path=%2Fsrv%2Fresearch&profile=research',
      '/api/fs/read-text?path=%2Fsrv%2Fresearch%2Fa.txt&session_id=bc-2&profile=research',
      '/api/fs/read-data-url?path=%2Fsrv%2Fresearch%2Fa.txt&session_id=bc-2&profile=research',
    ]);
  });

  it('fails plainly when the home the dashboard names is not in the roster, rather than mark none as home', async () => {
    const server = new FakeServer();
    server.handlers['profiles.list'] = () => ROSTER;
    const c = client(server, okFetch({ '/api/profiles/active': { active: 'default', current: 'custom' } }));
    await expect(c.agents()).rejects.toThrow(/didn’t say which agent is its own/);
  });

  it('refuses to open an agent the gateway does not serve, without sending anything', async () => {
    const server = new FakeServer();
    const c = client(server, seenFetch([]));
    const ops = { name: 'ops', label: 'Ops', isHome: false, reachable: false, chat: null };
    await expect(c.openAgentChat(ops)).rejects.toThrow(/isn’t running on your gateway.*Start that profile on your gateway, then pull to refresh\./);
    expect(server.sockets).toHaveLength(0);
  });

  it('drops the wire title when Hermes names the agent’s chat in a turn', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('session.title', 'rt-1', 1, { title: CANONICAL_CHAT_TITLE });
      sock.event('message.complete', 'rt-1', 2, { text: 'ok', status: 'complete' });
      return {};
    };
    const { events, on } = collect();
    await client(server, seenFetch([])).sendMessage('s1', 'hi', on).done;
    expect(events.some((e) => e.type === 'session.title')).toBe(false);
  });
});

describe('agents in the demo (D150)', () => {
  it('shows two sample agents; their ongoing chats stay out of Chats, as on a gateway', async () => {
    const demo = new DemoGateway({ stepMs: 0, now: () => 1000000 });
    const { agents } = await demo.agents();
    expect(agents.map((a) => [a.label, a.isHome, a.chat !== null])).toEqual([
      ['default', true, false],
      ['Research', false, true],
    ]);
    const researchChat = await demo.openAgentChat(agents[1]!);
    expect(researchChat).toBe(agents[1]!.chat!.id);
    const made = await demo.openAgentChat(agents[0]!);
    expect(await demo.openAgentChat(agents[0]!)).toBe(made);
    const listed = (await demo.listSessions()).map((s) => s.id);
    expect(listed).not.toContain(made);
    expect(listed).not.toContain(researchChat);
    expect((await demo.getMessages(researchChat)).length).toBe(2);
    // A chat made like another agent's chat stays with that agent, out of Chats; the default agent's chats are unbound.
    expect(demo.agentOf(researchChat)).toBe('research');
    expect(demo.agentOf(made)).toBeNull();
    const like = await demo.createSession(undefined, researchChat);
    expect(demo.agentOf(like.id)).toBe('research');
    expect((await demo.listSessions()).map((s) => s.id)).not.toContain(like.id);
  });
});

describe('another agent’s chat makes no copies and keeps its title (D150)', () => {
  it('offers no Branch or Regenerate as a new chat, and refuses Edit as a new chat, Branch and Regenerate, in another agent’s chat', async () => {
    const demo = new DemoGateway({ stepMs: 0, now: () => 1000000 });
    const store = new ChatStore(demo);
    const research = (await demo.agents()).agents[1]!;
    const id = await demo.openAgentChat(research);
    await store.load(id);
    const reply = store.get(id).items.find((i) => i.kind === 'assistant')!.id;
    const user = store.get(id).items.find((i) => i.kind === 'user')!.id;
    expect(store.canCopyOrRename(id)).toBe(false);
    expect(store.replyChoices(id, reply)).toEqual({ branch: false, regenerate: false });
    await expect(store.branchFrom(id, reply)).rejects.toThrow('can’t be copied');
    await expect(store.regenerateAsNewChat(id, reply)).rejects.toThrow('can’t be copied');
    await expect(store.editAsNewChat(id, user, 'edited')).rejects.toThrow(/can’t be copied.*Send it as a new message in this chat instead\./);
    // The default agent's chats are unchanged.
    const own = await demo.openAgentChat((await demo.agents()).agents[0]!);
    expect(store.canCopyOrRename(own)).toBe(true);
  });

  it('starts the home agent’s New chat through the chat store, so it takes the starting instruction (D148)', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const store = new ChatStore(demo);
    store.starts.setInstruction('Keep replies short');
    const made = await store.createChat();
    expect(store.starts.of(made.id)?.text).toBe('Keep replies short');
  });
});
