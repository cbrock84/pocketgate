import { describe, expect, it } from 'vitest';

import { emptyBook, parseBook, saveGateway, setAlertId, type GatewayBook } from '../gatewayBook';
import {
  alertLinkTarget,
  changeFrom,
  hostReadiness,
  parseAlertsView,
  parseCapabilities,
  versionAtLeast,
} from '../hostAlerts';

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
