import { describe, expect, it } from 'vitest';

import { characters, cutText, firstCharacters } from '../textCut';

describe('cutting text by the characters a person sees', () => {
  const smile = '\u{1F600}';
  const flag = '\u{1F1EF}\u{1F1F5}';

  it('counts an emoji as one character, not two UTF-16 units', () => {
    expect(characters(`a${smile}b`)).toEqual(['a', smile, 'b']);
    expect(firstCharacters(`${smile}${smile}${smile}`, 2)).toBe(`${smile}${smile}`);
  });

  it('keeps a flag (two code points) whole where the runtime can segment graphemes', () => {
    expect(characters(`a${flag}`)).toEqual(['a', flag]);
    expect(cutText(`ab${flag}${flag}${flag}`, 4)).toBe(`ab${flag}…`);
  });

  it('without a grapheme segmenter, falls back to code points and never splits a surrogate pair', () => {
    expect(characters(`a${smile}`, null)).toEqual(['a', smile]);
    expect(firstCharacters(`${'x'.repeat(3)}${smile}`, 4, null)).toBe(`xxx${smile}`);
    expect(cutText(`${smile.repeat(5)}`, 3, null)).toBe(`${smile}${smile}…`);
  });

  it('leaves text that fits alone, and counts the mark in the limit', () => {
    expect(cutText('Home', 4)).toBe('Home');
    expect(cutText('Homes', 4)).toBe('Hom…');
    expect(firstCharacters('Home', 40)).toBe('Home');
  });
});
