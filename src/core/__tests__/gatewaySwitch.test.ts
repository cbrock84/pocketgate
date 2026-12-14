import { describe, expect, it } from 'vitest';

import { emptyBook, forgetGateway, renameGateway, saveGateway, switchGateway, type GatewayBook, type SavedGateway } from '../gatewayBook';
import { GatewaySwitch, type OpenGateway } from '../gatewaySwitch';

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
}

function rig(initial: GatewayBook) {
  const log: string[] = [];
  const written: GatewayBook[] = [];
  const published: { book: GatewayBook; open: Opened | null }[] = [];
  /** Saves wait here until released, so a second change can arrive while one is being written. */
  const held: { book: GatewayBook; release(): void; fail(e: Error): void }[] = [];
  let holdSaves = false;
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
        if (book.demo) return null;
        const g = book.gateways.find((x) => x.id === book.activeId);
        if (!g) return null;
        log.push(`open ${g.name}`);
        return {
          target: g,
          label: g.name,
          chats: { dispose: () => log.push(`chats ${g.name}`) },
          gateway: { dispose: () => log.push(`socket ${g.name}`) },
        };
      },
      publish: (book, open) => published.push({ book, open }),
    },
    emptyBook,
  );
  sw.load(initial);
  log.length = 0;
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  return {
    sw,
    log,
    written,
    published,
    held,
    hold: (on: boolean) => (holdSaves = on),
    flush,
    /** The keychain and memory agree. */
    agree: () => expect(written[written.length - 1]).toEqual(sw.saved),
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
    await r.sw.renew(vpsId, { accessToken: 'at-1', refreshToken: 'rt-1', provider: 'basic' }, new Set(['rt-0', 'rt-1']));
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
    const held = new Set(['rt-0', 'rt-1']);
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
