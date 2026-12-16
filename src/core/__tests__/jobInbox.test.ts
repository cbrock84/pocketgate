import { describe, expect, it } from 'vitest';

import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import type { Gateway, SessionSummary } from '../gateway';
import { toSessionSummary } from '../hermesClient';
import { isJobResult, jobName, jobResultText, jobRowTitle, REPLY_QUOTE_MAX, replySeed, splitInbox } from '../jobInbox';

const row = (id: string, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, title: null, preview: null, lastActive: 1, messageCount: 1, ...extra });

describe('Inbox rows: a scheduled job’s run is known by its own source (D145)', () => {
  it('reads a Hermes v1.0.0 cron row as a job result, and nothing else', () => {
    const cron = toSessionSummary({ id: 'r1', title: 'Morning briefing · Dec 16 07:00', source: 'cron', started_at: 5 });
    expect(cron && isJobResult(cron)).toBe(true);
    expect(isJobResult(row('a', { source: 'cron_output' }))).toBe(false);
    expect(isJobResult(row('a', { source: 'tui' }))).toBe(false);
    // A title that looks like a run is not enough: only the row's source says so.
    expect(isJobResult(row('a', { title: 'Morning briefing · Dec 16 07:00' }))).toBe(false);
  });

  it('names the job from the run’s title, without the run’s time', () => {
    expect(jobName({ title: 'Morning briefing · Dec 16 07:00' })).toBe('Morning briefing');
    expect(jobName({ title: 'Backup · check · Jan 02 23:59' })).toBe('Backup · check');
    // Hermes's fallback titles name no job.
    expect(jobName({ title: 'cron 3f9a2c' })).toBeNull();
    expect(jobName({ title: 'cron 3f9a2c a1b2c3' })).toBeNull();
    expect(jobName({ title: null })).toBeNull();
    expect(jobRowTitle({ title: '  ' })).toBe('Scheduled job');
    expect(jobName({ title: `${'x'.repeat(80)} · Dec 16 07:00` })!.length).toBe(60);
  });
});

describe('splitInbox: chats and job results apart (D145)', () => {
  it('moves every cron row to the Inbox, newest first, once, and keeps the rest as chats', () => {
    const chats = [row('c1', { source: 'tui', lastActive: 9 }), row('j1', { source: 'cron', lastActive: 4 }), row('c2', { lastActive: 2 })];
    const jobs = [row('j2', { source: 'cron', lastActive: 8 }), row('j1', { source: 'cron', lastActive: 3 })];
    const out = splitInbox(chats, jobs);
    expect(out.chats.map((s) => s.id)).toEqual(['c1', 'c2']);
    expect(out.inbox.map((s) => [s.id, s.lastActive])).toEqual([
      ['j2', 8],
      ['j1', 4],
    ]);
    expect(out.offered).toBe(true);
  });

  it('keeps a job listing’s row only when its own source is cron (a gateway that ignored source=cron)', () => {
    const everything = [row('c1', { source: 'tui' }), row('c2')];
    const out = splitInbox([], everything);
    expect(out.inbox).toEqual([]);
  });

  it('does not offer the filter on a gateway that sends no source (Hermes 0.23): no false empty Inbox', () => {
    const old = [row('c1'), row('c2')];
    expect(splitInbox(old, null).offered).toBe(false);
    expect(splitInbox(old, [row('x')]).offered).toBe(false);
    // A gateway that does say where chats came from, with no job runs, offers an Inbox that is truly empty.
    expect(splitInbox([row('c1', { source: 'cli' })], []).offered).toBe(true);
  });
});

describe('replySeed: the new chat’s message box text (D145)', () => {
  it('names the job and its folder, quotes the result, and leaves a line to write on', () => {
    expect(replySeed({ job: 'Morning briefing', result: 'Three meetings.\n\nOne urgent mail.', folder: '/home/me/app' })).toBe(
      'About the result of my scheduled job “Morning briefing”. It ran in /home/me/app.\n\n> Three meetings.\n>\n> One urgent mail.\n\n',
    );
    expect(replySeed({ job: null, result: null })).toBe('About the result of one of my scheduled jobs.\n\n');
  });

  it(`cuts a long result at about ${REPLY_QUOTE_MAX} characters`, () => {
    const long = 'word '.repeat(2000);
    const seed = replySeed({ job: 'J', result: long });
    expect(seed.length).toBeLessThan(REPLY_QUOTE_MAX + 100);
    expect(seed).toContain('…');
  });

  it('quotes the run’s last reply, or the row’s text when the chat is not read yet', () => {
    const items = [
      { kind: 'user', text: 'prompt' },
      { kind: 'assistant', text: 'first' },
      { kind: 'tool' },
      { kind: 'assistant', text: 'the result' },
      { kind: 'assistant', text: '  ' },
    ];
    expect(jobResultText(items)).toBe('the result');
    expect(jobResultText([], { lastReply: 'newest', preview: 'prompt' })).toBe('newest');
    expect(jobResultText([], { preview: 'prompt' })).toBe('prompt');
    expect(jobResultText([], null)).toBeNull();
  });
});

describe('demo: job results for the Inbox', () => {
  it('lists two job runs apart from the chats, each named and with a folder', async () => {
    const demo = new DemoGateway({ stepMs: 0, now: () => 1_765_000_000 });
    const chats = await demo.listSessions();
    const jobs = await demo.listJobResults();
    expect(chats.some(isJobResult)).toBe(false);
    expect(jobs.map(jobRowTitle)).toEqual(['Morning briefing', 'Repository digest']);
    expect(jobs.every((j) => j.folder)).toBe(true);
    const split = splitInbox(chats, jobs);
    expect(split.offered).toBe(true);
    expect(split.inbox).toHaveLength(2);
  });
});

describe('ChatStore: which chats are job results, so their chat shows Reply (D145)', () => {
  it('holds only rows whose source is cron, and tells listeners once when one is new', () => {
    const store = new ChatStore({} as Gateway);
    let told = 0;
    store.subscribe(() => told++);
    store.noteJobResults([row('j1', { source: 'cron', title: 'Backup · Dec 16 02:00' }), row('c1', { source: 'tui' })]);
    expect(store.jobResult('j1')?.title).toBe('Backup · Dec 16 02:00');
    expect(store.jobResult('c1')).toBeUndefined();
    expect(told).toBe(1);
    store.noteJobResults([row('j1', { source: 'cron' })]);
    expect(told).toBe(1);
  });
});
