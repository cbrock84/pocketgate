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
    return row;
  });
}

const visible = (r: TranscriptRow) => (r.role === 'user' || r.role === 'assistant') && r.text.trim() !== '';
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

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
  if (!row || row.role !== 'user' || row.marker || !same(row.text, text)) return null;
  const count = rows.slice(0, index).filter(visible).length;
  return { count, rowId: row.rowId };
}

export const REPLACE_WARNING =
  'Replace from here deletes this message and everything after it in this chat, on the gateway too, then sends your edit. It can’t be undone. Send as a new chat keeps the original.';
