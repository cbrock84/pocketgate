import { describe, expect, it } from 'vitest';

import { client, collect, FakeServer, tick } from './fakeDashboard';

/**
 * A watched dashboard (D122) opens its socket for one live-list check a minute,
 * then rests: the socket closes until the next check, to save the battery.
 * Resting never cuts a run being watched or a call still out, and never closes
 * the client for good (that is `dispose`).
 */
describe('DashboardClient.rest', () => {
  const live = (server: FakeServer) => {
    server.handlers['session.active_list'] = () => ({ sessions: [{ id: 'rt-1', session_key: 's1', status: 'waiting' }] });
  };

  it('closes the socket after a check; the next check opens a new one', async () => {
    const server = new FakeServer();
    live(server);
    const c = client(server);
    expect(await c.liveSessions()).toEqual([{ sessionId: 's1', waiting: true }]);
    expect(server.sockets).toHaveLength(1);
    c.rest();
    expect(server.sockets[0]!.open).toBe(false);
    expect(await c.liveSessions()).toEqual([{ sessionId: 's1', waiting: true }]);
    expect(server.sockets).toHaveLength(2);
    expect(server.last.open).toBe(true);
  });

  it('does nothing with no socket open', () => {
    const server = new FakeServer();
    const c = client(server);
    c.rest();
    expect(server.sockets).toHaveLength(0);
  });

  it('leaves the socket open while a run is being watched on it', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: true, status: 'working' });
    const c = client(server);
    const { on } = collect();
    const handle = c.attach('s1', on);
    await tick();
    await tick();
    c.rest();
    expect(server.last.open).toBe(true);
    handle.abort();
    await handle.done;
    c.rest();
    expect(server.last.open).toBe(false);
  });

  it('a rest while a new socket is being opened (the old one dropped) leaves the call on its way to finish on the new one', async () => {
    const server = new FakeServer();
    live(server);
    const c = client(server);
    await c.liveSessions();
    // The server drops the socket; the next call starts opening another.
    server.sockets[0]!.serverClose();
    const out = c.liveSessions();
    c.rest();
    expect(await out).toEqual([{ sessionId: 's1', waiting: true }]);
    expect(server.sockets).toHaveLength(2);
    expect(server.last.open).toBe(true);
    // Once the call is answered, a rest closes the new socket as usual.
    c.rest();
    expect(server.last.open).toBe(false);
  });

  it('leaves the socket open while a call is still out on it', async () => {
    const server = new FakeServer();
    server.handlers['session.active_list'] = () => ({ sessions: [] });
    const c = client(server);
    await c.liveSessions();
    // The next call is sent and not yet answered when rest comes.
    const sock = server.last;
    sock.send = (data: string) => void sock.sent.push(JSON.parse(data) as Record<string, unknown>);
    const out = c.liveSessions().catch(() => 'timed out');
    const before = sock.sent.length;
    while (sock.sent.length === before) await Promise.resolve();
    c.rest();
    expect(sock.open).toBe(true);
    expect(await out).toBe('timed out');
  });
});
