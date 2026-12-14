/**
 * Hermes profiles on one gateway (1.3, D116), read-only.
 *
 * A Hermes host can run several profiles, each with its own config, skills and chats. The
 * dashboard lists them (`GET /api/profiles`, hermes_cli/web_routers/profiles.py, Hermes v1.0.0),
 * says which profile it is scoped to (`GET /api/profiles/active` → `current`), and counts each
 * profile's chats (`GET /api/profiles/sessions?profile=all&limit=0` → `profile_totals`). The
 * Chats list shows the profile the dashboard is scoped to; other profiles' chats are not opened
 * from the phone yet (D116), so this module only describes the roster.
 */

import { revealHidden } from './hiddenText';
import { hasControlCharacter, mixedScript } from './gatewayNames';

export interface HermesProfile {
  /** Hermes's own name for the profile (`hermes -p <name>`). */
  name: string;
  /** What Settings shows: the display name when it is safe to show, else the name. */
  label: string;
  isDefault: boolean;
  model: string | null;
  /** The profile the dashboard is scoped to, whose chats the Chats list shows. */
  shownInChats: boolean;
  /** Chats with at least one message, when the gateway counted them. */
  chats?: number;
}

export interface ProfileRoster {
  profiles: HermesProfile[];
  /** The profile the Chats list shows, or null when the gateway did not say. */
  shown: string | null;
}

/** A roster is short; a gateway that sends more is cut off rather than drawn in full. */
const MAX_PROFILES = 50;
const LABEL_MAX = 40;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** A display name that reads as itself: no hidden characters, no line breaks, no Latin mixed with look-alike letters. */
function safeLabel(raw: string | null): string | null {
  if (!raw || raw.length > LABEL_MAX) return null;
  if (revealHidden(raw).hidden > 0 || hasControlCharacter(raw) || mixedScript(raw)) return null;
  return raw;
}

/** The profile's own name, with any hidden character shown as a marker rather than dropped. */
function nameLabel(name: string): string {
  const shown = revealHidden(name).text;
  return shown.length > LABEL_MAX ? `${shown.slice(0, LABEL_MAX - 1)}…` : shown;
}

/**
 * The roster from the three answers; `active` and `totals` may be null when their routes
 * failed or are missing. The profile the Chats list shows comes first, then the default, then by name.
 */
export function parseProfileRoster(list: unknown, active: unknown, totals: unknown): ProfileRoster {
  const rows = obj(list).profiles;
  const current = text(obj(active).current);
  const counts = obj(obj(totals).profile_totals);
  const seen = new Set<string>();
  const profiles: HermesProfile[] = [];
  for (const raw of Array.isArray(rows) ? rows : []) {
    const row = obj(raw);
    const name = text(row.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const count = counts[name];
    const profile: HermesProfile = {
      name,
      label: safeLabel(text(row.display_name)) ?? nameLabel(name),
      isDefault: row.is_default === true,
      model: text(row.model) ? revealHidden(text(row.model)!).text : null,
      shownInChats: current !== null && name === current,
    };
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) profile.chats = Math.floor(count);
    profiles.push(profile);
    if (profiles.length >= MAX_PROFILES) break;
  }
  profiles.sort(
    (a, b) =>
      Number(b.shownInChats) - Number(a.shownInChats) ||
      Number(b.isDefault) - Number(a.isDefault) ||
      a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
  );
  const shown = profiles.find((p) => p.shownInChats)?.name ?? null;
  return { profiles, shown };
}

/** The second line of a profile's row in Settings. */
export function profileLine(p: HermesProfile): string {
  const parts: string[] = [];
  if (p.isDefault) parts.push('Default');
  if (p.shownInChats) parts.push('Shown in Chats');
  if (p.chats !== undefined) parts.push(p.chats === 1 ? '1 chat' : `${p.chats} chats`);
  if (p.model) parts.push(p.model);
  return parts.join(' · ');
}
