/**
 * Branch a Hermes 1.0 gateway-mode session (`dashboard.sessions: gateway`), D124.
 *
 * Gateway sessions refuse `session.branch` (-32601); their fork is the revision-fenced
 * `session.mutate` with `operation: 'branch'`. Read from hermes-agent v1.0.0 source
 * (tag v1.0.0, 2e0157d), not run against a live gateway:
 *
 * - Params are a closed key set: `session_id`, `request_id`, `expected_revision`,
 *   `operation`, `payload`, and `expected_generation` (tui_gateway/contracts/canonical.py
 *   SessionMutateParams; gateway/session_mutations.py `_FIELDS`). A branch needs
 *   `expected_generation` (persistence/sqlite/authority/_mutation.py, the
 *   delete/rewind/reset/branch/model/compress rule).
 * - The payload takes only `title`, `through_message_id` (an int above 0) and
 *   `mcp_servers` (persistence/authority/runtime.py `_parse_branch`). The id must name an
 *   active row of the chat's current segment, or Hermes refuses `invalid_params`; an
 *   assistant row brings the tool rows that answer it, and only active rows are copied
 *   (persistence/sqlite/authority/_mutation_publish.py `_branch_boundary`,
 *   `branch_in_transaction`). An untitled branch is named after its parent ("Chat #2").
 * - The receipt is `{session_id, operation, revision, execution_generation,
 *   branched_session_id, copied_messages}`, with no title (`mutate_runtime_session`).
 *   The gateway attaches the new chat to the socket that asked (gateway/session_controls.py `mutate`).
 * - A refusal is JSON-RPC code 4001 with message and `data.reason` set to the reason. A
 *   `revision_conflict` or `stale_generation` refusal carries the session's current
 *   `revision` and `execution_generation` in `data`, "so the client retries once without
 *   a re-read" (gateway/session_controls.py `_refusal_data`, `mutate`). Nothing is written
 *   on a refusal, so the retry keeps its request id.
 * - The fences first come from `session.resume`: `revision`, `execution_generation`.
 *
 * `session.mutate` has no regenerate, retry or undo operation (the legacy TUI's `/retry` and
 * `/undo`, tui_gateway/methods_tools.py:730 and 816, are not used here). `rewind` takes the chat
 * back from a message in place (like Replace from here), so Regenerate is a branch before
 * the message, then the message sent again in the new chat, as on legacy sessions.
 */

type Json = Record<string, unknown>;

export interface BranchFences {
  revision: number;
  generation: number;
}

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** The `session.mutate` branch params, or null when the row or a fence is one Hermes would refuse. */
export function branchMutateParams(sessionId: string, requestId: string, fences: BranchFences, throughRowId: number | null): Json | null {
  if (!whole(throughRowId) || throughRowId === 0) return null;
  if (!whole(fences.revision) || !whole(fences.generation)) return null;
  return {
    session_id: sessionId,
    request_id: requestId,
    expected_revision: fences.revision,
    expected_generation: fences.generation,
    operation: 'branch',
    payload: { through_message_id: throughRowId },
  };
}

/** The fences a gateway `session.resume` snapshot carries, or null when either is missing. */
export function snapshotFences(resumed: unknown): BranchFences | null {
  const o = obj(resumed);
  return whole(o.revision) && whole(o.execution_generation) ? { revision: o.revision, generation: o.execution_generation } : null;
}

const STALE = new Set(['revision_conflict', 'stale_generation']);

/** The fresh fences on a stale-fence refusal's `error.data`, or null for any other refusal. */
export function refusalFences(data: unknown): BranchFences | null {
  const o = obj(data);
  if (typeof o.reason !== 'string' || !STALE.has(o.reason)) return null;
  return whole(o.revision) && whole(o.execution_generation) ? { revision: o.revision, generation: o.execution_generation } : null;
}

/** The refusal's reason code: `data.reason`, else the message, which Hermes sets to the same code. */
export function refusalReason(data: unknown, message: string): string {
  const reason = obj(data).reason;
  return typeof reason === 'string' && reason !== '' ? reason : message;
}

/** The new chat's id from a branch receipt, or null when the receipt names none. */
export function branchReceipt(body: unknown): string | null {
  const o = obj(body);
  if (o.operation !== undefined && o.operation !== 'branch') return null;
  return typeof o.branched_session_id === 'string' && o.branched_session_id !== '' ? o.branched_session_id : null;
}

/** What to tell the person when the gateway refused the branch. */
export function branchRefusalText(reason: string): string {
  switch (reason) {
    case 'session_busy':
      return 'The agent is working in this chat, so your gateway can’t copy it yet. Try again once it finishes.';
    case 'invalid_params':
      return 'Your gateway no longer has that part of the chat as you see it: it was compressed or changed. Pull down to reload the chat, then try a newer reply.';
    case 'permission_denied':
      return 'Your gateway didn’t give Pocketgate permission to copy this chat: its sign-in may be missing that permission on this gateway, or the chat belongs to another sign-in. Copy the message into a new chat instead.';
    case 'unknown_execution':
      return 'A reply in this chat was lost when your gateway restarted, and the gateway won’t copy the chat until that reply is cleared. Discard it in the Hermes app, or run hermes sessions discard on the gateway, then try again.';
    case 'runtime_draining':
      return 'Your gateway is restarting, so it can’t copy this chat right now. Try again in a moment.';
    case 'runtime_coordination_required':
      return 'Your gateway can’t branch this kind of chat, such as one that came from a messaging app or uses editor tools. Copy the message into a new chat instead.';
    case 'not_found':
      return 'Your gateway no longer has this chat. Pull down on the Chats list to refresh it.';
    case 'revision_conflict':
    case 'stale_generation':
      return 'This chat changed on the gateway while the new chat was being made. Pull down to reload it, then try again.';
    case 'unknown_method':
      return 'This gateway can’t branch chats. Copy the message into a new chat instead.';
    default:
      return 'Your gateway didn’t make the new chat. Try again, or pull down to reload the chat first.';
  }
}

/** Refusals a second try would get again: Branch is then hidden for that chat. */
export function refusalStopsBranching(reason: string): boolean {
  return reason === 'permission_denied' || reason === 'runtime_coordination_required' || reason === 'unknown_method';
}

/** Said when the part of the chat to copy has no active stored row: Hermes copies only those. */
export const NO_ROW_TO_COPY =
  'That part of the chat was compressed or removed on your gateway, so it can’t be copied from there. Try a newer reply, or copy the message into a new chat.';

/** A request id for one branch; a retry after a stale-fence refusal reuses it. */
export function newBranchRequestId(): string {
  return `pg-branch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
