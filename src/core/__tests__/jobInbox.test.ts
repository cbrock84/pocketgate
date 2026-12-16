import { describe, expect, it } from 'vitest';

import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import type { Gateway, SessionSummary } from '../gateway';
import { toSessionSummary } from '../hermesClient';
import { inboxScope } from '../chatsAcross';
import { DashboardClient } from '../dashboardClient';
import {
  chatActions,
  chatsForAll,
  INBOX_EMPTY,
  INBOX_FAILED,
  inboxChip,
  inboxEmptyText,
  inboxOfferedIn,
  isJobResult,
  JOB_REFUSED_NOTE,
  jobName,
  jobResultText,
  JobRows,
  jobRowTitle,
  nextInbox,
  NOTED_JOBS_MAX,
  REPLY_QUOTE_MAX,
  replySeed,
  splitInbox,
} from '../jobInbox';
import { historyToItems } from '../transcript';
import { client, FakeServer, okFetch } from './fakeDashboard';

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

  it('quotes only the run’s last agent reply from its transcript, never the row’s preview (often the prompt)', () => {
    const items = [
      { kind: 'user', text: 'prompt' },
      { kind: 'assistant', text: 'first' },
      { kind: 'tool' },
      { kind: 'assistant', text: 'the result' },
      { kind: 'assistant', text: '  ' },
    ];
    expect(jobResultText(items)).toBe('the result');
    // Not read yet, or no reply: nothing is quoted, rather than the job's prompt as if it were the result.
    expect(jobResultText([{ kind: 'user', text: 'Summarize my mail' }])).toBeNull();
    expect(jobResultText([])).toBeNull();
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

describe('nextInbox: a failed job listing never reads as an empty Inbox (D145)', () => {
  const chatsRows = [row('c1', { source: 'tui', lastActive: 9 })];
  const runs = [row('j1', { source: 'cron', lastActive: 5 }), row('j2', { source: 'cron', lastActive: 4 })];

  it('keeps the last runs read, marked failed, and keeps them out of All', () => {
    const first = nextInbox(null, chatsRows, runs);
    expect(first.listing).toEqual({ runs, failed: false });
    const failed = nextInbox(first.listing, chatsRows, 'failed');
    expect(failed.listing?.runs.map((s) => s.id)).toEqual(['j1', 'j2']);
    expect(failed.listing?.failed).toBe(true);
    expect(failed.chats.map((s) => s.id)).toEqual(['c1']);
    // The next good listing clears the mark.
    expect(nextInbox(failed.listing, chatsRows, [runs[0]!]).listing).toEqual({ runs: [runs[0]], failed: false });
  });

  it('with nothing read before, offers an Inbox that says it could not load, not "No results"', () => {
    const out = nextInbox(null, chatsRows, 'failed');
    expect(out.listing).toEqual({ runs: [], failed: true });
    expect(inboxEmptyText(out.listing)).toBe(INBOX_FAILED);
    expect(inboxEmptyText({ runs: [], failed: false })).toBe(INBOX_EMPTY);
    expect(INBOX_EMPTY).toBe('No results from scheduled jobs yet.');
  });

  it('on a gateway whose rows say nothing of their source, a failure offers no Inbox at all', () => {
    expect(nextInbox(null, [row('c1')], 'failed').listing).toBeNull();
    expect(nextInbox(null, [row('c1')], null).listing).toBeNull();
  });
});

describe('where runs show: they leave All only where the Inbox holds them (D145, D123)', () => {
  const gateways = [
    { id: 'a', name: 'A', baseUrl: 'https://a' },
    { id: 'b', name: 'B', baseUrl: 'https://b' },
  ];

  it('reads the scope as chatsAcross does', () => {
    expect(inboxScope(gateways.slice(0, 1), 'a', 'all')).toBe('single');
    expect(inboxScope(gateways, null, 'all')).toBe('single');
    expect(inboxScope(gateways, 'a', 'all')).toBe('all');
    expect(inboxScope(gateways, 'a', { gatewayId: 'a' })).toBe('open');
    expect(inboxScope(gateways, 'a', { gatewayId: 'b' })).toBe('other');
    // A filter naming a gateway no longer saved shows every gateway.
    expect(inboxScope(gateways, 'a', { gatewayId: 'gone' })).toBe('all');
  });

  it('offers the Inbox under every gateway too, and not while another gateway alone is shown', () => {
    expect(inboxOfferedIn(true, 'single')).toBe(true);
    expect(inboxOfferedIn(true, 'all')).toBe(true);
    expect(inboxOfferedIn(true, 'open')).toBe(true);
    expect(inboxOfferedIn(true, 'other')).toBe(false);
    expect(inboxOfferedIn(false, 'all')).toBe(false);
  });

  it('keeps runs in All, newest first, wherever the Inbox is not offered, so none is unreachable', () => {
    const split = splitInbox([row('c1', { source: 'tui', lastActive: 9 }), row('c2', { source: 'tui', lastActive: 2 })], [row('j1', { source: 'cron', lastActive: 5 })]);
    expect(chatsForAll(split, true).map((s) => s.id)).toEqual(['c1', 'c2']);
    expect(chatsForAll(split, false).map((s) => s.id)).toEqual(['c1', 'j1', 'c2']);
  });
});

describe('chatActions: what a job’s run offers (D145)', () => {
  const ordinary = { job: false, loaded: true, loadFailed: false, edit: true, branch: true, regenerate: true, draftChoices: true };

  it('leaves an ordinary chat as it was', () => {
    expect(chatActions(ordinary)).toEqual({ composer: true, edit: true, branch: true, regenerate: true, draftChoices: true, quote: 'composer', replyReady: false });
  });

  it('gives a run no message box, Edit, Branch or Regenerate, and routes Quote into Reply', () => {
    const a = chatActions({ ...ordinary, job: true });
    expect(a).toMatchObject({ composer: false, edit: false, branch: false, regenerate: false, draftChoices: false, quote: 'reply' });
  });

  it('offers Quote in a run only when Reply could start, and not while a Reply is starting', () => {
    expect(chatActions({ ...ordinary, job: true, loaded: false }).quote).toBeNull();
    expect(chatActions({ ...ordinary, job: true, replying: true }).quote).toBeNull();
    expect(chatActions({ ...ordinary, job: true }).quote).toBe('reply');
    expect(chatActions({ ...ordinary, replying: true }).quote).toBe('composer');
  });

  it('holds Reply until the transcript is read (or could not be), so it never quotes the prompt', () => {
    expect(chatActions({ ...ordinary, job: true, loaded: false }).replyReady).toBe(false);
    expect(chatActions({ ...ordinary, job: true, loaded: true }).replyReady).toBe(true);
    expect(chatActions({ ...ordinary, job: true, loaded: false, loadFailed: true }).replyReady).toBe(true);
  });
});

describe('JobRows: a full listing replaces, other listings add (D145)', () => {
  it('keeps a run the next full listing no longer has, and one noted from search', () => {
    const jobs = new JobRows();
    expect(jobs.replaceListed([row('j1', { source: 'cron' }), row('j2', { source: 'cron' }), row('c1', { source: 'tui' })])).toBe(true);
    expect(jobs.has('c1')).toBe(false);
    expect(jobs.note([row('old', { source: 'cron' })])).toBe(true);
    expect(jobs.replaceListed([row('j2', { source: 'cron' })])).toBe(true);
    // Past the listing's window is not deleted: an open pane keeps its Reply.
    expect(jobs.has('j1')).toBe(true);
    expect(jobs.has('j2')).toBe(true);
    jobs.forget('j1');
    expect(jobs.has('j1')).toBe(false);
    expect(jobs.has('old')).toBe(true);
    expect(jobs.replaceListed([row('j2', { source: 'cron' })])).toBe(false);
  });

  it('holds at most NOTED_JOBS_MAX noted runs, the oldest noted going first', () => {
    const jobs = new JobRows();
    for (let i = 0; i <= NOTED_JOBS_MAX; i++) jobs.note([row(`n${i}`, { source: 'cron' })]);
    expect(jobs.has('n0')).toBe(false);
    expect(jobs.has(`n${NOTED_JOBS_MAX}`)).toBe(true);
  });

  it('never lets runs already listed push noted ones out', () => {
    const jobs = new JobRows();
    const listed = Array.from({ length: NOTED_JOBS_MAX }, (_, i) => row(`l${i}`, { source: 'cron' }));
    jobs.replaceListed(listed);
    expect(jobs.note([row('found', { source: 'cron' })])).toBe(true);
    expect(jobs.note(listed)).toBe(false);
    expect(jobs.has('found')).toBe(true);
    // A listed run the next full listing drops is still a run.
    jobs.replaceListed(listed.slice(1));
    expect(jobs.has('l0')).toBe(true);
  });

  it('marks a chat the gateway refused as a run, once', () => {
    const jobs = new JobRows();
    expect(jobs.mark('x', 'Backup · Dec 16 02:00')).toBe(true);
    expect(jobs.get('x')).toMatchObject({ id: 'x', title: 'Backup · Dec 16 02:00', source: 'cron' });
    expect(jobs.mark('x', null)).toBe(false);
  });
});

describe('Inbox chip: unread runs, shown and spoken (D145)', () => {
  it('shows the unread count and says it', () => {
    expect(inboxChip(3)).toEqual({ text: 'Inbox 3', label: 'Inbox, results from scheduled jobs, 3 unread' });
    expect(inboxChip(0)).toEqual({ text: 'Inbox', label: 'Inbox, results from scheduled jobs, none unread' });
  });
});

describe('a message refused as a job’s run turns the chat into one with Reply (D145)', () => {
  // Hermes's own shapes: gateway/session_cron.py builds the refusal, session_settlement_recovery.completion_payload
  // sends it (the sentence as the turn's text, no `error` key), and the transcript stores it as a failed turn
  // (tests/gateway/test_cron_admission_error_surface.py).
  const REFUSAL = '⚠️ This chat belongs to a scheduled job and only runs that job, so your message was not run. Start a new chat to send it.';
  const SURFACE = { layer: 'gateway', code: 'cron_session_read_only', retryable: false };
  const refusalComplete = { text: REFUSAL, content: REFUSAL, admission_id: 'adm-1', outcome: 'failed', status: 'error', error_surface: SURFACE };
  const jobRun = [
    { id: 1, role: 'user', content: 'Summarize my mail' },
    { id: 2, role: 'assistant', content: 'Three meetings. One urgent mail.' },
  ];
  const storedRefusal = (metadata: unknown) => ({ id: 3, role: 'assistant', content: REFUSAL, display_kind: 'failed_turn', display_metadata: metadata });

  async function settle(store: ChatStore, id: string) {
    for (let i = 0; i < 200 && (store.get(id).busy || store.isLive(id)); i++) await new Promise((r) => setTimeout(r, 0));
  }

  it('reads Hermes’s cron_session_read_only, says so calmly, and stops offering the message box', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, refusalComplete);
      return {};
    };
    const gateway: DashboardClient = client(server);
    const store = new ChatStore(gateway);
    expect(store.jobResult('stored-1')).toBeUndefined();
    expect(store.send('stored-1', 'thanks, now do the same for tomorrow')).toBe(true);
    await settle(store, 'stored-1');
    expect(store.jobResult('stored-1')).toMatchObject({ id: 'stored-1', source: 'cron' });
    const last = store.get('stored-1').items.at(-1);
    expect(last).toMatchObject({ kind: 'notice', text: JOB_REFUSED_NOTE, tone: 'info' });
    // Nothing more goes to the gateway from this chat, and it offers no Branch.
    expect(store.send('stored-1', 'again')).toBe(false);
    expect(store.replyChoices('stored-1', 'any')).toEqual({ branch: false, regenerate: false });
  });

  it('quotes the job’s own result after a refusal, never the refusal, live and after a reload', async () => {
    const server = new FakeServer();
    server.handlers['prompt.submit'] = (_p, sock) => {
      sock.event('message.complete', 'rt-1', 1, refusalComplete);
      return {};
    };
    const store = new ChatStore(client(server, okFetch({ '/api/sessions/stored-1/messages': { messages: jobRun } })));
    await store.load('stored-1');
    store.send('stored-1', 'and tomorrow?');
    await settle(store, 'stored-1');
    expect(store.get('stored-1').items.some((i) => i.kind === 'assistant' && i.text === REFUSAL)).toBe(false);
    expect(jobResultText(store.get('stored-1').items)).toBe('Three meetings. One urgent mail.');

    // Reopened: the refusal is the transcript's tail, stored as a failed turn carrying its error card.
    for (const metadata of [JSON.stringify({ error: REFUSAL, error_surface: SURFACE }), { error: REFUSAL, error_surface: SURFACE }]) {
      const reread = client(new FakeServer(), okFetch({ '/api/sessions/r1/messages': { messages: [...jobRun, storedRefusal(metadata)] } }));
      const items = historyToItems(await reread.getMessages('r1'));
      expect(jobResultText(items)).toBe('Three meetings. One urgent mail.');
      expect(items.at(-1)).toMatchObject({ kind: 'notice', text: JOB_REFUSED_NOTE, tone: 'info' });
    }
  });

  it('keeps an ordinary failed turn as the agent said it', async () => {
    const other = { id: 3, role: 'assistant', content: 'The model is overloaded.', display_kind: 'failed_turn', display_metadata: { error_surface: { code: 'provider_overloaded' } } };
    const reread = client(new FakeServer(), okFetch({ '/api/sessions/r1/messages': { messages: [...jobRun, other] } }));
    expect(jobResultText(historyToItems(await reread.getMessages('r1')))).toBe('The model is overloaded.');
  });

  it('keeps the refused message, the queued ones and the draft, and Reply carries them under the quote', async () => {
    const server = new FakeServer();
    let refuse: (() => void) | undefined;
    server.handlers['prompt.submit'] = (_p, sock) => {
      refuse = () => sock.event('message.complete', 'rt-1', 1, refusalComplete);
      return {};
    };
    const store = new ChatStore(client(server));
    store.send('stored-1', 'and tomorrow?');
    for (let i = 0; i < 200 && !refuse; i++) await new Promise((r) => setTimeout(r, 0));
    expect(store.queue('stored-1', 'and Friday')).toBe(true);
    store.setDraft('stored-1', 'half typed');
    refuse!();
    await settle(store, 'stored-1');
    expect(store.queued('stored-1')).toEqual([]);
    expect(store.draft('stored-1')).toBe('and tomorrow?\n\nand Friday\n\nhalf typed');

    const seed = replySeed({ job: 'Mail', result: 'Three meetings.' });
    store.startJobReply('stored-1', 'new-1', seed);
    expect(store.draft('new-1')).toBe(`${seed}and tomorrow?\n\nand Friday\n\nhalf typed`);
    expect(store.draft('stored-1')).toBe('');
    // Nothing left over: the seed alone.
    store.startJobReply('stored-1', 'new-2', seed);
    expect(store.draft('new-2')).toBe(seed);
  });
});
