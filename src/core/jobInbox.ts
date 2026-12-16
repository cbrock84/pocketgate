/**
 * Inbox (1.4, D145): the chats a scheduled job's runs leave on the gateway, as a
 * filter in Chats, and a Reply that keeps going in a new chat.
 *
 * What Hermes v1.0.0 does, read in its source:
 * - Each run of a scheduled job is a stored chat whose `source` is `cron`
 *   (`gateway/session_cron.py`, the policy built for a fire). `GET /api/sessions`
 *   takes `source=cron` and `exclude_sources=cron`; the desktop app lists the two
 *   apart, and so does this app (`hermes_cli/web_routers/sessions.py`).
 * - The run is titled "<job name> · <Mon DD HH:MM>" (`cron/scheduler.py`), or
 *   "cron <job id>" when the title could not be written.
 * - A message typed into a run is refused (`cron_session_read_only`), and a branch
 *   copies the run's frozen job policy, so a branch refuses too. Reply therefore
 *   starts a new chat with the result quoted in its message box (D145).
 *
 * A gateway whose rows carry no `source` at all (an older Hermes) never offers the
 * filter: an empty Inbox there would say "no results" when the truth is "not known".
 */

import type { SessionSummary } from './gateway';
import { quoteBlock } from './quote';
import { cutText } from './textCut';

/** Hermes's `source` word for a scheduled job's run. */
export const JOB_SOURCE = 'cron';

/** The filter's label, beside All, Unread and Working. */
export const INBOX_LABEL = 'Inbox';

/** About this many characters of a job's result are quoted into a reply; the rest becomes an ellipsis. */
export const REPLY_QUOTE_MAX = 1500;

/** Longest job name a row or a reply names before it is cut. */
export const JOB_NAME_MAX = 60;

/** A scheduled job's run, by the row's own `source`; never by its title. */
export function isJobResult(s: Pick<SessionSummary, 'source'>): boolean {
  return s.source === JOB_SOURCE;
}

/** "<name> · Dec 16 09:00", as `cron/scheduler.py` titles a run; the stamp may carry any month word. */
const RUN_STAMP = /\s+·\s+[A-Za-z]{3,9}\.?\s+\d{1,2}\s+\d{1,2}:\d{2}$/;
/** Hermes's fallbacks when the title could not be written: "cron <job id>" and "cron <job id> <run id tail>". */
const FALLBACK = /^cron\s+\S+(\s+\S+)?$/;

/**
 * The job a run belongs to, from its title: the part before the run's time stamp.
 * Null when the title names no job (untitled, or Hermes's "cron <id>" fallback).
 */
export function jobName(s: Pick<SessionSummary, 'title'>): string | null {
  const title = (s.title ?? '').replace(/\s+/g, ' ').trim();
  if (title === '' || FALLBACK.test(title)) return null;
  const name = title.replace(RUN_STAMP, '').trim();
  return name === '' ? null : cutText(name, JOB_NAME_MAX);
}

/** What an Inbox row is titled: the job's name, or "Scheduled job" when the run names none. */
export function jobRowTitle(s: Pick<SessionSummary, 'title'>): string {
  return jobName(s) ?? 'Scheduled job';
}

export interface InboxSplit<T extends SessionSummary> {
  /** The chats for All, Unread, Working and Project: never a job's run. */
  chats: T[];
  /** Job runs, newest first, each once. */
  inbox: T[];
  /**
   * Whether to offer the Inbox filter: some row says where it came from, so a
   * missing job run is really missing. False on a gateway that sends no `source`.
   */
  offered: boolean;
}

/**
 * The chat listing split from the job runs. `jobRows` is the gateway's own job
 * listing (`source=cron`), or null when it has none; a run that turns up in the
 * chat listing (a gateway that ignored `exclude_sources`) moves to the Inbox too.
 * Only a row whose own `source` is `cron` counts, whichever listing it came in.
 */
export function splitInbox<T extends SessionSummary>(sessions: readonly T[], jobRows: readonly T[] | null): InboxSplit<T> {
  const chats: T[] = [];
  const byId = new Map<string, T>();
  const take = (s: T) => {
    const seen = byId.get(s.id);
    if (!seen || (s.lastActive ?? 0) > (seen.lastActive ?? 0)) byId.set(s.id, s);
  };
  for (const s of sessions) {
    if (isJobResult(s)) take(s);
    else chats.push(s);
  }
  for (const s of jobRows ?? []) if (isJobResult(s)) take(s);
  const inbox = [...byId.values()].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
  const offered = inbox.length > 0 || sessions.some((s) => s.source !== undefined) || (jobRows ?? []).some((s) => s.source !== undefined);
  return { chats, inbox, offered };
}

/** What the person sees in a job's run instead of the message box. */
export const JOB_CHAT_NOTE = 'This chat is a scheduled job’s result. Reply starts a new chat with it quoted.';

export interface ReplySeedInput {
  /** The job's name, when the run's title names it. */
  job: string | null;
  /** The run's result: its last reply, or the row's preview when the chat is not read yet. */
  result: string | null;
  /** The folder the run worked in, when the row says. */
  folder?: string | null;
}

/**
 * The new chat's message box text: who it is about, the result quoted (cut at
 * `REPLY_QUOTE_MAX`), and a blank line to write under. Nothing is sent; the
 * person reads, edits and sends it. The job's folder is named, not set: a new
 * Hermes 1.0 chat cannot be moved to another folder (D115).
 */
export function replySeed({ job, result, folder }: ReplySeedInput, limit = REPLY_QUOTE_MAX): string {
  const name = job ? `“${cutText(job.replace(/\s+/g, ' ').trim(), JOB_NAME_MAX)}”` : null;
  const where = folder && folder.trim() !== '' ? ` It ran in ${folder.trim()}.` : '';
  const head = name ? `About the result of my scheduled job ${name}.${where}` : `About the result of one of my scheduled jobs.${where}`;
  const quote = quoteBlock(result ?? '', limit);
  return quote === '' ? `${head}\n\n` : `${head}\n\n${quote}\n\n`;
}

/** The text to quote from a run's transcript: its last reply with text, else the row's newest reply or preview. */
export function jobResultText(
  items: readonly { kind: string; text?: string }[],
  row?: Pick<SessionSummary, 'lastReply' | 'preview'> | null,
): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'assistant' && typeof it.text === 'string' && it.text.trim() !== '') return it.text;
  }
  const fallback = row?.lastReply ?? row?.preview ?? null;
  return fallback && fallback.trim() !== '' ? fallback : null;
}
