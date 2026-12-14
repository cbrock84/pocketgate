import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FetchLike } from '../hermesClient';
import { client, FakeServer, okFetch, tick } from './fakeDashboard';

const fail = (code: number, message = 'refused') => {
  throw Object.assign(new Error(message), { code });
};

/** The stored chat row, changeable mid-test (another client moving the chat); `null` answers 404. */
const storedRow = (row: { cwd: string | null } | null): { fetch: FetchLike; row: { cwd: string | null } | null; set(next: { cwd: string | null } | null): void } => {
  const state = {
    row,
    set(next: { cwd: string | null } | null) {
      state.row = next;
    },
    fetch: (async (url: string) => {
      if (state.row === null) return { ok: false, status: 404, text: async () => '{"detail":"Session not found"}', body: null };
      return { ok: true, status: 200, text: async () => JSON.stringify(url.includes('/api/sessions/') ? state.row : {}), body: null };
    }) as FetchLike,
  };
  return state;
};

describe('change a chat’s folder on a dashboard gateway (1.3, D115)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resumes the chat, then asks Hermes for session.cwd.set with the runtime id and the picked folder', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd, lazy: true });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    expect(await c.setChatFolder('s1', '/srv/web')).toBe('/srv/web');
    const call = server.last.sent.find((f) => f.method === 'session.cwd.set');
    expect(call?.params).toEqual({ session_id: 'rt-1', cwd: '/srv/web' });
  });

  it('does not move a chat whose resume just scheduled an interrupted reply to continue (auto_continue)', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' }, auto_continue: { attempt: 1, interrupted_at: 1 } });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/picking up/);
    expect(server.last.sent.some((f) => f.method === 'session.cwd.set')).toBe(false);
  });

  it('refuses a move after opening a chat whose resume scheduled an interrupted reply, and again on a second tap', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, info: { cwd: '/srv/app' }, auto_continue: { attempt: 1, interrupted_at: 1 } });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    await c.attach('s1', () => undefined).done; // opening the chat resumes it (runTurn), not runtime()
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/picking up/);
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/picking up/);
    expect(server.last.sent.some((f) => f.method === 'session.cwd.set')).toBe(false);
  });

  it('still refuses after the socket drops: the live re-attach answer carries no auto_continue', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, info: { cwd: '/srv/app' }, ...(++resumes === 1 ? { auto_continue: { attempt: 1, interrupted_at: 1 } } : {}) });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    await c.attach('s1', () => undefined).done;
    server.last.serverClose();
    await tick();
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/picking up/);
    expect(server.last.sent.some((f) => f.method === 'session.cwd.set')).toBe(false);
  });

  it('lets the move through once the interrupted reply has had time to start (150 s)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' }, ...(++resumes === 1 ? { auto_continue: { attempt: 1, interrupted_at: 1 } } : {}) });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/picking up/);
    vi.setSystemTime(Date.now() + 151_000);
    expect(await c.setChatFolder('s1', '/srv/web')).toBe('/srv/web');
  });

  it('names the folder the stored chat says once Hermes saved the move, so a later move by another client shows up', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const stored = storedRow({ cwd: '/srv/app' });
    const c = client(server, stored.fetch);
    await c.setChatFolder('s1', '/srv/web');
    stored.set({ cwd: '/srv/web' }); // session.cwd.set writes the stored chat (persistence.sessions.update_cwd)
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    // Hermes Desktop moves the same chat while this socket stays open: the stored chat wins over what this app remembers.
    stored.set({ cwd: '/srv/other' });
    expect(await c.chatFolder('s1')).toBe('/srv/other');
  });

  it('names the folder it moved the chat to only while the stored chat has none (a chat with no saved row yet)', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const stored = storedRow(null);
    const c = client(server, stored.fetch);
    await c.setChatFolder('s1', '/srv/web');
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    stored.set({ cwd: '' });
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    // A folder in the row Pocketgate won't use (an ssh profile's "~" path) is no folder either.
    stored.set({ cwd: '~/elsewhere' });
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    // A restarted Hermes may have lost the move: nothing to go on, so nothing is named.
    server.last.serverClose();
    expect(await c.chatFolder('s1')).toBeNull();
  });

  it('names no folder when the stored chat has one Pocketgate won’t use, rather than the one the resume named', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['config.set'] = () => ({});
    const c = client(server, storedRow({ cwd: '~/proj' }).fetch);
    await c.setEffort('s1', 'low'); // resumes: Hermes names /srv/app on this socket
    expect(await c.chatFolder('s1')).toBeNull();
  });

  it('forgets its own move once Hermes names the chat’s folder again on a later resume', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, info: ++resumes === 1 ? {} : { cwd: '/srv/other' } });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const c = client(server, storedRow(null).fetch);
    await c.setChatFolder('s1', '/srv/web');
    await c.attach('s1', () => undefined).done; // resumes again; Hermes now says /srv/other
    expect(resumes).toBe(2);
    expect(await c.chatFolder('s1')).toBe('/srv/other');
  });

  it('forgets its own move when Hermes announces the chat’s folder (session.info), as it does when another client moves it', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const c = client(server, storedRow(null).fetch);
    await c.setChatFolder('s1', '/srv/web');
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    server.last.event('session.info', 'rt-other', 1, { cwd: '/srv/not-this-chat' });
    server.last.event('session.info', 'rt-1', 2, { model: 'x' }); // no cwd: changes nothing
    await tick();
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    server.last.event('session.info', 'rt-1', 3, { cwd: '/srv/elsewhere' });
    await tick();
    expect(await c.chatFolder('s1')).toBe('/srv/elsewhere');
  });

  it('lists "@" paths in the moved folder straight after the move', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' }); // the resume named no folder
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const seen: Record<string, unknown>[] = [];
    server.handlers['complete.path'] = (p) => {
      seen.push(p);
      return { items: [] };
    };
    const c = client(server, storedRow(null).fetch);
    await c.setChatFolder('s1', '/srv/web');
    expect(await c.completePath('s1', 'src/')).toEqual([]);
    expect(seen[0]).toMatchObject({ session_id: 'rt-1', cwd: '/srv/web', cwd_explicit: true });
  });

  it('does not resume twice when the resume itself is refused with 4001 (no runtime id was ever learned)', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => {
      resumes += 1;
      return fail(4001, 'unknown keys');
    };
    const c = client(server);
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow();
    expect(resumes).toBe(1);
  });

  it('says whether the chat can be moved when the sheet opens without sending anything: a resume could auto-continue an interrupted turn', async () => {
    // An idle chat this app never resumed: no snapshot held, so its mode is unknown and the move is offered.
    const idle = new FakeServer();
    idle.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 2 });
    const a = client(idle);
    expect(await a.folderChangeAvailable('s1')).toBe(true);
    expect(idle.sockets.flatMap((s) => s.sent)).toEqual([]);

    // A runtime id from the live list says nothing about the mode either: still nothing sent.
    const listed = new FakeServer();
    listed.handlers['session.active_list'] = () => ({ sessions: [{ id: 'rt-9', session_key: 's1', status: 'working' }] });
    const l = client(listed);
    await l.liveSessions();
    const before = listed.last.sent.length;
    expect(await l.folderChangeAvailable('s1')).toBe(true);
    expect(listed.last.sent.length).toBe(before);
    expect(listed.last.sent.some((f) => f.method === 'session.resume')).toBe(false);

    // A gateway-mode resume answer this app already holds (from Effort here): refused at once, nothing more sent.
    const gateway = new FakeServer();
    gateway.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 2, info: { cwd: '/srv/app' } });
    gateway.handlers['config.set'] = () => ({});
    const b = client(gateway);
    await b.setEffort('s1', 'low').catch(() => undefined);
    const sent = gateway.last.sent.length;
    expect(await b.folderChangeAvailable('s1')).toBe(false);
    expect(gateway.last.sent.length).toBe(sent);

    // A legacy resume answer already held: offered.
    const legacy = new FakeServer();
    legacy.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    legacy.handlers['config.set'] = () => ({});
    const c = client(legacy);
    await c.setEffort('s1', 'low');
    expect(await c.folderChangeAvailable('s1')).toBe(true);
    expect(legacy.last.sent.filter((f) => f.method === 'session.resume')).toHaveLength(1);
  });

  it('forgets which resume answers it read when the socket closes, so a move after a reconnect resumes first', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['config.set'] = () => ({});
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd });
    const c = client(server, storedRow({ cwd: '/srv/app' }).fetch);
    await c.setEffort('s1', 'low');
    server.last.serverClose();
    await tick();
    expect(await c.setChatFolder('s1', '/srv/web')).toBe('/srv/web');
    // The restarted Hermes may hold no runtime for rt-1, and its mode may differ: resumed before the move.
    expect(server.last.sent.map((f) => f.method).filter((m) => m !== 'client.capabilities')).toEqual(['session.resume', 'session.cwd.set']);
  });

  it('never sends a root, relative or hidden-character folder', async () => {
    const server = new FakeServer();
    server.handlers['session.cwd.set'] = () => ({ cwd: '/' });
    const c = client(server);
    for (const bad of ['/', 'relative', '~', '/srv/../etc', '/srv/‮ppa']) {
      await expect(c.setChatFolder('s1', bad)).rejects.toThrow();
    }
    expect(server.sockets.flatMap((s) => s.sent).some((f) => f.method === 'session.cwd.set')).toBe(false);
  });

  it('refuses on a Hermes 1.0 gateway session without sending session.cwd.set (session.mutate is not built yet)', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 3, info: { cwd: '/srv/app' } });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const c = client(server);
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/isn’t available/);
    expect(server.last.sent.some((f) => f.method === 'session.cwd.set')).toBe(false);
    expect(c.canSetFolder('s1')).toBe(false);
  });

  it('says why when Hermes refuses: busy, gone, or no such method', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['session.cwd.set'] = () => fail(4009, 'session busy');
    const c = client(server);
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/working/i);
    server.handlers['session.cwd.set'] = () => fail(4017, 'working directory does not exist');
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/no longer there/i);
    delete server.handlers['session.cwd.set'];
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/can’t change/i);
  });

  it('asks once when Hermes says the chat is busy, and resumes and asks again only for a forgotten runtime id (4001)', async () => {
    const server = new FakeServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => ({ session_id: `rt-${++resumes}` });
    server.handlers['session.cwd.set'] = () => fail(4009, 'session busy');
    const c = client(server);
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/working/i);
    const sets = () => server.last.sent.filter((f) => f.method === 'session.cwd.set');
    expect(sets()).toHaveLength(1);
    expect(resumes).toBe(1);
    server.handlers['session.cwd.set'] = (params) => (params.session_id === 'rt-1' ? fail(4001, 'session not found') : { cwd: params.cwd });
    expect(await c.setChatFolder('s1', '/srv/web')).toBe('/srv/web');
    expect(resumes).toBe(2);
    expect(sets().at(-1)?.params).toEqual({ session_id: 'rt-2', cwd: '/srv/web' });
  });

  it('does not trust a folder Hermes answers with that it would refuse to show', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/' });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '' } }));
    await expect(c.setChatFolder('s1', '/srv/web')).rejects.toThrow(/didn’t say/);
    expect(await c.chatFolder('s1')).toBeNull();
  });

  it('lists folders on the gateway for the picker, only below a usable folder', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const c = client(
      new FakeServer(),
      okFetch(
        {
          '/api/fs/list': {
            entries: [
              { name: 'web', path: '/srv/web', isDirectory: true },
              { name: 'notes.txt', path: '/srv/notes.txt', isDirectory: false },
            ],
          },
        },
        seen,
      ),
    );
    expect(await c.gatewayFolders('/srv')).toEqual([{ name: 'web', path: '/srv/web' }]);
    expect(seen.at(-1)!.url).toBe('https://dash.example.com/api/fs/list?path=%2Fsrv');
    await expect(c.gatewayFolders('/')).rejects.toThrow();
    await expect(c.gatewayFolders('relative')).rejects.toThrow();
    expect(seen).toHaveLength(1);
  });
});
