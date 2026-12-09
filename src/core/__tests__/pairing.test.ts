import { describe, expect, it } from 'vitest';
import type { GatewayBook } from '../gatewayBook';

import { hasPairingParams, OUTSIDE_LINK_MESSAGE, outsideLinkNotice, parsePairing, reviewPairing, type Pairing } from '../pairing';

const enc = encodeURIComponent;

describe('parsePairing', () => {
  it('reads a sign-in link, decoding a password full of symbols', () => {
    const password = 'p@ss w/rd&=+%#?!é';
    const r = parsePairing(`pocketgate://connect?v=1&url=${enc('https://dash.example.com/')}&u=admin&p=${enc(password)}&n=VPS`);
    expect(r).toEqual({ ok: true, pairing: { kind: 'signIn', baseUrl: 'https://dash.example.com', username: 'admin', password, name: 'VPS' } });
  });

  it('reads a token link, the form the server command prints', () => {
    const r = parsePairing(`pocketgate://connect?v=1&url=${enc('https://dash.example.com')}&a=AT&r=RT&pv=basic&u=admin`);
    expect(r).toEqual({
      ok: true,
      pairing: { kind: 'tokens', baseUrl: 'https://dash.example.com', accessToken: 'AT', refreshToken: 'RT', provider: 'basic', username: 'admin', name: '' },
    });
  });

  it('needs both tokens for the token form', () => {
    expect(parsePairing(`pocketgate://connect?url=${enc('https://a.example')}&a=AT`).ok).toBe(false);
  });

  it('reads a key link', () => {
    const r = parsePairing(`pocketgate://connect?url=${enc('https://gw.example.com')}&k=abc123`);
    expect(r).toEqual({ ok: true, pairing: { kind: 'key', baseUrl: 'https://gw.example.com', key: 'abc123', name: '' } });
  });

  it('prefers the sign-in when a link carries both', () => {
    const r = parsePairing(`pocketgate://connect?url=https%3A%2F%2Fa.example&u=x&p=y&k=z`);
    expect(r.ok && r.pairing.kind).toBe('signIn');
  });

  it('takes Expo Router params the same way', () => {
    const r = parsePairing({ url: 'https://a.example', k: ['key1', 'key2'] });
    expect(r).toEqual({ ok: true, pairing: { kind: 'key', baseUrl: 'https://a.example', key: 'key1', name: '' } });
  });

  it('refuses a cleartext address, as the form does (D4)', () => {
    const r = parsePairing(`pocketgate://connect?url=${enc('http://a.example')}&k=x`);
    expect(r.ok).toBe(false);
  });

  it('refuses other links, a newer version, and links with no sign-in', () => {
    expect(parsePairing('https://evil.example/connect?url=https://a&k=x').ok).toBe(false);
    expect(parsePairing('pocketgate://connect?v=2&url=https%3A%2F%2Fa.example&k=x')).toMatchObject({ ok: false, message: expect.stringContaining('newer') });
    expect(parsePairing('pocketgate://connect?url=https%3A%2F%2Fa.example&u=admin')).toMatchObject({ ok: false, message: expect.stringContaining('no sign-in') });
    expect(parsePairing('pocketgate://connect?k=x')).toMatchObject({ ok: false, message: expect.stringContaining('no gateway') });
    expect(parsePairing('pocketgate://connect?url=%E0%A4%A&k=x').ok).toBe(false);
  });

  it('caps the name at 40 characters', () => {
    const r = parsePairing(`pocketgate://connect?url=https%3A%2F%2Fa.example&k=x&n=${'n'.repeat(60)}`);
    expect(r.ok && r.pairing.name.length).toBe(40);
  });
});

describe('hasPairingParams', () => {
  it('needs a url param', () => {
    expect(hasPairingParams({ url: 'https://a' })).toBe(true);
    expect(hasPairingParams({})).toBe(false);
  });
});

describe('reviewPairing', () => {
  const book: GatewayBook = {
    gateways: [{ id: 'gw-1', name: 'Home', baseUrl: 'https://home.example', secret: 's', transport: 'api' }],
    activeId: 'gw-1',
    demo: false,
  };
  const pairing = (url: string, extra = ''): Pairing => {
    const r = parsePairing(`pocketgate://connect?v=1&url=${encodeURIComponent(url)}${extra}`);
    if (!r.ok) throw new Error(r.message);
    return r.pairing;
  };

  it('shows the host first and labels the code-supplied name as a suggestion only', () => {
    const r = reviewPairing(pairing('https://evil.example/p/x', '&k=abc&n=Home'), book);
    expect(r).toMatchObject({ host: 'evil.example', path: '/p/x', suggestedName: 'Home', replaces: null, signIn: 'Key' });
  });

  it('warns when the code would replace the sign-in saved for an address', () => {
    const r = reviewPairing(pairing('https://home.example', '&a=x&r=y&u=chris'), book);
    expect(r.replaces).toBe('Home');
    expect(r.signIn).toBe('Signed-in session for chris');
  });

  it('never exposes a secret', () => {
    const r = reviewPairing(pairing('https://h.example', '&u=me&p=hunter2'), book);
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(r.signIn).toBe('Username and password for me');
  });
});

describe('pairing codes are not links (D52)', () => {
  it('reads the code the server command prints, which no other app is handed', () => {
    const r = parsePairing(`PGATE1:scan-inside-pocketgate?v=1&url=${enc('https://dash.example.com')}&a=AT&r=RT&pv=basic&u=admin`);
    expect(r).toEqual({
      ok: true,
      pairing: { kind: 'tokens', baseUrl: 'https://dash.example.com', accessToken: 'AT', refreshToken: 'RT', provider: 'basic', username: 'admin', name: '' },
    });
    expect(parsePairing(`  PGATE1:?url=${enc('https://gw.example.com')}&k=abc\n`).ok).toBe(true);
  });

  it('does not read other text as a code', () => {
    for (const text of ['', 'PGATE2:x?url=https%3A%2F%2Fa.example&k=x', 'https://a.example/?url=https%3A%2F%2Fa.example&k=x', 'PGATE1 url=x'])
      expect(parsePairing(text).ok).toBe(false);
  });

  it('refuses a sign-in carried by a link opened from another app', () => {
    expect(outsideLinkNotice({ url: 'https://dash.example.com', a: 'AT', r: 'RT' })).toBe(OUTSIDE_LINK_MESSAGE);
    expect(outsideLinkNotice({ url: 'https://dash.example.com', k: 'key' })).toBe(OUTSIDE_LINK_MESSAGE);
  });

  it('says nothing when the connect screen was opened normally', () => {
    expect(outsideLinkNotice({})).toBeNull();
    expect(outsideLinkNotice({ edit: 'g1' })).toBeNull();
  });
});

describe('pairing error messages', () => {
  it('names a web address for what it is', () => {
    const r = parsePairing('https://example.com/menu');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/web address/);
  });

  it('says a Pocketgate code was damaged rather than foreign', () => {
    const r = parsePairing('PGATE1:scan-inside-pocketgate?v=1&url=https%3A%2F%2Fx.example&a=%E0%A4%A');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/did not read cleanly/);
  });

  it('keeps the plain message for other text', () => {
    const r = parsePairing('hello');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/not a Pocketgate sign-in code/);
  });
});
