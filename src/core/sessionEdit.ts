/**
 * Rename and delete a stored chat on a Hermes 1.0 dashboard.
 *
 * From 1.0 the dashboard refuses `PATCH` and `DELETE /api/sessions/{id}` without an edit
 * identity: 409 `client_upgrade_required` (hermes_cli/web_server_sessions.py, tag v1.0.0,
 * 2e0157d). The identity is a request id plus the chat's current revision and generation, read
 * from `GET /api/sessions/{id}/mutation-snapshot`. The rename takes it in its body, the delete in
 * its query. An older dashboard has no snapshot route and takes the plain request.
 */

type Json = Record<string, unknown>;

const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** `expected_generation` is left out when the gateway reports none; the revision is always sent. */
export type EditIdentity = { request_id: string; expected_revision: number; expected_generation?: number };

export type EditSnapshot = { kind: 'stored'; identity: EditIdentity } | { kind: 'absent' } | { kind: 'unreadable' };

export function readEditSnapshot(body: unknown, requestId: string): EditSnapshot {
  const o = obj(body);
  if (o.exists === false) return { kind: 'absent' };
  if (o.exists !== true || !whole(o.runtime_revision)) return { kind: 'unreadable' };
  return {
    kind: 'stored',
    identity: {
      request_id: requestId,
      expected_revision: o.runtime_revision,
      ...(whole(o.runtime_generation) ? { expected_generation: o.runtime_generation } : {}),
    },
  };
}

/** A route with the identity added to its query, as the delete takes it. */
export function withEditIdentity(path: string, identity: EditIdentity): string {
  const query = Object.entries(identity).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return `${path}${path.includes('?') ? '&' : '?'}${query.join('&')}`;
}

/** The chat changed between the snapshot and the edit; nothing was written, so a fresh snapshot may be tried. */
export function editWentStale(status: number | undefined, message: string): boolean {
  return status === 409 && (message === 'revision_conflict' || message === 'stale_generation');
}

/** For a rename whose snapshot says the gateway holds no such chat. */
export const CHAT_GONE = 'Your gateway no longer has this chat. Pull down to refresh the list.';

/** Hermes answers a refused edit with a bare reason code; say it in words. Null for anything else. */
export function editRefusalText(reason: string, edit: 'rename' | 'delete'): string | null {
  switch (reason) {
    case 'session_busy':
      return `The agent is working in this chat, so your gateway can’t ${edit} it yet. Try again once it finishes.`;
    case 'revision_conflict':
    case 'stale_generation':
      return 'This chat changed on your gateway just now. Pull down to refresh, then try again.';
    case 'permission_denied':
    case 'profile_mismatch':
      return `Your sign-in isn’t allowed to ${edit} this chat on your gateway.`;
    case 'not_found':
      // Not a chat that is gone: the snapshot just found it, and Hermes answers a delete of a missing one
      // with 200 `already_absent`. This is a stored chat it can't open again.
      return `Your gateway couldn’t open this chat to ${edit} it, so nothing changed.`;
    case 'session_has_children':
      return `This chat has other chats under it, such as a subagent’s, so your gateway won’t ${edit} it.`;
    case 'unknown_execution':
      return `A reply in this chat was lost when your gateway restarted, and the gateway won’t ${edit} the chat until that reply is cleared. Discard it in the Hermes app, or run hermes sessions discard on the gateway, then try again.`;
    case 'runtime_draining':
    case 'owner_unreachable':
    case 'storage_unavailable':
      return `Your gateway can’t ${edit} this chat right now. Try again in a moment.`;
    case 'runtime_coordination_required':
      return `Your gateway can’t ${edit} this kind of chat from Pocketgate.`;
    case 'request_failed':
      // What a 1.0 gateway answers for a title another chat has (seen live); it gives no other reason.
      return edit === 'rename' ? 'Your gateway didn’t take that name. Another chat may already have it, so try a different one.' : null;
    default:
      return null;
  }
}

export function newEditRequestId(): string {
  return `pg-edit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
