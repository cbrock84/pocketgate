import { describe, expect, it } from 'vitest';

import { client, collect, FakeServer, okFetch } from './fakeDashboard';

describe('dashboard edit and resend (1.2, D75)', () => {
  it('locates the message over the compacted, oldest-first transcript', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetch = okFetch(
      {
        '/api/sessions/s/messages': {
          messages: [
            { id: 10, role: 'user', content: 'one' },
            { id: 11, role: 'assistant', content: 'r1' },
            { id: 12, role: 'user', content: 'two' },
          ],
        },
      },
      seen,
    );
    const c = client(new FakeServer(), fetch);
    expect(await c.locateTurn('s', { rowId: 12 }, 'two')).toEqual({ count: 2, rowId: 12 });
    expect(seen[0]!.url).toContain('include_compacted=true');
    expect(seen[0]!.url).toContain('order=oldest');
  });

  it('forks with session.branch on the chat\'s runtime id and remembers the new chat', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.branch'] = (p) => {
      seen.push(p);
      return { session_id: 'rt-2', stored_session_id: 'stored-2', title: 'Chat #2', info: { cwd: '/srv' } };
    };
    expect(await client(server).forkChat('stored-1', 4)).toEqual({ sessionId: 'stored-2', title: 'Chat #2' });
    expect(seen[0]).toEqual({ session_id: 'rt-1', count: 4 });
  });

  it('refuses to fork a gateway-mode session rather than send a call Hermes refuses', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 3 });
    server.handlers['session.branch'] = () => {
      throw new Error('must not branch in gateway mode');
    };
    await expect(client(server).forkChat('stored-1', 2)).rejects.toThrow(/isn’t available/);
  });

  it('stops offering a fork once the chat is known to be a gateway-mode session (D96)', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 3 });
    const c = client(server);
    expect(c.canFork('stored-1')).toBe(true);
    await expect(c.forkChat('stored-1', 2)).rejects.toThrow(/isn’t available/);
    expect(c.canFork('stored-1')).toBe(false);
  });

  it('locates a reply and its turn over the same transcript a branch counts', async () => {
    const fetch = okFetch({
      '/api/sessions/s/messages': {
        messages: [
          { id: 10, role: 'user', content: 'one' },
          { id: 11, role: 'assistant', content: 'r1' },
          { id: 12, role: 'user', content: 'two' },
          { id: 13, role: 'assistant', content: 'r2' },
        ],
      },
    });
    const c = client(new FakeServer(), fetch);
    expect(await c.locateReply('s', { prompt: { rowId: 12 }, promptText: 'two', reply: { rowId: 13 }, replyText: 'r2' })).toEqual({
      through: 4,
      before: 2,
      promptText: 'two',
    });
  });

  it('sends Replace from here as a confirmed truncation, and plain sends without it', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['prompt.submit'] = (p, sock) => {
      seen.push(p);
      sock.event('message.complete', 'rt-1', 1, { text: 'ok', status: 'complete' });
      return { status: 'accepted' };
    };
    const c = client(server);
    await c.sendMessage('s', 'edited', collect().on, [], { truncateBeforeRowId: 12 }).done;
    await c.sendMessage('s', 'plain', collect().on).done;
    expect(seen[0]).toEqual({ session_id: 'rt-1', text: 'edited', truncate_before_row_id: 12, confirm_truncate: true });
    expect(seen[1]).toEqual({ session_id: 'rt-1', text: 'plain' });
  });

  it('refuses Replace on a gateway-mode session, before sending anything', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', execution_generation: 2 });
    server.handlers['prompt.submit'] = () => {
      throw new Error('must not submit');
    };
    const { events, on } = collect();
    await client(server).sendMessage('s', 'edited', on, [], { truncateBeforeRowId: 12 }).done;
    expect(events.some((e) => e.type === 'error' && /isn’t available/.test(e.message))).toBe(true);
  });

  it('offers Replace only on Hermes 1.0 or later', async () => {
    const at = (version: string) => client(new FakeServer(), okFetch({ '/api/health': { version } })).canReplace('s');
    expect(await at('1.0.0')).toBe(true);
    expect(await at('0.23.6')).toBe(false);
    expect(await at('0.0.0')).toBe(false);
  });
});
