import { describe, expect, it } from 'vitest';

import { emptyBook, parseBook, saveGateway, setAlertId, type GatewayBook } from '../gatewayBook';
import {
  ALERT_NAME_IS_ADDRESS,
  ALERT_NAME_UNFIT,
  alertLabelFor,
  alertLinkTarget,
  changeFrom,
  hostReadiness,
  parseAlertsView,
  parseCapabilities,
  looksLikeAddress,
  versionAtLeast,
} from '../hostAlerts';
import addressVectors from '../../../plugins/hermes/tests/address_vectors.json';

const ID = '0123456789abcdef';

function bookWithAlerts(): GatewayBook {
  let book = saveGateway(emptyBook, { name: 'Home', baseUrl: 'https://home.example', secret: 's', transport: 'dashboard' });
  book = saveGateway(book, { name: 'VPS', baseUrl: 'https://vps.example', secret: 't', transport: 'dashboard' });
  return setAlertId(book, book.gateways[1]!.id, ID);
}

describe('alertLinkTarget', () => {
  it('finds the saved gateway by alert id and keeps a plausible chat id', () => {
    const book = bookWithAlerts();
    expect(alertLinkTarget({ g: ID, s: 'sess_1' }, book)).toEqual({ gatewayId: book.gateways[1]!.id, sessionId: 'sess_1' });
  });
  it('drops a chat id of the wrong shape but still opens the gateway', () => {
    const book = bookWithAlerts();
    expect(alertLinkTarget({ g: ID, s: '../x y' }, book)).toEqual({ gatewayId: book.gateways[1]!.id, sessionId: null });
    expect(alertLinkTarget({ g: ID, s: '..' }, book)).toEqual({ gatewayId: book.gateways[1]!.id, sessionId: null });
  });
  it('a tapped approval alert from another gateway names the saved gateway itself (D121)', () => {
    const book = bookWithAlerts();
    const home = book.gateways[0]!.id;
    expect(alertLinkTarget({ gateway: home, s: 'sess_1' }, book)).toEqual({ gatewayId: home, sessionId: 'sess_1' });
    expect(alertLinkTarget({ gateway: home, s: '../x y' }, book)).toEqual({ gatewayId: home, sessionId: null });
    expect(alertLinkTarget({ gateway: 'gw-gone', s: 'sess_1' }, book)).toHaveProperty('error');
    expect(alertLinkTarget({ gateway: ['a', 'b'] }, book)).toHaveProperty('error');
    // The demo is never a saved gateway to switch to.
    expect(alertLinkTarget({ gateway: 'demo', s: 'sess_1' }, book)).toHaveProperty('error');
  });
  it('refuses an unknown or malformed alert id', () => {
    const book = bookWithAlerts();
    expect(alertLinkTarget({ g: 'fedcba9876543210', s: 'a' }, book)).toHaveProperty('error');
    expect(alertLinkTarget({ g: 'https://evil.example' }, book)).toHaveProperty('error');
    expect(alertLinkTarget({}, book)).toHaveProperty('error');
  });
});

describe('gateway book keeps the alert id', () => {
  it('survives a save round trip and a sign-in again', () => {
    const book = bookWithAlerts();
    const back = parseBook(JSON.stringify(book));
    expect(back.gateways[1]!.alertId).toBe(ID);
    const again = saveGateway(back, { name: 'VPS', baseUrl: 'https://vps.example', secret: 'new', transport: 'dashboard' });
    expect(again.gateways.find((g) => g.baseUrl === 'https://vps.example')!.alertId).toBe(ID);
  });
  it('ignores a malformed stored or offered alert id', () => {
    const book = bookWithAlerts();
    expect(setAlertId(book, book.gateways[0]!.id, 'nope')).toBe(book);
    const raw = JSON.parse(JSON.stringify(book));
    raw.gateways[1].alertId = 'https://x';
    expect(parseBook(JSON.stringify(raw)).gateways[1]!.alertId).toBeUndefined();
  });
});

describe('parsing what the host says', () => {
  it('reads capabilities only from the Pocketgate plugin', () => {
    expect(parseCapabilities({ plugin: 'pocketgate', version: '1.1.0', hermes_version: '1.0.0', input_hooks: true })).toEqual({
      version: '1.1.0',
      hermesVersion: '1.0.0',
      inputHooks: true,
      features: ['alerts'],
    });
    expect(parseCapabilities({ plugin: 'pocketgate', version: '1.1.1', features: ['alerts', 'mute', 3] })?.features).toEqual(['alerts', 'mute']);
    expect(parseCapabilities({ plugin: 'conduit_push' })).toBeNull();
  });
  it('reads mutes, dropping malformed ones', () => {
    const view = parseAlertsView({ mutes: [{ session_id: 's1', until: 100 }, { session_id: '../x', until: 5 }, { session_id: 's2' }] });
    expect(view.mutes).toEqual([{ sessionId: 's1', until: new Date(100_000) }]);
    expect(parseAlertsView({}).mutes).toEqual([]);
  });
  it('reads the alerts view and only an https subscribe address', () => {
    const v = parseAlertsView({
      enabled: true,
      service: 'ntfy',
      ready: true,
      configured: true,
      ntfy: { server: 'https://ntfy.sh', topic: 'pg-abc', token_set: false, subscribe_url: 'https://ntfy.sh/pg-abc' },
      alert_id: ID,
      last: { at: 1700000000, ok: false, error: 'ntfy answered 500.' },
    });
    expect(v.subscribeUrl).toBe('https://ntfy.sh/pg-abc');
    expect(v.last?.error).toBe('ntfy answered 500.');
    expect(v.last?.at?.getTime()).toBe(1700000000000);
    expect(parseAlertsView({ ntfy: { subscribe_url: 'javascript:alert(1)' } }).subscribeUrl).toBeNull();
    expect(parseAlertsView({ ntfy: { subscribe_url: 'http://ntfy.sh/x' } }).subscribeUrl).toBeNull();
    expect(parseAlertsView(null).enabled).toBe(false);
  });
});

describe('host readiness', () => {
  it('asks for the plugin, then for a new enough Hermes', () => {
    expect(hostReadiness(null)).toMatch(/Install the Pocketgate plugin/);
    expect(hostReadiness({ version: '1.1.0', hermesVersion: '0.21.1', inputHooks: false, features: ['alerts'] })).toMatch(/too old/);
    expect(hostReadiness({ version: '1.1.0', hermesVersion: '0.21.1', inputHooks: null, features: ['alerts'] })).toMatch(/0\.21\.1/);
    expect(hostReadiness({ version: '1.1.0', hermesVersion: '1.0.0', inputHooks: true, features: ['alerts'] })).toBeNull();
    expect(hostReadiness({ version: '1.1.0', hermesVersion: '0.0.0', inputHooks: null, features: ['alerts'] })).toBeNull();
  });
  it('compares versions', () => {
    expect(versionAtLeast('0.21.6', '0.21.6')).toBe(true);
    expect(versionAtLeast('v0.22.0', '0.21.6')).toBe(true);
    expect(versionAtLeast('0.21.1', '0.21.6')).toBe(false);
    expect(versionAtLeast(null, '0.21.6')).toBeNull();
  });
});

describe('changeFrom', () => {
  const before = parseAlertsView({ service: 'pushover', label: 'Home', pushover: { app_token_set: true, user_key_set: true } });
  const form = { service: 'pushover' as const, ntfyServer: '', ntfyToken: '', pushoverAppToken: '', pushoverUserKey: '', label: 'Home', nameChat: false };
  it('sends nothing when nothing changed, and never an empty secret', () => {
    expect(changeFrom(before, form)).toEqual({});
  });
  it('sends only what changed', () => {
    expect(changeFrom(before, { ...form, pushoverUserKey: ' ukey ', nameChat: true })).toEqual({ pushover_user_key: 'ukey', name_chat: true });
  });
  it('sends the long-run minutes only when this plugin has them and they changed (D70)', () => {
    expect(changeFrom(before, { ...form, finishedAfterMinutes: 0 })).toEqual({});
    expect(changeFrom(before, { ...form, finishedAfterMinutes: 15 })).toEqual({ finished_after_minutes: 15 });
    expect(changeFrom(before, { ...form, finishedAfterMinutes: undefined })).toEqual({});
  });
});

describe('long-run minutes in the view', () => {
  it('reads whole minutes and treats anything else as off', () => {
    expect(parseAlertsView({ finished_after_minutes: 30 }).finishedAfterMinutes).toBe(30);
    expect(parseAlertsView({}).finishedAfterMinutes).toBe(0);
    expect(parseAlertsView({ finished_after_minutes: 2.5 }).finishedAfterMinutes).toBe(0);
    expect(parseAlertsView({ finished_after_minutes: '30' }).finishedAfterMinutes).toBe(0);
    expect(parseAlertsView({ finished_after_minutes: 9999 }).finishedAfterMinutes).toBe(240);
  });
});

describe('alerts name a gateway, never its address (D99, D105)', () => {
  it('reads URLs, hosts, IPs and this gateway’s host as addresses', () => {
    // Shared with the host plugin's test (plugins/hermes/tests/test_alerts.py), so the two rules cannot drift.
    for (const text of addressVectors.address) {
      expect(looksLikeAddress(text), JSON.stringify(text)).toBe(true);
    }
    for (const text of addressVectors.notAddress) {
      expect(looksLikeAddress(text, 'https://h.example.com'), JSON.stringify(text)).toBe(false);
    }
    expect(looksLikeAddress('Box', 'https://box')).toBe(true);
  });

  it('labels alerts with the saved name, or nothing, never the address', () => {
    expect(alertLabelFor({ name: 'Home', baseUrl: 'https://box.tail1234.ts.net' }, true)).toEqual({ label: 'Home', problem: null });
    expect(alertLabelFor({ name: 'Home', baseUrl: 'https://box.tail1234.ts.net' }, false)).toEqual({ label: '', problem: null });
    // A gateway saved without a name is called by its host: that is never sent.
    const unnamed = alertLabelFor({ name: 'box.tail1234.ts.net', baseUrl: 'https://box.tail1234.ts.net' }, true);
    expect(unnamed.label).toBe('');
    expect(unnamed.problem).toBe(ALERT_NAME_IS_ADDRESS);
    expect(alertLabelFor({ name: 'Ho‮me', baseUrl: 'https://h.example.com' }, true).label).toBe('');
  });

  it('catches Unicode host names, dot look-alikes, spaced IPs, schemes without // and slash paths', () => {
    // Also in the shared vectors; named here so a failure says which kind of address slipped through.
    for (const text of ['пример.рф', '例え.jp', 'box‧ts‧net', '192 168 1 5', '1 2 3 4', 'Home 10 0 0 5', 'http:evil', 'tail1234/box', '10.0.0.5/hermes', 'box.lan/api']) {
      expect(looksLikeAddress(text), text).toBe(true);
    }
    // A slash between words with no dot or digit, and four small numbers after a word, are not addresses.
    for (const text of ['24/7', 'Дом', 'Home · Lab', 'Rack 1 2 3', 'Rack 1 2 3 4', 'Work: lab', 'Dev/Test', 'Home/Office', 'CI/CD', 'TCP/IP', 'and/or']) {
      expect(looksLikeAddress(text), text).toBe(false);
    }
  });

  it('cuts a long label by characters, never through an emoji', () => {
    const name = `${'A'.repeat(39)}\u{1F600}\u{1F600}`;
    expect(alertLabelFor({ name, baseUrl: 'https://h.example.com' }, true).label).toBe(`${'A'.repeat(39)}\u{1F600}`);
  });

  it('a reserved label or a name with a control character is not sent, and says why without calling it an address', () => {
    for (const name of ['This gateway', 'demo (no gateway)', 'Home\tLab', 'Home\nLab']) {
      const got = alertLabelFor({ name, baseUrl: 'https://h.example.com' }, true);
      expect(got.label, JSON.stringify(name)).toBe('');
      expect(got.problem, JSON.stringify(name)).toBe(ALERT_NAME_UNFIT);
    }
  });

  it('sends the saved name as the label, and clears an address a host was given by hand', () => {
    const before = parseAlertsView({ label: 'box.tail1234.ts.net', service: 'ntfy' });
    const form = { service: 'ntfy' as const, ntfyServer: before.ntfyServer, ntfyToken: '', pushoverAppToken: '', pushoverUserKey: '', nameChat: false };
    const unnamed = alertLabelFor({ name: 'box.tail1234.ts.net', baseUrl: 'https://box.tail1234.ts.net' }, true);
    expect(changeFrom(before, { ...form, label: unnamed.label })).toEqual({ label: '' });
    const named = alertLabelFor({ name: 'Home', baseUrl: 'https://box.tail1234.ts.net' }, true);
    expect(changeFrom(before, { ...form, label: named.label })).toEqual({ label: 'Home' });
  });
});
