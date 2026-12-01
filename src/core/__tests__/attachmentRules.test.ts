import { describe, expect, it } from 'vitest';

import { admit, attachmentKind, base64Bytes, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, sizeLabel } from '../attachmentRules';

describe('attachment rules', () => {
  it('counts the bytes a base64 string decodes to', () => {
    expect(base64Bytes('')).toBe(0);
    expect(base64Bytes('YQ==')).toBe(1);
    expect(base64Bytes('YWI=')).toBe(2);
    expect(base64Bytes('YWJj')).toBe(3);
  });

  it('picks the upload route from the type, falling back to the name', () => {
    expect(attachmentKind('image/png', 'a')).toBe('image');
    expect(attachmentKind('', 'Photo.HEIC')).toBe('image');
    expect(attachmentKind('application/pdf', 'a')).toBe('pdf');
    expect(attachmentKind('application/octet-stream', 'report.pdf')).toBe('pdf');
    expect(attachmentKind('text/plain', 'notes.txt')).toBe('file');
  });

  it('labels sizes the way a person reads them', () => {
    expect(sizeLabel(900)).toBe('900 B');
    expect(sizeLabel(860 * 1024)).toBe('860 KB');
    expect(sizeLabel(2.44 * 1024 * 1024)).toBe('2.4 MB');
    expect(sizeLabel(MAX_ATTACHMENT_BYTES)).toBe('10 MB');
  });

  it('admits a small file with its real size', () => {
    const got = admit({ name: 'a.txt', mime: 'text/plain', base64: 'YWJj' }, 0);
    expect(got).toEqual({ ok: true, file: { kind: 'file', name: 'a.txt', mime: 'text/plain', base64: 'YWJj', bytes: 3 } });
  });

  it('refuses a file over the limit and says both sizes', () => {
    const big = 'A'.repeat(Math.ceil(((MAX_ATTACHMENT_BYTES + 3) * 4) / 3));
    const got = admit({ name: 'big.bin', mime: '', base64: big }, 0);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.reason).toMatch(/big\.bin is 10 MB\. The limit is 10 MB per file\./);
  });

  it('admits a file exactly at the limit and refuses one byte more', () => {
    const len = 4 * Math.ceil(MAX_ATTACHMENT_BYTES / 3);
    const exact = 'A'.repeat(len - 2) + '==';
    const over = 'A'.repeat(len - 1) + '=';
    expect(base64Bytes(exact)).toBe(MAX_ATTACHMENT_BYTES);
    expect(admit({ name: 'x', mime: '', base64: exact }, 0).ok).toBe(true);
    expect(admit({ name: 'x', mime: '', base64: over }, 0).ok).toBe(false);
  });

  it('refuses an empty file and a fifth file', () => {
    expect(admit({ name: 'e', mime: '', base64: '' }, 0)).toEqual({ ok: false, reason: 'e is empty.' });
    expect(admit({ name: 'a', mime: '', base64: 'YQ==' }, MAX_ATTACHMENTS).ok).toBe(false);
    expect(admit({ name: 'a', mime: '', base64: 'YQ==' }, MAX_ATTACHMENTS - 1).ok).toBe(true);
  });

  it('sends a plain file name: no folders, control characters or overlong names', () => {
    const b64 = 'YWJj';
    const name = (n: string) => {
      const r = admit({ name: n, mime: 'text/plain', base64: b64 }, 0);
      return r.ok ? r.file.name : '';
    };
    expect(name('../../etc/passwd')).toBe('passwd');
    expect(name('C:\\Users\\me\\notes.txt')).toBe('notes.txt');
    expect(name('a\u0000b\u202Ec.txt')).toBe('abc.txt');
    expect(name('..')).toBe('file');
    expect(name('x'.repeat(300) + '.txt').length).toBeLessThanOrEqual(120);
    expect(name('x'.repeat(300) + '.txt').endsWith('.txt')).toBe(true);
  });
});
