import { describe, expect, it } from 'vitest';

import { client, FakeServer, okFetch } from './fakeDashboard';

const fail = (code: number, message = 'refused') => {
  throw Object.assign(new Error(message), { code });
};

describe('change a chat’s folder on a dashboard gateway (1.3, D115)', () => {
  it('resumes the chat, then asks Hermes for session.cwd.set with the runtime id and the picked folder', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['session.cwd.set'] = (params) => ({ cwd: params.cwd, lazy: true });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    expect(await c.setChatFolder('s1', '/srv/web')).toBe('/srv/web');
    const call = server.last.sent.find((f) => f.method === 'session.cwd.set');
    expect(call?.params).toEqual({ session_id: 'rt-1', cwd: '/srv/web' });
  });

  it('names the folder it moved the chat to while that socket is open, even if the stored row still says the old one', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['session.cwd.set'] = () => ({ cwd: '/srv/web' });
    const c = client(server, okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }));
    await c.setChatFolder('s1', '/srv/web');
    expect(await c.chatFolder('s1')).toBe('/srv/web');
    // A restarted Hermes may have lost the move: back to what the stored chat says.
    server.last.serverClose();
    expect(await c.chatFolder('s1')).toBe('/srv/app');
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
