import { describe, expect, it } from 'vitest';

import { approvalHost, DEMO_HOST_NAME, gatewayNameForApproval, HOST_NAME_MAX, NEUTRAL_HOST_NAME } from '../approvalHost';
import { emptyBook, forgetGateway, renameGateway, saveGateway, switchGateway, type GatewayBook } from '../gatewayBook';
import { GatewaySwitch, type OpenGateway } from '../gatewaySwitch';
import addressVectors from '../../../plugins/hermes/tests/address_vectors.json';

/**
 * Every approval names the gateway it will run on (1.3, D111): by its saved
 * name, never its address, and only the gateway whose connection the approval
 * arrived on.
 */

describe('gatewayNameForApproval: the saved name, never an address', () => {
  it('shows a plain saved name as it is', () => {
    expect(gatewayNameForApproval({ name: 'Home', baseUrl: 'https://box.tail1234.ts.net' })).toEqual({ text: 'Home', neutral: false });
    expect(gatewayNameForApproval({ name: '  Work laptop ', baseUrl: 'https://w.example.com' })).toEqual({ text: 'Work laptop', neutral: false });
  });

  it('a gateway saved without a name is called by its host, so it reads "This gateway"', () => {
    expect(gatewayNameForApproval({ name: 'box.tail1234.ts.net', baseUrl: 'https://box.tail1234.ts.net' })).toEqual({
      text: NEUTRAL_HOST_NAME,
      neutral: true,
    });
  });

  it('never shows a name that reads as an address, by the same rule alerts use (D105)', () => {
    for (const name of ['https://h.example.com', 'me@box', '192.168.1.5', 'nas:8642', 'localhost', '[::1]', 'Home:box.ts.net', 'box．ts．net']) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://other.example.org' }), name).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
    }
  });

  it('agrees with the shared address vectors in both directions', () => {
    const v = addressVectors as { address: string[]; notAddress: string[] };
    for (const name of v.address) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://unrelated.example.org' }).neutral, name).toBe(true);
    }
    for (const name of v.notAddress) {
      if (name.trim() === '') continue;
      expect(gatewayNameForApproval({ name, baseUrl: 'https://unrelated.example.org' }).neutral, name).toBe(false);
    }
  });

  it('a name containing this gateway’s own host reads as an address', () => {
    expect(gatewayNameForApproval({ name: 'Home (box.tail1234.ts.net)', baseUrl: 'https://box.tail1234.ts.net' }).neutral).toBe(true);
    // A one-word host is no dotted name, so only the gateway's own address catches it.
    expect(gatewayNameForApproval({ name: 'hermesbox', baseUrl: 'https://hermesbox' }).neutral).toBe(true);
    expect(gatewayNameForApproval({ name: 'hermesbox', baseUrl: 'https://other.example.org' }).neutral).toBe(false);
  });

  it('a name with hidden characters is not shown', () => {
    expect(gatewayNameForApproval({ name: 'Ho‮me', baseUrl: 'https://h.example.com' })).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
    expect(gatewayNameForApproval({ name: 'Home​', baseUrl: 'https://h.example.com' }).neutral).toBe(true);
  });

  it('an empty name is neutral', () => {
    expect(gatewayNameForApproval({ name: '   ', baseUrl: 'https://h.example.com' })).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
  });

  it('a long name is cut to one line', () => {
    const long = 'A'.repeat(HOST_NAME_MAX + 10);
    const shown = gatewayNameForApproval({ name: long, baseUrl: 'https://h.example.com' });
    expect(shown.text.length).toBe(HOST_NAME_MAX);
    expect(shown.text.endsWith('…')).toBe(true);
    expect(gatewayNameForApproval({ name: 'B'.repeat(HOST_NAME_MAX), baseUrl: 'https://h.example.com' }).text).toBe('B'.repeat(HOST_NAME_MAX));
  });
});

// A switch with fakes, as in gatewaySwitch.test.ts: each opened gateway gets its own chats object.
interface Opened extends OpenGateway {
  chats: { dispose(): void };
}

function rig(initial: GatewayBook) {
  const sw = new GatewaySwitch<Opened>(
    {
      save: () => Promise.resolve(),
      clearCookies: () => undefined,
      clearPendingQuick: () => undefined,
      open: (book) => {
        if (book.demo) return { target: 'demo', gateway: {}, chats: { dispose: () => undefined } };
        const g = book.gateways.find((x) => x.id === book.activeId);
        return g ? { target: g, gateway: {}, chats: { dispose: () => undefined } } : null;
      },
      publish: () => undefined,
    },
    emptyBook,
  );
  sw.load(initial);
  return sw;
}

const two = saveGateway(saveGateway(emptyBook, { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' }), {
  name: 'VPS',
  baseUrl: 'https://vps.example.com',
  secret: 'k2',
  transport: 'api',
});
const [homeId, vpsId] = two.gateways.map((g) => g.id) as [string, string];

describe('approvalHost: the name comes from the gateway that owns the open connection', () => {
  it('names the open gateway for an approval from its own chats', () => {
    const sw = rig(switchGateway(two, homeId));
    const owner = sw.open!.chats;
    expect(approvalHost(owner, sw.open)).toEqual({ text: 'Home', neutral: false });
  });

  it('an approval from the old gateway never shows the new gateway’s name after a switch', async () => {
    const sw = rig(switchGateway(two, homeId));
    const fromHome = sw.open!.chats;
    await sw.commit((b) => switchGateway(b, vpsId));
    expect(sw.open?.target).toMatchObject({ name: 'VPS' });
    expect(approvalHost(fromHome, sw.open)).toBeNull();
    // The new gateway's own approvals are named after it.
    expect(approvalHost(sw.open!.chats, sw.open)).toEqual({ text: 'VPS', neutral: false });
  });

  it('switching back opens new chats: the first connection’s approval stays unnamed', async () => {
    const sw = rig(switchGateway(two, homeId));
    const first = sw.open!.chats;
    await sw.commit((b) => switchGateway(b, vpsId));
    await sw.commit((b) => switchGateway(b, homeId));
    expect(sw.open?.target).toMatchObject({ name: 'Home' });
    expect(approvalHost(first, sw.open)).toBeNull();
  });

  it('forgetting the open gateway opens the next: the old approval is not named after it', async () => {
    const sw = rig(switchGateway(two, homeId));
    const fromHome = sw.open!.chats;
    await sw.commit((b) => forgetGateway(b, homeId));
    expect(sw.open?.target).toMatchObject({ name: 'VPS' });
    expect(approvalHost(fromHome, sw.open)).toBeNull();
  });

  it('a rename keeps the connection, so the approval shows the new name', async () => {
    const sw = rig(switchGateway(two, homeId));
    const owner = sw.open!.chats;
    await sw.commit((b) => renameGateway(b, homeId, 'House'));
    expect(approvalHost(owner, sw.open)).toEqual({ text: 'House', neutral: false });
  });

  it('nothing is named when signed out or when the owner is unknown', () => {
    const sw = rig(switchGateway(two, homeId));
    expect(approvalHost(null, sw.open)).toBeNull();
    expect(approvalHost(sw.open!.chats, null)).toBeNull();
  });

  it('demo names itself as the demo, not a gateway', () => {
    const sw = rig({ ...two, demo: true });
    expect(approvalHost(sw.open!.chats, sw.open)).toEqual({ text: DEMO_HOST_NAME, neutral: false });
  });

  it('with one gateway saved, the approval still names it', () => {
    const one = saveGateway(emptyBook, { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' });
    const sw = rig(one);
    expect(approvalHost(sw.open!.chats, sw.open)).toEqual({ text: 'Home', neutral: false });
  });
});
