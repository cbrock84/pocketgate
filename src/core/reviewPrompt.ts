/**
 * When Pocketgate asks for an App Store or Google Play rating (D56).
 *
 * The store decides whether the sheet actually appears (Apple shows it at most
 * three times a year and may show nothing), so these rules decide only when the
 * app *asks*: after the person has had good runs on several days, never in the
 * middle of work, never on a day something went wrong, and rarely. Everything is
 * kept on the phone; nothing is reported anywhere.
 */

import { STOPPED_NOTICE, type ChatItem, type ChatState } from './transcript';

export const GOOD_DAYS_NEEDED = 3;
export const MIN_DAYS_INSTALLED = 4;
export const ASK_GAP_DAYS = 120;

const APP_STORE_ID = '6841056278';
const PLAY_ID = 'com.chrisbrockllc.pocketgate';

/** Dates are local calendar days, `YYYY-MM-DD`. */
export interface ReviewState {
  firstSeen: string;
  /** Distinct days with at least one good run, oldest first. */
  goodDays: string[];
  /** The last day a run ended in an error, a denial or an expired approval. */
  badDay?: string;
  lastAskedDay?: string;
  lastAskedVersion?: string;
}

export interface AskContext {
  today: string;
  version: string;
  demo: boolean;
  /** A run is streaming in some chat. */
  busy: boolean;
  /** An approval or question is waiting on the person. */
  waiting: boolean;
}

export type RunOutcome = 'good' | 'bad' | 'none';

export function reviewState(today: string): ReviewState {
  return { firstSeen: today, goodDays: [] };
}

/** How the latest turn in a chat went: from the last message the person sent to the end. */
export function judgeRun(items: readonly ChatItem[]): RunOutcome {
  let start = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i]?.kind === 'user') {
      start = i;
      break;
    }
  }
  if (start < 0) return 'none';
  let replied = false;
  for (const item of items.slice(start + 1)) {
    if (item.kind === 'notice' && item.tone === 'error') return 'bad';
    // A run the person stopped says nothing about how well the app works.
    if (item.kind === 'notice' && item.text === STOPPED_NOTICE) return 'none';
    if (item.kind === 'approval' && (item.status === 'denied' || item.status === 'expired')) return 'bad';
    if (item.kind === 'assistant') {
      if (item.streaming) return 'none';
      if (item.text.trim()) replied = true;
    }
  }
  return replied ? 'good' : 'none';
}

/**
 * How a run that just ended counts. Only a run the server reported finished can
 * count as good; one that was stopped, released or cut short by a reload counts
 * only if it went wrong.
 */
export function judgeEndedRun(state: Pick<ChatState, 'items' | 'ended'>): RunOutcome {
  const outcome = judgeRun(state.items);
  if (outcome === 'good' && state.ended !== 'finished') return 'none';
  return outcome;
}

export const CHATS_LIST = '/sessions';

export interface AskMoment {
  platform: string;
  /** What prompted the look: the app came to the front, or the route changed. */
  trigger: 'foreground' | 'route';
  path: string;
  /** The route before this one (route trigger). */
  from?: string;
  /** The app was really in the background, not just covered by a system sheet (foreground trigger). */
  fromBackground?: boolean;
}

/**
 * Whether this is a calm moment to consider asking: on the chats list, on iOS
 * (Android waits for the Play listing), after a real return. Launch and
 * connecting land on the list without the person coming back to it.
 */
export function isAskMoment(m: AskMoment): boolean {
  if (m.platform !== 'ios' || m.path !== CHATS_LIST) return false;
  if (m.trigger === 'foreground') return m.fromBackground === true;
  return m.from !== undefined && m.from !== CHATS_LIST && m.from !== '/' && m.from !== '/connect';
}

export function recordRun(state: ReviewState, today: string, outcome: RunOutcome): ReviewState {
  if (outcome === 'none') return state;
  if (outcome === 'bad') return { ...state, badDay: today };
  if (state.goodDays.includes(today)) return state;
  return { ...state, goodDays: [...state.goodDays, today].slice(-GOOD_DAYS_NEEDED * 2) };
}

export function markAsked(state: ReviewState, today: string, version: string): ReviewState {
  return { ...state, lastAskedDay: today, lastAskedVersion: version };
}

function dayNumber(day: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : NaN;
}

/** Whole days from a to b; NaN when either date is unreadable, which fails every comparison. */
function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

export function shouldAsk(state: ReviewState, ctx: AskContext): boolean {
  if (ctx.demo || ctx.busy || ctx.waiting) return false;
  if (state.badDay === ctx.today) return false;
  if (state.goodDays.length < GOOD_DAYS_NEEDED) return false;
  if (!(daysBetween(state.firstSeen, ctx.today) >= MIN_DAYS_INSTALLED)) return false;
  if (state.lastAskedVersion === ctx.version) return false;
  if (state.lastAskedDay && !(daysBetween(state.lastAskedDay, ctx.today) >= ASK_GAP_DAYS)) return false;
  return true;
}

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Read the saved state; anything unreadable starts fresh rather than failing. */
export function parseReviewState(raw: string | null, today: string): ReviewState {
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  if (!v || typeof v !== 'object') return reviewState(today);
  const o = v as Record<string, unknown>;
  if (!isDay(o.firstSeen)) return reviewState(today);
  const out: ReviewState = { firstSeen: o.firstSeen, goodDays: Array.isArray(o.goodDays) ? o.goodDays.filter(isDay) : [] };
  if (isDay(o.badDay)) out.badDay = o.badDay;
  if (isDay(o.lastAskedDay)) out.lastAskedDay = o.lastAskedDay;
  if (typeof o.lastAskedVersion === 'string') out.lastAskedVersion = o.lastAskedVersion;
  return out;
}

/**
 * The store page for writing a review, for the "Rate Pocketgate" row in Settings.
 * Android has no link until Pocketgate is listed on Google Play: a link to a
 * listing that does not exist yet is a dead end.
 */
export function writeReviewUrl(platform: string, opts: { onPlay?: boolean } = {}): string | null {
  if (platform === 'ios') return `https://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`;
  if (platform === 'android' && opts.onPlay) return `https://play.google.com/store/apps/details?id=${PLAY_ID}`;
  return null;
}

/** What the run detector needs to know about one chat at a moment. */
export interface RunSnapshot {
  busy: boolean;
  /** The connection dropped while this run was open; its end may be a release, not a finish. */
  reconnecting: boolean;
}

/**
 * Chats whose run ended between two looks: busy before, idle now. A run that was
 * open while the connection was down is skipped, because the app may have let it
 * go rather than seen it finish.
 */
export function endedRuns(
  prev: ReadonlyMap<string, RunSnapshot>,
  now: Iterable<readonly [string, RunSnapshot]>,
): { ended: string[]; next: Map<string, RunSnapshot> } {
  const ended: string[] = [];
  const next = new Map<string, RunSnapshot>();
  for (const [id, snap] of now) {
    const before = prev.get(id);
    if (before?.busy && !snap.busy && !before.reconnecting) ended.push(id);
    next.set(id, { busy: snap.busy, reconnecting: snap.reconnecting });
  }
  return { ended, next };
}

/** Local calendar day for a Date. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
