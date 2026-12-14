import { describe, expect, it } from 'vitest';

import { emptyBook, enterDemo, forgetGateway, leave, renameGateway, saveGateway, switchGateway, type GatewayBook, type SavedGateway } from '../gatewayBook';
import { BOOK_NOT_LOADED_MESSAGE, GatewaySwitch, type OpenGateway } from '../gatewaySwitch';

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

function rig(initial: GatewayBook | null, opts: { throwOnDispose?: string; throwOnOpen?: Set<string> } = {}) {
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
