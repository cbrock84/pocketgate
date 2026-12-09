import { describe, expect, it } from 'vitest';

import { allowedPageUrl, MAX_PAGE_BYTES, pageFromCode, pageName, SEALED_CSP, sealedDocument, stripEscapes } from '../sealedPage';

const colors = { bg: '#101010', text: '#f0f0f0' };

describe('pageFromCode', () => {
  it('turns html and svg blocks into pages, and leaves other code alone', () => {
    expect(pageFromCode('html', '<h1>Hi</h1>')?.kind).toBe('html');
    expect(pageFromCode('HTML', '<p>x</p>')?.title).toBe('Page');
    expect(pageFromCode('svg', '<svg viewBox="0 0 10 10"></svg>')?.title).toBe('Drawing');
    expect(pageFromCode('js', '<h1>Hi</h1>')).toBeNull();
    expect(pageFromCode('svg', 'not a drawing')).toBeNull();
    expect(pageFromCode('html', 'just words')).toBeNull();
    expect(pageFromCode('html', '   ')).toBeNull();
  });
  it('keeps very large pages as code', () => {
    expect(pageFromCode('html', '<p>' + 'x'.repeat(MAX_PAGE_BYTES) + '</p>')).toBeNull();
  });
});

describe('pageName', () => {
  it('reads the page comment first, then the title', () => {
    expect(pageName('<!-- page: Sales Q4 --><title>Other</title>')).toBe('Sales Q4');
    expect(pageName('<head><title>Weekly &amp; daily</title></head>')).toBe('Weekly & daily');
    expect(pageFromCode('html', '<title>Burn-down</title><p>x</p>')).toMatchObject({ title: 'Burn-down', named: true });
  });
  it('strips markup, control and direction characters, and caps the length', () => {
    expect(pageName('<title><b>Bold</b>‮evil</title>')).toBe('Boldevil');
    expect(pageName(`<title>${'a'.repeat(200)}</title>`)).toHaveLength(80);
    expect(pageName('<title>   </title>')).toBeNull();
    expect(pageName('<p>none</p>')).toBeNull();
  });
});

describe('sealedDocument', () => {
  const page = pageFromCode('html', '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><meta http-equiv="refresh" content="0;url=https://evil.example"></head><body><p>x</p></body></html>')!;
  const doc = sealedDocument(page, colors);
  it('puts the no-network policy first, before any of the page', () => {
    expect(doc.indexOf(SEALED_CSP)).toBeGreaterThan(0);
    expect(doc.indexOf(SEALED_CSP)).toBeLessThan(doc.indexOf('<p>x</p>'));
    expect(doc).not.toContain('default-src *'); // the page's own meta tags are taken out
    expect(SEALED_CSP).toContain("default-src 'none'");
    expect(SEALED_CSP).toContain("connect-src 'none'");
    expect(SEALED_CSP).not.toMatch(/https?:|\*/);
  });
  it('removes a meta refresh, which the policy does not stop', () => {
    expect(doc).not.toMatch(/refresh/i);
    expect(sealedDocument(pageFromCode('html', '<meta http-equiv="&#114;efresh" content="0;url=https://x"><p>y</p>')!, colors)).not.toContain('url=https');
  });
  it('keeps scripts off', () => {
    expect(SEALED_CSP).toContain("script-src 'none'");
    expect(SEALED_CSP).not.toContain('unsafe-inline\'; script');
  });
  it('takes out every way to leave without a script: links, link tags, base, form targets', () => {
    const out = stripEscapes(
      '<a href="https://evil.example/?d=1">go</a><a href=#top>top</a><a HREF = \'//x\'>x</a><link rel="dns-prefetch" href="//evil.example"><base href="https://x/"><form action="https://x"><button formaction="https://y">b</button></form><svg><use xlink:href="#dot"/><a xlink:href="https://z">z</a></svg><a ping="https://p" href="#a">p</a>',
    );
    expect(out).not.toMatch(/\s(href|action|formaction|ping)\s*=\s*["']?[^#"'\s]/i);
    expect(out).not.toMatch(/<(link|base|meta)\b/i);
    expect(out).toContain('href=#top');
    expect(out).toContain('xlink:href="#dot"');
  });
  it('accepts only plain hex colors from the theme', () => {
    expect(sealedDocument(page, { bg: 'red;}</style><script>', text: '#fff' })).toContain('background:#ffffff');
  });
});

describe('allowedPageUrl', () => {
  it('lets only the page itself load', () => {
    expect(allowedPageUrl('about:blank')).toBe(true);
    expect(allowedPageUrl('about:blank#chart')).toBe(true);
    expect(allowedPageUrl('about:srcdoc')).toBe(true);
    expect(allowedPageUrl('https://example.com')).toBe(false);
    expect(allowedPageUrl('data:text/html,<script>fetch("https://x")</script>')).toBe(false);
    expect(allowedPageUrl('about:blankx')).toBe(false);
    expect(allowedPageUrl('javascript:alert(1)')).toBe(false);
  });
});
