import { describe, expect, it } from 'vitest';

import { isConnectLink, LINK_FILLED_MESSAGE, LINK_SECRET_MESSAGE, parseConnectLink, prefillFromLink } from '../connectLink';
import { emptyBook, GATEWAY_LIMIT_MESSAGE, saveGateway, type GatewayBook } from '../gatewayBook';
import { outsideLinkNotice } from '../pairing';

const book4: GatewayBook = [1, 2, 3, 4].reduce(
  (b, n) => saveGateway(b, { name: `G${n}`, baseUrl: `https://g${n}.example.com`, secret: `s${n}`, transport: 'api' }),
  emptyBook,
);

describe('address-only sign-in links (D97, D104)', () => {
  it('reads an https address and a name', () => {
    expect(parseConnectLink({ gateway: 'https://Box.tail1234.ts.net/', name: ' Home ' })).toEqual({ ok: true, baseUrl: 'https://box.tail1234.ts.net', name: 'Home' });
    expect(parseConnectLink({ gateway: 'https://hermes.example.com:8443/hermes' })).toEqual({ ok: true, baseUrl: 'https://hermes.example.com:8443/hermes', name: '' });
  });

  it('is told apart from a pairing link, which keeps its own refusal (D52)', () => {
    expect(isConnectLink({ gateway: 'https://h.example.com' })).toBe(true);
    const pairing = { url: 'https://h.example.com', k: 'key' };
    expect(isConnectLink(pairing)).toBe(false);
    expect(outsideLinkNotice(pairing)).not.toBeNull();
    // A pairing parameter smuggled beside an address link makes it a pairing link, which is refused.
    expect(isConnectLink({ gateway: 'https://h.example.com', url: 'https://h.example.com' })).toBe(false);
    expect(outsideLinkNotice({ gateway: 'https://h.example.com' })).toBeNull();
  });

  it('refuses a link that carries anything like a sign-in, and fills nothing', () => {
    for (const extra of [{ k: 'x' }, { a: 'x' }, { p: 'x' }, { token: 'x' }, { access_token: 'x' }, { apiKey: 'x' }, { session: 'x' }, { password: 'x' }, { 'CF-Access-Client-Secret': 'x' }, { auth: 'x' }, { code: 'x' }]) {
      expect(parseConnectLink({ gateway: 'https://h.example.com', ...extra }), JSON.stringify(extra)).toEqual({ ok: false, message: LINK_SECRET_MESSAGE });
      expect(prefillFromLink({ gateway: 'https://h.example.com', ...extra }, emptyBook)).toEqual({ ok: false, message: LINK_SECRET_MESSAGE });
    }
    expect(parseConnectLink({ gateway: 'https://user:pass@h.example.com' })).toEqual({ ok: false, message: LINK_SECRET_MESSAGE });
    expect(parseConnectLink({ gateway: 'https://user@h.example.com' })).toEqual({ ok: false, message: LINK_SECRET_MESSAGE });
  });

  it('takes only an explicit https address, as the app’s https rule does (D4)', () => {
    expect(parseConnectLink({ gateway: 'http://h.example.com' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'h.example.com' })).toMatchObject({ ok: false, message: expect.stringMatching(/https/) });
    expect(parseConnectLink({ gateway: 'javascript:alert(1)' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'https://h.example.com/?token=abc' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'https://h.example.com/#x' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'https://h.exa\\mple.com' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: '' })).toMatchObject({ ok: false });
    expect(parseConnectLink({})).toMatchObject({ ok: false });
  });

  it('caps lengths, and refuses hidden characters and repeated parameters', () => {
    expect(parseConnectLink({ gateway: `https://h.example.com/${'a'.repeat(600)}` })).toMatchObject({ ok: false, message: expect.stringMatching(/too long/) });
    expect(parseConnectLink({ gateway: 'https://h.example.com', name: 'x'.repeat(41) })).toMatchObject({ ok: false, message: expect.stringMatching(/40/) });
    expect(parseConnectLink({ gateway: 'https://h.example.com', name: 'Home‮' })).toMatchObject({ ok: false, message: expect.stringMatching(/hidden/) });
    expect(parseConnectLink({ gateway: 'https://h.example.com', name: 'Ho​me' })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'https://h.example.com/a​b' })).toMatchObject({ ok: false, message: expect.stringMatching(/hidden/) });
    expect(parseConnectLink({ gateway: ['https://a.example.com', 'https://b.example.com'] })).toMatchObject({ ok: false });
    expect(parseConnectLink({ gateway: 'https://h.example.com', name: ['A', 'B'] })).toMatchObject({ ok: false });
  });
});

describe('what a link fills in (D97, D102)', () => {
  it('fills a new gateway’s address and name, with a warning to check it', () => {
    expect(prefillFromLink({ gateway: 'https://new.example.com', name: 'Office' }, emptyBook)).toEqual({
      ok: true,
      address: 'https://new.example.com',
      name: 'Office',
      message: LINK_FILLED_MESSAGE,
    });
  });

  it('refuses a fifth gateway before anything is filled', () => {
    expect(prefillFromLink({ gateway: 'https://g5.example.com', name: 'Five' }, book4)).toEqual({ ok: false, message: GATEWAY_LIMIT_MESSAGE });
  });

  it('fills a saved address with its saved name, not the link’s, and says it signs in again', () => {
    const r = prefillFromLink({ gateway: 'https://g2.example.com', name: 'Not yours' }, book4);
    expect(r).toMatchObject({ ok: true, address: 'https://g2.example.com', name: 'G2' });
    expect(r.ok && r.message).toMatch(/saved as “G2”/);
  });
});
