import { describe, expect, it } from 'vitest';
import { isSafeLink, parseInline, parseMarkdown } from '../markdown';

describe('parseInline', () => {
  it('reads bold, italic, strike, code and links', () => {
    expect(parseInline('a **b** *c* ~~d~~ `e` [f](https://x.y)')).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'c' }] },
      { type: 'text', text: ' ' },
      { type: 'strike', children: [{ type: 'text', text: 'd' }] },
      { type: 'text', text: ' ' },
      { type: 'code', text: 'e' },
      { type: 'text', text: ' ' },
      { type: 'link', href: 'https://x.y', children: [{ type: 'text', text: 'f' }] },
    ]);
  });

  it('keeps an unclosed marker literal while a reply is still streaming', () => {
    expect(parseInline('the **disk is')).toEqual([{ type: 'text', text: 'the **disk is' }]);
    expect(parseInline('run `df -h')).toEqual([{ type: 'text', text: 'run `df -h' }]);
  });

  it('leaves snake_case names and lone asterisks alone', () => {
    expect(parseInline('set max_tokens_per_run and 2 * 3 * 4')).toEqual([
      { type: 'text', text: 'set max_tokens_per_run and 2 * 3 * 4' },
    ]);
  });

  it('does not open emphasis on an underscore inside a word', () => {
    expect(parseInline('a_b c_ d')).toEqual([{ type: 'text', text: 'a_b c_ d' }]);
  });

  it('nests bold inside italic', () => {
    expect(parseInline('*a **b** c*')).toEqual([
      {
        type: 'em',
        children: [
          { type: 'text', text: 'a ' },
          { type: 'strong', children: [{ type: 'text', text: 'b' }] },
          { type: 'text', text: ' c' },
        ],
      },
    ]);
  });

  it('does not parse markup inside inline code', () => {
    expect(parseInline('`**not bold**`')).toEqual([{ type: 'code', text: '**not bold**' }]);
  });

  it('nests italic inside bold', () => {
    expect(parseInline('**a *b* c**')).toEqual([
      {
        type: 'strong',
        children: [
          { type: 'text', text: 'a ' },
          { type: 'em', children: [{ type: 'text', text: 'b' }] },
          { type: 'text', text: ' c' },
        ],
      },
    ]);
  });
});

describe('parseMarkdown', () => {
  it('splits headings, paragraphs, lists, quotes, rules and code', () => {
    const blocks = parseMarkdown(
      '# Disk\n\nIt is **91%** full.\n\n- pip cache\n- old logs\n\n1. one\n2. two\n\n> careful\n\n---\n\n```bash\ndf -h /\n```',
    );
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'quote', 'rule', 'code']);
    expect(blocks[2]).toMatchObject({ ordered: false, items: [[{ text: 'pip cache' }], [{ text: 'old logs' }]] });
    expect(blocks[3]).toMatchObject({ ordered: true, start: 1 });
    expect(blocks[6]).toEqual({ type: 'code', lang: 'bash', text: 'df -h /' });
  });

  it('renders an unclosed fence as code to the end', () => {
    expect(parseMarkdown('Run:\n```\nls -la\ndu -sh')).toEqual([
      { type: 'paragraph', inline: [{ type: 'text', text: 'Run:' }] },
      { type: 'code', lang: '', text: 'ls -la\ndu -sh' },
    ]);
  });

  it('keeps soft line breaks inside one paragraph', () => {
    expect(parseMarkdown('line one\nline two')).toEqual([
      { type: 'paragraph', inline: [{ type: 'text', text: 'line one\nline two' }] },
    ]);
  });
});

describe('isSafeLink', () => {
  it('allows web and mail links only', () => {
    expect(isSafeLink('https://a.b')).toBe(true);
    expect(isSafeLink('mailto:x@y.z')).toBe(true);
    expect(isSafeLink('javascript:alert(1)')).toBe(false);
    expect(isSafeLink('file:///etc/passwd')).toBe(false);
  });
});
