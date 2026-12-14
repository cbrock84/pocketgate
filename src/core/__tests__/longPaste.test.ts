import { describe, expect, it } from 'vitest';

import { admit, base64Bytes } from '../attachmentRules';
import {
  detectLongPaste,
  insertedSpan,
  LONG_PASTE_CHARS,
  pastedFile,
  pastedFileName,
  putBack,
  removePasted,
  utf8Base64,
} from '../longPaste';

const big = (n = LONG_PASTE_CHARS) => 'p'.repeat(n);

describe('a long paste (1.2.x)', () => {
  it('finds the text one change put in, wherever the cursor was', () => {
    expect(insertedSpan('hello world', 'hello big world')).toEqual({ start: 6, text: 'big ' });
    expect(insertedSpan('', 'abc')).toEqual({ start: 0, text: 'abc' });
    expect(insertedSpan('abc', 'abc')).toBeNull();
    expect(insertedSpan('abc', 'ab')).toBeNull();
  });

  it('counts 4,000 characters added at once, and not 3,999', () => {
    expect(detectLongPaste('note: ', `note: ${big()}`)).toEqual({ start: 6, text: big() });
    expect(detectLongPaste('note: ', `note: ${big(LONG_PASTE_CHARS - 1)}`)).toBeNull();
  });

  it('never fires on typing: one character at a time, even in a very long draft', () => {
    const long = big(LONG_PASTE_CHARS + 50);
    expect(detectLongPaste(long, `${long}x`)).toBeNull();
  });

  it('counts a paste over a selection by what went in, not by how much the box grew', () => {
    const before = `a ${'s'.repeat(3000)} b`;
    const after = `a ${big()} b`;
    expect(detectLongPaste(before, after)?.text).toBe(big());
  });

  it('takes the paste out of the draft, and finds it again after the person typed before it', () => {
    const span = { start: 3, text: 'PASTE' };
    expect(removePasted('hi PASTE bye', span)).toEqual({ draft: 'hi  bye', at: 3 });
    expect(removePasted('oh hi PASTE bye', span)).toEqual({ draft: 'oh hi  bye', at: 6 });
    expect(removePasted('hi PAST bye', span)).toBeNull();
  });

  it('puts it back where it was taken out, or at the end if the draft got shorter', () => {
    const out = removePasted('hi PASTE bye', { start: 3, text: 'PASTE' })!;
    expect(putBack(out.draft, 'PASTE', out.at)).toBe('hi PASTE bye');
    expect(putBack('hi  bye', 'PASTE', 3)).toBe('hi PASTE bye');
    expect(putBack('hi', 'PASTE', 10)).toBe('hiPASTE');
  });

  it('names the file Pasted text.txt, then Pasted text 2.txt beside it', () => {
    expect(pastedFileName([])).toBe('Pasted text.txt');
    expect(pastedFileName(['photo.jpg', 'Pasted text.txt'])).toBe('Pasted text 2.txt');
    expect(pastedFileName(['Pasted text.txt', 'pasted text 2.txt'])).toBe('Pasted text 3.txt');
  });

  it('encodes the text as UTF-8 base64, accents and emoji included', () => {
    expect(utf8Base64('')).toBe('');
    expect(utf8Base64('Man')).toBe('TWFu');
    expect(utf8Base64('Ma')).toBe('TWE=');
    expect(utf8Base64('M')).toBe('TQ==');
    expect(utf8Base64('café ✓ 🙂')).toBe('Y2Fmw6kg4pyTIPCfmYI=');
  });

  it('becomes a plain-text attachment through the same checks as a picked file', () => {
    const text = `${big()} é`;
    const admitted = admit(pastedFile(text, []), 0);
    expect(admitted.ok).toBe(true);
    if (!admitted.ok) return;
    expect(admitted.file).toMatchObject({ name: 'Pasted text.txt', mime: 'text/plain', kind: 'file' });
    expect(admitted.file.bytes).toBe(LONG_PASTE_CHARS + 3);
    expect(base64Bytes(admitted.file.base64)).toBe(LONG_PASTE_CHARS + 3);
  });
});
