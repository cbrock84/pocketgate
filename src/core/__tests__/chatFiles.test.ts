import { describe, expect, it } from 'vitest';

import { fileKind, formatSize, joinFolder, parseFileText, parseDataUrl, parseListing, pathInReply, relativeTo, splitRel } from '../chatFiles';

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
