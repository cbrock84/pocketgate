/**
 * Agents (1.4, D149 recommendation, D150): each Hermes profile on a gateway as an agent with its
 * own ongoing chat.
 *
 * Read in Hermes v1.0 source (read only, never run). The dashboard socket's `profiles.list`
 * (tui_gateway/methods_profiles.py; gateway mode: gateway/session_group_controls.py `_profiles`)
 * gives each profile's `canonical_session` {resolved_id, preview, last_active}: the profile's one
 * ongoing chat, found by its title on the wire. REST `/api/profiles` has no such field. In gateway
 * mode a profile this gateway does not serve is listed "metadata only", without the session
 * fields, and a frame naming it is refused (`profile_mismatch`, gateway/session_controls.py
 * `_sibling_for`); such an agent is listed but cannot be opened (`reachable` false).
 */

import { displayLabel, nameLabel } from './hermesProfiles';
import { oneLine } from './rowPreview';

/**
 * The title Hermes gives every profile's ongoing chat on the wire (bots/roster_probe.py
 * `BOT_CHAT_TITLE`). Used only to find that chat and to keep the title off screen: the app shows the
 * agent's name instead (D150).
 */
export const CANONICAL_CHAT_TITLE = 'Bot Chat';

/** The agent's own ongoing chat, as the roster reports it. */
export interface AgentChat {
  /** The stored id to open: Hermes's `resolved_id`, the newest part of a compressed chat. */
  id: string;
  preview: string | null;
  /** Unix seconds. */
  lastActive: number | null;
}

export interface Agent {
  /** Hermes's own name for the profile; what every request for this agent's chats names. */
  name: string;
  /** What the app shows: the display name when it reads as itself, else the name. */
  label: string;
  /** The profile this gateway's Chats list shows. Its chats need no profile named. */
  isHome: boolean;
  /** False when the gateway lists the profile but does not serve it, so its chat cannot be opened. */
  reachable: boolean;
  /** The ongoing chat, or null when it has none yet (opening it makes one). */
  chat: AgentChat | null;
}

export interface AgentRoster {
  agents: Agent[];
}

const MAX_AGENTS = 50;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const seconds = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

function chatOf(raw: unknown): AgentChat | null {
  const row = obj(raw);
  const id = text(row.resolved_id) ?? text(row.id);
  if (!id) return null;
  const preview = text(row.preview);
  return { id, preview: preview ? oneLine(preview) || null : null, lastActive: seconds(row.last_active) };
}

/**
 * The agents from a `profiles.list` answer. `home` is the profile the dashboard is scoped to
 * (`/api/profiles/active` `current`); when the gateway did not say, the first row is taken, as
 * gateway mode lists its own profile first. The home agent comes first, then agents by their chat's
 * last activity, then the ones that cannot be opened.
 */
export function parseAgentRoster(result: unknown, home: string | null): AgentRoster {
  const rows = obj(result).profiles;
  const list = Array.isArray(rows) ? rows : [];
  const firstName = text(obj(list[0]).name);
  const homeName = home ?? firstName;
  const seen = new Set<string>();
  const agents: Agent[] = [];
  for (const raw of list) {
    const row = obj(raw);
    const name = text(row.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const isHome = name === homeName;
    // Gateway mode leaves the session fields off a profile it does not serve (metadata only).
    const reachable = isHome || 'canonical_session' in row || 'last_session' in row;
    agents.push({
      name,
      label: displayLabel(text(row.display_name)) ?? nameLabel(name),
      isHome,
      reachable,
      chat: reachable ? chatOf(row.canonical_session) : null,
    });
    if (agents.length >= MAX_AGENTS) break;
  }
  agents.sort(
    (a, b) =>
      Number(b.isHome) - Number(a.isHome) ||
      Number(b.reachable) - Number(a.reachable) ||
      (b.chat?.lastActive ?? 0) - (a.chat?.lastActive ?? 0) ||
      a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }),
  );
  return { agents };
}

/** The ongoing chat's id from `session.list {profile, title, include_hidden}`, or null when there is none yet. */
export function canonicalChatId(result: unknown): string | null {
  const rows = obj(result).sessions;
  const first = obj(Array.isArray(rows) ? rows[0] : null);
  return text(first.resolved_id) ?? text(first.session_id) ?? text(first.id);
}

/** A chat title fit to show: never the wire title of an agent's ongoing chat, which shows as the agent's name. */
export function shownTitle(title: string | null | undefined): string | null {
  if (typeof title !== 'string') return null;
  return title.trim() === CANONICAL_CHAT_TITLE ? null : title;
}

/** The line under an agent's name. */
export function agentLine(agent: Agent): string {
  if (!agent.reachable) return 'Not running on this gateway';
  return agent.chat?.preview ?? 'No messages yet';
}
