/**
 * Alerts while Pocketgate is closed (D59): what the app reads from, and writes
 * to, the Pocketgate plugin on the owner's Hermes host, and what a tapped alert
 * link may do.
 *
 * The plugin sends the alerts itself, to the owner's own ntfy topic or Pushover
 * account. The phone only sets it up. Secrets go to the host and never come
 * back: the host answers "set" or "not set".
 */

import type { GatewayBook } from './gatewayBook';

export type AlertService = 'ntfy' | 'pushover' | '';

export interface HostAlertsCapabilities {
  version: string;
  hermesVersion: string | null;
  /** Whether this Hermes has the hooks the plugin needs; null when the host could not say. */
  inputHooks: boolean | null;
  /** What this plugin version can do: "alerts", "mute" from 1.1.1 (D87), "finished" from 1.2.0 (D70). */
  features: string[];
}

/** A chat whose alerts the host holds until `until` (D87). */
export interface HostMute {
  sessionId: string;
  until: Date;
}

export interface HostAlertsLast {
  at: Date | null;
  ok: boolean;
  error: string | null;
  test: boolean;
}

export interface HostAlertsView {
  enabled: boolean;
  service: AlertService;
  ready: boolean;
  configured: boolean;
  ntfyServer: string;
  ntfyTopic: string;
  ntfyTokenSet: boolean;
  subscribeUrl: string | null;
  pushoverAppTokenSet: boolean;
  pushoverUserKeySet: boolean;
  alertId: string | null;
  label: string;
  nameChat: boolean;
  delaySeconds: number;
  /** Alert when a run that took at least this many minutes ends; 0 = off (D70, plugin 1.2.0). */
  finishedAfterMinutes: number;
  last: HostAlertsLast | null;
  mutes: HostMute[];
}

/** A change to send. Secret fields are sent only when the person typed one. */
export interface HostAlertsChange {
  enabled?: boolean;
  service?: AlertService;
  ntfy_server?: string;
  ntfy_token?: string;
  pushover_app_token?: string;
  pushover_user_key?: string;
  label?: string;
  name_chat?: boolean;
  finished_after_minutes?: number;
  rotate_topic?: boolean;
  /** Hold this chat's alerts for this many seconds; the host caps it at a day. */
  mute?: { session_id: string; seconds: number };
  unmute?: string;
}

export interface HostAlertsSource {
  /** null when the host has no Pocketgate plugin (404). */
  capabilities(): Promise<HostAlertsCapabilities | null>;
  get(): Promise<HostAlertsView>;
  update(change: HostAlertsChange): Promise<HostAlertsView>;
  sendTest(): Promise<HostAlertsView>;
}

/** Choices for "done" alerts, in minutes; 0 is off. The plugin takes 0 to 240. */
export const FINISHED_CHOICES = [0, 5, 15, 30, 60] as const;
const MAX_FINISHED_MINUTES = 240;

/** The oldest Hermes whose hooks the plugin was read against (D59). */
export const MIN_HERMES = '0.21.6';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export function parseCapabilities(raw: unknown): HostAlertsCapabilities | null {
  const o = obj(raw);
  if (o.plugin !== 'pocketgate') return null;
  return {
    version: str(o.version) ?? '0',
    hermesVersion: str(o.hermes_version),
    inputHooks: typeof o.input_hooks === 'boolean' ? o.input_hooks : null,
    features: Array.isArray(o.features) ? o.features.filter((f): f is string => typeof f === 'string') : ['alerts'],
  };
}

const ALERT_ID = /^[a-f0-9]{16}$/;

export function parseAlertsView(raw: unknown): HostAlertsView {
  const o = obj(raw);
  const ntfy = obj(o.ntfy);
  const po = obj(o.pushover);
  const last = o.last === null || o.last === undefined ? null : obj(o.last);
  const service = o.service === 'ntfy' || o.service === 'pushover' ? o.service : '';
  const subscribe = str(ntfy.subscribe_url);
  const at = last && typeof last.at === 'number' && Number.isFinite(last.at) ? new Date(last.at * 1000) : null;
  return {
    enabled: o.enabled === true,
    service,
    ready: o.ready === true,
    configured: o.configured === true,
    ntfyServer: str(ntfy.server) ?? 'https://ntfy.sh',
    ntfyTopic: str(ntfy.topic) ?? '',
    ntfyTokenSet: ntfy.token_set === true,
    // Only ever open an https address the host gave.
    subscribeUrl: subscribe && /^https:\/\/[^\s/]+\/[A-Za-z0-9_-]+$/.test(subscribe) ? subscribe : null,
    pushoverAppTokenSet: po.app_token_set === true,
    pushoverUserKeySet: po.user_key_set === true,
    alertId: typeof o.alert_id === 'string' && ALERT_ID.test(o.alert_id) ? o.alert_id : null,
    label: str(o.label) ?? '',
    nameChat: o.name_chat === true,
    delaySeconds: typeof o.delay_seconds === 'number' && Number.isFinite(o.delay_seconds) ? o.delay_seconds : 8,
    finishedAfterMinutes:
      typeof o.finished_after_minutes === 'number' && Number.isInteger(o.finished_after_minutes) && o.finished_after_minutes > 0
        ? Math.min(o.finished_after_minutes, MAX_FINISHED_MINUTES)
        : 0,
    last: last ? { at, ok: last.ok === true, error: str(last.error), test: last.test === true } : null,
    mutes: parseMutes(o.mutes),
  };
}

function parseMutes(raw: unknown): HostMute[] {
  if (!Array.isArray(raw)) return [];
  const out: HostMute[] = [];
  for (const m of raw) {
    const o = obj(m);
    if (typeof o.session_id !== 'string' || !SESSION_ID.test(o.session_id)) continue;
    if (typeof o.until !== 'number' || !Number.isFinite(o.until)) continue;
    out.push({ sessionId: o.session_id, until: new Date(o.until * 1000) });
  }
  return out;
}

/** Compare dotted versions; non-numeric parts count as 0. */
export function versionAtLeast(version: string | null, min: string): boolean | null {
  if (!version) return null;
  const parts = (v: string) => v.replace(/^v/, '').split(/[.+-]/).slice(0, 3).map((p) => Number.parseInt(p, 10) || 0);
  const a = parts(version);
  const b = parts(min);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/**
 * Whether this host can send alerts at all, and if not, the sentence to show.
 * A "0.0.0" version is a source checkout and says nothing, so the hook flag decides.
 */
export function hostReadiness(caps: HostAlertsCapabilities | null): string | null {
  if (!caps) return 'Install the Pocketgate plugin on your gateway first.';
  if (caps.inputHooks === false) return `This Hermes is too old for alerts. Update it to ${MIN_HERMES} or later.`;
  if (caps.inputHooks === null && versionAtLeast(caps.hermesVersion, MIN_HERMES) === false && caps.hermesVersion !== '0.0.0') {
    return `This Hermes (${caps.hermesVersion}) is too old for alerts. Update it to ${MIN_HERMES} or later.`;
  }
  return null;
}

/** The install command, pinned to the release that carries this plugin version. */
export function installCommand(commit: string): string {
  return `hermes plugins install cbrock84/pocketgate/plugins/hermes/pocketgate --ref ${commit} --enable`;
}

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type AlertLinkTarget = { gatewayId: string; sessionId: string | null } | { error: string };

/**
 * Where a tapped alert link (`pocketgate://alert?g=<alert id>&s=<session>`) may go.
 * Anyone who can publish to the topic can forge one, so it only ever navigates:
 * to a saved gateway whose plugin uses that alert id, and to a chat id of a
 * plausible shape (the chat screen then loads it from that gateway). It never
 * carries an address, a key, or an action.
 */
export function alertLinkTarget(params: Record<string, string | string[] | undefined>, book: GatewayBook): AlertLinkTarget {
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : null);
  const g = one(params.g);
  const s = one(params.s);
  if (!g || !ALERT_ID.test(g)) return { error: 'This alert link is not one Pocketgate made.' };
  const gateway = book.gateways.find((x) => x.alertId === g);
  if (!gateway) return { error: 'This alert came from a gateway that is not saved on this device.' };
  return { gatewayId: gateway.id, sessionId: s && SESSION_ID.test(s) ? s : null };
}

/** Only the fields the person changed, with secrets sent only when typed. */
export function changeFrom(before: HostAlertsView, form: {
  service: AlertService;
  ntfyServer: string;
  ntfyToken: string;
  pushoverAppToken: string;
  pushoverUserKey: string;
  label: string;
  nameChat: boolean;
  /** Left out when this plugin has no "finished" feature. */
  finishedAfterMinutes?: number;
}): HostAlertsChange {
  const change: HostAlertsChange = {};
  if (form.service !== before.service) change.service = form.service;
  const server = form.ntfyServer.trim().replace(/\/+$/, '');
  if (form.service === 'ntfy' && server && server !== before.ntfyServer) change.ntfy_server = server;
  if (form.ntfyToken.trim()) change.ntfy_token = form.ntfyToken.trim();
  if (form.pushoverAppToken.trim()) change.pushover_app_token = form.pushoverAppToken.trim();
  if (form.pushoverUserKey.trim()) change.pushover_user_key = form.pushoverUserKey.trim();
  if (form.label.trim() !== before.label) change.label = form.label.trim();
  if (form.nameChat !== before.nameChat) change.name_chat = form.nameChat;
  if (form.finishedAfterMinutes !== undefined && form.finishedAfterMinutes !== before.finishedAfterMinutes) {
    change.finished_after_minutes = form.finishedAfterMinutes;
  }
  return change;
}
