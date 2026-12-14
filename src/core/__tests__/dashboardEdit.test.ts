import { describe, expect, it } from 'vitest';

import { client, collect, FakeServer, okFetch } from './fakeDashboard';

/** A Hermes 1.0 gateway-mode session: its resume carries the revision and execution generation. */
function gatewayServer() {
  const server = new FakeServer();
  server.handlers['session.resume'] = (p) =>
    p.session_id === 'local-2'
      ? { session_id: 'local-2', stored_session_id: 'local-2', revision: 0, execution_generation: 0, info: { title: 'Chat #2' } }
      : { session_id: 'local-1', stored_session_id: 'local-1', revision: 7, execution_generation: 3, info: { title: 'Chat' } };
  // tui_gateway/contracts/canonical.py SessionMutateParams: a closed key set.
  server.strictKeys['session.mutate'] = new Set(['session_id', 'request_id', 'expected_revision', 'operation', 'payload', 'expected_generation']);
  return server;
}

/** An AuthorityRefusal as gateway/session_controls.py frames it: code 4001, message and data.reason the code. */
function refusal(reason: string, extra: Record<string, unknown>) {
  return Object.assign(new Error(reason), { code: 4001, data: { reason, ...extra } });
}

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
    expect(await c.locateTurn('s', { rowId: 12 }, 'two')).toEqual({ count: 2, rowId: 12, beforeRowId: null });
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

  it('branches a gateway-mode session with session.mutate, through a stored row, on the resume\'s fences (D124)', async () => {
    const server = gatewayServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.mutate'] = (p) => {
      seen.push(p);
      return { session_id: 'local-1', operation: 'branch', revision: 8, execution_generation: 3, branched_session_id: 'local-2', copied_messages: 4 };
    };
    server.handlers['session.branch'] = () => {
      throw new Error('a gateway session refuses session.branch');
    };
    const c = client(server);
    expect(await c.forkChat('local-1', 4, 13)).toEqual({ sessionId: 'local-2', title: 'Chat #2' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({
      session_id: 'local-1',
      request_id: seen[0]!.request_id,
      expected_revision: 7,
      expected_generation: 3,
      operation: 'branch',
      payload: { through_message_id: 13 },
    });
    expect(typeof seen[0]!.request_id).toBe('string');
    expect(c.canFork('local-1')).toBe(true);
  });

  it('retries once with the fresh fences a stale refusal carries, under the same request id', async () => {
    const server = gatewayServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.mutate'] = (p) => {
      seen.push(p);
      if (seen.length === 1) throw refusal('revision_conflict', { revision: 12, execution_generation: 4 });
      return { session_id: 'local-1', operation: 'branch', revision: 13, branched_session_id: 'local-2' };
    };
    expect(await client(server).forkChat('local-1', 4, 13)).toMatchObject({ sessionId: 'local-2' });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({ expected_revision: 12, expected_generation: 4, request_id: seen[0]!.request_id });
  });

  it('keeps the fences it learned: a later branch sends the receipt\'s revision and the refusal\'s generation', async () => {
    const server = gatewayServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.mutate'] = (p) => {
      seen.push(p);
      if (seen.length === 1) throw refusal('revision_conflict', { revision: 12, execution_generation: 4 });
      return { session_id: 'local-1', operation: 'branch', revision: 13 + seen.length, execution_generation: 4, branched_session_id: 'local-2' };
    };
    const c = client(server);
    await c.forkChat('local-1', 4, 13);
    await c.forkChat('local-1', 4, 13);
    expect(seen).toHaveLength(3);
    // 15 from the second call's receipt; 4 from the refusal (the receipt's generation is not read).
    expect(seen[2]).toMatchObject({ expected_revision: 15, expected_generation: 4 });
  });

  it('opens the new chat with a plain title when reading it back times out or the connection drops', async () => {
    for (const fail of ['timeout', 'drop'] as const) {
      const server = gatewayServer();
      const resume = server.handlers['session.resume']!;
      server.handlers['session.resume'] = (p, sock) => {
        if (p.session_id !== 'local-2') return resume(p, sock);
        if (fail === 'drop') sock.serverClose();
        else {
          const push = sock.push.bind(sock);
          sock.push = () => {
            sock.push = push; // swallow this one answer, so the call times out
          };
        }
        return resume(p, sock);
      };
      let mutates = 0;
      server.handlers['session.mutate'] = () => {
        mutates += 1;
        return { session_id: 'local-1', operation: 'branch', revision: 8, branched_session_id: 'local-2' };
      };
      expect(await client(server).forkChat('local-1', 4, 13)).toEqual({ sessionId: 'local-2', title: 'Branched chat' });
      expect(mutates).toBe(1);
    }
  });

  it('reads the new chat again before branching it, when reading it back first failed', async () => {
    const server = gatewayServer();
    const resume = server.handlers['session.resume']!;
    let swallowed = false;
    server.handlers['session.resume'] = (p, sock) => {
      if (p.session_id === 'local-2' && !swallowed) {
        swallowed = true;
        const push = sock.push.bind(sock);
        sock.push = () => {
          sock.push = push; // swallow this one answer, so the call times out
        };
      }
      return resume(p, sock);
    };
    const methods: string[] = [];
    server.handlers['session.mutate'] = (p) => {
      methods.push(`mutate:${p.session_id}`);
      return { session_id: p.session_id, operation: 'branch', revision: 8, branched_session_id: p.session_id === 'local-1' ? 'local-2' : 'local-3' };
    };
    server.handlers['session.branch'] = () => {
      methods.push('branch');
      return { session_id: 'legacy-child' };
    };
    const c = client(server);
    await c.forkChat('local-1', 4, 13);
    await c.forkChat('local-2', 2, 13);
    expect(methods).toEqual(['mutate:local-1', 'mutate:local-2']);
  });

  it('says the gateway can\'t branch, and hides Branch, when session.mutate is missing (-32601)', async () => {
    const server = gatewayServer();
    delete server.handlers['session.mutate'];
    const c = client(server);
    await expect(c.forkChat('local-1', 4, 13)).rejects.toThrow('This gateway can’t branch chats. Copy the message into a new chat instead.');
    expect(c.canFork('local-1')).toBe(false);
  });

  it('stops after one retry and says the chat changed', async () => {
    const server = gatewayServer();
    let calls = 0;
    server.handlers['session.mutate'] = () => {
      calls += 1;
      throw refusal('revision_conflict', { revision: 12 + calls, execution_generation: 4 });
    };
    await expect(client(server).forkChat('local-1', 4, 13)).rejects.toThrow(/changed on the gateway/);
    expect(calls).toBe(2);
  });

  it('does not retry a stale refusal that carries no fences', async () => {
    const server = gatewayServer();
    let calls = 0;
    server.handlers['session.mutate'] = () => {
      calls += 1;
      throw refusal('stale_generation', {});
    };
    await expect(client(server).forkChat('local-1', 4, 13)).rejects.toThrow(/changed on the gateway/);
    expect(calls).toBe(1);
  });

  it('says why when the gateway refuses, and hides Branch for the chat only when trying again cannot help', async () => {
    const busy = gatewayServer();
    busy.handlers['session.mutate'] = () => {
      throw refusal('session_busy', {});
    };
    const c1 = client(busy);
    await expect(c1.forkChat('local-1', 4, 13)).rejects.toThrow(/working in this chat/);
    expect(c1.canFork('local-1')).toBe(true);

    const denied = gatewayServer();
    denied.handlers['session.mutate'] = () => {
      throw refusal('permission_denied', {});
    };
    const c2 = client(denied);
    await expect(c2.forkChat('local-1', 4, 13)).rejects.toThrow(/permission/);
    expect(c2.canFork('local-1')).toBe(false);
  });

  it('refuses, before sending anything, a branch with no active row to copy through', async () => {
    const server = gatewayServer();
    server.handlers['session.mutate'] = () => {
      throw new Error('must not mutate');
    };
    await expect(client(server).forkChat('local-1', 4, null)).rejects.toThrow(/compressed/);
    await expect(client(server).forkChat('local-1', 4)).rejects.toThrow(/compressed/);
  });

  it('says the part was compressed, with no second resume, when there is no row and no revision', async () => {
    const server = gatewayServer();
    let resumes = 0;
    server.handlers['session.resume'] = () => {
      resumes += 1;
      return { session_id: 'local-1', execution_generation: 3 };
    };
    server.handlers['session.mutate'] = () => {
      throw new Error('must not mutate');
    };
    await expect(client(server).forkChat('local-1', 4, null)).rejects.toThrow(/compressed or removed/);
    expect(resumes).toBe(1);
  });

  it('resumes once more for the fences when the first snapshot had no revision', async () => {
    const server = gatewayServer();
    let resumes = 0;
    server.handlers['session.resume'] = (p) => {
      resumes += 1;
      if (p.session_id === 'local-2') return { session_id: 'local-2', revision: 0, execution_generation: 0, info: {} };
      return resumes === 1 ? { session_id: 'local-1', execution_generation: 3 } : { session_id: 'local-1', revision: 5, execution_generation: 3 };
    };
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.mutate'] = (p) => {
      seen.push(p);
      return { session_id: 'local-1', operation: 'branch', revision: 6, branched_session_id: 'local-2' };
    };
    expect(await client(server).forkChat('local-1', 4, 13)).toEqual({ sessionId: 'local-2', title: 'Branched chat' });
    expect(seen[0]).toMatchObject({ expected_revision: 5 });
  });

  it('keeps the legacy session.branch path on a legacy dashboard, ignoring the row id', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.branch'] = (p) => {
      seen.push(p);
      return { session_id: 'rt-2', stored_session_id: 'stored-2', title: 'Chat #2' };
    };
    server.handlers['session.mutate'] = () => {
      throw new Error('legacy sessions never mutate');
    };
    await client(server).forkChat('stored-1', 4, 13);
    expect(seen[0]).toEqual({ session_id: 'rt-1', count: 4 });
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
      throughRowId: null,
      beforeRowId: null,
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
