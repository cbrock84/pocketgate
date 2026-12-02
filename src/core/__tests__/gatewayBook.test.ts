import { describe, expect, it } from 'vitest';

import {
  activeGateway,
  emptyBook,
  enterDemo,
  forgetGateway,
  leave,
  parseBook,
  renameGateway,
  saveGateway,
  switchGateway,
  updateTokens,
} from '../gatewayBook';

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' as const };
const vps = { name: '', baseUrl: 'https://vps.example.com', secret: 't2', transport: 'dashboard' as const };

describe('saved gateways (D10)', () => {
  it('saves gateways and switches to the newest', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    expect(book.gateways.map((g) => g.name)).toEqual(['Home', 'vps.example.com']);
    expect(activeGateway(book)?.baseUrl).toBe('https://vps.example.com');
  });

  it('moves a gateway to a new address when it is edited by id', () => {
    const first = saveGateway(emptyBook, home);
    const id = first.gateways[0]!.id;
    const moved = saveGateway(first, { ...home, id, baseUrl: 'https://moved.example', name: '' });
    expect(moved.gateways).toHaveLength(1);
    expect(moved.gateways[0]).toMatchObject({ id, baseUrl: 'https://moved.example', name: first.gateways[0]!.name });
    expect(moved.activeId).toBe(id);
  });

  it('replaces an entry with the same address instead of duplicating it', () => {
    const first = saveGateway(emptyBook, home);
    const again = saveGateway(first, { ...home, name: '', secret: 'k1-rotated' });
    expect(again.gateways).toHaveLength(1);
    expect(again.gateways[0]!.id).toBe(first.gateways[0]!.id);
    expect(again.gateways[0]!.secret).toBe('k1-rotated');
    expect(again.gateways[0]!.name).toBe('Home');
  });

  it('switches between saved gateways without touching secrets', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    const homeId = book.gateways[0]!.id;
    const switched = switchGateway(book, homeId);
    expect(activeGateway(switched)?.secret).toBe('k1');
    expect(switchGateway(book, 'nope')).toBe(book);
  });

  it('forgets a gateway with its secret, and forgetting the active one signs out of it', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    const vpsId = book.activeId!;
    const after = forgetGateway(book, vpsId);
    expect(after.gateways.map((g) => g.secret)).toEqual(['k1']);
    expect(after.activeId).toBeNull();
    expect(activeGateway(after)).toBeNull();
  });

  it('keeps saved gateways through demo mode and leaving', () => {
    const book = enterDemo(saveGateway(emptyBook, home));
    expect(activeGateway(book)).toBeNull();
    expect(leave(book)).toMatchObject({ demo: false, activeId: null });
    expect(leave(book).gateways).toHaveLength(1);
  });

  it('ignores a blank rename', () => {
    const book = saveGateway(emptyBook, home);
    const id = book.gateways[0]!.id;
    expect(renameGateway(book, id, '  ').gateways[0]!.name).toBe('Home');
    expect(renameGateway(book, id, 'Office').gateways[0]!.name).toBe('Office');
  });
});

describe('reading the stored book', () => {
  it('reads the single profile older builds stored as an API-server gateway', () => {
    const book = parseBook(JSON.stringify({ mode: 'hermes', baseUrl: 'https://old.ts.net', apiKey: 'k' }));
    expect(activeGateway(book)).toMatchObject({ baseUrl: 'https://old.ts.net', secret: 'k', transport: 'api' });
    expect(parseBook(JSON.stringify({ mode: 'demo' })).demo).toBe(true);
  });

  it('round-trips a book and drops malformed entries', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    const raw = JSON.parse(JSON.stringify(book));
    raw.gateways.push({ id: 'bad', baseUrl: 'https://x', secret: 's', transport: 'ftp' });
    expect(parseBook(JSON.stringify(raw))).toEqual(book);
  });

  it('keeps a sign-in across a reload and saves rotated tokens in place (D13)', () => {
    const signedIn = { name: 'Dash', baseUrl: 'https://dash.example', secret: 'at-0', transport: 'dashboard' as const, login: { refreshToken: 'rt-0', provider: 'basic', username: 'chris' } };
    const book = saveGateway(saveGateway(emptyBook, home), signedIn);
    const id = activeGateway(book)!.id;
    expect(parseBook(JSON.stringify(book))).toEqual(book);
    const rotated = updateTokens(book, id, { accessToken: 'at-1', refreshToken: 'rt-1', provider: 'basic' });
    expect(activeGateway(rotated)).toMatchObject({ secret: 'at-1', login: { refreshToken: 'rt-1', username: 'chris' } });
    expect(rotated.gateways[0]).toEqual(book.gateways[0]);
    // A gateway with no sign-in never gains one.
    expect(updateTokens(book, book.gateways[0]!.id, { accessToken: 'x', refreshToken: 'y', provider: 'p' })).toEqual(book);
  });

  it('treats corrupt or missing data as signed out', () => {
    expect(parseBook(null)).toEqual(emptyBook);
    expect(parseBook('{not json')).toEqual(emptyBook);
    expect(parseBook(JSON.stringify({ gateways: [], activeId: 'gone' })).activeId).toBeNull();
  });
});
