import { describe, expect, it } from 'vitest';

import { client, FakeServer } from './fakeDashboard';

const live = (server: FakeServer, info: Record<string, unknown> = { cwd: '/srv/app' }) => {
  server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info });
  server.handlers['config.set'] = () => ({ key: 'reasoning', value: 'low' });
};

describe('dashboard @ paths (1.2)', () => {
  it('asks nothing for a chat this socket has not resumed', async () => {
    const server = new FakeServer();
    server.handlers['complete.path'] = () => {
      throw new Error('must not list without a known folder');
    };
    expect(await client(server).completePath('s', 'src')).toBeNull();
  });

  it('lists in the folder Hermes named for the chat, pinned with cwd_explicit', async () => {
    const server = new FakeServer();
    live(server);
    const seen: Record<string, unknown>[] = [];
    server.handlers['complete.path'] = (p) => {
      seen.push(p);
      return { items: [{ text: '@file:src/a.ts', display: 'a.ts', meta: '' }] };
    };
    const c = client(server);
    await c.setEffort('s', 'low');
    expect(await c.completePath('s', 'src/')).toEqual([{ insert: '@file:src/a.ts', label: 'a.ts', path: 'src/a.ts', isDir: false }]);
    expect(seen[0]).toEqual({ word: '@src/', session_id: 'rt-1', cwd: '/srv/app', cwd_explicit: true });
  });

  it('forgets the folder when the socket drops: a restarted Hermes would list its launch folder', async () => {
    const server = new FakeServer();
    live(server);
    server.handlers['complete.path'] = () => ({ items: [] });
    const c = client(server);
    await c.setEffort('s', 'low');
    expect(await c.completePath('s', 'x')).toEqual([]);
    server.last.serverClose();
    await c.getEffort('s'); // opens a fresh socket
    expect(await c.completePath('s', 'x')).toBeNull();
  });

  it('asks nothing when the resume named no folder', async () => {
    const server = new FakeServer();
    live(server, {});
    const c = client(server);
    await c.setEffort('s', 'low');
    expect(await c.completePath('s', 'x')).toBeNull();
  });

  it('never sends a query that reaches outside the folder', async () => {
    const server = new FakeServer();
    live(server);
    let calls = 0;
    server.handlers['complete.path'] = () => {
      calls += 1;
      return { items: [] };
    };
    const c = client(server);
    await c.setEffort('s', 'low');
    expect(await c.completePath('s', '../etc')).toEqual([]);
    expect(calls).toBe(0);
  });
});
