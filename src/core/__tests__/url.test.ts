import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl } from '../url';

describe('normalizeBaseUrl', () => {
  it('adds https:// to a bare host', () => {
    expect(normalizeBaseUrl(' box.tail1234.ts.net ')).toEqual({ ok: true, baseUrl: 'https://box.tail1234.ts.net' });
  });
  it('refuses plain http and says how to get HTTPS', () => {
    const r = normalizeBaseUrl('http://100.64.0.5:8642');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/tailscale serve/);
    expect(normalizeBaseUrl('HTTP://box').ok).toBe(false);
  });
  it('strips trailing slashes and an OpenAI-style /v1', () => {
    expect(normalizeBaseUrl('https://box.tail1234.ts.net/v1/')).toEqual({
      ok: true,
      baseUrl: 'https://box.tail1234.ts.net',
    });
  });
  it('keeps a /p/<profile> prefix', () => {
    expect(normalizeBaseUrl('https://h.example/p/work')).toMatchObject({ ok: true, baseUrl: 'https://h.example/p/work' });
  });
  it('rejects other schemes, empty input, and credentials in the URL', () => {
    expect(normalizeBaseUrl('ftp://x').ok).toBe(false);
    expect(normalizeBaseUrl('   ').ok).toBe(false);
    expect(normalizeBaseUrl('https://user:key@host').ok).toBe(false);
  });
  it('rejects hosts a URL parser could read differently from what the person sees', () => {
    for (const bad of [
      'https://good.example\\.evil.example',
      'https://good.example?.evil.example',
      'https://good.example#.evil.example',
      'https://good.example%2f.evil.example',
      'https://good.example:abc',
      'https://exa mple.com',
      'https://good.example/path?x=1',
      'https://good.example/path#frag',
      'https://good.example/pa\\th',
    ]) {
      expect(normalizeBaseUrl(bad).ok, bad).toBe(false);
    }
  });
  it('accepts ports, IPv6 literals and internationalized names already in punycode', () => {
    expect(normalizeBaseUrl('https://box.example:8443')).toMatchObject({ ok: true, baseUrl: 'https://box.example:8443' });
    expect(normalizeBaseUrl('https://[fd7a:115c::1]:8642')).toMatchObject({ ok: true });
    expect(normalizeBaseUrl('https://xn--bcher-kva.example')).toMatchObject({ ok: true });
  });
  it('lowercases the host so a saved gateway compares equal', () => {
    expect(normalizeBaseUrl('https://Box.Example/p/Work')).toEqual({ ok: true, baseUrl: 'https://box.example/p/Work' });
  });
});
