import { describe, expect, it } from 'vitest';

import {
  activeGateway,
  addressTakenBy,
  addressTakenMessage,
  bookIsFull,
  canSaveGateway,
  emptyBook,
  enterDemo,
  forgetGateway,
  GATEWAY_LIMIT_MESSAGE,
  leave,
  MAX_GATEWAYS,
  nameKey,
  nameTakenBy,
  NameTakenError,
  nameTakenMessage,
  pairingName,
  parseBook,
  renameGateway,
  sameConnection,
  saveGateway,
  setAccess,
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

  it('forgets a gateway with its secret, and forgetting the active one opens the first left (D102)', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    const homeId = book.gateways[0]!.id;
    const vpsId = book.activeId!;
    const after = forgetGateway(book, vpsId);
    expect(after.gateways.map((g) => g.secret)).toEqual(['k1']);
    expect(after.activeId).toBe(homeId);
    expect(activeGateway(after)?.secret).toBe('k1');
  });

  it('forgetting the last gateway leaves none in use, for the start screen', () => {
    const book = saveGateway(emptyBook, home);
    const after = forgetGateway(book, book.activeId!);
    expect(after.gateways).toEqual([]);
    expect(after.activeId).toBeNull();
    expect(activeGateway(after)).toBeNull();
  });

  it('forgetting one not in use keeps the active one', () => {
    const book = saveGateway(saveGateway(emptyBook, home), vps);
    const after = forgetGateway(book, book.gateways[0]!.id);
    expect(after.activeId).toBe(book.activeId);
    expect(after.gateways.map((g) => g.baseUrl)).toEqual(['https://vps.example.com']);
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

const numbered = (n: number) => ({ name: `G${n}`, baseUrl: `https://g${n}.example`, secret: `s${n}`, transport: 'api' as const });
function bookOf(count: number) {
  let book = emptyBook;
  for (let n = 1; n <= count; n++) book = saveGateway(book, numbered(n));
  return book;
}

describe('the four-gateway cap (D102)', () => {
  it('keeps up to four and refuses a fifth, changing nothing', () => {
    const four = bookOf(MAX_GATEWAYS);
    expect(MAX_GATEWAYS).toBe(4);
    expect(four.gateways).toHaveLength(4);
    expect(bookIsFull(four)).toBe(true);
    expect(canSaveGateway(four, numbered(5))).toBe(false);
    expect(saveGateway(four, numbered(5))).toBe(four);
  });

  it('three saved still has room', () => {
    const three = bookOf(3);
    expect(bookIsFull(three)).toBe(false);
    expect(canSaveGateway(three, numbered(4))).toBe(true);
  });

  it('a full book can still sign in again, by address or by id, and rename', () => {
    const four = bookOf(4);
    const second = four.gateways[1]!;
    expect(canSaveGateway(four, { baseUrl: second.baseUrl })).toBe(true);
    const rotated = saveGateway(four, { ...numbered(2), name: '', secret: 's2-new' });
    expect(rotated.gateways).toHaveLength(4);
    expect(rotated.gateways[1]).toMatchObject({ id: second.id, secret: 's2-new', name: 'G2' });
    const moved = saveGateway(four, { ...numbered(2), id: second.id, baseUrl: 'https://moved.example' });
    expect(moved.gateways).toHaveLength(4);
    expect(moved.gateways[1]).toMatchObject({ id: second.id, baseUrl: 'https://moved.example' });
    expect(renameGateway(four, second.id, 'Office').gateways[1]!.name).toBe('Office');
  });

  it('removing one makes room again', () => {
    const four = bookOf(4);
    const three = forgetGateway(four, four.gateways[0]!.id);
    expect(canSaveGateway(three, numbered(5))).toBe(true);
    expect(saveGateway(three, numbered(5)).gateways).toHaveLength(4);
  });

  it('says so in plain words, naming the gateway word, not the server word', () => {
    expect(GATEWAY_LIMIT_MESSAGE).toBe('Pocketgate keeps up to 4 gateways. Remove one in Settings to add another.');
  });
});

describe('one address, one saved gateway', () => {
  const both = saveGateway(saveGateway(emptyBook, home), vps);
  const [homeId, vpsId] = both.gateways.map((g) => g.id) as [string, string];

  it('refuses an edit that gives one gateway another one’s address, naming the one that has it', () => {
    const input = { ...home, id: homeId, baseUrl: vps.baseUrl };
    const taken = addressTakenBy(both, input);
    expect(taken?.id).toBe(vpsId);
    expect(addressTakenMessage(taken!)).toBe(
      'vps.example.com already uses this address. Edit vps.example.com instead, or remove it in Settings first.',
    );
    expect(saveGateway(both, input)).toBe(both);
  });

  it('a new code for the same address, or an edit that keeps its own address, is not a clash', () => {
    expect(addressTakenBy(both, { baseUrl: vps.baseUrl })).toBeUndefined();
    expect(addressTakenBy(both, { id: vpsId, baseUrl: vps.baseUrl })).toBeUndefined();
    expect(addressTakenBy(both, { id: homeId, baseUrl: 'https://moved.example' })).toBeUndefined();
    const moved = saveGateway(both, { ...home, id: homeId, baseUrl: 'https://moved.example' });
    expect(new Set(moved.gateways.map((g) => g.baseUrl)).size).toBe(2);
  });
});

describe('one name, one saved gateway: no two names that look the same', () => {
  const both = saveGateway(saveGateway(emptyBook, home), { ...vps, name: 'VPS' });
  const [homeId, vpsId] = both.gateways.map((g) => g.id) as [string, string];

  it('refuses a new gateway named like a saved one, ignoring case, width and spacing', () => {
    for (const name of ['Home', 'home', ' HOME ', '\uff28\uff4f\uff4d\uff45', 'Home\u200b']) {
      const input = { name, baseUrl: 'https://third.example', secret: 'k3', transport: 'api' as const };
      expect(nameTakenBy(both, input)?.id, JSON.stringify(name)).toBe(homeId);
      expect(saveGateway(both, input), JSON.stringify(name)).toBe(both);
    }
  });

  it('refuses a name that only looks the same: Cyrillic or Greek letters in place of Latin ones', () => {
    // Cyrillic о and Greek ο in place of the Latin o; Cyrillic Н for H; Greek Ρ, Cyrillic Р and Cyrillic Ѕ in "VPS".
    for (const name of ['H\u043eme', 'H\u03bfme', '\u041dome', 'V\u03a1\u0405', 'V\u0420\u0405']) {
      const input = { name, baseUrl: 'https://third.example', secret: 'k3', transport: 'api' as const };
      expect(nameTakenBy(both, input), JSON.stringify(name)).toBeDefined();
      expect(saveGateway(both, input), JSON.stringify(name)).toBe(both);
    }
    expect(nameKey('H\u043eme')).toBe(nameKey('home'));
  });

  it('refuses a rename to another gateway’s name, and keeps every name as it was', () => {
    expect(nameTakenBy(both, { id: vpsId, name: 'home' })?.id).toBe(homeId);
    expect(renameGateway(both, vpsId, 'home')).toBe(both);
    expect(renameGateway(both, vpsId, 'H\u043eme')).toBe(both);
  });

  it('a gateway may keep its own name, change its case, or take a name nobody has', () => {
    expect(nameTakenBy(both, { id: homeId, name: 'HOME' })).toBeUndefined();
    expect(renameGateway(both, homeId, 'HOME').gateways[0]!.name).toBe('HOME');
    expect(renameGateway(both, vpsId, 'Office').gateways[1]!.name).toBe('Office');
    // Signing in again at the same address with the same name replaces that entry: not a clash.
    expect(nameTakenBy(both, { ...home })).toBeUndefined();
    expect(saveGateway(both, { ...home, secret: 'k1-new' }).gateways[0]!.secret).toBe('k1-new');
  });

  it('a gateway saved without a name is named by its address, which is never refused', () => {
    expect(nameTakenBy(both, { name: '', baseUrl: 'https://other.example' })).toBeUndefined();
  });

  it('a hidden character inside a name does not make it another name', () => {
    // A zero-width space in the middle: without hidden characters removed it would read "ho me".
    expect(nameKey('Ho\u200bme')).toBe(nameKey('Home'));
    expect(nameTakenBy(both, { name: 'Ho\u200bme', baseUrl: 'https://third.example' })?.id).toBe(homeId);
  });

  it('Greek and Cyrillic capitals and small letters fold alike', () => {
    // Greek capitals and small letters, final sigma included, are one name.
    expect(nameKey('\u039d\u0391\u03a3')).toBe(nameKey('\u03bd\u03b1\u03c3'));
    const greek = saveGateway(emptyBook, { ...home, name: '\u039d\u0391\u03a3' });
    expect(nameTakenBy(greek, { name: '\u03bd\u03b1\u03c3', baseUrl: 'https://third.example' })).toBeDefined();
    // Greek capital Nu passes for a Latin N, upper or lower case.
    expect(nameKey('\u039dAS')).toBe(nameKey('nas'));
    expect(nameKey('\u03bdas')).toBe(nameKey('NAS'));
    // Cyrillic capitals and small letters: НОМЕ, номе and home are one name.
    expect(nameKey('\u041d\u041e\u041c\u0415')).toBe(nameKey('\u043d\u043e\u043c\u0435'));
    expect(nameKey('\u043d\u043e\u043c\u0435')).toBe(nameKey('home'));
    // Greek capital Eta and small eta both pass for H.
    expect(nameKey('\u0397ome')).toBe(nameKey('home'));
    expect(nameKey('\u03b7ome')).toBe(nameKey('Home'));
  });

  it('says so calmly, naming the gateway that has the name', () => {
    expect(nameTakenMessage(both.gateways[0]!)).toBe(
      'Another gateway is already called Home, or a name that looks the same. Choose a different name so you can tell them apart.',
    );
    const error = new NameTakenError(both.gateways[0]!);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(nameTakenMessage(both.gateways[0]!));
  });
});

describe('books saved before names were unique (D113)', () => {
  // Two entries already called "Home", as a book saved before D113 may hold.
  const legacy = parseBook(
    JSON.stringify({
      gateways: [
        { id: 'gw-a', name: 'Home', baseUrl: 'https://a.example', secret: 'ka', transport: 'api' },
        { id: 'gw-b', name: 'home', baseUrl: 'https://b.example', secret: 'kb', transport: 'api' },
        { id: 'gw-c', name: 'Lab', baseUrl: 'https://c.example', secret: 'kc', transport: 'api' },
      ],
      activeId: 'gw-a',
      demo: false,
    }),
  );

  it('signing in again with the name an entry already has is not a clash, so the code is not wasted', () => {
    const repair = { name: 'Home', baseUrl: 'https://a.example', secret: 'ka-new', transport: 'api' as const };
    expect(nameTakenBy(legacy, repair)).toBeUndefined();
    const saved = saveGateway(legacy, repair);
    expect(saved).not.toBe(legacy);
    expect(saved.gateways.find((g) => g.id === 'gw-a')?.secret).toBe('ka-new');
    // By id too, as the edit screen saves, and in another case.
    expect(nameTakenBy(legacy, { id: 'gw-a', baseUrl: 'https://a.example', name: 'HOME' })).toBeUndefined();
  });

  it('a rename that keeps an entry’s own name, in any case, is allowed', () => {
    expect(renameGateway(legacy, 'gw-b', 'Home').gateways[1]!.name).toBe('Home');
    expect(renameGateway(legacy, 'gw-a', 'HOME').gateways[0]!.name).toBe('HOME');
  });

  it('a new name that clashes is still refused, on save and on rename', () => {
    expect(nameTakenBy(legacy, { id: 'gw-a', name: 'Lab' })?.id).toBe('gw-c');
    expect(renameGateway(legacy, 'gw-a', 'lab')).toBe(legacy);
    expect(saveGateway(legacy, { name: 'Lab', baseUrl: 'https://a.example', secret: 'x', transport: 'api' })).toBe(legacy);
    // Another entry taking the duplicated name is a clash.
    expect(renameGateway(legacy, 'gw-c', 'Home')).toBe(legacy);
  });
});

describe('a pairing code’s suggested name (D113)', () => {
  const both = saveGateway(saveGateway(emptyBook, home), { ...vps, name: 'VPS' });

  it('is kept when no saved gateway looks the same', () => {
    expect(pairingName(both, { baseUrl: 'https://third.example', name: ' Office ' })).toBe('Office');
  });

  it('is dropped when it clashes, so the gateway saves under its address and the code is not wasted', () => {
    const name = pairingName(both, { baseUrl: 'https://third.example', name: 'home' });
    expect(name).toBe('');
    const saved = saveGateway(both, { name, baseUrl: 'https://third.example', secret: 'k3', transport: 'api' });
    expect(saved.gateways).toHaveLength(3);
    expect(saved.gateways[2]!.name).toBe('third.example');
  });
});

describe('migrating what earlier builds stored (D102)', () => {
  // Exactly what 1.2.0 writes to the keychain under pocketgate.gateways.v2: one saved gateway.
  const STORED_1_2_SINGLE =
    '{"gateways":[{"id":"gw-mfx1k2-a1b2c3","name":"VPS","baseUrl":"https://hermes.example.com","secret":"at-live","transport":"dashboard","login":{"refreshToken":"rt-live","provider":"basic","username":"chris"},"alertId":"0123456789abcdef"}],"activeId":"gw-mfx1k2-a1b2c3","demo":false}';

  it('opens the single saved gateway as the book’s active entry, every field and its id kept', () => {
    const book = parseBook(STORED_1_2_SINGLE);
    expect(book.gateways).toHaveLength(1);
    expect(book.activeId).toBe('gw-mfx1k2-a1b2c3');
    // The id is what pins, drafts and Done marks are filed under, so it must not change.
    expect(activeGateway(book)).toEqual({
      id: 'gw-mfx1k2-a1b2c3',
      name: 'VPS',
      baseUrl: 'https://hermes.example.com',
      secret: 'at-live',
      transport: 'dashboard',
      login: { refreshToken: 'rt-live', provider: 'basic', username: 'chris' },
      alertId: '0123456789abcdef',
    });
    // Writing it back is the same bytes: nothing is lost on the next save.
    expect(JSON.stringify(book)).toBe(STORED_1_2_SINGLE);
  });

  it('keeps every gateway saved before the cap existed, and refuses only a new one', () => {
    const stored = JSON.stringify(bookOf(4));
    const raw = JSON.parse(stored);
    raw.gateways.push({ id: 'gw-fifth', name: 'Fifth', baseUrl: 'https://g5.example', secret: 's5', transport: 'api' });
    const book = parseBook(JSON.stringify(raw));
    expect(book.gateways.map((g) => g.id)).toContain('gw-fifth');
    expect(book.gateways).toHaveLength(5);
    expect(canSaveGateway(book, numbered(6))).toBe(false);
    expect(canSaveGateway(book, { baseUrl: 'https://g5.example' })).toBe(true);
  });

  it('a signed-out 1.2 book keeps its gateways and opens none', () => {
    const raw = JSON.parse(STORED_1_2_SINGLE);
    raw.activeId = null;
    const book = parseBook(JSON.stringify(raw));
    expect(book.gateways).toHaveLength(1);
    expect(activeGateway(book)).toBeNull();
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

describe('proxy sign-in kept with its gateway (D103)', () => {
  const STORED_1_2 =
    '{"gateways":[{"id":"gw-mfx1k2-a1b2c3","name":"VPS","baseUrl":"https://hermes.example.com","secret":"at-live","transport":"dashboard","login":{"refreshToken":"rt-live","provider":"basic","username":"chris"},"alertId":"0123456789abcdef"},{"id":"gw-b","name":"Home","baseUrl":"https://home.ts.net","secret":"k1","transport":"api"}],"activeId":"gw-b","demo":false}';
  const access = { cloudflare: { clientId: 'id.access', clientSecret: 'cf-secret' }, headers: [{ name: 'X-Proxy-Key', value: 'pk' }] };

  it('reads a 1.2 book with no proxy sign-in and writes it back byte for byte, through every change that leaves it alone', () => {
    const book = parseBook(STORED_1_2);
    expect(book.gateways.every((g) => !('access' in g))).toBe(true);
    expect(JSON.stringify(book)).toBe(STORED_1_2);
    // Signing in again at the same address writes no access key (a save has always put the id last).
    const resaved = saveGateway(book, { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' });
    expect(resaved).toEqual(JSON.parse(STORED_1_2));
    expect(JSON.stringify(resaved)).not.toContain('access');
    expect(JSON.stringify(setAccess(book, 'gw-b', undefined))).toBe(STORED_1_2);
    expect(JSON.stringify(setAccess(book, 'gw-b', {}))).toBe(STORED_1_2);
  });

  it('stores it on its entry and reads it back', () => {
    const book = setAccess(parseBook(STORED_1_2), 'gw-b', access);
    expect(book.gateways.find((g) => g.id === 'gw-b')?.access).toEqual(access);
    expect(book.gateways.find((g) => g.id === 'gw-mfx1k2-a1b2c3')?.access).toBeUndefined();
    expect(parseBook(JSON.stringify(book))).toEqual(book);
  });

  it('keeps it when the same address signs in again, and drops it for a new address', () => {
    const book = setAccess(parseBook(STORED_1_2), 'gw-b', access);
    const again = saveGateway(book, { name: '', baseUrl: 'https://home.ts.net', secret: 'k2', transport: 'api' });
    expect(again.gateways.find((g) => g.id === 'gw-b')?.access).toEqual(access);
    const moved = saveGateway(book, { id: 'gw-b', name: '', baseUrl: 'https://elsewhere.example.com', secret: 'k2', transport: 'api' });
    expect(moved.gateways.find((g) => g.id === 'gw-b')?.baseUrl).toBe('https://elsewhere.example.com');
    expect(moved.gateways.find((g) => g.id === 'gw-b')?.access).toBeUndefined();
    // An empty entry given clears it.
    const cleared = saveGateway(book, { name: '', baseUrl: 'https://home.ts.net', secret: 'k2', transport: 'api', access: {} });
    expect(cleared.gateways.find((g) => g.id === 'gw-b')?.access).toBeUndefined();
  });

  it('reopens the gateway in use when its proxy sign-in changes', () => {
    const book = parseBook(STORED_1_2);
    const current = activeGateway(book)!;
    expect(sameConnection(current, setAccess(book, 'gw-b', access))).toBe(false);
    const withIt = setAccess(book, 'gw-b', access);
    expect(sameConnection(activeGateway(withIt)!, setAccess(withIt, 'gw-b', JSON.parse(JSON.stringify(access))))).toBe(true);
  });
});
