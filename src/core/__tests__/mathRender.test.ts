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
      { type: 'math', tex: 'x^2', raw: '$$\nx^2\n$$' },
      expect.objectContaining({ type: 'paragraph' }),
    ]);
  });
});

describe('math beyond the basic font', () => {
  it('draws common symbol ranges and accented text', () => {
    for (const tex of ['\\mathbb{R}', '\\mathcal{L}', '\\mathfrak{g}', '\\ell + \\perp', 'a \\rightsquigarrow b', '\\text{café}', '\\boldsymbol{x}', '\\mathsf{A}', '\\mathtt{x}', '\\color{red}{x}', 'x \\tag{1}']) {
      expect(mathPicture(tex), tex).not.toBeNull();
    }
  });
  it('draws a labelled equation every time', () => {
    const tex = '\\begin{equation} x \\label{q} \\end{equation}';
    expect(mathPicture(tex)).not.toBeNull();
    expect(mathPicture(tex + ' ')).not.toBeNull();
    expect(mathPicture('\\begin{equation} y \\label{q} \\end{equation}')).not.toBeNull();
  });
  it('drops the raw TeX copy and links from the picture', () => {
    const pic = mathPicture('x \\ref{q} \\text{<b>}');
    if (pic) expect(pic.svg).not.toMatch(/data-latex|<a\b/);
    expect(mathPicture('x+'.repeat(800))).toBeNull();
  });
});

describe('display math shapes', () => {
  it('finds math without blank lines around it, and with blank lines or list-like lines inside', async () => {
    const { parseMarkdown } = await import('../markdown');
    const types = (md: string) => parseMarkdown(md).map((b) => (b.type === 'math' ? `math:${b.tex}` : b.type));
    expect(types('Total:\n$$\nx\n$$')).toEqual(['paragraph', 'math:x']);
    expect(types('$$\na\n\n- b\n$$')).toEqual(['math:a\n\n- b']);
    expect(types('\\[\n# x\n\\]')).toEqual(['math:# x']);
    expect(types('So $$a^2 = b$$')).toEqual(['paragraph']);
    expect(types('$$a^2 = b$$')).toEqual(['math:a^2 = b']);
  });
  it('leaves prose between dollar signs and brackets as text', async () => {
    const { parseMarkdown } = await import('../markdown');
    expect(parseMarkdown('$$5 off today$$')[0]!.type).toBe('paragraph');
    expect(parseMarkdown('\\[not a link\\]')[0]!.type).toBe('paragraph');
    expect(parseMarkdown('$$\nstill streaming')[0]!.type).toBe('paragraph');
  });
});
