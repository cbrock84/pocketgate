import { describe, expect, it } from 'vitest';

import { activityMarker } from '../chatMarks';
import type { ChatFilter, GroupInput } from '../chatFilters';
import { chatsAcross, newChatLabel, rowActions, searchPlaceholder, type AcrossInput, type PhoneMarks } from '../chatsAcross';
import type { SessionSummary } from '../gateway';
import { emptyBook, saveGateway, type GatewayBook } from '../gatewayBook';
import type { WatchReport } from '../gatewayWatch';
import { parseHostFilter, serializeHostFilter, type HostFilter } from '../multiGateway';

/**
 * One Chats list across gateways (owner card D120, recommended option; D123): with two or more gateways saved,
 * the open gateway's chats and the watched gateways' chats in one list, by last activity, Needs you above, each
 * row marked with its gateway. The header switcher filters by gateway. One gateway saved: exactly as today.
 */

const chat = (id: string, lastActive: number | null, o: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: id, preview: `${id} preview`, lastActive, messageCount: 2, ...o });

const home = { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'dashboard' as const };
const lab = { name: 'Lab', baseUrl: 'https://lab.example.com', secret: 'k2', transport: 'dashboard' as const };
const vps = { name: 'VPS', baseUrl: 'https://vps.example.com', secret: 'k3', transport: 'api' as const };
const three = [home, lab, vps].reduce<GatewayBook>((b, g) => saveGateway(b, g), emptyBook);
const [homeId, labId, vpsId] = three.gateways.map((g) => g.id) as [string, string, string];

const ready = (chats: SessionSummary[], o: Partial<WatchReport> = {}): WatchReport => ({ state: 'ready', waiting: [], chats, working: [], stopped: false, ...o });
const waits = (sessionId: string) => ({ sessionId, itemId: 'waiting', kind: 'waiting' as const, title: sessionId, lastActive: null });

function openInput(sessions: SessionSummary[], o: Partial<GroupInput<SessionSummary>> = {}): GroupInput<SessionSummary> {
  return { sessions, pinnedIds: [], waiting: () => false, working: () => false, done: () => false, unread: () => false, ...o };
}

const noMarks: PhoneMarks = { pinnedIds: [], isDone: () => false, isUnread: () => false };

function input(o: Partial<AcrossInput> = {}): AcrossInput {
  return {
    gateways: three.gateways,
    openId: homeId,
    open: openInput([chat('h1', 300), chat('h2', 100)]),
    watched: new Map([
      [labId, ready([chat('l1', 200), chat('l2', 50)])],
      [vpsId, ready([chat('v1', 250)])],
    ]),
    marks: () => noMarks,
    filter: 'all',
    host: 'all',
    ...o,
  };
}

const ids = (rows: readonly { gatewayId: string; session: { id: string } }[]) => rows.map((r) => r.session.id);

describe('chatsAcross: one Chats list across gateways', () => {
  it('one gateway saved: nothing merged, the screen is exactly as today', () => {
    const one = saveGateway(emptyBook, home);
    expect(chatsAcross(input({ gateways: one.gateways, openId: one.activeId, watched: new Map() }))).toBeNull();
  });

  it('nothing merged in the demo or signed out (no gateway in use)', () => {
    expect(chatsAcross(input({ openId: null }))).toBeNull();
  });

  it('every gateway’s chats in one list by last activity, each row marked, the open gateway’s too', () => {
    const v = chatsAcross(input())!;
    expect(ids(v.rest)).toEqual(['h1', 'v1', 'l1', 'h2', 'l2']);
    expect(v.rest.map((r) => r.host.text)).toEqual(['Home', 'VPS', 'Lab', 'Home', 'Lab']);
    // Two gateways' chats with the same id are two rows.
    const same = chatsAcross(input({ open: openInput([chat('x', 2)]), watched: new Map([[labId, ready([chat('x', 1)])]]) }))!;
    expect(new Set(same.rest.map((r) => r.key)).size).toBe(2);
  });

  it('a watched chat waiting on the person shows under Needs you, never in the list as well', () => {
    const v = chatsAcross(input({ watched: new Map([[labId, ready([chat('l1', 200), chat('l2', 50)], { waiting: [waits('l1')] })]]) }))!;
    expect(ids(v.rest)).toEqual(['h1', 'h2', 'l2']);
  });

  it('a watched gateway still checking, signed out or out of reach adds no rows', () => {
    // Even with a list left over from an earlier check: only a ready report's list is shown.
    const stale = [chat('l9', 999)];
    for (const r of [
      { state: 'checking', waiting: null, chats: stale, stopped: false },
      { state: 'signedOut', waiting: null, chats: stale, stopped: true },
      { state: 'unreachable', waiting: null, chats: stale, stopped: false },
    ] as WatchReport[]) {
      const v = chatsAcross(input({ watched: new Map([[labId, r]]) }))!;
      expect(ids(v.rest)).toEqual(['h1', 'h2']);
    }
  });

  it('a watched gateway’s own pins, Done and read marks apply to its rows before the merge', () => {
    const l1 = chat('l1', 200);
    const labMarks: PhoneMarks = { pinnedIds: ['l2'], isDone: (s, waiting) => !waiting && s.id === 'l1' && activityMarker(s) === activityMarker(l1), isUnread: (s) => s.id === 'l2' };
    const v = chatsAcross(input({ marks: (id) => (id === labId ? labMarks : noMarks) }))!;
    expect(ids(v.pinned)).toEqual(['l2']);
    expect(ids(v.done)).toEqual(['l1']);
    expect(ids(v.rest)).toEqual(['h1', 'v1', 'h2']);
    // Home's pins are Home's: a pin id on one gateway never pins another gateway's chat with that id.
    const homePin = chatsAcross(input({ open: openInput([chat('l2', 1)], { pinnedIds: ['l2'] }), marks: () => noMarks }))!;
    expect(homePin.pinned.map((r) => `${r.gatewayId === homeId ? 'home' : 'other'}:${r.session.id}`)).toEqual(['home:l2']);
    const unread = chatsAcross(input({ filter: 'unread', marks: (id) => (id === labId ? labMarks : noMarks) }))!;
    expect([...ids(unread.pinned), ...ids(unread.rest)]).toEqual(['l2']);
  });

  it('Working shows a watched gateway’s running chats, as its live list says', () => {
    const v = chatsAcross(input({ filter: 'working', watched: new Map([[labId, ready([chat('l1', 200), chat('l2', 50)], { working: ['l2'] })]]) }))!;
    expect(ids(v.rest)).toEqual(['l2']);
    expect(v.working(labId, 'l2')).toBe(true);
    expect(v.working(labId, 'l1')).toBe(false);
    // On Basic, which chats work is not known: none.
    expect(chatsAcross(input({ filter: 'working', watched: new Map([[vpsId, ready([chat('v1', 1)], { working: null })]]) }))!.rest).toEqual([]);
  });

  it('counts for Unread and Working are across every gateway shown', () => {
    const v = chatsAcross(input({ open: openInput([chat('h1', 3)], { unread: () => true }), watched: new Map([[labId, ready([chat('l1', 2)], { working: ['l1'] })]]) }))!;
    expect(v.counts).toEqual({ all: 2, unread: 1, working: 1 });
  });

  it('the gateway filter shows one gateway’s rows, still marked, and falls back to every gateway when it is no longer saved', () => {
    const lab1 = chatsAcross(input({ host: { gatewayId: labId } }))!;
    expect(ids(lab1.rest)).toEqual(['l1', 'l2']);
    expect(lab1.rest.map((r) => r.host.text)).toEqual(['Lab', 'Lab']);
    const gone = chatsAcross(input({ host: { gatewayId: 'forgotten' } }))!;
    expect(gone.host).toBe('all');
    expect(gone.rest).toHaveLength(5);
  });

  it('Project is offered only while the filter is the gateway in use: a path on one gateway is not that folder on another', () => {
    const open = openInput([chat('h1', 3, { folder: '/srv/app' }), chat('h2', 2, { folder: '/srv/web' })]);
    const project: ChatFilter = { project: '/srv/app' };
    const all = chatsAcross(input({ open, filter: project }))!;
    expect(all.projectOffered).toBe(false);
    expect(all.filter).toBe('all');
    expect(all.rest).toHaveLength(5);
    const onHome = chatsAcross(input({ open, filter: project, host: { gatewayId: homeId } }))!;
    expect(onHome.projectOffered).toBe(true);
    expect(onHome.filter).toEqual(project);
    expect(ids(onHome.rest)).toEqual(['h1']);
    expect(onHome.rest[0]?.host.text).toBe('Home');
    const onLab = chatsAcross(input({ open, filter: project, host: { gatewayId: labId } }))!;
    expect(onLab.projectOffered).toBe(false);
    expect(ids(onLab.rest)).toEqual(['l1', 'l2']);
  });

  it('the gateway in use alone keeps its own order, as one gateway shows it today', () => {
    const v = chatsAcross(input({ open: openInput([chat('h2', 100), chat('h1', 300)]), host: { gatewayId: homeId } }))!;
    expect(ids(v.rest)).toEqual(['h2', 'h1']);
  });

  it('an unnamed gateway in use reads "This gateway", as its approvals do; an unnamed watched one never does', () => {
    const book = [{ ...home, name: '' }, lab].reduce<GatewayBook>((b, g) => saveGateway(b, g), emptyBook);
    const [h, l] = book.gateways.map((g) => g.id) as [string, string];
    const v = chatsAcross(input({ gateways: book.gateways, openId: h, watched: new Map([[l, ready([chat('l1', 200)])]]) }))!;
    expect(v.openMark.text).toBe('This gateway');
    const other = [home, { ...lab, name: '' }].reduce<GatewayBook>((b, g) => saveGateway(b, g), emptyBook);
    const [h2, l2] = other.gateways.map((g) => g.id) as [string, string];
    const w = chatsAcross(input({ gateways: other.gateways, openId: h2, watched: new Map([[l2, ready([chat('l1', 200)])]]) }))!;
    expect(w.rest.find((r) => r.gatewayId === l2)?.host.text).toBe('Unnamed gateway');
  });
});

describe('rowActions: what a row offers, by whether its gateway is open', () => {
  it('the open gateway’s rows offer everything, as today', () => {
    expect(rowActions('g1', 'g1')).toEqual({ switches: false, pin: true, done: true, copyId: true, openBeside: true, rename: true, delete: true, mute: true });
  });

  it('another gateway’s rows: open (switching first), and only what stays on the phone; nothing that acts on the gateway', () => {
    expect(rowActions('g2', 'g1')).toEqual({ switches: true, pin: true, done: true, copyId: true, openBeside: false, rename: false, delete: false, mute: false });
  });
});

describe('labels with two or more gateways saved', () => {
  it('New chat names the gateway it starts on; one gateway saved, it reads as today', () => {
    expect(newChatLabel(null)).toBe('New chat');
    expect(newChatLabel({ gatewayId: 'g', text: 'Lab', neutral: false })).toBe('New chat on Lab');
  });

  it('search says it searches the gateway in use only', () => {
    expect(searchPlaceholder(null)).toBe('Search chats');
    expect(searchPlaceholder({ gatewayId: 'g', text: 'Lab', neutral: false })).toBe('Search chats on Lab');
  });
});

describe('the gateway filter is kept on this device', () => {
  it('reads back what was saved; anything else, or nothing, is every gateway', () => {
    const lab1: HostFilter = { gatewayId: 'a/b c' };
    expect(parseHostFilter(serializeHostFilter(lab1))).toEqual(lab1);
    expect(parseHostFilter(serializeHostFilter('all'))).toBe('all');
    for (const raw of [null, '', 'garbage', '{"gatewayId":5}', '[]', 'null', '{"gatewayId":""}']) expect(parseHostFilter(raw)).toBe('all');
  });
});
