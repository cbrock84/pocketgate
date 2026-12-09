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
}

export interface TurnAddress {
  /** Rows a branch copies: every visible row before the edited message. */
  count: number;
  /** The edited user message's stored row, for Replace from here. */
  rowId: number | null;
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
    return {
      rowId: typeof o.id === 'number' && Number.isInteger(o.id) && o.id > 0 ? o.id : null,
      role: typeof o.role === 'string' ? o.role : '',
      text: textOf(o.content ?? o.text),
    };
  });
}

const visible = (r: TranscriptRow) => (r.role === 'user' || r.role === 'assistant') && r.text.trim() !== '';
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * Which user message the person is editing: its place among the chat's own
 * messages (steers and app notes are not messages Hermes stores as turns).
 */
export function userOrdinal(items: readonly ChatItem[], itemId: string): number | null {
  let n = 0;
  for (const item of items) {
    if (item.kind !== 'user' || item.steer) continue;
    if (item.id === itemId) return n;
    n += 1;
  }
  return null;
}

/**
 * Find the edited message in the stored transcript. Null when the stored
 * message at that place does not read the same: the chat changed on the
 * gateway, and a branch cut at the wrong place would lose or keep the wrong turns.
 */
export function locateTurn(rows: readonly TranscriptRow[], ordinal: number, text: string): TurnAddress | null {
  let users = 0;
  let count = 0;
  for (const row of rows) {
    if (!visible(row)) continue;
    if (row.role === 'user') {
      if (users === ordinal) return same(row.text, text) ? { count, rowId: row.rowId } : null;
      users += 1;
    }
    count += 1;
  }
  return null;
}

/** The first message in a chat has nothing before it to keep: a fork is just a new chat. */
export const canFork = (address: TurnAddress) => address.count > 0;

export const REPLACE_WARNING =
  'Replace from here deletes this message and everything after it in this chat, on the gateway too, then sends your edit. It can’t be undone. Edit as a new chat keeps the original.';
