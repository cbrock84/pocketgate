import { describe, expect, it } from 'vitest';

import { ChatStore } from '../chatStore';
import type { Gateway, HistoryMessage } from '../gateway';
import {
  chatScope,
  emptyBook,
  enterDemo,
  gatewayDataKeys,
  gatewayScope,
  handedOverChat,
  leave,
  renameGateway,
  sameConnection,
  saveGateway,
  setAlertId,
  switchGateway,
} from '../gatewayBook';

/**
 * One gateway in use at a time (1.3, D102). What one gateway keeps on the
 * phone, or in memory, must never show up on another.
 */

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' as const };
const vps = { name: 'VPS', baseUrl: 'https://vps.example.com', secret: 't2', transport: 'dashboard' as const };

describe('per-gateway storage keys', () => {
  it('keeps the names earlier builds wrote, so saved pins, drafts and Done marks still load', () => {
    expect(gatewayDataKeys('gw-abc')).toEqual({
      drafts: 'pocketgate.drafts.gw-abc',
      done: 'pocketgate.done.gw-abc',
      pins: 'pocketgate.pins.gw-abc',
      seen: 'pocketgate.seen.gw-abc',
      start: 'pocketgate.start.gw-abc',
      agents: 'pocketgate.agents.gw-abc',
    });
  });

  it('never shares a key between two gateways, or with demo mode', () => {
    const ids = ['gw-a', 'gw-b', 'demo'];
    const all = ids.flatMap((id) => Object.values(gatewayDataKeys(id)));
    expect(new Set(all).size).toBe(all.length);
    for (const id of ids) for (const key of Object.values(gatewayDataKeys(id))) expect(key.endsWith(`.${id}`)).toBe(true);
  });
});

describe('when the connection is kept and when it closes', () => {
  const two = saveGateway(saveGateway(emptyBook, home), vps);
  const homeId = two.gateways[0]!.id;
  const vpsId = two.gateways[1]!.id;
  const current = two.gateways[1]!;

  it('a rename or a new alert id keeps the open connection', () => {
    expect(sameConnection(current, renameGateway(two, vpsId, 'Office'))).toBe(true);
    expect(sameConnection(current, setAlertId(two, vpsId, '0123456789abcdef'))).toBe(true);
  });

  it('switching gateways closes it', () => {
    expect(sameConnection(current, switchGateway(two, homeId))).toBe(false);
  });

  it('a new key, address or kind on the same gateway closes it', () => {
    expect(sameConnection(current, saveGateway(two, { ...vps, id: vpsId, secret: 't3' }))).toBe(false);
    expect(sameConnection(current, saveGateway(two, { ...vps, id: vpsId, baseUrl: 'https://moved.example' }))).toBe(false);
    expect(sameConnection(current, saveGateway(two, { ...vps, id: vpsId, transport: 'api' }))).toBe(false);
  });

  it('demo mode and signing out close it; demo stays demo', () => {
    expect(sameConnection(current, enterDemo(two))).toBe(false);
    expect(sameConnection(current, leave(two))).toBe(false);
    expect(sameConnection('demo', enterDemo(two))).toBe(true);
    expect(sameConnection('demo', two)).toBe(false);
    expect(sameConnection(null, two)).toBe(false);
  });

  it('the open chat’s scope follows the gateway and its address, not its name; stored data follows the id alone', () => {
    const scope = chatScope(two);
    expect(chatScope(renameGateway(two, vpsId, 'Office'))).toBe(scope);
    expect(chatScope(setAlertId(two, vpsId, '0123456789abcdef'))).toBe(scope);
    const moved = saveGateway(two, { ...vps, id: vpsId, baseUrl: 'https://moved.example' });
    expect(chatScope(moved)).not.toBe(scope);
    expect(chatScope(switchGateway(two, homeId))).not.toBe(scope);
    expect(chatScope(enterDemo(two))).toBe('demo');
    expect(chatScope(leave(two))).toBeNull();
    // Drafts, Done marks and pins stay with the entry across an address edit.
    expect(gatewayScope(moved)).toBe(vpsId);
  });

  it('a chat handed over by a route opens only on the gateway and address it came from', () => {
    const scope = chatScope(two);
    expect(handedOverChat({ open: 'c1', scope: scope! }, scope)).toBe('c1');
    // The route's params outlive a switch, or an address edit, to another scope.
    expect(handedOverChat({ open: 'c1', scope: scope! }, chatScope(switchGateway(two, homeId)))).toBeNull();
    expect(handedOverChat({ open: 'c1', scope: scope! }, chatScope(saveGateway(two, { ...vps, id: vpsId, baseUrl: 'https://moved.example' })))).toBeNull();
    expect(handedOverChat({ open: 'c1' }, scope)).toBeNull();
    expect(handedOverChat({ open: 'c1', scope: '' }, null)).toBeNull();
    expect(handedOverChat({ scope: scope! }, scope)).toBeNull();
  });

  it('the scope the Chats list is keyed on follows the gateway, not its name', () => {
    expect(gatewayScope(two)).toBe(vpsId);
    expect(gatewayScope(renameGateway(two, vpsId, 'Office'))).toBe(vpsId);
    expect(gatewayScope(switchGateway(two, homeId))).toBe(homeId);
    expect(gatewayScope(enterDemo(two))).toBe('demo');
    expect(gatewayScope(leave(two))).toBeNull();
  });
});

/** A gateway that only serves transcripts, and can hold a read open. */
function transcriptGateway(history: Record<string, HistoryMessage[]>) {
  let hold: Promise<void> | null = null;
  const refuse = (name: string) => () => {
    throw new Error(`${name} must not be called`);
  };
  const gateway = {
    kind: 'hermes',
    holdReads(p: Promise<void> | null) {
      hold = p;
    },
    testConnection: refuse('testConnection'),
    listSessions: refuse('listSessions'),
    createSession: refuse('createSession'),
    renameSession: refuse('renameSession'),
    deleteSession: refuse('deleteSession'),
    async getMessages(sessionId: string) {
      if (hold) await hold;
      const rows = history[sessionId];
      if (!rows) throw new Error('Not found');
      return rows.map((r) => ({ ...r }));
    },
    sendMessage: refuse('sendMessage'),
    stopRun: refuse('stopRun'),
    resolveApproval: refuse('resolveApproval'),
  } as unknown as Gateway & { holdReads(p: Promise<void> | null): void };
  return gateway;
}

const said = (store: ChatStore, id: string) => store.get(id).items.map((i) => (i.kind === 'user' ? i.text : i.kind));

describe('in-memory transcripts stay with their gateway', () => {
  it('two gateways with the same chat id keep separate transcripts', async () => {
    const a = new ChatStore(transcriptGateway({ c1: [{ id: '1', role: 'user', content: 'on home' }] }));
    const b = new ChatStore(transcriptGateway({ c1: [{ id: '1', role: 'user', content: 'on vps' }] }));
    await a.load('c1');
    await b.load('c1');
    expect(said(a, 'c1')).toEqual(['on home']);
    expect(said(b, 'c1')).toEqual(['on vps']);
  });

  it('a switch drops the old gateway’s transcripts, and a read still in flight lands nowhere', async () => {
    const gwA = transcriptGateway({ c1: [{ id: '1', role: 'user', content: 'first' }], c2: [{ id: '2', role: 'user', content: 'secret plan' }] });
    const a = new ChatStore(gwA);
    await a.load('c1');
    let release!: () => void;
    gwA.holdReads(new Promise<void>((r) => (release = r)));
    const late = a.load('c2');

    // The switch: the provider disposes the old store before it opens the new one.
    a.dispose();
    const b = new ChatStore(transcriptGateway({}));
    release();
    await late;

    expect(a.cachedChats()).toEqual([]);
    expect(a.isLoaded('c1')).toBe(false);
    expect(a.isLoaded('c2')).toBe(false);
    expect(said(a, 'c2')).toEqual([]);
    expect(b.cachedChats()).toEqual([]);
    expect(b.isLoaded('c2')).toBe(false);
  });
});
