import { describe, expect, it } from 'vitest';

import { agentLine, canonicalChatId, CANONICAL_CHAT_TITLE, parseAgentRoster, shownTitle } from '../agents';
import { ChatProfiles } from '../chatProfiles';
import { DemoGateway } from '../demoGateway';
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

  it('takes the first row as the dashboard’s own profile when the gateway did not say', () => {
    expect(parseAgentRoster(ROSTER, null).agents.filter((a) => a.isHome).map((a) => a.name)).toEqual(['default']);
    // Named by the dashboard: that one, wherever it sits.
    expect(parseAgentRoster(ROSTER, 'research').agents[0]).toMatchObject({ name: 'research', isHome: true });
  });

  it('reads nothing from a shape it does not know', () => {
    expect(parseAgentRoster(null, null).agents).toEqual([]);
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
    const runtimes = new Map([['bc-2', 'rt-9']]);
    expect(p.scope({ session_id: 'bc-2' }, runtimes)).toEqual({ session_id: 'bc-2' });
    p.bind('bc-2', 'research');
    expect(p.scope({ session_id: 'bc-2', omit_messages: true }, runtimes)).toEqual({ session_id: 'bc-2', omit_messages: true, profile: 'research' });
    expect(p.scope({ session_id: 'rt-9', text: 'hi' }, runtimes)).toEqual({ session_id: 'rt-9', text: 'hi', profile: 'research' });
    expect(p.scope({ session_id: 'rt-other' }, runtimes)).toEqual({ session_id: 'rt-other' });
    expect(p.scope({ key: 'reasoning' }, runtimes)).toEqual({ key: 'reasoning' });
    // A frame that already names a profile keeps it.
    expect(p.scope({ session_id: 'bc-2', profile: 'x' }, runtimes)).toEqual({ session_id: 'bc-2', profile: 'x' });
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
    expect(seen.find((s) => s.url === '/api/sessions/bc-2' && (s.init as { method: string }).method === 'PATCH')?.init).toMatchObject({
      body: JSON.stringify({ title: 'Notes', profile: 'research' }),
    });
    expect(seen.some((s) => s.url === '/api/sessions/bc-2?profile=research' && (s.init as { method: string }).method === 'DELETE')).toBe(true);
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

  it('makes the ongoing chat hidden and following the profile’s config when there is none, and a New chat in the profile, not hidden', async () => {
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
    expect((await c.newAgentChat(research)).id).toBe('st-2');
    expect(created).toEqual([
      { profile: 'research', title: CANONICAL_CHAT_TITLE, hidden: true, follow_profile_config: true },
      { profile: 'research' },
    ]);
    // The home agent's chats need no profile named.
    await c.newAgentChat({ name: 'default', label: 'default', isHome: true, reachable: true, chat: null });
    expect(created[2]).toEqual({});
  });

  it('refuses to open an agent the gateway does not serve, without sending anything', async () => {
    const server = new FakeServer();
    const c = client(server, seenFetch([]));
    const ops = { name: 'ops', label: 'Ops', isHome: false, reachable: false, chat: null };
    await expect(c.openAgentChat(ops)).rejects.toThrow('isn’t running on your gateway');
    await expect(c.newAgentChat(ops)).rejects.toThrow('isn’t running on your gateway');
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
    // A new chat with the default agent shows in Chats; one with another agent does not.
    const own = await demo.newAgentChat(agents[0]!);
    const other = await demo.newAgentChat(agents[1]!);
    const after = (await demo.listSessions()).map((s) => s.id);
    expect(after).toContain(own.id);
    expect(after).not.toContain(other.id);
  });
});
