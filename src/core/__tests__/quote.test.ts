import { describe, expect, it } from 'vitest';

import { clipOnWord, QUOTE_LIMIT, quoteBlock, withQuote } from '../quote';

describe('quote a message (1.2.x)', () => {
  it('prefixes every line, and marks blank lines with a bare >', () => {
    expect(quoteBlock('first line\n\nsecond line')).toBe('> first line\n>\n> second line');
  });

  it('goes before the existing draft, with a blank line between', () => {
    expect(withQuote('my reply', 'hello there')).toBe('> hello there\n\nmy reply');
  });

  it('leaves a blank line after the quote when the box was empty, ready to type', () => {
    expect(withQuote('', 'hello')).toBe('> hello\n\n');
    expect(withQuote('   ', 'hello')).toBe('> hello\n\n');
  });

  it('changes nothing when the message has no text', () => {
    expect(withQuote('kept', '  \n\n ')).toBe('kept');
  });

  it('collapses a fenced block to one [code] line, whatever its length', () => {
    const msg = 'Run this:\n```bash\nrm -rf build\nnpm ci\n```\nThen retry.';
    expect(quoteBlock(msg)).toBe('> Run this:\n> [code]\n> Then retry.');
  });

  it('keeps reading after a ~~~ fence and does not close a ``` fence on ~~~', () => {
    expect(quoteBlock('a\n~~~\nx\n~~~\nb')).toBe('> a\n> [code]\n> b');
    expect(quoteBlock('a\n```\n~~~\nstill code\n```\nb')).toBe('> a\n> [code]\n> b');
  });

  it('an unclosed fence hides the rest as code instead of quoting raw fence lines', () => {
    expect(quoteBlock('look\n```js\nconst a = 1;')).toBe('> look\n> [code]');
  });

  it('clips a long message on a word boundary with an ellipsis', () => {
    const msg = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    const quoted = quoteBlock(msg);
    const body = quoted.slice(2);
    expect(body.endsWith('…')).toBe(true);
    expect(body.length).toBeLessThanOrEqual(QUOTE_LIMIT + 1);
    // The cut lands between words: the last kept word is whole.
    const last = body.slice(0, -1).split(' ').at(-1)!;
    expect(msg.split(' ')).toContain(last);
  });

  it('cuts mid-word only when there is no space to cut at', () => {
    const long = 'x'.repeat(1000);
    expect(clipOnWord(long, 600)).toBe(`${'x'.repeat(600)}…`);
  });

  it('leaves a short message whole', () => {
    expect(clipOnWord('short', 600)).toBe('short');
  });

  it('never ends a cut on half an emoji', () => {
    const cut = clipOnWord(`${'a'.repeat(9)}\u{1F600}bbb`, 10);
    expect(cut).toBe(`${'a'.repeat(9)}…`);
    expect(/[\uD800-\uDBFF]$/.test(cut.slice(0, -1))).toBe(false);
  });

  it('keeps a fenced block open past an inner line such as "```js"; only a bare fence closes it', () => {
    expect(quoteBlock('```\ncode\n```js\nmore code\n```\nafter')).toBe('> [code]\n> after');
  });
});
