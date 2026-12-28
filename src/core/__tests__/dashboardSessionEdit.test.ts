import { describe, expect, it } from 'vitest';

import { DashboardClient } from '../dashboardClient';
import type { FetchLike } from '../hermesClient';
import { client, FakeServer } from './fakeDashboard';

type Call = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> | null };
type Answer = { status?: number; body: unknown };

/** A dashboard that answers each request from `answer`, and what it was asked. */
function dashboard(answer: (call: Call, nth: number) => Answer) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    const call: Call = { method: init.method, path: u.pathname, query: u.searchParams, body: init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null };
    calls.push(call);
    const { status = 200, body } = answer(call, calls.filter((c) => c.method === call.method).length);
    return { ok: status < 400, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), body: null };
  };
  return { calls, fetch, edits: () => calls.filter((c) => c.method !== 'GET') };
}

const stored = (revision: number, generation: number | null = 3): Answer => ({ body: { session_id: 's1', exists: true, runtime_revision: revision, runtime_generation: generation } });
const upgrade: Answer = { status: 409, body: { detail: 'client_upgrade_required: this app is out of sync (different versions) with the Hermes backend; update the app to edit sessions' } };

/** Hermes 1.0: an edit without its identity is refused, as hermes_cli/web_server_sessions.py does. */
const hermes1 = (call: Call): Answer => {
  if (call.method === 'GET') return stored(7);
  const has = (k: string) => (call.method === 'DELETE' ? call.query.has(k) : call.body?.[k] !== undefined);
  return has('request_id') && has('expected_revision') ? { body: { ok: true } } : upgrade;
};

describe('rename and delete on a Hermes 1.0 dashboard (1.3.1)', () => {
  it('renames with the chat’s revision and generation in the body', async () => {
    const d = dashboard(hermes1);
    await client(new FakeServer(), d.fetch).renameSession('s1', 'Notes');
    expect(d.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/sessions/s1/mutation-snapshot', 'PATCH /api/sessions/s1']);
    expect(d.edits()[0]!.body).toEqual({ title: 'Notes', request_id: expect.stringMatching(/^pg-edit-/), expected_revision: 7, expected_generation: 3 });
  });

  it('deletes with them in the query', async () => {
    const d = dashboard(hermes1);
    await client(new FakeServer(), d.fetch).deleteSession('s1');
    const { query, body } = d.edits()[0]!;
    expect(Object.fromEntries(query)).toEqual({ request_id: expect.stringMatching(/^pg-edit-/), expected_revision: '7', expected_generation: '3' });
    expect(body).toBeNull();
  });

  it('names the chat’s own profile on the snapshot and on the edit', async () => {
    const d = dashboard(hermes1);
    const c = new DashboardClient({
      baseUrl: 'https://dash.example.com',
      token: 't',
      fetch: d.fetch,
      openSocket: new FakeServer().open,
      chatProfiles: { load: async () => [['s1', 'research']], save: () => undefined },
    });
    await c.renameSession('s1', 'Notes');
    await c.deleteSession('s1');
    expect(d.calls.map((x) => x.query.get('profile') ?? x.body?.profile)).toEqual(['research', 'research', 'research', 'research']);
    expect(d.edits()[1]!.query.get('expected_revision')).toBe('7');
  });

  it.each([
    ['a 404', { status: 404, body: { detail: 'No such API endpoint: /api/sessions/s1/mutation-snapshot' } }],
    ['its web page', { body: '<!doctype html><html></html>' }],
  ])('sends the plain request to an older dashboard, which answers the snapshot with %s', async (_, missing) => {
    const d = dashboard((call) => (call.method === 'GET' ? missing : { body: { ok: true } }));
    const c = client(new FakeServer(), d.fetch);
    await c.renameSession('s1', 'Notes');
    await c.deleteSession('s1');
    expect(d.edits()[0]!.body).toEqual({ title: 'Notes' });
    expect([...d.edits()[1]!.query]).toEqual([]);
  });

  it('does not send a plain edit when the snapshot failed for another reason', async () => {
    const d = dashboard(() => ({ status: 503, body: { detail: 'session_authority_unavailable' } }));
    await expect(client(new FakeServer(), d.fetch).deleteSession('s1')).rejects.toThrow('session_authority_unavailable');
    expect(d.edits()).toHaveLength(0);
  });

  it('refuses to edit on a snapshot it cannot read', async () => {
    const d = dashboard(() => ({ body: { exists: true } }));
    await expect(client(new FakeServer(), d.fetch).deleteSession('s1')).rejects.toThrow(/which version of this chat/);
    expect(d.edits()).toHaveLength(0);
  });

  it.each(['revision_conflict', 'stale_generation'])('reads the chat again and tries once more after %s', async (reason) => {
    let revision = 7;
    const d = dashboard((call, nth) => {
      if (call.method === 'GET') return stored(revision++);
      return nth === 1 ? { status: 409, body: { detail: reason } } : { body: { ok: true } };
    });
    await client(new FakeServer(), d.fetch).renameSession('s1', 'Notes');
    expect(d.edits().map((c) => c.body!.expected_revision)).toEqual([7, 8]);
    expect(d.edits()[0]!.body!.request_id).not.toBe(d.edits()[1]!.body!.request_id);
  });

  it('gives up after the second conflict, in words', async () => {
    const d = dashboard((call) => (call.method === 'GET' ? stored(7) : { status: 409, body: { detail: 'revision_conflict' } }));
    await expect(client(new FakeServer(), d.fetch).renameSession('s1', 'Notes')).rejects.toThrow(/changed on your gateway/);
    expect(d.edits()).toHaveLength(2);
  });

  it.each([
    ['session_busy', /agent is working in this chat/],
    ['permission_denied', /isn’t allowed to delete/],
    ['session_has_children', /other chats under it/],
  ])('says %s in words and does not retry', async (reason, words) => {
    const d = dashboard((call) => (call.method === 'GET' ? stored(7) : { status: 409, body: { detail: reason } }));
    await expect(client(new FakeServer(), d.fetch).deleteSession('s1')).rejects.toThrow(words);
    expect(d.edits()).toHaveLength(1);
  });

  it('says a name may be taken when the gateway only answers request_failed', async () => {
    const d = dashboard((call) => (call.method === 'GET' ? stored(7) : { status: 409, body: { detail: 'request_failed' } }));
    await expect(client(new FakeServer(), d.fetch).renameSession('s1', 'Notes')).rejects.toThrow(/Another chat may already have it/);
  });

  it('does not call a chat gone when the gateway holds it but cannot open it', async () => {
    // Hermes 1.0 answers the delete of a chat that is gone with 200; its 404 is for a chat still in its store.
    const d = dashboard((call) => (call.method === 'GET' ? stored(7) : { status: 404, body: { detail: 'not_found' } }));
    const c = client(new FakeServer(), d.fetch);
    await expect(c.deleteSession('s1')).rejects.toThrow(/couldn’t open this chat to delete it/);
    await expect(c.renameSession('s1', 'Notes')).rejects.toThrow(/couldn’t open this chat to rename it/);
  });

  it('treats a chat the gateway no longer holds as deleted, and says so on a rename', async () => {
    const d = dashboard(() => ({ body: { session_id: 's1', exists: false, runtime_revision: 0, runtime_generation: null } }));
    const c = client(new FakeServer(), d.fetch);
    await expect(c.deleteSession('s1')).resolves.toBeUndefined();
    await expect(c.renameSession('s1', 'Notes')).rejects.toThrow(/no longer has this chat/);
    expect(d.edits()).toHaveLength(0);
  });
});
