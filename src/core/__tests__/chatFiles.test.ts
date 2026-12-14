import { describe, expect, it } from 'vitest';

import { FOLDER_LABEL_MAX, FOLDER_READ_TIMEOUT_MS, fileKind, folderForApproval, folderLabel, folderRow, formatSize, joinFolder, parseFileText, parseDataUrl, parseListing, pathInReply, readApprovalFolder, relativeTo, splitRel, type FolderReading } from '../chatFiles';

describe('joinFolder and relativeTo', () => {
  it('keeps every path inside the chat folder', () => {
    expect(joinFolder('/srv/app', 'src/a.ts')).toBe('/srv/app/src/a.ts');
    expect(joinFolder('/srv/app/', '')).toBe('/srv/app/');
    expect(joinFolder('/srv/app', '../etc/passwd')).toBeNull();
    expect(joinFolder('/srv/app', '/etc/passwd')).toBeNull();
    expect(joinFolder('/srv/app', '~/x')).toBeNull();
    expect(joinFolder('C:\\work', 'src/a.ts')).toBe('C:\\work\\src\\a.ts');
  });
  it('turns an absolute path inside the folder into a relative one', () => {
    expect(relativeTo('/srv/app', '/srv/app/src/a.ts')).toBe('src/a.ts');
    expect(relativeTo('/srv/app', '/srv/apple/x')).toBeNull();
    expect(relativeTo('/srv/app', '/srv/app/../x')).toBeNull();
    expect(relativeTo('/srv/app', '/srv/app')).toBe('');
  });
});

describe('parseListing', () => {
  it('keeps entries inside the folder, folders first', () => {
    const raw = {
      entries: [
        { name: 'b.ts', path: '/srv/app/b.ts', isDirectory: false },
        { name: 'src', path: '/srv/app/src', isDirectory: true },
        { name: 'evil', path: '/etc/evil', isDirectory: false },
        { name: 'bad\u0007', path: '/srv/app/bad', isDirectory: false },
        { name: 7, path: '/srv/app/x' },
      ],
    };
    expect(parseListing(raw, '/srv/app')).toEqual([
      { name: 'src', rel: 'src', isDir: true },
      { name: 'b.ts', rel: 'b.ts', isDir: false },
    ]);
    expect(parseListing({ entries: [], error: 'ENOENT' }, '/srv/app')).toEqual([]);
    expect(parseListing(null, '/srv/app')).toEqual([]);
  });
});

describe('parseFileText', () => {
  it('reads text, binary and nonsense', () => {
    expect(parseFileText({ text: 'hi', byteSize: 2, language: 'markdown', truncated: false })).toEqual({ kind: 'text', text: 'hi', truncated: false, size: 2, language: 'markdown' });
    expect(parseFileText({ binary: true, byteSize: 9, mimeType: 'image/png', text: '\u0000' })).toEqual({ kind: 'binary', size: 9, mime: 'image/png' });
    expect(parseFileText({})).toBeNull();
  });
});

describe('pathInReply', () => {
  it('finds file paths in inline code, inside the folder only', () => {
    expect(pathInReply('src/app.ts', '/srv/app')).toBe('src/app.ts');
    expect(pathInReply('README.md', null)).toBe('README.md');
    expect(pathInReply('src/app.ts:12', '/srv/app')).toBe('src/app.ts');
    expect(pathInReply('./docs/', '/srv/app')).toBeNull();
    expect(pathInReply('docs/setup.md', '/srv/app')).toBe('docs/setup.md');
    expect(pathInReply('Dockerfile', '/srv/app')).toBe('Dockerfile');
    expect(pathInReply('deploy/compose.yml', '/srv/app')).toBe('deploy/compose.yml');
    expect(pathInReply('/srv/app/src/a.ts', '/srv/app')).toBe('src/a.ts');
    expect(pathInReply('/etc/passwd', '/srv/app')).toBeNull();
    expect(pathInReply('../secret.txt', '/srv/app')).toBeNull();
    expect(pathInReply('npm install', '/srv/app')).toBeNull();
    expect(pathInReply('useState', '/srv/app')).toBeNull();
    expect(pathInReply('https://example.com/a.js', '/srv/app')).toBeNull();
    expect(pathInReply('--force', '/srv/app')).toBeNull();
    expect(pathInReply('$HOME/x.txt', '/srv/app')).toBeNull();
    for (const notPath of ['console.log', '1.2.0', '0.5', 'and/or', 'true/false', 'application/json', 'example.com', 'Math.max', '@scope/pkg', 'docs/', './', 'src/routes']) {
      expect(pathInReply(notPath, '/srv/app')).toBeNull();
    }
  });
});

describe('helpers', () => {
  it('names kinds, sizes and parents', () => {
    expect(fileKind('notes.MD')).toBe('markdown');
    expect(fileKind('a.png')).toBe('image');
    expect(fileKind('Makefile')).toBe('text');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(2048)).toBe('2.0 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(splitRel('src/routes/home.ts')).toEqual({ name: 'home.ts', parent: 'src/routes' });
  });
});

describe('parseDataUrl', () => {
  it('reads plain and base64 data URLs', () => {
    expect(parseDataUrl('data:image/png;base64,AAA=')).toEqual({ mime: 'image/png', base64: true, body: 'AAA=' });
    expect(parseDataUrl('data:,hi%20there')).toEqual({ mime: 'application/octet-stream', base64: false, body: 'hi%20there' });
  });
  it('accepts MIME parameters before ;base64', () => {
    expect(parseDataUrl('data:text/plain;charset=utf-8;base64,aGk=')).toEqual({ mime: 'text/plain', base64: true, body: 'aGk=' });
    expect(parseDataUrl('data:text/plain;charset=utf-8,hi')).toEqual({ mime: 'text/plain', base64: false, body: 'hi' });
  });
  it('refuses anything else', () => {
    expect(parseDataUrl('https://example.com/a.png')).toBeNull();
  });
});

describe('folderLabel (every approval shows the folder, 1.3)', () => {
  it('shows nothing when the folder is unknown or not a real folder, never a guess', () => {
    expect(folderLabel(null)).toBeNull();
    expect(folderLabel(undefined)).toBeNull();
    expect(folderLabel('')).toBeNull();
    expect(folderLabel('project')).toBeNull();
    expect(folderLabel('~/project')).toBeNull();
    expect(folderLabel('/srv/../etc')).toBeNull();
  });

  it('shows a short folder as it is, with the full path for VoiceOver', () => {
    expect(folderLabel('/srv/app')).toEqual({ text: '/srv/app', full: '/srv/app' });
  });

  it('shortens home to ~ only when the gateway reported its home', () => {
    expect(folderLabel('/home/demo/project')?.text).toBe('/home/demo/project');
    expect(folderLabel('/home/demo/project', { home: '/home/demo' })).toEqual({ text: '~/project', full: '/home/demo/project' });
    expect(folderLabel('/home/demo/project', { home: '/home/demo/' })?.text).toBe('~/project');
    expect(folderLabel('/home/demo', { home: '/home/demo' })?.text).toBe('~');
    // A sibling that only starts with the same letters is not inside home.
    expect(folderLabel('/home/demo2/project', { home: '/home/demo' })?.text).toBe('/home/demo2/project');
    // A home that is not a usable folder is ignored rather than trusted.
    expect(folderLabel('/home/demo/project', { home: 'demo' })?.text).toBe('/home/demo/project');
    expect(folderLabel('/srv/app', { home: '/' })?.text).toBe('/srv/app');
    expect(folderLabel('C:\\work', { home: 'C:' })?.text).toBe('C:\\work');
  });

  it('shortens Windows homes the same way', () => {
    expect(folderLabel('C:\\Users\\me\\work', { home: 'C:\\Users\\me' })?.text).toBe('~\\work');
  });

  it('keeps the start and the end of a long path, cutting the middle', () => {
    const path = '/home/someone/projects/client-work/backend-services/payments/src';
    const got = folderLabel(path, { max: 32 })!;
    expect(got.full).toBe(path);
    expect(got.text.length).toBeLessThanOrEqual(32);
    expect(got.text.startsWith('/home/')).toBe(true);
    expect(got.text.endsWith('/payments/src')).toBe(true);
    expect(got.text).toContain('…');
  });

  it('keeps the folder’s own name even when one segment is longer than the space', () => {
    const path = '/srv/' + 'a'.repeat(30) + '/' + 'b'.repeat(60);
    const got = folderLabel(path, { max: 32 })!;
    expect(got.text.length).toBeLessThanOrEqual(32);
    // The parent is cut, not the name: "/srv/…bbbb…" rather than half of each.
    expect(got.text).toBe('/srv/…' + 'b'.repeat(26));
  });

  it('cuts the middle after home is shortened, and still speaks the full path', () => {
    const path = '/home/demo/one/two/three/four/five/six/seven';
    const got = folderLabel(path, { home: '/home/demo', max: 24 })!;
    expect(got.text.startsWith('~/')).toBe(true);
    expect(got.text.endsWith('/seven')).toBe(true);
    expect(got.text.length).toBeLessThanOrEqual(24);
    expect(got.full).toBe(path);
  });
});

describe('folderLabel refuses hidden characters (1.3)', () => {
  it('leaves the line out when the folder holds a bidi override or a zero-width character', () => {
    // U+202E can make "/srv/evil/ppa" read as "/srv/app/live"; U+200B makes two folders look the same.
    expect(folderLabel('/srv/\u202Eppa/live')).toBeNull();
    expect(folderLabel('/srv/ap\u200Bp')).toBeNull();
    expect(folderLabel('/home/demo/\u202Eproject', { home: '/home/demo' })).toBeNull();
    expect(folderLabel('/srv/app')).not.toBeNull();
  });

  it('cuts at an estimated 32 characters by default', () => {
    expect(FOLDER_LABEL_MAX).toBe(32);
    const got = folderLabel('/home/someone/projects/client-work/backend-services/payments/src')!;
    expect(got.text.length).toBeLessThanOrEqual(32);
  });
});

describe('folderForApproval (a folder only for the approval it was read for)', () => {
  const gw = {};
  const on = { gatewayKey: gw, sessionId: 's1', approvalId: 'a2' };

  it('shows no folder for a new approval before its own reading lands', () => {
    const earlier = { gatewayKey: gw, sessionId: 's1', approvalId: 'a1', path: '/srv/old' };
    expect(folderForApproval(earlier, on)).toEqual({ state: 'loading' });
    const beforeAny = { gatewayKey: gw, sessionId: 's1', approvalId: null, path: '/srv/old' };
    expect(folderForApproval(beforeAny, on)).toEqual({ state: 'loading' });
    expect(folderForApproval(null, on)).toEqual({ state: 'loading' });
  });

  it('shows no folder when the reading for this approval failed', () => {
    expect(folderForApproval({ gatewayKey: gw, sessionId: 's1', approvalId: 'a2', path: null }, on)).toEqual({ state: 'unknown' });
  });

  it('never shows another chat’s or another gateway’s folder', () => {
    expect(folderForApproval({ gatewayKey: gw, sessionId: 's0', approvalId: 'a2', path: '/srv/other' }, on)).toEqual({ state: 'loading' });
    expect(folderForApproval({ gatewayKey: {}, sessionId: 's1', approvalId: 'a2', path: '/srv/other' }, on)).toEqual({ state: 'loading' });
  });

  it('says the reading failed, apart from a folder that was not reported', () => {
    expect(folderForApproval({ gatewayKey: gw, sessionId: 's1', approvalId: 'a2', path: null, failed: true }, on)).toEqual({ state: 'error' });
    expect(folderForApproval({ gatewayKey: gw, sessionId: 's1', approvalId: 'a1', path: null, failed: true }, on)).toEqual({ state: 'loading' });
  });

  it('shows the folder when the reading matches gateway, chat and approval', () => {
    expect(folderForApproval({ gatewayKey: gw, sessionId: 's1', approvalId: 'a2', path: '/srv/app' }, on)).toEqual({ state: 'known', path: '/srv/app' });
  });
});

describe('folderRow (the Allow hold never moves)', () => {
  it('reserves the row while the folder is read', () => {
    expect(folderRow({ state: 'loading' }, false)).toEqual({ kind: 'loading' });
  });
  it('fills the row when the folder is known', () => {
    expect(folderRow({ state: 'known', path: '/srv/app' }, true)).toEqual({ kind: 'known', text: '/srv/app', full: '/srv/app' });
  });
  it('keeps a reserved row as "Not reported" rather than collapsing it', () => {
    expect(folderRow({ state: 'unknown' }, true)).toEqual({ kind: 'not-reported' });
    expect(folderRow({ state: 'known', path: '/srv/\u202Eppa' }, true)).toEqual({ kind: 'not-reported' });
  });
  it('keeps a reserved row as "Couldn’t read" when the read failed', () => {
    expect(folderRow({ state: 'error' }, true)).toEqual({ kind: 'error' });
    expect(folderRow({ state: 'error' }, false)).toBeNull();
  });
  it('leaves the row out when it never took space', () => {
    expect(folderRow({ state: 'unknown' }, false)).toBeNull();
    expect(folderRow({ state: 'known', path: 'relative' }, false)).toBeNull();
  });
});

describe('readApprovalFolder (the Folder row never waits forever)', () => {
  const key = { gatewayKey: {}, sessionId: 's1', approvalId: 'i3' };
  function fakeTimers() {
    let pending: { fn: () => void; ms: number } | null = null;
    return {
      timers: {
        setTimeout: (fn: () => void, ms: number) => {
          pending = { fn, ms };
          return 1;
        },
        clearTimeout: () => {
          pending = null;
        },
      },
      fire: () => pending?.fn(),
      get ms() {
        return pending?.ms;
      },
    };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('says "not reported" once the read takes longer than 4 s, and still takes a late answer', async () => {
    const t = fakeTimers();
    const seen: FolderReading[] = [];
    let answer!: (p: string | null) => void;
    readApprovalFolder(key, () => new Promise((r) => (answer = r)), (r) => seen.push(r), t.timers);
    expect(FOLDER_READ_TIMEOUT_MS).toBe(4000);
    expect(t.ms).toBe(4000);
    expect(seen).toEqual([]);
    t.fire();
    expect(seen).toEqual([{ ...key, path: null }]);
    answer('/srv/app');
    await settle();
    expect(seen.at(-1)).toEqual({ ...key, path: '/srv/app' });
  });

  it('marks a failed read as failed, not as a folder Hermes did not report', async () => {
    const t = fakeTimers();
    const seen: FolderReading[] = [];
    readApprovalFolder(key, () => Promise.reject(new Error('offline')), (r) => seen.push(r), t.timers);
    await settle();
    expect(seen).toEqual([{ ...key, path: null, failed: true }]);
    expect(t.ms).toBeUndefined(); // the deadline is cleared once the read settles
  });

  it('reports nothing after it is cancelled', async () => {
    const t = fakeTimers();
    const seen: FolderReading[] = [];
    let answer!: (p: string | null) => void;
    const cancel = readApprovalFolder(key, () => new Promise((r) => (answer = r)), (r) => seen.push(r), t.timers);
    cancel();
    t.fire();
    answer('/srv/app');
    await settle();
    expect(seen).toEqual([]);
  });
});
