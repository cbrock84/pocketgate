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
import { hasControlCharacter, reservedName } from './gatewayNames';
import { revealHidden } from './hiddenText';
import { firstCharacters } from './textCut';
import { hostName } from './tailnet';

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

const NOT_SAVED = 'This alert came from a gateway that is not saved on this device.';

export type AlertLinkTarget = { gatewayId: string; sessionId: string | null } | { error: string };

/**
 * Where a tapped alert link (`pocketgate://alert?g=<alert id>&s=<session>`), or a
 * tapped approval alert from a gateway that is not open (`?gateway=<saved id>`), may go.
 * Anyone who can publish to the topic can forge one, so it only ever navigates:
 * to a saved gateway whose plugin uses that alert id, and to a chat id of a
 * plausible shape (the chat screen then loads it from that gateway). It never
 * carries an address, a key, or an action.
 */
export function alertLinkTarget(params: Record<string, string | string[] | undefined>, book: GatewayBook): AlertLinkTarget {
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : null);
  const g = one(params.g);
  const s = one(params.s);
  // A tapped approval alert (D121) names its saved gateway by id: `/alert?gateway=<id>&s=<session>`.
  const id = one(params.gateway);
  if (id !== null) {
    const saved = book.gateways.find((x) => x.id === id);
    if (!saved) return { error: NOT_SAVED };
    return { gatewayId: saved.id, sessionId: s && SESSION_ID.test(s) ? s : null };
  }
  if (!g || !ALERT_ID.test(g)) return { error: 'This alert link is not one Pocketgate made.' };
  const gateway = book.gateways.find((x) => x.alertId === g);
  if (!gateway) return { error: NOT_SAVED };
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

/**
 * Whether text reads as an address (D99, D105): a URL, an email-style
 * user@host, a scheme with or without `//` (`http:box`), an IP address, dotted
 * or spaced (`192 168 1 5`), `localhost`, a dotted host name such as
 * `box.tail1234.ts.net` in any script (`пример.рф`), a name with a port such
 * as `nas:8642`, a slash path with a dot or digit such as `tail1234/box`, or this gateway's own
 * host. Alerts pass through ntfy or Pushover and Apple and show on the Lock
 * Screen, so a name that reads as one is never put in them.
 *
 * The text is NFKC-normalized and fullwidth forms folded first, and every dot
 * look-alike (`box．ts．net`, `box‧ts‧net`, `box·ts·net`) read as a dot, so
 * each reads as what it looks like. For the host tests, a letter, digit or mark
 * outside ASCII stands for a letter, so an internationalized host is caught
 * like an ASCII one. The text is split on every character a host name cannot
 * hold, and each piece is tested, so no punctuation (`<box.ts.net>`,
 * `box.ts.net,home`, `Home:box.ts.net`) hides one. The host plugin applies the
 * same rule (`looks_like_address` in plugins/hermes/pocketgate/pocketgate_alerts.py);
 * both are tested against plugins/hermes/tests/address_vectors.json.
 */
export function looksLikeAddress(text: string, baseUrl?: string): boolean {
  const t = foldForAddress(text).trim();
  if (t === '') return false;
  if (t.includes('://') || t.includes('@')) return true;
  if (SCHEME.test(t)) return true;
  if (IPV4_IN_TEXT.test(t) || spacedIpv4(t)) return true;
  // Letters, digits and marks of every script read as host characters.
  const h = t.replace(/[^\u0000-\u007f]/gu, (c) => (/[\p{L}\p{N}\p{M}]/u.test(c) ? 'x' : c));
  for (const token of h.split(/[^a-z0-9.:%[\]-]+/)) {
    if (tokenIsAddress(token)) return true;
  }
  if (slashPath(h)) return true;
  if (baseUrl) {
    const host = hostName(baseUrl);
    if (host !== '' && t.includes(host)) return true;
  }
  return false;
}

/**
 * Characters that draw as a dot on the line or raised, read as one: the
 * ideographic, halfwidth and Armenian, Arabic and Syriac full stops, the
 * middle dot and its Greek, katakana and word-separator forms, the
 * hyphenation point (U+2027), the bullet and dot operators, and the Vai and
 * Lisu full stops. NFKC already folds the one dot leader and the small and
 * fullwidth full stops.
 */
const DOT_LIKE = /[\u00b7\u0387\u0589\u06d4\u0701\u0702\u2027\u2219\u22c5\u2e31\u2e33\u30fb\u3002\uff61\ua4f8\ua60e]/gu;

/** NFKC, fullwidth ASCII folded to ASCII, dot look-alikes read as dots, lower case. */
function foldForAddress(text: string): string {
  let t = text;
  try {
    t = t.normalize('NFKC');
  } catch {
    // A runtime without normalization still gets the fullwidth fold below.
  }
  return t
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(DOT_LIKE, '.')
    .toLowerCase();
}

/** Four dotted numbers that are not part of a longer dotted run (a version such as 1.2.3.4.5), a trailing dot allowed. */
const IPV4_IN_TEXT = /(?:^|[^0-9.])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?=$|[^0-9.]|\.(?:$|[^0-9]))/;
const IPV4 = /^[0-9]{1,3}(?:\.[0-9]{1,3}){3}$/;
const IPV6 = /^\[?[0-9a-f:.]+(?:%[a-z0-9]+)?\]?(?::[0-9]+)?$/;
const HOST = /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const LABEL_PORT = /^[a-z][a-z0-9-]*:[0-9]{1,5}$/;
/** A URL scheme and its colon, `//` or not, followed by more (`http:box`); "Work: http" is not one. */
const SCHEME = /(?:^|[^a-z0-9+.-])(?:https?|wss?|ftps?|sftp|ssh|file|smb|afp|nfs|vnc|rdp|telnet|mailto):[^ \t\n\r\f\v]/;
const SPACES = /[ \t\n\r\f\v]+/;

/**
 * Exactly four numbers of up to 255 in a row, apart only by spaces, read as an
 * IP address when one of them is over 9 (`192 168 1 5`, `Home 10 0 0 5`) or
 * they are the whole name (`1 2 3 4`). Five or more is not an address, and
 * neither are four small numbers after a word (`Rack 1 2 3 4`).
 */
function spacedIpv4(t: string): boolean {
  const words = t.split(SPACES).filter((w) => w !== '');
  let run: number[] = [];
  for (const word of [...words, '']) {
    if (/^[0-9]{1,3}$/.test(word) && Number(word) <= 255) {
      run.push(Number(word));
      continue;
    }
    if (run.length === 4 && (run.some((n) => n > 9) || words.length === 4)) return true;
    run = [];
  }
  return false;
}

/**
 * A path of at least two parts of two or more host characters, one with a
 * letter and one with a dot or digit (`tail1234/box`, `nas/vm2`); `24/7`,
 * `Dev/Test`, `CI/CD` and `and/or` are not. A slash between two plain words
 * reads the same whether it names a host or not, so only a part shaped like a
 * host or an address counts.
 */
function slashPath(t: string): boolean {
  for (const piece of t.split(/[^a-z0-9./-]+/)) {
    if (!piece.includes('/')) continue;
    const parts = piece
      .split('/')
      .map((p) => p.replace(/^[.-]+|[.-]+$/g, ''))
      .filter((p) => p !== '');
    if (parts.length >= 2 && parts.every((p) => p.length >= 2) && parts.some((p) => /[a-z]/.test(p)) && parts.some((p) => /[0-9.]/.test(p))) return true;
  }
  return false;
}

function tokenIsAddress(token: string): boolean {
  const w = token.replace(/^[.-]+|[.-]+$/g, '');
  if (w === '') return false;
  // IPv6, bracketed or not: hex groups and at least two colons.
  if (IPV6.test(w) && (w.match(/:/g) ?? []).length >= 2 && /[0-9a-f]/.test(w)) return true;
  if (LABEL_PORT.test(w)) return true;
  for (const piece of w.split(/[:[\]]+/)) {
    const p = piece.replace(/^[.-]+|[.-]+$/g, '');
    if (p === 'localhost' || p.endsWith('.localhost')) return true;
    if (IPV4.test(p) || HOST.test(p)) return true;
  }
  return false;
}

/**
 * Why a gateway's saved name must not be shown as its name (D105, D111), or
 * null: `address` when it reads as one (`looksLikeAddress`, including this
 * gateway's own host); `unfit` when it holds hidden or control characters (a
 * tab or line break included), or is one of the labels shown in place of a
 * name ("This gateway", "Demo (no gateway)", in any case).
 */
export function nameProblem(name: string, baseUrl: string): 'address' | 'unfit' | null {
  if (looksLikeAddress(name, baseUrl)) return 'address';
  if (revealHidden(name).hidden > 0 || hasControlCharacter(name) || reservedName(name)) return 'unfit';
  return null;
}

/** Whether a gateway's saved name must not be shown as its name (`nameProblem`). Alerts send nothing then; approvals say "This gateway". */
export function nameUnfitToShow(name: string, baseUrl: string): boolean {
  return nameProblem(name, baseUrl) !== null;
}

export const ALERT_NAME_IS_ADDRESS =
  'This gateway’s name reads as an address. Rename it in Settings to name it in alerts: alerts never show a gateway’s address.';

export const ALERT_NAME_UNFIT =
  'This gateway’s name has hidden characters or line breaks, or is a label Pocketgate uses itself. Rename it in Settings to name it in alerts.';

/**
 * The gateway label the host plugin puts in alerts: this gateway's saved name,
 * or nothing (D99). Never its address, and never a name that reads as one,
 * which is what a gateway saved without a name is called (its host name).
 */
export function alertLabelFor(gateway: { name: string; baseUrl: string }, on: boolean): { label: string; problem: string | null } {
  const name = gateway.name.trim();
  const kind = nameProblem(name, gateway.baseUrl);
  const problem = kind === 'address' ? ALERT_NAME_IS_ADDRESS : kind === 'unfit' ? ALERT_NAME_UNFIT : null;
  // Cut by characters, so an emoji at the end is kept whole or left out, never split.
  return { label: on && !problem ? firstCharacters(name, 40) : '', problem };
}
