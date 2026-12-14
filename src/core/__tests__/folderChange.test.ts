import { describe, expect, it } from 'vitest';

import {
  folderChangeNote,
  folderChangeRefusal,
  folderChangeSummary,
  folderRowLabel,
  gatewayFolders,
  parentFolder,
  planFolderChange,
  sameFolder,
} from '../folderChange';

describe('change a chat’s folder (1.3)', () => {
  it('goes up one folder, but never to the root of the gateway or a drive', () => {
    expect(parentFolder('/srv/app/web')).toBe('/srv/app');
    expect(parentFolder('/srv/app/web/')).toBe('/srv/app');
    expect(parentFolder('/srv/app')).toBe('/srv');
    expect(parentFolder('/srv')).toBeNull();
    expect(parentFolder('/')).toBeNull();
    expect(parentFolder('C:\\work\\app')).toBe('C:\\work');
    expect(parentFolder('C:\\work')).toBeNull();
    expect(parentFolder('relative/dir')).toBeNull();
    expect(parentFolder('/srv/../etc')).toBeNull();
  });

  it('lists only folders directly inside the one asked for, by their full path', () => {
    const raw = {
      entries: [
        { name: 'web', path: '/srv/app/web', isDirectory: true },
        { name: 'README.md', path: '/srv/app/README.md', isDirectory: false },
        { name: 'api', path: '/srv/app/api/', isDirectory: true },
        // Not inside the folder asked for: dropped, whatever the gateway says.
        { name: 'etc', path: '/etc', isDirectory: true },
        { name: 'deep', path: '/srv/app/web/deep', isDirectory: true },
        { name: 'bad\u0007', path: '/srv/app/bad\u0007', isDirectory: true },
        { name: '..', path: '/srv/app/..', isDirectory: true },
      ],
    };
    expect(gatewayFolders(raw, '/srv/app')).toEqual([
      { name: 'api', path: '/srv/app/api' },
      { name: 'web', path: '/srv/app/web' },
    ]);
    expect(gatewayFolders({ entries: 'nope' }, '/srv/app')).toEqual([]);
    expect(gatewayFolders(null, '/srv/app')).toEqual([]);
  });

  it('compares folders without caring about a trailing slash', () => {
    expect(sameFolder('/srv/app', '/srv/app/')).toBe(true);
    expect(sameFolder('/srv/app', '/srv/apps')).toBe(false);
  });

  it('compares Windows folders without caring about case, and every other folder with it', () => {
    expect(sameFolder('C:\\Work\\App', 'c:\\work\\app\\')).toBe(true);
    expect(sameFolder('C:/Work/App', 'c:\\work\\app')).toBe(true);
    expect(sameFolder('C:/Work/App', 'c:/work/app/')).toBe(true);
    expect(sameFolder('\\\\server\\Share\\App', '\\\\SERVER\\share\\app')).toBe(true);
    // A Linux or macOS-style path: case is part of the name.
    expect(sameFolder('/srv/App', '/srv/app')).toBe(false);
    // A POSIX name may hold a backslash; that alone does not make it a Windows path.
    expect(sameFolder('/srv/A\\pp', '/srv/a\\pp')).toBe(false);
    expect(sameFolder('/srv/a\\b', '/srv/a/b')).toBe(false);
    expect(sameFolder('\\\\Server\\Share', '\\\\server\\share')).toBe(true);
    expect(planFolderChange('C:\\Work\\App', 'c:\\work\\app')).toEqual({ ok: false, reason: 'same' });
    expect(planFolderChange('/srv/App', '/srv/app')).toEqual({ ok: true, from: '/srv/App', to: '/srv/app' });
  });

  it('names each folder row by the last part of the path it leads to, never by the name the gateway sent', () => {
    const raw = {
      entries: [
        // A name that reads as another folder than the one the row opens.
        { name: 'safe', path: '/srv/app/prod', isDirectory: true },
        { name: 'web', path: '/srv/app/w\u200Beb', isDirectory: true },
        { name: 'api', path: 'C:\\srv\\app\\Api', isDirectory: true },
      ],
    };
    const got = gatewayFolders(raw, '/srv/app');
    expect(got.map((f) => f.name)).toEqual(['prod', 'w\u200Beb']);
    expect(got.map(folderRowLabel)).toEqual(['prod', 'w⟨U+200B⟩eb']);
    expect(gatewayFolders(raw, 'C:\\srv\\app')).toEqual([{ name: 'Api', path: 'C:\\srv\\app\\Api' }]);
  });

  it('leaves out a folder whose name holds a control character, including ones the path rule lets through', () => {
    const raw = {
      entries: [
        { name: 'ok', path: '/srv/app/ok', isDirectory: true },
        // U+0085 (next line) and U+007F (delete) are control characters outside U+0000–U+001F.
        { name: 'nel', path: '/srv/app/a\u0085b', isDirectory: true },
        { name: 'del', path: '/srv/app/a\u007fb', isDirectory: true },
      ],
    };
    expect(gatewayFolders(raw, '/srv/app')).toEqual([{ name: 'ok', path: '/srv/app/ok' }]);
  });

  it('plans a change only to a different, usable folder that reads as itself', () => {
    expect(planFolderChange('/srv/app', '/srv/web')).toEqual({ ok: true, from: '/srv/app', to: '/srv/web' });
    expect(planFolderChange(null, '/srv/web')).toEqual({ ok: true, from: null, to: '/srv/web' });
    expect(planFolderChange('/srv/app', '/srv/app/')).toEqual({ ok: false, reason: 'same' });
    for (const bad of ['/', 'C:\\', 'relative', '~', '/srv/../etc', '']) {
      expect(planFolderChange('/srv/app', bad)).toEqual({ ok: false, reason: 'unusable' });
    }
    // A right-to-left mark could make one folder read as another on the confirm sheet.
    expect(planFolderChange('/srv/app', '/srv/\u202Eppa')).toEqual({ ok: false, reason: 'hidden' });
  });

  it('says on the confirm sheet where the chat is now, where it goes, and that the next messages run there', () => {
    const s = folderChangeSummary('/home/me/app', '/home/me/web', '/home/me');
    expect(s.from).toBe('~/app');
    expect(s.to).toBe('~/web');
    expect(s.body).toMatch(/next messages/i);
    expect(s.body).toMatch(/nothing.*moved/i);
    expect(s.accessibility).toContain('/home/me/app');
    expect(s.accessibility).toContain('/home/me/web');
    // Unknown current folder: said in words, never guessed.
    expect(folderChangeSummary(null, '/srv/web', null).from).toBe('Not reported');
  });

  it('turns the gateway’s refusals into what to do next', () => {
    expect(folderChangeRefusal(4009)).toMatch(/working/i);
    expect(folderChangeRefusal(4017)).toMatch(/no longer there|doesn’t exist/i);
    expect(folderChangeRefusal(-32601)).toMatch(/can’t change/i);
    expect(folderChangeRefusal(undefined)).toMatch(/try again/i);
  });

  it('leaves a note in the chat naming the new folder', () => {
    expect(folderChangeNote('/home/me/web', '/home/me')).toBe('Working folder changed to ~/web. Messages from now on run there.');
  });
});
