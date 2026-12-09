import { describe, expect, it } from 'vitest';

import { chatReducer, initialChatState, type ChatAction, type ChatItem } from '../transcript';
import {
  ASK_GAP_DAYS,
  endedRuns,
  isAskMoment,
  judgeEndedRun,
  GOOD_DAYS_NEEDED,
  MIN_DAYS_INSTALLED,
  judgeRun,
  markAsked,
  parseReviewState,
  recordRun,
  reviewState,
  shouldAsk,
  writeReviewUrl,
  type AskContext,
  type ReviewState,
  type RunSnapshot,
} from '../reviewPrompt';

const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'hi' });
const reply = (id: string, text = 'Done.'): ChatItem => ({ kind: 'assistant', id, text, streaming: false });

/** A state that meets every rule on 2026-12-20, so each test can break exactly one. */
function ready(): ReviewState {
  let s = reviewState('2026-12-08');
  for (const day of ['2026-12-09', '2026-12-11', '2026-12-14']) s = recordRun(s, day, 'good');
  return s;
}
const calm: AskContext = { today: '2026-12-20', version: '1.0.0', demo: false, busy: false, waiting: false };

describe('judgeRun (D56)', () => {
  it('counts a run whose last turn ends in a finished reply', () => {
    expect(judgeRun([user('1'), reply('2'), user('3'), reply('4')])).toBe('good');
  });

  it('only looks at the latest turn', () => {
    const items: ChatItem[] = [user('1'), { kind: 'notice', id: '2', text: 'x', tone: 'error' }, user('3'), reply('4')];
    expect(judgeRun(items)).toBe('good');
  });

  it('marks a turn that ended in an error, a denial or an expired approval as bad', () => {
    expect(judgeRun([user('1'), reply('2'), { kind: 'notice', id: '3', text: 'The run failed.', tone: 'error' }])).toBe('bad');
    const approval = { id: 'a', command: 'rm -rf x', description: 'delete' } as never;
    expect(judgeRun([user('1'), { kind: 'approval', id: '2', approval, status: 'denied' }, reply('3')])).toBe('bad');
    expect(judgeRun([user('1'), { kind: 'approval', id: '2', approval, status: 'expired' }])).toBe('bad');
  });

  it('ignores a turn with no reply text, or one still streaming', () => {
    expect(judgeRun([user('1')])).toBe('none');
    expect(judgeRun([user('1'), reply('2', '   ')])).toBe('none');
    expect(judgeRun([user('1'), { kind: 'assistant', id: '2', text: 'partial', streaming: true }])).toBe('none');
    expect(judgeRun([])).toBe('none');
  });

  it('does not hold an approved command or an info notice against the run', () => {
    const approval = { id: 'a', command: 'ls', description: 'list' } as never;
    expect(judgeRun([user('1'), { kind: 'approval', id: '2', approval, status: 'approved' }, { kind: 'notice', id: '3', text: 'Reconnected', tone: 'info' }, reply('4')])).toBe('good');
  });
});

describe('recordRun', () => {
  it('counts distinct days, not runs', () => {
    let s = reviewState('2026-12-08');
    s = recordRun(s, '2026-12-09', 'good');
    s = recordRun(s, '2026-12-09', 'good');
    expect(s.goodDays).toEqual(['2026-12-09']);
  });

  it('remembers a bad day and ignores "none"', () => {
    const s = recordRun(reviewState('2026-12-08'), '2026-12-09', 'bad');
    expect(s.badDay).toBe('2026-12-09');
    expect(recordRun(s, '2026-12-10', 'none')).toBe(s);
  });

  it('keeps the list short', () => {
    let s = reviewState('2026-01-01');
    for (let d = 1; d <= 28; d++) s = recordRun(s, `2026-02-${String(d).padStart(2, '0')}`, 'good');
    expect(s.goodDays.length).toBeLessThanOrEqual(GOOD_DAYS_NEEDED * 2);
    expect(s.goodDays.at(-1)).toBe('2026-02-28');
  });
});

describe('shouldAsk (D56)', () => {
  it('asks once every rule is met', () => {
    expect(shouldAsk(ready(), calm)).toBe(true);
  });

  it(`needs ${GOOD_DAYS_NEEDED} good days`, () => {
    let s = reviewState('2026-12-08');
    for (const day of ['2026-12-09', '2026-12-11']) s = recordRun(s, day, 'good');
    expect(shouldAsk(s, calm)).toBe(false);
  });

  it(`waits ${MIN_DAYS_INSTALLED} days after first launch`, () => {
    let s = reviewState('2026-12-08');
    for (const day of ['2026-12-08', '2026-12-09', '2026-12-10']) s = recordRun(s, day, 'good');
    expect(shouldAsk(s, { ...calm, today: '2026-12-11' })).toBe(false);
    expect(shouldAsk(s, { ...calm, today: '2026-12-12' })).toBe(true);
  });

  it('never asks in demo mode, during a run, or while something waits on the person', () => {
    expect(shouldAsk(ready(), { ...calm, demo: true })).toBe(false);
    expect(shouldAsk(ready(), { ...calm, busy: true })).toBe(false);
    expect(shouldAsk(ready(), { ...calm, waiting: true })).toBe(false);
  });

  it('never asks on a day a run went wrong', () => {
    expect(shouldAsk(recordRun(ready(), '2026-12-20', 'bad'), calm)).toBe(false);
    expect(shouldAsk(recordRun(ready(), '2026-12-19', 'bad'), calm)).toBe(true);
  });

  it(`asks at most once per version, and ${ASK_GAP_DAYS} days apart`, () => {
    const asked = markAsked(ready(), '2026-12-20', '1.0.0');
    expect(shouldAsk(asked, { ...calm, today: '2027-06-01' })).toBe(false);
    expect(shouldAsk(asked, { ...calm, today: '2027-03-01', version: '1.1.0' })).toBe(false);
    expect(shouldAsk(asked, { ...calm, today: '2027-04-19', version: '1.1.0' })).toBe(true);
  });

  it('does not count an unparseable date as time passed', () => {
    expect(shouldAsk({ ...ready(), firstSeen: 'garbage' }, calm)).toBe(false);
  });
});

describe('parseReviewState', () => {
  it('starts fresh from nothing or junk', () => {
    expect(parseReviewState(null, '2026-12-08')).toEqual(reviewState('2026-12-08'));
    expect(parseReviewState('{not json', '2026-12-08')).toEqual(reviewState('2026-12-08'));
    expect(parseReviewState('{"firstSeen":5}', '2026-12-08')).toEqual(reviewState('2026-12-08'));
  });

  it('round-trips and drops bad fields', () => {
    const s = markAsked(ready(), '2026-12-20', '1.0.0');
    expect(parseReviewState(JSON.stringify(s), '2027-01-01')).toEqual(s);
    const odd = parseReviewState('{"firstSeen":"2026-12-08","goodDays":["2026-12-09",7,"nope"],"badDay":3}', '2027-01-01');
    expect(odd).toEqual({ firstSeen: '2026-12-08', goodDays: ['2026-12-09'] });
  });
});

describe('writeReviewUrl', () => {
  it('opens the write-a-review page for each store', () => {
    expect(writeReviewUrl('ios')).toBe('https://apps.apple.com/app/id6841056278?action=write-review');
    expect(writeReviewUrl('android')).toBeNull();
    expect(writeReviewUrl('web')).toBeNull();
  });
});

describe('judgeRun on real reducer output', () => {
  const run = (...actions: ChatAction[]) => actions.reduce(chatReducer, initialChatState).items;
  const start: ChatAction[] = [{ type: 'local.send', text: 'hi' }, { type: 'run.started', runId: 'r1' }, { type: 'assistant.delta', runId: 'r1', delta: 'Partial answer' }];

  it('counts a completed run', () => {
    expect(judgeRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'completed' }))).toBe('good');
  });

  it('does not count a run the person stopped', () => {
    expect(judgeRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'cancelled' }))).toBe('none');
  });

  it('marks failed and interrupted runs bad', () => {
    expect(judgeRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'failed' }))).toBe('bad');
    expect(judgeRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'interrupted' }))).toBe('bad');
  });
});

describe('endedRuns', () => {
  const snap = (busy: boolean, reconnecting = false): RunSnapshot => ({ busy, reconnecting });

  it('reports a chat that went from busy to idle, once', () => {
    let prev = new Map<string, RunSnapshot>();
    let r = endedRuns(prev, [['a', snap(true)]]);
    expect(r.ended).toEqual([]);
    r = endedRuns(r.next, [['a', snap(false)]]);
    expect(r.ended).toEqual(['a']);
    r = endedRuns(r.next, [['a', snap(false)]]);
    expect(r.ended).toEqual([]);
    prev = r.next;
    expect(prev.get('a')).toEqual(snap(false));
  });

  it('ignores a run let go while the connection was down', () => {
    const r1 = endedRuns(new Map(), [['a', snap(true, true)]]);
    expect(endedRuns(r1.next, [['a', snap(false)]]).ended).toEqual([]);
  });

  it('does not report a chat first seen idle', () => {
    expect(endedRuns(new Map(), [['a', snap(false)]]).ended).toEqual([]);
  });
});

describe('writeReviewUrl before the Play listing', () => {
  it('offers no Android link until Pocketgate is on Google Play', () => {
    expect(writeReviewUrl('android', { onPlay: false })).toBeNull();
    expect(writeReviewUrl('android', { onPlay: true })).toBe('https://play.google.com/store/apps/details?id=com.chrisbrockllc.pocketgate');
  });
});

describe('judgeEndedRun', () => {
  const run = (...actions: ChatAction[]) => actions.reduce(chatReducer, initialChatState);
  const start: ChatAction[] = [{ type: 'local.send', text: 'hi' }, { type: 'run.started', runId: 'r1' }, { type: 'assistant.delta', runId: 'r1', delta: 'Partial answer' }];

  it('counts a run the server finished', () => {
    expect(judgeEndedRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'completed' }))).toBe('good');
    expect(judgeEndedRun(run(...start, { type: 'done' }))).toBe('good');
  });

  it('does not count partial text from a released or reloaded run', () => {
    expect(judgeEndedRun(run(...start, { type: 'local.released' }))).toBe('none');
    expect(judgeEndedRun(run(...start, { type: 'history.reload' }))).toBe('none');
  });

  it('still marks a failed run bad', () => {
    expect(judgeEndedRun(run(...start, { type: 'run.terminal', runId: 'r1', status: 'failed' }))).toBe('bad');
  });
});

describe('isAskMoment', () => {
  const route = (from: string | undefined, path = '/sessions', platform = 'ios') => isAskMoment({ platform, trigger: 'route', path, from });

  it('takes a return to the chats list from a chat or Settings', () => {
    expect(route('/chat/abc')).toBe(true);
    expect(route('/settings')).toBe(true);
  });

  it('ignores launch, connecting, staying put and other screens', () => {
    expect(route('/')).toBe(false);
    expect(route('/connect')).toBe(false);
    expect(route('/sessions')).toBe(false);
    expect(route(undefined)).toBe(false);
    expect(route('/sessions', '/chat/abc')).toBe(false);
  });

  it('asks only on iOS until the Play listing', () => {
    expect(route('/chat/abc', '/sessions', 'android')).toBe(false);
    expect(route('/chat/abc', '/sessions', 'web')).toBe(false);
  });

  it('takes coming back from the background, not from a system sheet', () => {
    const fg = (fromBackground: boolean, path = '/sessions') => isAskMoment({ platform: 'ios', trigger: 'foreground', path, fromBackground });
    expect(fg(true)).toBe(true);
    expect(fg(false)).toBe(false);
    expect(fg(true, '/settings')).toBe(false);
  });
});
