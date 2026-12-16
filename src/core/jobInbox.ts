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
 * For the same reason a failed job listing keeps the last Inbox it had, or says it
 * could not load, and never reads as "no results" (`nextInbox`).
 *
 * Runs leave All only where the Inbox is offered for those rows (`runsLeaveAll`):
 * a run is never in neither place.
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

/** Where the Chats list is looking, for the Inbox: one gateway saved, every gateway, the one in use, or another. */
export type InboxScope = 'single' | 'all' | 'open' | 'other';

/**
 * Whether the Inbox chip shows. The runs are the gateway in use's (a watched gateway's listing leaves its runs
 * out, `exclude_sources=cron`), so it shows wherever that gateway's chats do: alone, or under every gateway (D123).
 */
export function inboxOfferedIn(rowsOffered: boolean, scope: InboxScope): boolean {
  return rowsOffered && scope !== 'other';
}

/**
 * The rule that keeps every run reachable: runs leave All only where the Inbox is offered for those rows.
 * Otherwise they stay in All as ordinary chats (their chat still shows Reply).
 */
export function runsLeaveAll(inboxOffered: boolean): boolean {
  return inboxOffered;
}

/** What the Chats list lists under All: the chats alone where the Inbox holds the runs, else every row. */
export function chatsForAll<T extends SessionSummary>(split: Pick<InboxSplit<T>, 'chats' | 'inbox'>, inboxOffered: boolean): T[] {
  if (runsLeaveAll(inboxOffered)) return split.chats;
  return [...split.chats, ...split.inbox].sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
}

/** The Inbox as the list keeps it between listings. */
export interface InboxListing<T extends SessionSummary> {
  runs: T[];
  /** The newest job listing failed: `runs` are the last ones read, or none. Never shown as "no results". */
  failed: boolean;
}

export interface NextInbox<T extends SessionSummary> extends InboxSplit<T> {
  /** The Inbox to keep, or null when not offered (no row says where it came from, and none was offered before). */
  listing: InboxListing<T> | null;
}

/**
 * One listing's result for the Inbox. `jobRows` is the job listing, null where the gateway has none, or
 * 'failed' when it was asked and did not answer. A failure keeps the previous Inbox (marked failed) and its
 * runs out of All; with none before, the Inbox is offered empty and failed, so it says it could not load.
 */
export function nextInbox<T extends SessionSummary>(previous: InboxListing<T> | null, listed: readonly T[], jobRows: readonly T[] | null | 'failed'): NextInbox<T> {
  if (jobRows !== 'failed') {
    const split = splitInbox(listed, jobRows);
    return { ...split, listing: split.offered ? { runs: split.inbox, failed: false } : null };
  }
  const split = splitInbox(listed, previous?.runs ?? null);
  const offered = split.offered || previous !== null;
  return { ...split, offered, listing: offered ? { runs: split.inbox, failed: true } : null };
}

/** The Inbox's empty line: never "no results" from a listing that failed. */
export const INBOX_EMPTY = 'No results from scheduled jobs yet.';
export const INBOX_FAILED = 'Couldn’t load results from scheduled jobs. Pull down to try again.';
export const INBOX_STALE = 'Couldn’t refresh results from scheduled jobs. These may be out of date.';

export function inboxEmptyText(listing: InboxListing<SessionSummary> | null): string {
  return listing?.failed ? INBOX_FAILED : INBOX_EMPTY;
}

/** The Inbox chip's text and spoken label, with how many runs are unread. */
export function inboxChip(unread: number): { text: string; label: string } {
  const n = Math.max(0, Math.floor(unread));
  return {
    text: n > 0 ? `${INBOX_LABEL} ${n}` : INBOX_LABEL,
    label: n > 0 ? `${INBOX_LABEL}, results from scheduled jobs, ${n} unread` : `${INBOX_LABEL}, results from scheduled jobs, none unread`,
  };
}

/** Hermes's `error_surface` code for a message typed into a scheduled job's run (`gateway/session_cron.py`). */
export const JOB_READ_ONLY_CODE = 'cron_session_read_only';

/** What the chat says when the gateway refused a message because the chat is a job's run. */
export const JOB_REFUSED_NOTE = 'This chat is a scheduled job’s result, so it can’t take messages. Use Reply to keep going in a new chat.';

/** Most runs held from outside a full listing (search, other lists, a refusal); the oldest noted goes first. */
export const NOTED_JOBS_MAX = 200;

/**
 * Which chats are job runs, for one gateway's chat store. A full job listing replaces what the last one said
 * (`replaceListed`); a run that drops out of it (past the listing's newest 50) moves to the noted runs, since a
 * run never stops being one and an open pane must keep its Reply. A deleted run goes through `forget`. Runs seen elsewhere (search, the Active chats sheet, a
 * refused message) are noted apart, at most `NOTED_JOBS_MAX`, so a run opened from search keeps its Reply after
 * the next listing. Only a row whose own `source` is `cron` is taken.
 */
export class JobRows {
  private listed = new Map<string, SessionSummary>();
  private readonly noted = new Map<string, SessionSummary>();

  /** A full job listing. True when the set of runs changed. */
  replaceListed(rows: readonly SessionSummary[]): boolean {
    const next = new Map<string, SessionSummary>();
    for (const s of rows) if (isJobResult(s)) next.set(s.id, s);
    const changed = next.size !== this.listed.size || [...next.keys()].some((id) => !this.listed.has(id));
    const dropped = [...this.listed.values()].filter((s) => !next.has(s.id));
    this.listed = next;
    for (const s of next.keys()) this.noted.delete(s);
    this.note(dropped);
    return changed;
  }

  /** Rows from any other listing; only runs are kept. True when one is new. */
  note(rows: readonly SessionSummary[]): boolean {
    let added = false;
    for (const s of rows) {
      // A run the full listing holds is known already: noting it too would only push out runs found elsewhere.
      if (!isJobResult(s) || this.listed.has(s.id)) continue;
      if (!this.has(s.id)) added = true;
      this.noted.delete(s.id);
      this.noted.set(s.id, s);
    }
    while (this.noted.size > NOTED_JOBS_MAX) this.noted.delete(this.noted.keys().next().value!);
    return added;
  }

  /** The gateway refused a message here as a job's run: hold it as one. True when it was not known. */
  mark(id: string, title: string | null): boolean {
    if (this.has(id)) return false;
    return this.note([{ id, title, preview: null, lastActive: null, messageCount: null, source: JOB_SOURCE }]);
  }

  get(id: string): SessionSummary | undefined {
    return this.listed.get(id) ?? this.noted.get(id);
  }

  has(id: string): boolean {
    return this.listed.has(id) || this.noted.has(id);
  }

  forget(id: string): void {
    this.listed.delete(id);
    this.noted.delete(id);
  }
}

/** What the person sees in a job's run instead of the message box. */
export const JOB_CHAT_NOTE = 'This chat is a scheduled job’s result. Reply starts a new chat with it quoted.';

export interface ReplySeedInput {
  /** The job's name, when the run's title names it. */
  job: string | null;
  /** The run's result: its last agent reply, or a message the person quoted; null quotes nothing. */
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

/**
 * The text to quote from a run's loaded transcript: its last agent reply with text, or null. Never the row's
 * preview, which on a run is often the job's prompt, not its result.
 */
export function jobResultText(items: readonly { kind: string; text?: string }[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'assistant' && typeof it.text === 'string' && it.text.trim() !== '') return it.text;
  }
  return null;
}

export interface ChatActionsInput {
  /** The chat is a scheduled job's run (`JobRows`). */
  job: boolean;
  /** Its transcript has been read. */
  loaded: boolean;
  /** Reading it failed: Reply goes ahead without a quote rather than never. */
  loadFailed: boolean;
  /** What an ordinary chat would offer here. */
  edit: boolean;
  branch: boolean;
  regenerate: boolean;
  draftChoices: boolean;
  /** A Reply is starting (its new chat is being made). */
  replying?: boolean;
}

export interface ChatActions {
  /** The message box, or the job note with Reply in its place. */
  composer: boolean;
  edit: boolean;
  branch: boolean;
  regenerate: boolean;
  /** A reply's suggested answers going into the message box. */
  draftChoices: boolean;
  /**
   * Where Quote puts a message: the message box, or a Reply's new chat. Null in a run while Reply could not start
   * (the transcript is still loading, or a Reply is already starting), so Quote is not offered rather than ignored.
   */
  quote: 'composer' | 'reply' | null;
  /** Reply can start: the result is read (or could not be), so the quote is the run's own reply. */
  replyReady: boolean;
}

/**
 * What a chat offers (D145). A job's run takes no messages and a copy of it refuses too, so it has no message
 * box, no Edit and resend, no Branch or Regenerate, and Quote starts a Reply. Reply waits for the transcript.
 */
export function chatActions(i: ChatActionsInput): ChatActions {
  if (!i.job) return { composer: true, edit: i.edit, branch: i.branch, regenerate: i.regenerate, draftChoices: i.draftChoices, quote: 'composer', replyReady: false };
  const replyReady = i.loaded || i.loadFailed;
  return { composer: false, edit: false, branch: false, regenerate: false, draftChoices: false, quote: replyReady && !i.replying ? 'reply' : null, replyReady };
}
