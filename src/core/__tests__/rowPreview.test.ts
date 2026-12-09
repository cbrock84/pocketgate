import { describe, expect, it } from 'vitest';

import { client, FakeServer, okFetch } from './fakeDashboard';
import { newestMessage, rowPreview } from '../rowPreview';
import type { SessionSummary } from '../gateway';

const summary = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1',
  title: 'T',
  preview: 'first prompt',
  lastActive: 1,
  messageCount: 2,
  ...over,
});

describe('rowPreview', () => {
  it('prefers what the app holds, then the newest reply, then the first prompt', () => {
    expect(rowPreview(summary(), [{ kind: 'assistant', id: 'a', text: 'Disk is **91%** full', streaming: false }])).toBe('Disk is 91% full');
    expect(rowPreview(summary({ lastReply: 'Done.' }), [])).toBe('Done.');
    expect(rowPreview(summary(), [])).toBe('first prompt');
    expect(rowPreview(summary({ preview: null }), [])).toBeNull();
  });

  it('marks a message the person sent last, and skips tools and notices', () => {
    expect(
      newestMessage([
        { kind: 'user', id: 'u', text: 'check disk' },
        { kind: 'tool', id: 't', tool: 'terminal', status: 'running' },
        { kind: 'notice', id: 'n', text: 'Stopped.', tone: 'info' },
      ]),
    ).toBe('You: check disk');
  });

  it('flattens code and caps the length', () => {
    expect(newestMessage([{ kind: 'assistant', id: 'a', text: 'Run:\n```sh\nls -la\n```\nthen go', streaming: false }])).toBe('Run: [code] then go');
    expect(newestMessage([{ kind: 'assistant', id: 'a', text: 'x'.repeat(500), streaming: false }])!.length).toBeLessThanOrEqual(200);
  });
});

describe('dashboard newest reply', () => {
  it('reads last_reply from a Hermes 1.0 listing on an open socket', async () => {
    const server = new FakeServer();
    server.handlers['session.list'] = () => ({ sessions: [{ session_id: 's1', last_reply: 'All clear.' }] });
    const c = client(server, okFetch({ '/api/sessions': { sessions: [{ id: 's1', preview: 'p' }, { id: 's2', preview: 'q' }] } }));
    await c.testConnection();
    const rows = await c.listSessions();
    expect(rows[0]).toMatchObject({ id: 's1', lastReply: 'All clear.' });
    expect(rows[1]).not.toHaveProperty('lastReply');
  });

  it('keeps the plain listing on a legacy dashboard', async () => {
    const server = new FakeServer();
    const c = client(server, okFetch({ '/api/sessions': { sessions: [{ id: 's1', preview: 'p' }] } }));
    await c.testConnection();
    expect((await c.listSessions())[0]).not.toHaveProperty('lastReply');
  });
});
