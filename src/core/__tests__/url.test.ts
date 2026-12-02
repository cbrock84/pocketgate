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
});
