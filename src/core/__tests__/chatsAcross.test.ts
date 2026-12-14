import { describe, expect, it } from 'vitest';

import { activityMarker } from '../chatMarks';
import type { ChatFilter, GroupInput } from '../chatFilters';
import {
  chatsAcross,
  hostPill,
  needsQuickHost,
  newChatLabel,
  openListingRetry,
  otherGatewayEmpty,
  rowActions,
  rowMenu,
  rowTap,
  searchPlaceholder,
  type AcrossInput,
  type PhoneMarks,
} from '../chatsAcross';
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

  it('nothing merged while the gateway in use is not among the saved ones (forgotten mid-switch)', () => {
    expect(chatsAcross(input({ openId: 'forgotten' }))).toBeNull();
  });

  it('a watched gateway’s rows are held until its marks on this phone are read, so a Done chat never flashes', () => {
    const v = chatsAcross(input({ marks: (id) => (id === labId ? undefined : noMarks) }))!;
    expect(ids(v.rest)).toEqual(['h1', 'v1', 'h2']);
    // Once read, they show.
    expect(ids(chatsAcross(input())!.rest)).toEqual(['h1', 'v1', 'l1', 'h2', 'l2']);
  });

  it('unread on a watched row is its own gateway’s read marks; false for the gateway in use or one not watched', () => {
    const labMarks: PhoneMarks = { pinnedIds: [], isDone: () => false, isUnread: (s) => s.id === 'l2' };
    const v = chatsAcross(input({ marks: (id) => (id === labId ? labMarks : noMarks) }))!;
    expect(v.unread(labId, chat('l2', 50))).toBe(true);
    expect(v.unread(labId, chat('l1', 200))).toBe(false);
    expect(v.unread(vpsId, chat('l2', 50))).toBe(false);
    expect(v.unread(homeId, chat('l2', 50))).toBe(false);
    expect(v.unread('forgotten', chat('l2', 50))).toBe(false);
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

describe('rowMenu: what a row’s menu, swipe and VoiceOver actions offer', () => {
  const o = { pinned: false, muted: false, besideRoom: true };
  it('the open gateway’s row: everything, in the menu’s order', () => {
    expect(rowMenu(rowActions('g1', 'g1'), o)).toEqual(['open', 'beside', 'pin', 'done', 'mute', 'rename', 'copyId', 'delete']);
    expect(rowMenu(rowActions('g1', 'g1'), { pinned: true, muted: true, besideRoom: false })).toEqual(['open', 'pin', 'unmute', 'rename', 'copyId', 'delete']);
  });

  it('another gateway’s row: open, pin, Done and copy only; never rename, delete, mute or Open beside', () => {
    expect(rowMenu(rowActions('g2', 'g1'), o)).toEqual(['open', 'pin', 'done', 'copyId']);
    expect(rowMenu(rowActions('g2', 'g1'), { pinned: true, muted: true, besideRoom: true })).toEqual(['open', 'pin', 'copyId']);
  });

  it('one gateway saved or the demo (no gateway named on the row): everything, as today', () => {
    expect(rowMenu(rowActions(null, null), o)).toEqual(['open', 'beside', 'pin', 'done', 'mute', 'rename', 'copyId', 'delete']);
  });
});

describe('rowTap: a tap on a row', () => {
  it('opens the gateway in use’s chat; switches for another gateway’s', () => {
    expect(rowTap('g1', 'g1', false)).toBe('open');
    expect(rowTap('g2', 'g1', false)).toBe('switch');
  });

  it('with an approval sheet up (iPad), another gateway’s row does nothing: a switch would take both panes away', () => {
    expect(rowTap('g2', 'g1', true)).toBe('ignore');
    expect(rowTap('g1', 'g1', true)).toBe('open');
  });
});

describe('the header pill', () => {
  const marks = new Map([
    ['h', { gatewayId: 'h', text: 'Home', neutral: false }],
    ['l', { gatewayId: 'l', text: 'Lab', neutral: false }],
  ]);
  const home = marks.get('h')!;
  it('names the gateway in use when the filter shows another, since its dot and New chat are the one in use’s', () => {
    expect(hostPill({ gatewayId: 'l' }, marks, home)).toEqual({ text: 'Lab · using Home', label: 'Showing Lab. Using Home' });
  });

  it('reads the filter alone when it is every gateway or the gateway in use', () => {
    expect(hostPill('all', marks, home)).toEqual({ text: 'All gateways', label: 'Showing All gateways. Using Home' });
    expect(hostPill({ gatewayId: 'h' }, marks, home)).toEqual({ text: 'Home', label: 'Showing Home. Using Home' });
  });

  it('a long filter name is cut, so the gateway in use still shows; the label keeps both names whole', () => {
    const long = new Map([...marks, ['x', { gatewayId: 'x', text: 'Workstation in the basement', neutral: false }]]);
    expect(hostPill({ gatewayId: 'x' }, long, home)).toEqual({ text: 'Workstation i… · using Home', label: 'Showing Workstation in the basement. Using Home' });
    // Cut by what draws as one character: a flag is never split.
    const flags = new Map([...marks, ['f', { gatewayId: 'f', text: '🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧🇬🇧', neutral: false }]]);
    expect(hostPill({ gatewayId: 'f' }, flags, home).text).toBe(`${'🇬🇧'.repeat(13)}… · using Home`);
    // Short enough, as it is.
    expect(hostPill({ gatewayId: 'l' }, marks, home).text).toBe('Lab · using Home');
  });

  it('an unnamed gateway in use reads "in use here", never "using This gateway"', () => {
    const self = { gatewayId: 'u', text: 'This gateway', neutral: true };
    const withSelf = new Map([['u', self], ['l', marks.get('l')!]]);
    expect(hostPill({ gatewayId: 'l' }, withSelf, self)).toEqual({ text: 'Lab · in use here', label: 'Showing Lab. This gateway is in use here' });
  });

  it('a filter naming a gateway no longer saved reads as every gateway, with nothing about the one in use', () => {
    expect(hostPill({ gatewayId: 'gone' }, marks, home)).toEqual({ text: 'All gateways', label: 'Showing All gateways. Using Home' });
  });
});

describe('the Needs you quick action', () => {
  it('shows every gateway when the filter is another gateway, so the gateway in use’s rows it points at are on screen', () => {
    expect(needsQuickHost({ gatewayId: 'l' }, 'h')).toBe('all');
  });

  it('leaves a filter that already shows the gateway in use', () => {
    expect(needsQuickHost('all', 'h')).toBe('all');
    const own = { gatewayId: 'h' };
    expect(needsQuickHost(own, 'h')).toBe(own);
  });
});

describe('empty states with two or more gateways saved', () => {
  const ready = (o: Partial<WatchReport> = {}): WatchReport => ({ state: 'ready', waiting: [], chats: [], working: [], stopped: false, ...o });
  it('another gateway’s filter says why its list is empty, by its report', () => {
    expect(otherGatewayEmpty('Lab', { state: 'checking', waiting: null, stopped: false }, true, 0)).toBe('No chats from Lab to show yet.');
    expect(otherGatewayEmpty('Lab', ready(), false, 0)).toBe('No chats from Lab to show yet.');
    expect(otherGatewayEmpty('Lab', ready(), true, 0)).toBe('No chats from Lab.');
    expect(otherGatewayEmpty('Lab', ready(), true, 2)).toBe('Nothing else from Lab.');
    // Never "to show yet" beside "Lab: sign in again" or "Lab: can’t reach".
    expect(otherGatewayEmpty('Lab', { state: 'signedOut', waiting: null, stopped: true }, true, 0)).toBe('Sign in to Lab again to see its chats.');
    expect(otherGatewayEmpty('Lab', { state: 'unreachable', waiting: null, stopped: false }, true, 0)).toBe('Lab’s chats show here once it answers.');
  });

  it('a gateway saved but not watched says so, and how to see its chats, never "yet"', () => {
    // No report: it is not among the gateways watched (more saved than are watched at once).
    expect(otherGatewayEmpty('Lab', undefined, true, 0)).toBe('Lab isn’t watched; switch to it to see its chats.');
    expect(otherGatewayEmpty('Lab', undefined, false, 0)).toBe('Lab isn’t watched; switch to it to see its chats.');
  });

  it('a watch given up as out of reach says when it is tried again, never "once it answers"', () => {
    expect(otherGatewayEmpty('Lab', { state: 'unreachable', waiting: null, stopped: true }, true, 0)).toBe('Couldn’t reach Lab. It’s checked again when you come back to the app.');
  });

  it('a failed listing of the gateway in use still offers Try again when other gateways’ rows fill the list', () => {
    const home = { gatewayId: 'h', text: 'Home', neutral: false };
    expect(openListingRetry({ failed: true, rows: 3, openShown: true, openMark: home })).toBe('Couldn’t load the chats on Home.');
    // The empty state already says it when nothing is listed; one gateway saved has its own; hidden by the filter, nothing.
    expect(openListingRetry({ failed: true, rows: 0, openShown: true, openMark: home })).toBeNull();
    expect(openListingRetry({ failed: true, rows: 3, openShown: true, openMark: null })).toBeNull();
    expect(openListingRetry({ failed: true, rows: 3, openShown: false, openMark: home })).toBeNull();
    expect(openListingRetry({ failed: false, rows: 3, openShown: true, openMark: home })).toBeNull();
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
