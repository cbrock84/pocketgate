import { describe, expect, it } from 'vitest';
import { applyPathItem, atToken, completionWord, insideFolder, parsePathItems } from '../atPaths';

describe('atToken', () => {
  it('finds the @ word at the end of the draft', () => {
    expect(atToken('look at @src/ap')).toEqual({ start: 8, query: 'src/ap' });
    expect(atToken('@')).toEqual({ start: 0, query: '' });
  });
  it('ignores a finished word, an email and a mid-word @', () => {
    expect(atToken('see @file:a.ts ')).toBeNull();
    expect(atToken('mail me@example.com')).toBeNull();
    expect(atToken('no at here')).toBeNull();
  });
});

describe('completionWord', () => {
  it('lists the folder itself for a bare @', () => {
    expect(completionWord('')).toBe('@./');
    expect(completionWord('file:')).toBe('@./');
  });
  it('passes a relative query through', () => {
    expect(completionWord('src/ap')).toBe('@src/ap');
    expect(completionWord('folder:src/')).toBe('@src/');
    expect(completionWord('file:src/a')).toBe('@src/a');
  });
  it('refuses anything outside the chat folder', () => {
    for (const q of ['/etc', '~/.ssh', '../secrets', 'src/../../x', 'file:/etc/passwd', 'folder:~', 'C:/Windows', '\\\\host']) {
      expect(completionWord(q)).toBeNull();
    }
  });
});

describe('insideFolder', () => {
  it('allows dotted names that are not a parent step', () => {
    expect(insideFolder('a..b/c')).toBe(true);
    expect(insideFolder('.env.example')).toBe(true);
    expect(insideFolder('a/../b')).toBe(false);
    expect(insideFolder('a\\..\\b')).toBe(false);
  });
});

describe('parsePathItems', () => {
  it('keeps files and folders inside the folder and drops the rest', () => {
    const items = parsePathItems({
      items: [
        { text: '@folder:src/', display: 'src/', meta: 'dir' },
        { text: '@file:README.md', display: 'README.md', meta: '' },
        { text: '@file:src/app/index.ts', display: 'index.ts', meta: '' },
        { text: '@file:../outside.txt', display: 'outside.txt', meta: '' },
        { text: '@file:/etc/passwd', display: 'passwd', meta: '' },
        { text: '@file:~/.ssh/id_ed25519', display: 'id', meta: '' },
        { text: '@alice', display: '@alice', meta: 'agent' },
        { text: '@diff', display: '@diff', meta: 'hint' },
        { text: '@file:README.md', display: 'dup', meta: '' },
        { text: 42 },
      ],
    });
    expect(items).toEqual([
      { insert: '@folder:src/', label: 'src/', path: 'src/', isDir: true },
      { insert: '@file:README.md', label: 'README.md', path: 'README.md', isDir: false },
      { insert: '@file:src/app/index.ts', label: 'index.ts', path: 'src/app/index.ts', isDir: false },
    ]);
  });
  it('drops a path with a space Hermes could not parse back', () => {
    expect(parsePathItems({ items: [{ text: '@file:my notes.md' }] })).toEqual([]);
  });
  it('refuses control characters in a query', () => {
    expect(completionWord('src/\u0007x')).toBeNull();
  });
  it('caps the list at 30', () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ text: `@file:f${i}.ts` }));
    expect(parsePathItems({ items })).toHaveLength(30);
  });
  it('survives junk', () => {
    expect(parsePathItems(null)).toEqual([]);
    expect(parsePathItems({ items: 'x' })).toEqual([]);
  });
});

describe('applyPathItem', () => {
  it('replaces the @ word; files close it, folders keep it open', () => {
    const draft = 'fix @sr';
    const token = atToken(draft)!;
    expect(applyPathItem(draft, token, { insert: '@folder:src/', label: 'src/', path: 'src/', isDir: true })).toBe('fix @folder:src/');
    expect(applyPathItem(draft, token, { insert: '@file:src.ts', label: 'src.ts', path: 'src.ts', isDir: false })).toBe('fix @file:src.ts ');
  });
});
