/**
 * Which Hermes profile each chat belongs to, for chats outside the profile the dashboard is scoped
 * to (1.4 Agents, D150).
 *
 * A Hermes 1.0 dashboard socket is host-scoped (`profile_scope: 'host'`,
 * hermes_cli/web_routers/chat_ws.py). In gateway mode a frame that names `profile` is routed to that
 * profile's connection, which holds its chats and their runtime ids; a frame without it goes to the
 * dashboard's own profile, where the other profile's chat does not exist
 * (gateway/session_controls.py `_sibling_for`). REST session routes take `?profile=` (and PATCH a
 * `profile` field) the same way (hermes_cli/web_routers/sessions.py). So once a chat is bound here,
 * every frame and session route for it names its profile. A chat with no binding is the home
 * profile's and is sent exactly as before.
 */

export class ChatProfiles {
  private readonly bound = new Map<string, string>();

  /** Bind a stored chat to a profile; null (the home profile) removes the binding. */
  bind(storedId: string, profile: string | null): void {
    if (profile) this.bound.set(storedId, profile);
    else this.bound.delete(storedId);
  }

  /** A chat made from another one (a branch) lives in the same profile. */
  inherit(childId: string, parentId: string): void {
    this.bind(childId, this.profileOf(parentId));
  }

  /** The profile a stored chat is bound to, or null for the home profile. */
  profileOf(storedId: string): string | null {
    return this.bound.get(storedId) ?? null;
  }

  /**
   * The profile a socket frame's `session_id` belongs to: a bound stored id (`session.resume`), or a
   * runtime id a bound stored id was resumed to (every later frame). `runtimes` is stored id to runtime id.
   */
  profileForSession(sessionId: string, runtimes: ReadonlyMap<string, string>): string | null {
    const direct = this.bound.get(sessionId);
    if (direct) return direct;
    for (const [stored, runtime] of runtimes) {
      if (runtime !== sessionId) continue;
      const profile = this.bound.get(stored);
      if (profile) return profile;
    }
    return null;
  }

  /** Socket params with `profile` added for a bound chat; a frame that already names one, or names no chat, is unchanged. */
  scope(params: Record<string, unknown>, runtimes: ReadonlyMap<string, string>): Record<string, unknown> {
    if (this.bound.size === 0 || 'profile' in params || typeof params.session_id !== 'string') return params;
    const profile = this.profileForSession(params.session_id, runtimes);
    return profile ? { ...params, profile } : params;
  }

  /** A REST session route with `profile` in its query for a bound chat. */
  path(storedId: string, path: string): string {
    const profile = this.profileOf(storedId);
    if (!profile) return path;
    return `${path}${path.includes('?') ? '&' : '?'}profile=${encodeURIComponent(profile)}`;
  }

  /** A REST body with `profile` added for a bound chat. */
  body<T extends Record<string, unknown>>(storedId: string, body: T): T & { profile?: string } {
    const profile = this.profileOf(storedId);
    return profile ? { ...body, profile } : body;
  }
}
