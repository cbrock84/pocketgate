import { describe, expect, it } from 'vitest';

import { linkPrompt, plainText, reviewLink } from '../linkReview';
import { parseInline } from '../markdown';

describe('reviewLink', () => {
  it('names the host an ordinary link opens, with no warnings', () => {
    const r = reviewLink('https://docs.example.com/guide?x=1', 'the guide');
    expect(r).toMatchObject({ kind: 'web', target: 'docs.example.com', warnings: [] });
  });

  it('warns when the visible text names a different site than the address', () => {
    const r = reviewLink('https://evil.example/login', 'https://github.com/login');
    expect(r?.target).toBe('evil.example');
    expect(r?.warnings[0]).toBe('The text says github.com, but the link goes to evil.example.');
  });

  it('does not warn when the text names the same site, with or without www', () => {
    expect(reviewLink('https://www.github.com/a', 'github.com/a')?.warnings).toEqual([]);
    expect(reviewLink('https://github.com/a', 'See www.github.com.')?.warnings).toEqual([]);
  });

  it('reads the host after @, not the familiar name before it', () => {
    const r = reviewLink('https://github.com@evil.example/x', 'Sign in');
    expect(r?.target).toBe('evil.example');
    expect(r?.warnings.join(' ')).toContain('before @ is not the site');
  });

  it('flags lookalike alphabets, punycode and plain http', () => {
    expect(reviewLink('https://gіthub.com/', 'here')?.warnings.join(' ')).toContain('another alphabet');
    expect(reviewLink('https://xn--gthub-n4a.com/', 'here')?.warnings.join(' ')).toContain('another alphabet');
    expect(reviewLink('http://example.com/', 'here')?.warnings).toEqual(['It is not encrypted (http).']);
  });

  it('refuses schemes that can run something, empty hosts and hidden characters', () => {
    expect(reviewLink('javascript:alert(1)', 'x')).toBeNull();
    expect(reviewLink('pocketgate://connect?url=https://evil.example&k=1', 'x')).toBeNull();
    expect(reviewLink('tel:+15551234', 'x')).toBeNull();
    expect(reviewLink('https:///path', 'x')).toBeNull();
    expect(reviewLink('https://exa‮mple.com/', 'x')).toBeNull();
    expect(reviewLink('https://example.com/​path', 'x')).toBeNull();
    expect(reviewLink('https://a%2eb.com/', 'x')).toBeNull();
  });

  it('describes a mail link by its address and warns about filled-in text', () => {
    expect(reviewLink('mailto:Help@Example.com', 'email us')).toMatchObject({ kind: 'mail', target: 'help@example.com', warnings: [] });
    expect(reviewLink('mailto:a@b.co?subject=hi&body=secret', 'email')?.warnings).toHaveLength(1);
    expect(reviewLink('mailto:', 'email')).toBeNull();
  });
});

describe('linkPrompt', () => {
  it('leads with the host and shows the full address, cut when very long', () => {
    const long = `https://example.com/${'a'.repeat(400)}`;
    const p = linkPrompt(reviewLink(long, 'x')!);
    expect(p.title).toBe('Open example.com?');
    expect(p.message.length).toBeLessThan(320);
    expect(p.message.endsWith('…')).toBe(true);
  });

  it('puts each warning under the address', () => {
    const p = linkPrompt(reviewLink('http://evil.example/', 'github.com')!);
    expect(p.message.split('\n\n')).toEqual([
      'http://evil.example/',
      'The text says github.com, but the link goes to evil.example.',
      'It is not encrypted (http).',
    ]);
  });
});

describe('plainText', () => {
  it('flattens nested markup to what the person reads', () => {
    expect(plainText(parseInline('**github.com** `x` _y_'))).toBe('github.com x y');
  });
});
