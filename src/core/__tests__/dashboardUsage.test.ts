import { describe, expect, it } from 'vitest';
import { client, collect, FakeServer } from './fakeDashboard';

const USAGE = { context_used: 80000, context_max: 100000, context_percent: 80, cache_hit_pct: 64 };
const PARSED = { used: 80000, max: 100000, percent: 80, cacheHitPct: 64 };

function turnServer(complete: Record<string, unknown>) {
  const server = new FakeServer();
  server.handlers['prompt.submit'] = (_p, sock) => {
    sock.event('message.complete', 'rt-1', 1, complete);
    return { status: 'accepted' };
  };
  return server;
}

describe('dashboard context usage (D81)', () => {
  it('passes the usage that arrives with a finished turn, before the turn ends', async () => {
    const { events, on } = collect();
    await client(turnServer({ text: 'ok', status: 'complete', usage: USAGE })).sendMessage('s1', 'hi', on).done;
    const types = events.map((e) => e.type);
    expect(events).toContainEqual({ type: 'session.usage', runId: 'rt-1', usage: PARSED });
    expect(types.indexOf('session.usage')).toBeLessThan(types.indexOf('run.terminal'));
  });

  it('sends nothing when the turn carries no usable figures', async () => {
    const { events, on } = collect();
    await client(turnServer({ text: 'ok', status: 'complete', usage: { input: 3 } })).sendMessage('s1', 'hi', on).done;
    expect(events.some((e) => e.type === 'session.usage')).toBe(false);
  });

  it('asks session.usage only for a chat this app already resumed', async () => {
    const server = turnServer({ text: 'ok', status: 'complete' });
    const asked: unknown[] = [];
    server.handlers['session.usage'] = (p) => {
      asked.push(p);
      return USAGE;
    };
    const c = client(server);
    expect(await c.contextUsage('s1')).toBeNull();
    expect(asked).toEqual([]);
    await c.sendMessage('s1', 'hi', () => {}).done;
    expect(await c.contextUsage('s1')).toEqual(PARSED);
    expect(asked).toEqual([{ session_id: 'rt-1' }]);
  });

  it('treats a gateway without session.usage as no figures', async () => {
    const c = client(turnServer({ text: 'ok', status: 'complete' }));
    await c.sendMessage('s1', 'hi', () => {}).done;
    expect(await c.contextUsage('s1')).toBeNull();
  });

  it('does not offer Compress until the new session id is handled', () => {
    expect((client(new FakeServer()) as { compress?: unknown }).compress).toBeUndefined();
  });
});
