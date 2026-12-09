import { describe, expect, it } from 'vitest';

import { displayMath, isMathLang, mathPicture } from '../mathRender';

describe('math', () => {
  it('draws a formula as a sized SVG in the text color', () => {
    const pic = mathPicture('\\int_0^1 x^2\\,dx = \\frac{1}{3}');
    expect(pic).not.toBeNull();
    expect(pic!.svg).toMatch(/^<svg[\s\S]*viewBox=/);
    expect(pic!.svg).toContain('currentColor');
    expect(pic!.widthEx).toBeGreaterThan(5);
    expect(pic!.heightEx).toBeGreaterThan(1);
    expect(pic!.svg).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org)/);
  });

  it('leaves a broken formula as code', () => {
    expect(mathPicture('\\frac{1}{')).toBeNull();
    expect(mathPicture('\\undefinedmacro{x}')).toBeNull();
    expect(mathPicture('')).toBeNull();
  });

  it('finds display math paragraphs and math fences', () => {
    expect(displayMath('$$ e^{i\\pi} + 1 = 0 $$')).toBe('e^{i\\pi} + 1 = 0');
    expect(displayMath('\\[ a^2 + b^2 = c^2 \\]')).toBe('a^2 + b^2 = c^2');
    expect(displayMath('It costs $5 and $$ more')).toBeNull();
    expect(displayMath('$$a$$ and $$b$$')).toBeNull();
    expect(isMathLang('math')).toBe(true);
    expect(isMathLang('latex')).toBe(false);
  });
});

describe('display math in Markdown', () => {
  it('turns a $$ paragraph into a math block and leaves prices alone', async () => {
    const { parseMarkdown } = await import('../markdown');
    expect(parseMarkdown('Total:\n\n$$\nx^2\n$$\n\nIt costs $5.')).toEqual([
      expect.objectContaining({ type: 'paragraph' }),
      { type: 'math', tex: 'x^2' },
      expect.objectContaining({ type: 'paragraph' }),
    ]);
  });
});
