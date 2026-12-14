/**
 * Edit and resend (roadmap 1.2, D75): by default a fork, a new chat that keeps
 * everything before the edited message and leaves the original untouched.
 * "Replace from here" rewrites the original chat from that message on, behind a
 * confirm, on Hermes 1.0 hosts only.
 *
 * Hermes `session.branch {session_id, count}` copies the first `count` visible
 * rows: user and assistant rows with text, counted over the display transcript
 * including compacted turns (tui_gateway/methods_session_branch.py,
 * _visible_branch_history). `prompt.submit` with `truncate_before_row_id` and
 * `confirm_truncate` cuts the chat before that user row
 * (tui_gateway/methods_prompt.py). Both read from hermes-agent v1.0.0 source.
 */

import type { ChatItem } from './transcript';

export interface TranscriptRow {
  /** The stored row id; null when the row came without one. */
  rowId: number | null;
  role: string;
  text: string;
  /** A timeline marker Hermes stores as a user row (`display_kind`): copied by a branch, never a message the person typed. */
  marker?: boolean;
  /**
   * Whether the row is still active, when the gateway says (Hermes 1.0 rows carry `active`; a
   * compressed-away row reads 0). A gateway-mode branch copies only active rows (D124).
   */
  active?: boolean;
}

/**
 * Which stored row the person is editing. A message read from the gateway
 * carries its row id; one sent in this app since the chat loaded does not, so
 * it is found by its place counted from the newest message.
 */
export type EditTarget = { rowId: number } | { fromEnd: number };

export interface TurnAddress {
  /** Rows a branch copies: every visible row before the edited message. */
  count: number;
  /** The edited user message's stored row, for Replace from here. */
  rowId: number | null;
  /** The last row shown before the edited message, for a gateway-mode branch; null when it has no active stored row (D124). */
  beforeRowId: number | null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof obj(part).text === 'string' ? (obj(part).text as string) : ''))
      .join('');
  }
  return '';
}

/** Rows from `GET /api/sessions/{id}/messages?include_compacted=true&order=oldest`. */
export function parseTranscriptRows(body: unknown): TranscriptRow[] {
  const rows = obj(body).messages;
  return (Array.isArray(rows) ? rows : []).map((r) => {
    const o = obj(r);
    const row: TranscriptRow = {
      rowId: typeof o.id === 'number' && Number.isInteger(o.id) && o.id > 0 ? o.id : null,
      role: typeof o.role === 'string' ? o.role : '',
      text: textOf(o.content ?? o.text),
    };
    if (typeof o.display_kind === 'string' && o.display_kind !== '') row.marker = true;
    if ('active' in o) row.active = o.active === 1 || o.active === true;
    return row;
  });
}

const visible = (r: TranscriptRow) => (r.role === 'user' || r.role === 'assistant') && r.text.trim() !== '';
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * The stored row a gateway-mode branch copies through (`through_message_id`, D124): the last
 * row shown before `end`, the same rows a legacy branch counts. Null when there is none, or when
 * the gateway did not say it is still active: Hermes refuses a row that is not.
 */
function lastShownRowId(rows: readonly TranscriptRow[], end: number): number | null {
  for (let i = end - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (!visible(r)) continue;
    return r.active === true ? r.rowId : null;
  }
  return null;
}

/** The edited message's stored row, or its place from the newest message for one sent here and not yet read back. */
export function editTarget(items: readonly ChatItem[], itemId: string): EditTarget | null {
  const at = items.findIndex((i) => i.id === itemId);
  const item = items[at];
  if (!item || item.kind !== 'user' || item.steer || item.attachments?.length) return null;
  // History items are keyed `h<row id>` (historyToItems).
  const stored = /^h(\d+)$/.exec(item.id);
  if (stored) return { rowId: Number(stored[1]) };
  let fromEnd = 0;
  for (const later of items.slice(at + 1)) if (later.kind === 'user' && !later.steer) fromEnd += 1;
  return { fromEnd };
}

/**
 * Find the edited message in the stored transcript, oldest first. Null when
 * the stored row does not read the same: the chat changed on the gateway, and
 * a branch or cut at the wrong place would lose or keep the wrong turns.
 * `count` includes markers, as Hermes' branch does; matching skips them.
 */
export function locateTurn(rows: readonly TranscriptRow[], target: EditTarget, text: string): TurnAddress | null {
  const index = userRowIndex(rows, target, text);
  if (index < 0) return null;
  const count = rows.slice(0, index).filter(visible).length;
  return { count, rowId: rows[index]!.rowId, beforeRowId: lastShownRowId(rows, index) };
}

/** The stored row of a message the person typed, or -1 when it is missing or reads differently. */
function userRowIndex(rows: readonly TranscriptRow[], target: EditTarget, text: string): number {
  let index = -1;
  if ('rowId' in target) {
    index = rows.findIndex((r) => r.rowId === target.rowId);
  } else {
    let seen = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i]!;
      if (r.role !== 'user' || r.marker || !visible(r)) continue;
      if (seen === target.fromEnd) {
        index = i;
        break;
      }
      seen += 1;
    }
  }
  const row = rows[index];
  if (!row || row.role !== 'user' || row.marker || !same(row.text, text)) return -1;
  return index;
}

/**
 * Branch from here and Regenerate as a new chat (1.2.x, D96): an agent reply
 * and the message of yours that produced it. The reply is found by its stored
 * row when it was read from the gateway, otherwise by its place among the
 * turn's replies with text.
 */
export interface ReplyTarget {
  /** The message of yours that started the turn. */
  prompt: EditTarget;
  promptText: string;
  reply: { rowId: number } | { ordinal: number };
  replyText: string;
}

export interface ReplyAddress {
  /** Rows a branch copies for Branch from here: everything up to and including the reply. */
  through: number;
  /** Rows a branch copies for Regenerate: everything before the message that produced the reply. */
  before: number;
  /** That message, sent again in the new chat. */
  promptText: string;
  /** The reply's own stored row, for a gateway-mode branch; null when it has no active stored row (D124). */
  throughRowId: number | null;
  /** The last row shown before the message that produced the reply, for a gateway-mode regenerate (D124). */
  beforeRowId: number | null;
}

/**
 * The reply and its turn, or null when neither choice applies: not a finished
 * agent reply with text, no message of yours before it, or a turn whose
 * message carried files or had a note sent during it (files are not sent
 * again, and a note's place in the stored chat can't be told for sure).
 */
export function replyTarget(items: readonly ChatItem[], itemId: string): ReplyTarget | null {
  const at = items.findIndex((i) => i.id === itemId);
  const reply = items[at];
  if (!reply || reply.kind !== 'assistant' || reply.streaming || reply.text.trim() === '') return null;
  let start = at - 1;
  while (start >= 0 && items[start]!.kind !== 'user') start -= 1;
  const prompt = items[start];
  // editTarget refuses a note sent during the turn and a message with files, as it does for Edit.
  const promptTarget = prompt?.kind === 'user' && prompt.text.trim() !== '' ? editTarget(items, prompt.id) : null;
  if (prompt?.kind !== 'user' || !promptTarget) return null;
  const stored = /^h(\d+)$/.exec(reply.id);
  let ordinal = 0;
  for (const it of items.slice(start + 1, at)) if (it.kind === 'assistant' && it.text.trim() !== '') ordinal += 1;
  return {
    prompt: promptTarget,
    promptText: prompt.text,
    reply: stored ? { rowId: Number(stored[1]) } : { ordinal },
    replyText: reply.text,
  };
}

/** The newest agent reply, when it ends the chat: the only one Regenerate is offered on. */
export function newestReplyId(items: readonly ChatItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'user') return null;
    if (it.kind === 'assistant' && it.text.trim() !== '') return it.streaming ? null : it.id;
  }
  return null;
}

/**
 * Find the reply and its turn in the stored transcript, oldest first. Null
 * when either reads differently there or the reply is not in that turn: the
 * chat changed on the gateway, and a branch at the wrong place would keep the
 * wrong turns.
 */
export function locateReply(rows: readonly TranscriptRow[], target: ReplyTarget): ReplyAddress | null {
  const start = userRowIndex(rows, target.prompt, target.promptText);
  if (start < 0) return null;
  // The turn runs to the next message the person typed; markers sit inside it.
  let end = rows.length;
  for (let i = start + 1; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.role === 'user' && !r.marker && visible(r)) {
      end = i;
      break;
    }
  }
  let index = -1;
  if ('rowId' in target.reply) {
    const rowId = target.reply.rowId;
    index = rows.findIndex((r, i) => i > start && i < end && r.rowId === rowId);
  } else {
    let seen = 0;
    for (let i = start + 1; i < end; i++) {
      const r = rows[i]!;
      if (r.role !== 'assistant' || !visible(r)) continue;
      if (seen === target.reply.ordinal) {
        index = i;
        break;
      }
      seen += 1;
    }
  }
  const row = rows[index];
  if (!row || row.role !== 'assistant' || !same(row.text, target.replyText)) return null;
  return {
    through: rows.slice(0, index + 1).filter(visible).length,
    before: rows.slice(0, start).filter(visible).length,
    promptText: target.promptText,
    throughRowId: lastShownRowId(rows, index + 1),
    beforeRowId: lastShownRowId(rows, start),
  };
}

export const REPLACE_WARNING =
  'Replace from here deletes this message and everything after it in this chat, on the gateway too, then sends your edit. It can’t be undone. Send as a new chat keeps the original.';
