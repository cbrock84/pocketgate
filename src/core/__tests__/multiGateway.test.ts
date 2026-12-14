import { describe, expect, it } from 'vitest';

import { DEMO_HOST_NAME, HOST_NAME_MAX, NEUTRAL_HOST_NAME } from '../approvalHost';
import { chatGroups } from '../chatFilters';
import type { SessionSummary } from '../gateway';
import { hostMarks, keepHost, mergeChats, mergeWaiting, rowKey, UNNAMED_GATEWAY_LABEL, type GatewayChats, type GatewayWaiting } from '../multiGateway';

/**
 * Groundwork for 1.3's "one Needs you list and one Chats list across
 * gateways" (D121): the merge rules, whichever of watch or live the owner
 * picks. Nothing on screen uses these yet.
 */

const chat = (id: string, lastActive: number | null): SessionSummary => ({ id, title: id, preview: null, lastActive, messageCount: 1 });
const home = { id: 'gw-home', name: 'Home', baseUrl: 'https://home.ts.net' };
const lab = { id: 'gw-lab', name: 'Lab', baseUrl: 'https://lab.example.com' };
// Saved without a name: called by its address, which an approval never shows (D111).
const bare1 = { id: 'gw-b1', name: 'box1.ts.net', baseUrl: 'https://box1.ts.net' };
const bare2 = { id: 'gw-b2', name: 'box2.ts.net', baseUrl: 'https://box2.ts.net' };
const bare3 = { id: 'gw-b3', name: '', baseUrl: 'https://box3.ts.net' };

const keys = (rows: readonly { key: string }[]) => rows.map((r) => r.key);
const marks = (rows: readonly { host: { text: string }; session: { id: string } }[]) => rows.map((r) => `${r.host.text}:${r.session.id}`);

describe('rowKey: one chat on one gateway', () => {
  it('two gateways’ chats with the same id never share a key', () => {
    expect(rowKey('gw-home', 's1')).not.toBe(rowKey('gw-lab', 's1'));
  });

  it('a separator inside an id cannot make two different pairs read alike', () => {
    expect(rowKey('gw-a/b', 'c')).not.toBe(rowKey('gw-a', 'b/c'));
    expect(rowKey('gw-a b', 'c')).not.toBe(rowKey('gw-a', 'b c'));
  });
});

describe('hostMarks: what each gateway is called on a merged row', () => {
  it('a saved name is shown as an approval shows it (D111)', () => {
    const m = hostMarks([home, lab]);
    expect(m.get('gw-home')).toEqual({ gatewayId: 'gw-home', text: 'Home', neutral: false });
    expect(m.get('gw-lab')?.text).toBe('Lab');
  });

  it('one gateway with no name fit to show reads "This gateway" when it is the one open, as its approvals do', () => {
    const m = hostMarks([home, bare1], 'gw-b1');
    expect(m.get('gw-b1')).toEqual({ gatewayId: 'gw-b1', text: NEUTRAL_HOST_NAME, neutral: true });
  });

  it('one such gateway that is not open never reads "This gateway": it is an unnamed gateway', () => {
    expect(hostMarks([home, bare1], 'gw-home').get('gw-b1')).toEqual({ gatewayId: 'gw-b1', text: UNNAMED_GATEWAY_LABEL, neutral: true });
    // Nothing open (or the caller cannot say): no gateway is "this" one.
    expect(hostMarks([home, bare1]).get('gw-b1')?.text).toBe(UNNAMED_GATEWAY_LABEL);
    expect(hostMarks([home, bare1], null).get('gw-b1')?.text).toBe(UNNAMED_GATEWAY_LABEL);
  });

  it('that label never reads like a saved name shown beside it: it is numbered past it', () => {
    const named = { id: 'gw-n', name: 'unnamed GATEWAY', baseUrl: 'https://n.example.com' };
    const m = hostMarks([named, bare1], 'gw-n');
    expect(m.get('gw-n')?.text).toBe('unnamed GATEWAY');
    expect(m.get('gw-b1')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 1`);
  });

  it('two or more such gateways are told apart by their place among them, in saved order', () => {
    const m = hostMarks([bare1, home, bare2, bare3]);
    expect(m.get('gw-b1')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 1`);
    expect(m.get('gw-b2')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 2`);
    expect(m.get('gw-b3')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 3`);
    expect(m.get('gw-home')?.text).toBe('Home');
    expect(UNNAMED_GATEWAY_LABEL).toBe('Unnamed gateway');
  });

  it('a numbered label never reads like a saved name shown beside it', () => {
    const named = { id: 'gw-n', name: 'Unnamed Gateway 1', baseUrl: 'https://n.example.com' };
    const m = hostMarks([bare1, bare2, named]);
    expect(m.get('gw-n')?.text).toBe('Unnamed Gateway 1');
    expect(m.get('gw-b1')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 2`);
    expect(m.get('gw-b2')?.text).toBe(`${UNNAMED_GATEWAY_LABEL} 3`);
  });

  it('two long names that read the same once cut are numbered rather than shown alike', () => {
    const stem = 'A'.repeat(HOST_NAME_MAX);
    const long1 = { id: 'gw-l1', name: `${stem} one`, baseUrl: 'https://l1.example.com' };
    const long2 = { id: 'gw-l2', name: `${stem} two`, baseUrl: 'https://l2.example.com' };
    const m = hostMarks([long1, long2]);
    expect(m.get('gw-l1')?.text).not.toBe(m.get('gw-l2')?.text);
    expect(m.get('gw-l1')?.neutral).toBe(true);
  });

  it('demo names itself as the demo', () => {
    expect(hostMarks(['demo']).get('demo')).toEqual({ gatewayId: 'demo', text: DEMO_HOST_NAME, neutral: false });
  });

  it('every mark differs from every other, whatever the mix', () => {
    const m = hostMarks([bare1, bare2, home, lab, bare3]);
    const texts = [...m.values()].map((x) => x.text.toLowerCase());
    expect(new Set(texts).size).toBe(texts.length);
  });
});

const homeChats: GatewayChats<SessionSummary> = { gateway: home, state: 'ready', sessions: [chat('s1', 300), chat('h2', 100)] };
const labChats: GatewayChats<SessionSummary> = { gateway: lab, state: 'ready', sessions: [chat('s1', 400), chat('l2', 200)] };

describe('mergeChats: one Chats list across gateways', () => {
  it('a lone unnamed gateway reads "This gateway" only when it is the one open', () => {
    const b = { gateway: bare1, state: 'ready' as const, sessions: [chat('b', 500)] };
    expect(marks(mergeChats([homeChats, b], 'all', 'all', 'gw-b1').rest)[0]).toBe('This gateway:b');
    expect(marks(mergeChats([homeChats, b], 'all', 'all', 'gw-home').rest)[0]).toBe('Unnamed gateway:b');
    expect(marks(mergeChats([homeChats, b], 'all').rest)[0]).toBe('Unnamed gateway:b');
  });

  it('is sorted by last activity, each row marked with its gateway', () => {
    const merged = mergeChats([homeChats, labChats], 'all');
    expect(marks(merged.rest)).toEqual(['Lab:s1', 'Home:s1', 'Lab:l2', 'Home:h2']);
    expect(merged.rest[0]!.gatewayId).toBe('gw-lab');
  });

  it('the same chat id on two gateways is two rows with two keys', () => {
    const merged = mergeChats([homeChats, labChats], 'all');
    const k = keys(merged.rest);
    expect(new Set(k).size).toBe(4);
    expect(k).toContain(rowKey('gw-home', 's1'));
    expect(k).toContain(rowKey('gw-lab', 's1'));
  });

  it('a chat with no activity time sorts after those with one, and ties keep saved order', () => {
    const a: GatewayChats<SessionSummary> = { gateway: home, state: 'ready', sessions: [chat('x', null), chat('t', 50)] };
    const b: GatewayChats<SessionSummary> = { gateway: lab, state: 'ready', sessions: [chat('t', 50), chat('y', null)] };
    expect(marks(mergeChats([a, b], 'all').rest)).toEqual(['Home:t', 'Lab:t', 'Home:x', 'Lab:y']);
  });

  it('only a gateway that is ready lists chats; the others are reported with their state', () => {
    const merged = mergeChats(
      [
        homeChats,
        { ...labChats, state: 'unreachable' },
        { gateway: bare1, state: 'signedOut', sessions: [chat('z', 999)] },
        { gateway: bare2, state: 'locked', sessions: [chat('q', 999)] },
      ],
      'all',
    );
    expect(marks(merged.rest)).toEqual(['Home:s1', 'Home:h2']);
    expect(merged.hosts.map((h) => `${h.mark.text}=${h.state}`)).toEqual(['Home=ready', 'Lab=unreachable', 'Unnamed gateway 1=signedOut', 'Unnamed gateway 2=locked']);
  });

  it('pins, Done and the filter are each gateway’s own, applied before the merge', () => {
    const h: GatewayChats<SessionSummary> = {
      gateway: home,
      state: 'ready',
      sessions: [chat('s1', 300), chat('h2', 100), chat('hp', 50), chat('hw', 900)],
      pinnedIds: ['hp'],
      done: (s) => s.id === 'h2',
      unread: (s) => s.id === 's1',
      waiting: (id) => id === 'hw',
    };
    const l: GatewayChats<SessionSummary> = {
      gateway: lab,
      state: 'ready',
      // A pin on Lab for the id Home also lists: it pins Lab's chat only.
      sessions: [chat('s1', 400), chat('l2', 200)],
      pinnedIds: ['s1'],
      unread: (s) => s.id === 'l2',
      working: (id) => id === 'l2',
    };
    const all = mergeChats([h, l], 'all');
    expect(marks(all.pinned)).toEqual(['Home:hp', 'Lab:s1']);
    // Lab's s1 is pinned there, Home's s1 is not: one id, two rows in two places.
    expect(marks(all.rest)).toEqual(['Home:s1', 'Lab:l2']);
    expect(marks(all.done)).toEqual(['Home:h2']);
    // Waiting chats are left to Needs you, as on one gateway.
    expect(JSON.stringify(all)).not.toContain('"hw"');
    expect(marks(mergeChats([h, l], 'unread').rest)).toEqual(['Home:s1', 'Lab:l2']);
    expect(marks(mergeChats([h, l], 'working').rest)).toEqual(['Lab:l2']);
  });

  it('pinned chats keep each gateway’s pin order, gateways in saved order', () => {
    const h: GatewayChats<SessionSummary> = { gateway: home, state: 'ready', sessions: [chat('a', 1), chat('b', 9)], pinnedIds: ['a', 'b'] };
    const l: GatewayChats<SessionSummary> = { gateway: lab, state: 'ready', sessions: [chat('c', 5)], pinnedIds: ['c'] };
    expect(marks(mergeChats([h, l], 'all').pinned)).toEqual(['Home:a', 'Home:b', 'Lab:c']);
  });

  it('the gateway filter shows one gateway’s rows, with the marks it had among all of them', () => {
    const b1: GatewayChats<SessionSummary> = { gateway: bare1, state: 'ready', sessions: [chat('u', 10)] };
    const b2: GatewayChats<SessionSummary> = { gateway: bare2, state: 'ready', sessions: [chat('v', 20)] };
    const one = mergeChats([b1, b2, homeChats], 'all', { gatewayId: 'gw-b2' });
    expect(marks(one.rest)).toEqual(['Unnamed gateway 2:v']);
    // Every gateway is still reported, so the filter can be offered and changed.
    expect(one.hosts).toHaveLength(3);
  });

  it('with one gateway listing chats, the rows keep that gateway’s own order, as on one gateway today', () => {
    // The gateway's order (here not by last activity, with a chat that has no time in the middle) is the order chatGroups gives.
    const sessions = [chat('a', 10), chat('n', null), chat('b', 50), chat('d', 30), chat('e', 40)];
    const g: GatewayChats<SessionSummary> = { gateway: home, state: 'ready', sessions, done: (s) => s.id === 'd' || s.id === 'e' };
    const own = chatGroups({ sessions, pinnedIds: [], waiting: () => false, working: () => false, done: g.done!, unread: () => false }, 'all');
    const ids = (rows: readonly { session: { id: string } }[]) => rows.map((r) => r.session.id);
    const alone = mergeChats([g], 'all');
    expect(ids(alone.rest)).toEqual(own.rest.map((s) => s.id));
    expect(ids(alone.done)).toEqual(own.done.map((s) => s.id));
    // Still one contributing gateway when the others are not ready, or the gateway filter leaves one.
    expect(ids(mergeChats([g, { ...labChats, state: 'unreachable' }], 'all').rest)).toEqual(['a', 'n', 'b']);
    expect(ids(mergeChats([labChats, g], 'all', { gatewayId: 'gw-home' }).rest)).toEqual(['a', 'n', 'b']);
  });

  it('a gateway filter for a gateway no longer there shows every gateway', () => {
    expect(keepHost({ gatewayId: 'gw-gone' }, [homeChats, labChats])).toBe('all');
    expect(keepHost({ gatewayId: 'gw-lab' }, [homeChats, labChats])).toEqual({ gatewayId: 'gw-lab' });
    expect(marks(mergeChats([homeChats, labChats], 'all', { gatewayId: 'gw-gone' }).rest)).toHaveLength(4);
  });
});

const waitingOn = (sessionId: string, itemId: string, kind: 'approval' | 'prompt' | 'waiting') => ({ sessionId, itemId, kind });

describe('mergeWaiting: one Needs you list across gateways', () => {
  it('every row carries its gateway’s mark and a key no other gateway’s row can have', () => {
    const rows = mergeWaiting([
      { gateway: home, state: 'ready', items: [waitingOn('s1', 'a1', 'approval')] },
      { gateway: lab, state: 'ready', items: [waitingOn('s1', 'a1', 'approval')] },
    ]);
    expect(rows.map((r) => `${r.host.text}:${r.sessionId}`)).toEqual(['Home:s1', 'Lab:s1']);
    expect(new Set(keys(rows)).size).toBe(2);
    expect(rows[0]!.chatKey).toBe(rowKey('gw-home', 's1'));
  });

  it('approvals, then questions, then chats only known to be waiting; newest chat first within each; then saved order', () => {
    const g: GatewayWaiting[] = [
      { gateway: home, state: 'ready', items: [waitingOn('h1', 'i1', 'approval'), waitingOn('h2', 'i2', 'prompt'), waitingOn('h3', 'w', 'waiting')] },
      { gateway: lab, state: 'ready', items: [waitingOn('l1', 'i3', 'prompt'), waitingOn('l2', 'i4', 'approval'), waitingOn('l3', 'w', 'waiting')] },
    ];
    const activity = new Map([
      ['gw-home h1', 10],
      ['gw-lab l2', 20],
      // A question in a newer chat still comes after every approval.
      ['gw-home h2', 30],
      ['gw-lab l1', 5],
    ]);
    const rows = mergeWaiting(g, (gatewayId, sessionId) => activity.get(`${gatewayId} ${sessionId}`) ?? null);
    expect(rows.map((r) => r.sessionId)).toEqual(['l2', 'h1', 'h2', 'l1', 'h3', 'l3']);
  });

  it('a gateway that is not ready adds nothing, and the gateway filter narrows it', () => {
    const g: GatewayWaiting[] = [
      { gateway: home, state: 'ready', items: [waitingOn('h1', 'i1', 'approval')] },
      { gateway: lab, state: 'unreachable', items: [waitingOn('l1', 'i3', 'approval')] },
      { gateway: bare1, state: 'ready', items: [waitingOn('b1', 'i5', 'approval')] },
    ];
    expect(mergeWaiting(g).map((r) => r.sessionId)).toEqual(['h1', 'b1']);
    expect(mergeWaiting(g, undefined, { gatewayId: 'gw-b1' }, 'gw-b1').map((r) => `${r.host.text}:${r.sessionId}`)).toEqual(['This gateway:b1']);
    // The same gateway, not open, is an unnamed gateway: "This gateway" names only the one in use.
    expect(mergeWaiting(g, undefined, { gatewayId: 'gw-b1' }, 'gw-home').map((r) => `${r.host.text}:${r.sessionId}`)).toEqual(['Unnamed gateway:b1']);
  });
});
