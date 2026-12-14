import { describe, expect, it } from 'vitest';

import { approvalHost, DEMO_HOST_NAME, gatewayNameForApproval, HOST_NAME_MAX, hostWhileShown, mixedScript, NEUTRAL_HOST_NAME, ownerForScope, type ScopedOwner } from '../approvalHost';
import { chatScope, emptyBook, forgetGateway, renameGateway, saveGateway, switchGateway, type GatewayBook } from '../gatewayBook';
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

  it('reserved labels are never shown as a saved name, in any case', () => {
    for (const name of ['This gateway', 'this GATEWAY', '  This  gateway ', 'Demo (no gateway)', 'DEMO (NO GATEWAY)', 'Тhis gateway']) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://h.example.com' }), name).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
    }
  });

  it('a name with a tab, a newline or another control character is not shown', () => {
    for (const name of ['Home\tLab', 'Home\nLab', 'Home\rLab', 'Home\u0007']) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://h.example.com' }).neutral, JSON.stringify(name)).toBe(true);
    }
  });

  it('a word mixing Latin with Cyrillic or Greek letters reads "This gateway"', () => {
    // "Home" with a Cyrillic о, and with a Greek ο: each looks exactly like "Home". Also beside another word.
    for (const name of ['H\u043eme', 'H\u03bfme', 'Lab H\u043eme', 'H\u043eme-Lab']) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://h.example.com' }), name).toEqual({ text: NEUTRAL_HOST_NAME, neutral: true });
    }
    // One script per word is shown, even with words in two scripts ("Дом Mac", "Мой NAS", "Σπίτι NAS", "Lab α").
    for (const name of [
      '\u0414\u043e\u043c',
      '\u03a3\u03c0\u03af\u03c4\u03b9',
      'Home \u5bb6',
      'Caf\u00e9 2',
      '\u0414\u043e\u043c Mac',
      '\u041c\u043e\u0439 NAS',
      '\u03a3\u03c0\u03af\u03c4\u03b9 NAS',
      'Lab \u03b1',
      'Lab \u0414\u043e\u043c',
      'NAS (\u0434\u043e\u043c)',
    ]) {
      expect(gatewayNameForApproval({ name, baseUrl: 'https://h.example.com' }).neutral, name).toBe(false);
    }
    expect(mixedScript('H\u043eme')).toBe(true);
    expect(mixedScript('Home')).toBe(false);
    expect(mixedScript('\u0414\u043e\u043c Mac')).toBe(false);
  });

  it('a long name is cut by characters a person sees, never through an emoji', () => {
    const name = `${'A'.repeat(HOST_NAME_MAX - 2)}\u{1F600}\u{1F600}\u{1F600}`;
    const shown = gatewayNameForApproval({ name, baseUrl: 'https://h.example.com' }).text;
    expect(shown).toBe(`${'A'.repeat(HOST_NAME_MAX - 2)}\u{1F600}…`);
    // No lone surrogate is left behind.
    expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(shown)).toBe(false);
    // Forty emoji fit in forty: counted as characters, not UTF-16 units.
    expect(gatewayNameForApproval({ name: '\u{1F600}'.repeat(HOST_NAME_MAX), baseUrl: 'https://h.example.com' }).text).toBe('\u{1F600}'.repeat(HOST_NAME_MAX));
    // A flag is two code points but one character to a person: kept whole or left out, never split.
    const flag = '\u{1F1EF}\u{1F1F5}';
    const withFlag = gatewayNameForApproval({ name: `${'B'.repeat(HOST_NAME_MAX - 2)}${flag}${flag}${flag}`, baseUrl: 'https://h.example.com' }).text;
    expect(withFlag).toBe(`${'B'.repeat(HOST_NAME_MAX - 2)}${flag}…`);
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

function rig(initial: GatewayBook, onPublish: (open: Opened | null) => void = () => undefined) {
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
      publish: (_book, open) => onPublish(open),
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

  it('names and stores are published together: the owner taken from one publish is named only while that gateway is open', async () => {
    const published: (Opened | null)[] = [];
    const sw = rig(switchGateway(two, homeId), (open) => published.push(open));
    const first = published.at(-1)!;
    // The provider hands each published open gateway to approvalHost as it is (`state.open`).
    expect(approvalHost(first.chats, published.at(-1)!)).toEqual({ text: 'Home', neutral: false });
    await sw.commit((b) => renameGateway(b, homeId, 'House'));
    // A rename publishes a new target with the same store: the name follows, the owner still matches.
    expect(published.at(-1)!.chats).toBe(first.chats);
    expect(approvalHost(first.chats, published.at(-1)!)).toEqual({ text: 'House', neutral: false });
    await sw.commit((b) => switchGateway(b, vpsId));
    expect(approvalHost(first.chats, published.at(-1)!)).toBeNull();
  });

  it('with one gateway saved, the approval still names it', () => {
    const one = saveGateway(emptyBook, { name: 'Home', baseUrl: 'https://home.ts.net', secret: 'k1', transport: 'api' });
    const sw = rig(one);
    expect(approvalHost(sw.open!.chats, sw.open)).toEqual({ text: 'Home', neutral: false });
  });
});

describe('ownerForScope: a chat pane keeps the store of the gateway it was opened for', () => {
  it('the same gateway keeps naming its approvals, even reopened on a new store', async () => {
    const sw = rig(switchGateway(two, homeId));
    let pin: ScopedOwner<object> = ownerForScope(null, chatScope(sw.saved), sw.open!.chats);
    expect(approvalHost(pin.owner, sw.open)).toEqual({ text: 'Home', neutral: false });
    await sw.commit((b) => renameGateway(b, homeId, 'House'));
    pin = ownerForScope(pin, chatScope(sw.saved), sw.open!.chats);
    expect(approvalHost(pin.owner, sw.open)).toEqual({ text: 'House', neutral: false });
    // The same gateway and address on a fresh store (its connection reopened): the pane follows it.
    const fresh = { dispose: () => undefined };
    pin = ownerForScope(pin, chatScope(sw.saved), fresh);
    expect(pin.owner).toBe(fresh);
  });

  it('a pane still on screen after a switch keeps the old store, so its approval is named after no one and not shown', async () => {
    const sw = rig(switchGateway(two, homeId));
    let pin: ScopedOwner<object> = ownerForScope(null, chatScope(sw.saved), sw.open!.chats);
    const fromHome = pin.owner;
    await sw.commit((b) => switchGateway(b, vpsId));
    pin = ownerForScope(pin, chatScope(sw.saved), sw.open!.chats);
    expect(pin.owner).toBe(fromHome);
    expect(approvalHost(pin.owner, sw.open)).toBeNull();
    // Still not, however many renders follow.
    pin = ownerForScope(pin, chatScope(sw.saved), sw.open!.chats);
    expect(approvalHost(pin.owner, sw.open)).toBeNull();
  });

  it('a forget that opens the next gateway leaves the pane unnamed', async () => {
    const sw = rig(switchGateway(two, homeId));
    let pin: ScopedOwner<object> = ownerForScope(null, chatScope(sw.saved), sw.open!.chats);
    await sw.commit((b) => forgetGateway(b, homeId));
    pin = ownerForScope(pin, chatScope(sw.saved), sw.open!.chats);
    expect(approvalHost(pin.owner, sw.open)).toBeNull();
  });
});

describe('hostWhileShown: the sheet keeps the name it opened with while it slides away', () => {
  it('follows the live name while the approval is on screen (a rename shows at once)', () => {
    expect(hostWhileShown('Home', 'House', true)).toBe('House');
  });

  it('keeps the last name while the sheet leaves, even once the live one is another gateway’s or none', () => {
    expect(hostWhileShown('Home', 'VPS', false)).toBe('Home');
    expect(hostWhileShown('Home', '', false)).toBe('Home');
  });
});
