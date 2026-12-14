import { describe, expect, it } from 'vitest';

import { client, FakeServer, okFetch } from './fakeDashboard';

const withCwd = (cwd: unknown, extra: Record<string, unknown> = {}) => okFetch({ '/api/sessions/s1': { id: 's1', cwd }, ...extra });

describe('dashboard files (1.2)', () => {
  it('uses the session folder and asks only for paths inside it, encoded', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const c = client(new FakeServer(), okFetch({ '/api/sessions/s1': { cwd: '/srv/app' }, '/api/fs/read-text': { text: 'hi', byteSize: 2 } }, seen));
    expect(await c.chatFolder('s1')).toBe('/srv/app');
    await c.readFile('s1', 'a b/c&d.ts');
    expect(seen.at(-1)!.url).toBe('https://dash.example.com/api/fs/read-text?path=%2Fsrv%2Fapp%2Fa%20b%2Fc%26d.ts&session_id=s1');
  });

  it('never sends a request for a path that leaves the folder', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const c = client(new FakeServer(), okFetch({ '/api/sessions/s1': { cwd: '/srv/app' } }, seen));
    await expect(c.readFile('s1', '../etc/passwd')).rejects.toThrow(/outside/);
    await expect(c.listFolder('s1', '/etc')).rejects.toThrow(/outside/);
    await expect(c.fileDataUrl('s1', 'a/../../x')).rejects.toThrow(/outside/);
    expect(seen.some((s) => s.url.includes('/api/fs/'))).toBe(false);
  });

  it('refuses a folder that would open the whole host', async () => {
    for (const cwd of ['/', '~', '.', 'relative/dir', '/srv/app/../..', 'C:\\', '']) {
      expect(await client(new FakeServer(), withCwd(cwd)).chatFolder('s1')).toBeNull();
    }
    expect(await client(new FakeServer(), withCwd('/srv/app/')).chatFolder('s1')).toBe('/srv/app/');
    expect(await client(new FakeServer(), withCwd('C:\\work')).chatFolder('s1')).toBe('C:\\work');
  });

  it('falls back to the folder Hermes named only while that socket is still the open one', async () => {
    const server = new FakeServer();
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', info: { cwd: '/srv/app' } });
    server.handlers['config.set'] = () => ({ key: 'reasoning', value: 'low' });
    // The stored session names no folder, so only the resume's folder is left.
    const c = client(server, withCwd(''));
    await c.setEffort('s1', 'low');
    expect(await c.chatFolder('s1')).toBe('/srv/app');
    server.last.serverClose();
    // Closed: a restarted Hermes may be somewhere else entirely.
    expect(await c.chatFolder('s1')).toBeNull();
    await c.getEffort('s1'); // opens a fresh socket that has not named a folder for this chat
    expect(await c.chatFolder('s1')).toBeNull();
  });

  it('accepts a data URL with parameters', async () => {
    const c = client(new FakeServer(), withCwd('/srv/app', { '/api/fs/read-data-url': { dataUrl: 'data:text/plain;charset=utf-8;base64,aGk=' } }));
    expect(await c.fileDataUrl('s1', 'a.txt')).toBe('data:text/plain;charset=utf-8;base64,aGk=');
  });
});
