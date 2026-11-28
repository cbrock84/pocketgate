import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl } from '../url';

describe('normalizeBaseUrl', () => {
  it('adds http:// to a bare host and flags it insecure', () => {
    expect(normalizeBaseUrl(' 100.64.0.5:8642 ')).toEqual({ ok: true, baseUrl: 'http://100.64.0.5:8642', insecure: true });
  });
  it('strips trailing slashes and an OpenAI-style /v1', () => {
    expect(normalizeBaseUrl('https://box.tail1234.ts.net/v1/')).toEqual({
      ok: true,
      baseUrl: 'https://box.tail1234.ts.net',
      insecure: false,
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
