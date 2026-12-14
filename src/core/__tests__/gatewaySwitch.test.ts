import { describe, expect, it } from 'vitest';

import { emptyBook, enterDemo, forgetGateway, leave, renameGateway, saveGateway, switchGateway, type GatewayBook, type SavedGateway } from '../gatewayBook';
import { BOOK_NOT_LOADED_MESSAGE, GatewaySwitch, HOLD_LIMIT_MESSAGE, type OpenGateway } from '../gatewaySwitch';

/**
 * Changes to the book run one at a time, each on the book as it stands when
 * its turn comes, and a change of gateway closes the old one first (D102).
 */

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' as const };
const vps = {
  name: 'VPS',
  baseUrl: 'https://vps.example.com',
  secret: 'at-0',
  transport: 'dashboard' as const,
  login: { refreshToken: 'rt-0', provider: 'basic', username: 'chris' },
};
const lab = { name: 'Lab', baseUrl: 'https://lab.example.com', secret: 'k3', transport: 'api' as const };

interface Opened extends OpenGateway {
  label: string;
  /** The refresh token this client was opened with. */
  refreshToken?: string;
  held: Set<string>;
}

function rig(initial: GatewayBook | null, opts: { throwOnDispose?: string; throwOnOpen?: Set<string>; nullOnOpen?: Set<string> } = {}) {
  const log: string[] = [];
  const written: GatewayBook[] = [];
  const published: { book: GatewayBook; open: Opened | null }[] = [];
  /** Saves wait here until released, so a second change can arrive while one is being written. */
  const held: { book: GatewayBook; release(): void; fail(e: Error): void }[] = [];
  let holdSaves = false;
  /** Every call to `open`, including one that opens nothing because the book is signed out. */
  const calls = { open: 0 };
  const sw = new GatewaySwitch<Opened>(
    {
      save: (book) => {
        if (!holdSaves) {
          written.push(book);
          return Promise.resolve();
        }
        return new Promise<void>((resolve, reject) =>
          held.push({
            book,
            release: () => {
              written.push(book);
              resolve();
            },
            fail: reject,
          }),
        );
      },
      clearCookies: () => log.push('cookies'),
      clearPendingQuick: () => log.push('quick'),
      open: (book) => {
        calls.open += 1;
        if (book.demo) {
          log.push('open Demo');
          return {
            target: 'demo',
            label: 'Demo',
            held: new Set(),
            chats: { dispose: () => log.push('chats Demo') },
            gateway: { dispose: () => log.push('socket Demo') },
          };
        }
        const g = book.gateways.find((x) => x.id === book.activeId);
        if (!g) return null;
        if (opts.nullOnOpen?.has(g.name)) {
          log.push(`nothing ${g.name}`);
          return null;
        }
        if (opts.throwOnOpen?.has(g.name)) {
          log.push(`refused ${g.name}`);
          throw new Error(`cannot open ${g.name}`);
        }
        log.push(`open ${g.name}`);
        return {
          target: g,
          label: g.name,
          refreshToken: g.login?.refreshToken,
          held: new Set(g.login ? [g.login.refreshToken] : []),
          chats: {
            dispose: () => {
              log.push(`chats ${g.name}`);
              if (opts.throwOnDispose === g.name) throw new Error('dispose failed');
            },
          },
          gateway: { dispose: () => log.push(`socket ${g.name}`) },
        };
      },
      publish: (book, open) => published.push({ book, open }),
    },
    emptyBook,
  );
  if (initial) sw.load(initial);
  log.length = 0;
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return {
    sw,
    calls,
    log,
    written,
    published,
    held,
    hold: (on: boolean) => (holdSaves = on),
    flush,
    /** The keychain, memory and what the screens were last given agree. */
    agree: () => {
      expect(written[written.length - 1]).toEqual(sw.saved);
      const last = published[published.length - 1];
      expect(last?.book).toBe(sw.saved);
      expect(last?.open).toBe(sw.open);
    },
  };
}

const three = saveGateway(saveGateway(saveGateway(emptyBook, home), vps), lab);
const [homeId, vpsId, labId] = three.gateways.map((g) => g.id) as [string, string, string];
const onHome = switchGateway(three, homeId);
const onVps = switchGateway(three, vpsId);
const entry = (book: GatewayBook, id: string) => book.gateways.find((g) => g.id === id) as SavedGateway;

describe('switching gateways (D102)', () => {
  it('closes the old gateway’s transcripts and socket, drops its quick action, then opens the new one', async () => {
    const r = rig(onHome);
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.log).toEqual(['cookies', 'chats Home', 'socket Home', 'quick', 'open Lab']);
    expect(r.sw.open?.label).toBe('Lab');
    r.agree();
  });

  it('a rename keeps the open gateway, and only changes its label', async () => {
    const r = rig(onHome);
    const before = r.sw.open;
    await r.sw.commit((b) => renameGateway(b, homeId, 'House'));
    expect(r.log).toEqual(['cookies']);
    expect(r.sw.open?.chats).toBe(before?.chats);
    expect(r.sw.open?.target).toMatchObject({ name: 'House' });
  });

  it('a change that leaves the book as it is writes nothing', async () => {
    const r = rig(onHome);
    await r.sw.commit((b) => switchGateway(b, 'gw-gone'));
    expect(r.written).toEqual([]);
    expect(r.log).toEqual([]);
  });

  it('two fast switches end on the second, with the keychain and memory agreeing', async () => {
    const r = rig(onHome);
    r.hold(true);
    const first = r.sw.commit((b) => switchGateway(b, vpsId));
    const second = r.sw.commit((b) => switchGateway(b, labId));
    await r.flush();
    // The second waits for the first to be written.
    expect(r.held).toHaveLength(1);
    r.held[0]!.release();
    await first;
    await r.flush();
    expect(r.held).toHaveLength(2);
    r.held[1]!.release();
    await second;
    expect(r.sw.saved.activeId).toBe(labId);
    expect(r.sw.open?.label).toBe('Lab');
    expect(r.log.filter((l) => l.startsWith('chats'))).toEqual(['chats Home', 'chats VPS']);
    r.agree();
  });

  it('a token rotation during a switch is kept, not overwritten by the switch', async () => {
    const r = rig(onVps);
    r.hold(true);
    const switched = r.sw.commit((b) => switchGateway(b, homeId));
    // The dashboard renews while the switch is being written.
    const renewed = r.sw.renew(vpsId, { accessToken: 'at-1', refreshToken: 'rt-1', provider: 'basic' }, new Set(['rt-0', 'rt-1']));
    await r.flush();
    r.held[0]!.release();
    await switched;
    await r.flush();
    r.held[1]!.release();
    await renewed;
    expect(r.sw.saved.activeId).toBe(homeId);
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ secret: 'at-1', login: { refreshToken: 'rt-1' } });
    r.agree();
  });

  it('a rotation for the gateway in use keeps its streams open, and a rename after it still does', async () => {
    const r = rig(onVps);
    const before = r.sw.open;
    await renewFrom(r, before, vpsId, 1);
    expect(r.log).toEqual([]);
    expect(r.sw.open?.chats).toBe(before?.chats);
    await r.sw.commit((b) => renameGateway(b, vpsId, 'Office'));
    expect(r.log).toEqual(['cookies']);
    expect(r.sw.open?.chats).toBe(before?.chats);
    expect(r.sw.open?.target).toMatchObject({ name: 'Office', secret: 'at-1' });
  });

  it('a rotation from a replaced sign-in does not overwrite the newer one', async () => {
    const r = rig(onVps);
    await r.sw.commit((b) => saveGateway(b, { ...vps, id: vpsId, secret: 'at-9', login: { ...vps.login, refreshToken: 'rt-9' } }));
    await r.sw.renew(vpsId, { accessToken: 'at-1', refreshToken: 'rt-1', provider: 'basic' }, new Set(['rt-0', 'rt-1']));
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ secret: 'at-9', login: { refreshToken: 'rt-9' } });
  });

  it('a rotation whose write failed does not stop the next one being written', async () => {
    const r = rig(onVps);
    const held = r.sw.open!.held;
    held.add('rt-1');
    const open = r.sw.open;
    r.hold(true);
    const first = r.sw.renew(vpsId, { accessToken: 'at-1', refreshToken: 'rt-1', provider: 'basic' }, held);
    held.add('rt-2');
    const second = r.sw.renew(vpsId, { accessToken: 'at-2', refreshToken: 'rt-2', provider: 'basic' }, held);
    await r.flush();
    r.held[0]!.fail(new Error('locked'));
    await expect(first).rejects.toThrow('locked');
    await r.flush();
    r.held[1]!.release();
    await second;
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ secret: 'at-2', login: { refreshToken: 'rt-2' } });
    // Both came from the open client, which already holds the new pair: it stays.
    expect(r.sw.open?.chats).toBe(open?.chats);
    r.agree();
  });

  it('forget then a quick switch back does not bring the forgotten gateway or its secret back', async () => {
    const r = rig(onVps);
    r.hold(true);
    const forgot = r.sw.commit((b) => forgetGateway(b, vpsId));
    const back = r.sw.commit((b) => switchGateway(b, vpsId));
    await r.flush();
    r.held[0]!.release();
    await forgot;
    await back;
    expect(r.sw.saved.gateways.map((g) => g.id)).not.toContain(vpsId);
    expect(JSON.stringify(r.written)).not.toContain('at-0');
    expect(r.sw.open?.label).toBe('Home');
    r.agree();
  });

  it('a failed write changes nothing, and the next change still runs', async () => {
    const r = rig(onHome);
    r.hold(true);
    const failed = r.sw.commit((b) => switchGateway(b, labId));
    const next = r.sw.commit((b) => renameGateway(b, homeId, 'House'));
    await r.flush();
    r.held[0]!.fail(new Error('locked'));
    await expect(failed).rejects.toThrow('locked');
    expect(r.sw.saved).toBe(onHome);
    expect(r.sw.open?.label).toBe('Home');
    expect(r.log).toEqual([]);
    await r.flush();
    r.held[1]!.release();
    await next;
    expect(entry(r.sw.saved, homeId).name).toBe('House');
  });

  it('a change that refuses itself rejects with nothing written', async () => {
    const r = rig(onHome);
    await expect(
      r.sw.commit(() => {
        throw new Error('full');
      }),
    ).rejects.toThrow('full');
    expect(r.written).toEqual([]);
  });
});

/** What the open client for a gateway would pass to `renew`: its own held set, with the new token added. */
function renewFrom(r: ReturnType<typeof rig>, client: Opened | null, id: string, n: number) {
  const tokens = { accessToken: `at-${n}`, refreshToken: `rt-${n}`, provider: 'basic' };
  client!.held.add(tokens.refreshToken);
  return r.sw.renew(id, tokens, client!.held);
}

describe('a renewal from a client that has been closed', () => {
  it('A, then B, then A again with A’s first refresh landing late: the reopened client is replaced by one on the saved tokens', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit((b) => switchGateway(b, homeId));
    await r.sw.commit((b) => switchGateway(b, vpsId));
    const reopened = r.sw.open;
    expect(reopened?.refreshToken).toBe('rt-0');
    r.log.length = 0;
    // The first client's refresh, in flight across both switches, completes now.
    await renewFrom(r, first, vpsId, 1);
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ secret: 'at-1', login: { refreshToken: 'rt-1' } });
    // The client on screen held rt-0, which the gateway has now retired: it is closed and opened again on rt-1.
    expect(r.sw.open).not.toBe(reopened);
    expect(r.sw.open?.refreshToken).toBe('rt-1');
    expect(r.log).toEqual(['chats VPS', 'socket VPS', 'open VPS']);
    r.agree();
  });

  it('the same through demo mode and back', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit(enterDemo);
    expect(r.sw.open?.label).toBe('Demo');
    await r.sw.commit((b) => switchGateway(b, vpsId));
    r.log.length = 0;
    await renewFrom(r, first, vpsId, 1);
    expect(r.sw.open?.refreshToken).toBe('rt-1');
    expect(r.log).toEqual(['chats VPS', 'socket VPS', 'open VPS']);
    r.agree();
  });

  it('a renewal from the client that is open keeps it, streams and all', async () => {
    const r = rig(onVps);
    const open = r.sw.open;
    await renewFrom(r, open, vpsId, 1);
    expect(r.sw.open?.chats).toBe(open?.chats);
    expect(r.log).toEqual([]);
    r.agree();
  });
});

describe('a renewal for a gateway that is not open', () => {
  it('while signed out only writes the tokens: nothing opens and no quick action is dropped', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit(leave);
    expect(r.sw.open).toBeNull();
    r.log.length = 0;
    const opens = r.calls.open;
    await renewFrom(r, first, vpsId, 1);
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ login: { refreshToken: 'rt-1' } });
    expect(r.log).toEqual([]);
    expect(r.calls.open).toBe(opens);
    expect(r.sw.open).toBeNull();
    r.agree();
  });

  it('while another gateway is open keeps that one open', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit((b) => switchGateway(b, homeId));
    const home = r.sw.open;
    r.log.length = 0;
    await renewFrom(r, first, vpsId, 1);
    expect(r.sw.open).toBe(home);
    expect(r.log).toEqual([]);
    r.agree();
  });

  it('while in demo mode keeps the demo open', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit(enterDemo);
    const demo = r.sw.open;
    r.log.length = 0;
    await renewFrom(r, first, vpsId, 1);
    expect(r.sw.open).toBe(demo);
    expect(r.log).toEqual([]);
    r.agree();
  });
});

describe('demo mode through the queue', () => {
  it('entering the demo closes the gateway in use first, and leaving it signs out', async () => {
    const r = rig(onHome);
    await r.sw.commit(enterDemo);
    expect(r.log).toEqual(['cookies', 'chats Home', 'socket Home', 'quick', 'open Demo']);
    expect(r.sw.open?.target).toBe('demo');
    r.agree();
    r.log.length = 0;
    await r.sw.commit(leave);
    expect(r.log).toEqual(['cookies', 'chats Demo', 'socket Demo', 'quick']);
    expect(r.sw.open).toBeNull();
    r.agree();
  });

  it('a rename while in demo mode keeps the demo open', async () => {
    const r = rig(enterDemo(onHome));
    const demo = r.sw.open;
    await r.sw.commit((b) => renameGateway(b, homeId, 'House'));
    expect(r.sw.open).toBe(demo);
    expect(r.log).toEqual(['cookies']);
  });
});

describe('when closing the old gateway throws after the save', () => {
  it('the change resolves as saved, memory and the screens follow the saved book, and the error comes back beside it', async () => {
    const r = rig(onHome, { throwOnDispose: 'Home' });
    const result = await r.sw.commit((b) => switchGateway(b, labId));
    expect(result.book.activeId).toBe(labId);
    expect(String(result.error)).toContain('dispose failed');
    // Every step still ran: the socket closed and Lab opened.
    expect(r.log).toEqual(['cookies', 'chats Home', 'socket Home', 'quick', 'open Lab']);
    expect(r.sw.saved.activeId).toBe(labId);
    expect(r.sw.open?.label).toBe('Lab');
    r.agree();
  });

  it('a change with no error after the save says so', async () => {
    const r = rig(onHome);
    const result = await r.sw.commit((b) => switchGateway(b, labId));
    expect(result.error).toBeNull();
    expect(result.book).toBe(r.sw.saved);
  });
});

describe('when opening the gateway throws after the save', () => {
  it('a saved gateway that will not open is still saved: the change resolves, signed out, with the error beside it', async () => {
    const r = rig(onHome, { throwOnOpen: new Set(['Lab']) });
    const result = await r.sw.commit((b) => switchGateway(b, labId));
    expect(String(result.error)).toContain('cannot open Lab');
    expect(r.written).toHaveLength(1);
    expect(r.sw.saved.activeId).toBe(labId);
    expect(r.sw.open).toBeNull();
    r.agree();
  });
});

describe('a saved book whose gateway will not open (D102)', () => {
  // parseBook accepts entries the clients refuse, such as an http address or an empty token.
  it('load publishes signed out with every saved gateway kept, and counts as read', () => {
    const r = rig(null, { throwOnOpen: new Set(['Home']) });
    const error = r.sw.load(onHome);
    expect(String(error)).toContain('cannot open Home');
    expect(r.sw.isLoaded).toBe(true);
    expect(r.sw.open).toBeNull();
    const last = r.published[r.published.length - 1]!;
    expect(last.open).toBeNull();
    expect(last.book).toBe(onHome);
    expect(last.book.gateways).toHaveLength(3);
  });

  it('a load that opens says so', () => {
    const r = rig(null);
    expect(r.sw.load(onHome)).toBeNull();
    expect(r.sw.open?.label).toBe('Home');
  });

  it('the person can then pick another gateway', async () => {
    const r = rig(null, { throwOnOpen: new Set(['Home']) });
    r.sw.load(onHome);
    r.log.length = 0;
    const result = await r.sw.commit((b) => switchGateway(b, labId));
    expect(result.error).toBeNull();
    expect(r.sw.open?.label).toBe('Lab');
    expect(r.written[0]!.gateways).toHaveLength(3);
    r.agree();
  });

  it('or fix it: saving the corrected entry opens it', async () => {
    const broken = new Set(['Home']);
    const r = rig(null, { throwOnOpen: broken });
    r.sw.load(onHome);
    broken.clear();
    await r.sw.commit((b) => saveGateway(b, { ...home, id: homeId, secret: 'k1-fixed' }));
    expect(r.sw.open?.label).toBe('Home');
    expect(entry(r.sw.saved, homeId).secret).toBe('k1-fixed');
    r.agree();
  });

  it('picking the same gateway again tries to open it again', async () => {
    const broken = new Set(['Home']);
    const r = rig(null, { throwOnOpen: broken });
    r.sw.load(onHome);
    broken.clear();
    r.log.length = 0;
    const result = await r.sw.commit((b) => switchGateway(b, homeId));
    expect(result.error).toBeNull();
    expect(r.log).toEqual(['cookies', 'quick', 'open Home']);
    expect(r.sw.open?.label).toBe('Home');
    r.agree();
  });

  it('and picking it while it still will not open says why', async () => {
    const r = rig(null, { throwOnOpen: new Set(['Home']) });
    r.sw.load(onHome);
    const result = await r.sw.commit((b) => switchGateway(b, homeId));
    expect(String(result.error)).toContain('cannot open Home');
    expect(r.sw.open).toBeNull();
  });
});

describe('before the saved gateways have been read (keychain locked)', () => {
  it('refuses every change and writes nothing, so the saved gateways cannot be replaced', async () => {
    const r = rig(null);
    expect(r.sw.isLoaded).toBe(false);
    await expect(r.sw.commit((b) => saveGateway(b, home))).rejects.toThrow(BOOK_NOT_LOADED_MESSAGE);
    await expect(r.sw.commit(enterDemo)).rejects.toThrow(BOOK_NOT_LOADED_MESSAGE);
    await expect(r.sw.renew('gw-x', { accessToken: 'a', refreshToken: 'r', provider: 'basic' }, new Set(['r']))).rejects.toThrow(
      BOOK_NOT_LOADED_MESSAGE,
    );
    expect(r.written).toEqual([]);
    expect(r.log).toEqual([]);
    expect(BOOK_NOT_LOADED_MESSAGE).toBe('Unlock this device to load your gateways.');
  });

  it('once a later read succeeds, changes are written again on the book that was read', async () => {
    const r = rig(null);
    await expect(r.sw.commit(enterDemo)).rejects.toThrow();
    r.sw.load(onHome);
    await r.sw.commit(enterDemo);
    expect(r.written).toHaveLength(1);
    expect(r.written[0]!.gateways).toHaveLength(3);
    r.agree();
  });
});

/**
 * Groundwork for several gateways connected at once (1.3, D121): one client per
 * gateway id, ever. A client held for a gateway that is not open is promoted
 * when that gateway opens, never joined by a second client on the same refresh
 * token (a second refresh would retire the first client's token under it).
 * Nothing in the app holds a client yet, so only the open gateway makes requests.
 */
describe('holding a client for a gateway that is not open (D121)', () => {
  const opens = (r: ReturnType<typeof rig>, name: string) => r.log.filter((l) => l === `open ${name}`).length;

  it('a held gateway is promoted when it opens, never opened a second time', async () => {
    const r = rig(onHome);
    const held = await r.sw.hold(vpsId);
    expect(held?.label).toBe('VPS');
    expect(r.sw.held.get(vpsId)).toBe(held);
    expect(r.sw.open?.label).toBe('Home');
    // Holding writes nothing.
    expect(r.written).toEqual([]);
    await r.sw.commit((b) => switchGateway(b, vpsId));
    expect(r.log).toEqual(['open VPS', 'cookies', 'chats Home', 'socket Home', 'quick']);
    expect(r.sw.open?.chats).toBe(held?.chats);
    expect(r.sw.held.size).toBe(0);
    r.agree();
  });

  it('holding the open gateway keeps its client when another opens, and switching back promotes it', async () => {
    const r = rig(onHome);
    const home = r.sw.open;
    expect(await r.sw.hold(homeId)).toBe(home);
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.log).toEqual(['cookies', 'quick', 'open Lab']);
    expect(r.sw.held.get(homeId)?.chats).toBe(home?.chats);
    await r.sw.commit((b) => switchGateway(b, homeId));
    expect(opens(r, 'Home')).toBe(0);
    expect(r.sw.open?.chats).toBe(home?.chats);
    // Lab was not held: it closes as before.
    expect(r.log).toContain('chats Lab');
    r.agree();
  });

  it('a renewal from the held client while switching to it: one client, on the new tokens', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    r.hold(true);
    const switched = r.sw.commit((b) => switchGateway(b, vpsId));
    const renewed = renewFrom(r, vpsClient, vpsId, 1);
    await r.flush();
    r.held[0]!.release();
    await switched;
    await r.flush();
    r.held[1]!.release();
    await renewed;
    expect(opens(r, 'VPS')).toBe(1);
    expect(r.sw.open?.chats).toBe(vpsClient?.chats);
    expect(entry(r.sw.saved, vpsId)).toMatchObject({ secret: 'at-1', login: { refreshToken: 'rt-1' } });
    expect(r.sw.open?.target).toMatchObject({ secret: 'at-1' });
    r.agree();
  });

  it('the same with the renewal written first: the switch promotes the client that renewed', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    r.hold(true);
    const renewed = renewFrom(r, vpsClient, vpsId, 1);
    const switched = r.sw.commit((b) => switchGateway(b, vpsId));
    await r.flush();
    r.held[0]!.release();
    await renewed;
    expect(r.sw.held.get(vpsId)?.target).toMatchObject({ secret: 'at-1' });
    await r.flush();
    r.held[1]!.release();
    await switched;
    expect(opens(r, 'VPS')).toBe(1);
    expect(r.sw.open?.chats).toBe(vpsClient?.chats);
    r.agree();
  });

  it('a late renewal from a closed client replaces the held one, which holds the retired token', async () => {
    const r = rig(onVps);
    const first = r.sw.open;
    await r.sw.commit((b) => switchGateway(b, homeId));
    const held = await r.sw.hold(vpsId);
    expect(held?.refreshToken).toBe('rt-0');
    r.log.length = 0;
    await renewFrom(r, first, vpsId, 1);
    expect(r.log).toEqual(['chats VPS', 'socket VPS', 'open VPS']);
    expect(r.sw.held.get(vpsId)?.refreshToken).toBe('rt-1');
    // Home stays open throughout.
    expect(r.sw.open?.label).toBe('Home');
    const replacement = r.sw.held.get(vpsId);
    await r.sw.commit((b) => switchGateway(b, vpsId));
    expect(opens(r, 'VPS')).toBe(1);
    expect(r.sw.open?.chats).toBe(replacement?.chats);
    r.agree();
  });

  it('forget during a refresh: the held client closes and the forgotten tokens are not written back', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    r.log.length = 0;
    r.hold(true);
    const renewed = renewFrom(r, vpsClient, vpsId, 1);
    const forgot = r.sw.commit((b) => forgetGateway(b, vpsId));
    await r.flush();
    r.held[0]!.release();
    await renewed;
    await r.flush();
    r.held[1]!.release();
    await forgot;
    expect(r.sw.held.size).toBe(0);
    expect(r.log).toEqual(['cookies', 'chats VPS', 'socket VPS']);
    expect(r.sw.saved.gateways.map((g) => g.id)).not.toContain(vpsId);
    expect(JSON.stringify(r.written[r.written.length - 1])).not.toContain('rt-1');
    expect(r.sw.open?.label).toBe('Home');
    r.agree();
  });

  it('a late renewal after forget writes nothing and opens nothing', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    await r.sw.commit((b) => forgetGateway(b, vpsId));
    r.log.length = 0;
    const writes = r.written.length;
    const calls = r.calls.open;
    await renewFrom(r, vpsClient, vpsId, 1);
    expect(r.written).toHaveLength(writes);
    expect(r.calls.open).toBe(calls);
    expect(r.log).toEqual([]);
    expect(r.sw.held.size).toBe(0);
    expect(JSON.stringify(r.written)).not.toContain('rt-1');
  });

  it('a failed save keeps the held client held and the open one open; the next switch still promotes it', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    r.log.length = 0;
    r.hold(true);
    const failed = r.sw.commit((b) => switchGateway(b, vpsId));
    await r.flush();
    r.held[0]!.fail(new Error('locked'));
    await expect(failed).rejects.toThrow('locked');
    expect(r.sw.held.get(vpsId)).toBe(vpsClient);
    expect(r.sw.open?.label).toBe('Home');
    expect(r.log).toEqual([]);
    r.hold(false);
    await r.sw.commit((b) => switchGateway(b, vpsId));
    expect(opens(r, 'VPS')).toBe(0);
    expect(r.sw.open?.chats).toBe(vpsClient?.chats);
    r.agree();
  });

  it('forgetting the open gateway promotes the next one left when it is held', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId);
    r.log.length = 0;
    await r.sw.commit((b) => forgetGateway(b, homeId));
    expect(r.sw.saved.activeId).toBe(vpsId);
    expect(opens(r, 'VPS')).toBe(0);
    expect(r.sw.open?.chats).toBe(vpsClient?.chats);
    r.agree();
  });

  it('a rename keeps a held client, with its new name', async () => {
    const r = rig(onHome);
    const lab = await r.sw.hold(labId);
    r.log.length = 0;
    await r.sw.commit((b) => renameGateway(b, labId, 'Bench'));
    expect(r.log).toEqual(['cookies']);
    expect(r.sw.held.get(labId)?.chats).toBe(lab?.chats);
    expect(r.sw.held.get(labId)?.target).toMatchObject({ name: 'Bench' });
  });

  it('a held client on an old key is never promoted: it closes and one on the new key opens', async () => {
    const r = rig(onHome);
    const lab = await r.sw.hold(labId);
    r.log.length = 0;
    await r.sw.commit((b) => saveGateway(b, { ...entry(b, labId), secret: 'k3-new' }));
    expect(r.log).toEqual(['cookies', 'chats Home', 'socket Home', 'chats Lab', 'socket Lab', 'quick', 'open Lab']);
    expect(r.sw.open?.chats).not.toBe(lab?.chats);
    expect(r.sw.open?.target).toMatchObject({ secret: 'k3-new' });
    expect(opens(r, 'Lab')).toBe(1);
    r.agree();
  });

  it('release closes a held client, and the gateway opens afresh later', async () => {
    const r = rig(onHome);
    const lab = await r.sw.hold(labId);
    r.log.length = 0;
    await r.sw.release(labId);
    expect(r.log).toEqual(['chats Lab', 'socket Lab']);
    expect(r.sw.held.size).toBe(0);
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.sw.open?.chats).not.toBe(lab?.chats);
    expect(opens(r, 'Lab')).toBe(1);
  });

  it('releasing the open gateway’s hold lets it close when another opens, as if never held', async () => {
    const r = rig(onHome);
    const home = r.sw.open;
    expect(await r.sw.hold(homeId)).toBe(home);
    await r.sw.release(homeId);
    // The open client is not closed by the release itself.
    expect(r.log).not.toContain('chats Home');
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.log).toContain('chats Home');
    expect(r.log).toContain('socket Home');
    expect(r.sw.held.size).toBe(0);
    r.agree();
  });

  it('holding a gateway already held, or not saved, opens nothing more', async () => {
    const r = rig(onHome);
    const lab = await r.sw.hold(labId);
    expect(await r.sw.hold(labId)).toBe(lab);
    expect(await r.sw.hold('gw-gone')).toBeNull();
    expect(opens(r, 'Lab')).toBe(1);
    expect(r.sw.held.size).toBe(1);
  });

  it('keeps at most four gateways connected at once', async () => {
    const five: GatewayBook = {
      // A book saved before the cap may hold more than four (D102).
      gateways: ['A', 'B', 'C', 'D', 'E'].map((n) => ({ id: `gw-${n}`, name: n, baseUrl: `https://${n.toLowerCase()}.example.com`, secret: 'k', transport: 'api' as const })),
      activeId: 'gw-A',
      demo: false,
    };
    const r = rig(five);
    for (const id of ['gw-B', 'gw-C', 'gw-D']) await r.sw.hold(id);
    await expect(r.sw.hold('gw-E')).rejects.toThrow(HOLD_LIMIT_MESSAGE);
    expect(r.sw.held.size).toBe(3);
    expect(r.log.filter((l) => l.startsWith('open'))).toEqual(['open B', 'open C', 'open D']);
  });

  it('a hold waits its turn: one asked for while a forget is being written finds the gateway gone', async () => {
    const r = rig(onHome);
    r.hold(true);
    const forgot = r.sw.commit((b) => forgetGateway(b, labId));
    const held = r.sw.hold(labId);
    await r.flush();
    r.held[0]!.release();
    await forgot;
    expect(await held).toBeNull();
    expect(opens(r, 'Lab')).toBe(0);
    expect(r.sw.held.size).toBe(0);
  });

  it('before the saved gateways are read, holding is refused', async () => {
    const r = rig(null);
    await expect(r.sw.hold(labId)).rejects.toThrow(BOOK_NOT_LOADED_MESSAGE);
    expect(r.calls.open).toBe(0);
  });
});

/**
 * Watch (1.3, D122): the D121 open items. Held clients go with a sign-out or the
 * demo; a client held only while its gateway is not open stops being held once
 * it opens, so a gateway switched away from is never kept with its streams; a
 * held client that will not reopen is never reported as the open gateway's error;
 * and nothing the watch does empties the cookie jar.
 */
describe('holds for watching (D122)', () => {
  const opens = (r: ReturnType<typeof rig>, name: string) => r.log.filter((l) => l === `open ${name}`).length;

  it('signing out closes every held client and ends every hold', async () => {
    const r = rig(onHome);
    await r.sw.hold(labId);
    await r.sw.hold(homeId);
    r.log.length = 0;
    await r.sw.commit(leave);
    expect(r.log).toEqual(expect.arrayContaining(['chats Lab', 'socket Lab', 'chats Home', 'socket Home']));
    expect(r.sw.held.size).toBe(0);
    r.agree();
  });

  it('entering the demo closes every held client too', async () => {
    const r = rig(onHome);
    await r.sw.hold(labId);
    r.log.length = 0;
    await r.sw.commit(enterDemo);
    expect(r.log).toEqual(expect.arrayContaining(['chats Lab', 'socket Lab', 'chats Home', 'socket Home', 'open Demo']));
    expect(r.sw.held.size).toBe(0);
    // Back from the demo, nothing was kept: Lab opens afresh.
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(opens(r, 'Lab')).toBe(1);
  });

  it('signed out or in the demo, nothing can be held', async () => {
    const out = rig(leave(onHome));
    expect(await out.sw.hold(labId)).toBeNull();
    const demo = rig(enterDemo(onHome));
    expect(await demo.sw.hold(labId)).toBeNull();
    expect(out.sw.held.size + demo.sw.held.size).toBe(0);
    expect(out.log.filter((l) => l.startsWith('open')).length + demo.log.filter((l) => l.startsWith('open')).length).toBe(0);
  });

  it('a hold until opened ends when the gateway opens: switching away later closes it, streams and all', async () => {
    const r = rig(onHome);
    const lab = await r.sw.hold(labId, { untilOpened: true });
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.sw.open?.chats).toBe(lab?.chats);
    r.log.length = 0;
    await r.sw.commit((b) => switchGateway(b, homeId));
    expect(r.log).toEqual(expect.arrayContaining(['chats Lab', 'socket Lab']));
    expect(r.sw.held.has(labId)).toBe(false);
    r.agree();
  });

  it('a hold until opened ends even when the gateway opens afresh (its held client had closed)', async () => {
    const r = rig(onHome);
    await r.sw.hold(labId, { untilOpened: true });
    // A new key: the held client closes and is reopened, then the switch opens Lab.
    await r.sw.commit((b) => switchGateway(saveGateway(b, { ...entry(b, labId), secret: 'k3-new' }), labId));
    r.log.length = 0;
    await r.sw.commit((b) => switchGateway(b, homeId));
    expect(r.log).toEqual(expect.arrayContaining(['chats Lab', 'socket Lab']));
    expect(r.sw.held.size).toBe(0);
  });

  it('a hold until opened on the gateway already open holds nothing', async () => {
    const r = rig(onHome);
    expect(await r.sw.hold(homeId, { untilOpened: true })).toBeNull();
    await r.sw.commit((b) => switchGateway(b, labId));
    expect(r.log).toContain('chats Home');
    expect(r.sw.held.size).toBe(0);
  });

  it('a held client that will not reopen is not the open gateway’s error, and is no longer held', async () => {
    const refuse = new Set<string>();
    const r = rig(onHome, { throwOnOpen: refuse });
    await r.sw.hold(labId);
    // Lab's key changes while Home stays open: its held client closes and will not open again.
    refuse.add('Lab');
    const result = await r.sw.commit((b) => switchGateway(saveGateway(b, { ...entry(b, labId), secret: 'k3-new' }), homeId));
    expect(r.log).toContain('refused Lab');
    expect(result.error).toBeNull();
    expect(r.sw.open?.label).toBe('Home');
    expect(r.sw.held.has(labId)).toBe(false);
    // The hold ended with it: Lab is not kept when it is later opened and left.
    refuse.clear();
    await r.sw.commit((b) => switchGateway(b, labId));
    r.log.length = 0;
    await r.sw.commit((b) => switchGateway(b, homeId));
    expect(r.log).toContain('chats Lab');
    r.agree();
  });

  it('a held client that opens nothing when reopened is no longer held, so it is not kept once opened and left', async () => {
    const none = new Set<string>();
    const r = rig(onHome, { nullOnOpen: none });
    await r.sw.hold(labId);
    none.add('Lab');
    const result = await r.sw.commit((b) => switchGateway(saveGateway(b, { ...entry(b, labId), secret: 'k3-new' }), homeId));
    expect(r.log).toContain('nothing Lab');
    expect(result.error).toBeNull();
    expect(r.sw.held.has(labId)).toBe(false);
    none.clear();
    await r.sw.commit((b) => switchGateway(b, labId));
    r.log.length = 0;
    await r.sw.commit((b) => switchGateway(b, homeId));
    expect(r.log).toContain('chats Lab');
    expect(r.sw.held.has(labId)).toBe(false);
  });

  it('holding, releasing and a held client’s own renewal never empty the cookie jar (a sign-in may be using it)', async () => {
    const r = rig(onHome);
    const vpsClient = await r.sw.hold(vpsId, { untilOpened: true });
    await renewFrom(r, vpsClient, vpsId, 1);
    await r.sw.release(vpsId);
    await r.sw.hold(labId, { untilOpened: true });
    expect(r.log).not.toContain('cookies');
  });
});
