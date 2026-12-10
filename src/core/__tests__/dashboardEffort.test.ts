import { describe, expect, it } from 'vitest';

import { client, FakeServer } from './fakeDashboard';

describe('dashboard effort (1.2)', () => {
  it('reads the gateway default without resuming a chat it has not opened', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => {
      throw new Error('must not resume just to read');
    };
    server.handlers['config.get'] = (p) => {
      seen.push(p as Record<string, unknown>);
      return { value: 'high', display: 'show' };
    };
    expect(await client(server).getEffort('stored-1')).toEqual({ level: 'high', scope: 'default' });
    expect(seen[0]).toEqual({ key: 'reasoning' });
  });

  it('reads this chat\'s own level once the chat is live', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['config.set'] = () => ({ key: 'reasoning', value: 'low' });
    server.handlers['config.get'] = (p) => {
      seen.push(p as Record<string, unknown>);
      return { value: 'low' };
    };
    const c = client(server);
    await c.setEffort('s', 'low');
    expect(await c.getEffort('s')).toEqual({ level: 'low', scope: 'chat' });
    expect(seen[0]).toEqual({ key: 'reasoning', session_id: 'rt-1' });
  });

  it('answers null when the gateway does not know the key or the level', async () => {
    const server = new FakeServer();
    server.handlers['config.get'] = () => ({ value: 'banana' });
    expect(await client(server).getEffort('s')).toBeNull();
    server.handlers['config.get'] = () => {
      throw new Error('unknown config key: reasoning');
    };
    expect(await client(server).getEffort('s')).toBeNull();
  });

  it('sets the level for this chat only, with its runtime id and no scope', async () => {
    const server = new FakeServer();
    const seen: Record<string, unknown>[] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1' });
    server.handlers['config.set'] = (p) => {
      seen.push(p as Record<string, unknown>);
      return { key: 'reasoning', value: 'low' };
    };
    await client(server).setEffort('s', 'low');
    expect(seen[0]).toEqual({ key: 'reasoning', value: 'low', session_id: 'rt-1' });
  });

  it('resumes again once when the gateway restarted and forgot the runtime id', async () => {
    const server = new FakeServer();
    let resumes = 0;
    let sets = 0;
    server.handlers['session.resume'] = () => ({ session_id: `rt-${++resumes}` });
    server.handlers['config.set'] = (p) => {
      sets += 1;
      if ((p as Record<string, unknown>).session_id === 'rt-1' && sets > 1) throw new Error('session not found');
      return {};
    };
    const c = client(server);
    await c.setEffort('s', 'low');
    await c.setEffort('s', 'high');
    expect(resumes).toBe(2);
  });

  it('never sends an empty session id, which Hermes would write to config.yaml', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: '' });
    server.handlers['config.set'] = () => ({});
    await expect(client(server).setEffort('', 'low')).rejects.toThrow();
  });
});
