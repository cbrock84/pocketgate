import { describe, expect, it } from 'vitest';
import { folderLabel } from '../chatFiles';
import { backupNights, DemoGateway } from '../demoGateway';
import { demoIntent } from '../demoIntent';
import type { ChatEvent } from '../events';
import { chatReducer, initialChatState } from '../transcript';

async function until(pred: () => boolean) {
  for (let i = 0; i < 1000 && !pred(); i++) await new Promise((r) => setTimeout(r, 0));
  if (!pred()) throw new Error('timed out');
}

describe('DemoGateway', () => {
  it('seeds sessions so a reviewer sees history immediately', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const sessions = await demo.listSessions();
    expect(sessions.length).toBeGreaterThan(0);
    expect((await demo.getMessages(sessions[0]!.id)).length).toBeGreaterThan(0);
  });

  it('pauses on an approval and continues with the person’s choice', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const events: ChatEvent[] = [];
    const handle = demo.sendMessage(session.id, 'free some disk', (e) => events.push(e));
    await until(() => events.some((e) => e.type === 'approval.request'));
    const req = events.find((e) => e.type === 'approval.request');
    if (req?.type !== 'approval.request') throw new Error('no approval');
    await demo.resolveApproval(req.approval, 'deny');
    await handle.done;
    const state = events.reduce(chatReducer, initialChatState);
    expect(events.at(-2)).toMatchObject({ type: 'run.terminal', status: 'completed' });
    expect(state.items.some((i) => i.kind === 'tool' && i.status === 'failed')).toBe(true);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringMatching(/Nothing was deleted/) });
  });

  it('stop cancels a run that is waiting on an approval', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const events: ChatEvent[] = [];
    const handle = demo.sendMessage(session.id, 'x', (e) => events.push(e));
    await until(() => events.some((e) => e.type === 'approval.request'));
    const started = events[0];
    if (started?.type !== 'run.started') throw new Error('no run');
    await demo.stopRun(started.runId);
    await handle.done;
    expect(events.at(-2)).toMatchObject({ type: 'run.terminal', status: 'cancelled' });
  });

  it('asks a question on the second turn and uses the answer', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const first: ChatEvent[] = [];
    const one = demo.sendMessage(session.id, 'free some disk', (e) => first.push(e));
    await until(() => first.some((e) => e.type === 'approval.request'));
    const req = first.find((e) => e.type === 'approval.request');
    if (req?.type !== 'approval.request') throw new Error('no approval');
    await demo.resolveApproval(req.approval, 'deny');
    await one.done;

    const events: ChatEvent[] = [];
    const two = demo.sendMessage(session.id, 'keep it tidy', (e) => events.push(e));
    await until(() => events.some((e) => e.type === 'prompt.request'));
    const asked = events.find((e) => e.type === 'prompt.request');
    if (asked?.type !== 'prompt.request') throw new Error('no question');
    expect(asked.prompt.questions?.[0]?.choices).toContain('Sunday 3 AM');
    await demo.answerPrompt(asked.prompt, { kind: 'clarify', answers: { when: 'Sunday 3 AM' } });
    await two.done;
    const state = events.reduce(chatReducer, initialChatState);
    expect(state.items.some((i) => i.kind === 'reasoning')).toBe(true);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringMatching(/Sunday 3 AM/) });
  });

  it('names an attached file back without spending a scripted turn', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const events: ChatEvent[] = [];
    const file = { kind: 'file' as const, name: 'notes.txt', mime: 'text/plain', base64: 'YQ==', bytes: 1 };
    await demo.sendMessage(session.id, '', (e) => events.push(e), [file]).done;
    const state = events.reduce(chatReducer, initialChatState);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringMatching(/notes\.txt/) });
    // The scripted approval turn is still next.
    const next: ChatEvent[] = [];
    const handle = demo.sendMessage(session.id, 'go', (e) => next.push(e));
    await until(() => next.some((e) => e.type === 'approval.request'));
    handle.abort();
  });
  it('searches titles and message text, so the search field works for a reviewer', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const byTitle = await demo.searchSessions('PULL REQ');
    expect(byTitle.map((s) => s.title)).toEqual(['Summarize open PRs']);
    const byBody = await demo.searchSessions('restic');
    expect(byBody.map((s) => s.title)).toEqual(['Nightly backup check']);
    expect(byBody[0]?.preview).toMatch(/restic/);
    expect(await demo.searchSessions('zebra')).toEqual([]);
    expect(await demo.searchSessions('  ')).toEqual([]);
  });

  it('runs several tool steps on the third turn and replies with a code block', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const first: ChatEvent[] = [];
    const one = demo.sendMessage(session.id, 'free some disk', (e) => first.push(e));
    await until(() => first.some((e) => e.type === 'approval.request'));
    const req = first.find((e) => e.type === 'approval.request');
    if (req?.type !== 'approval.request') throw new Error('no approval');
    await demo.resolveApproval(req.approval, 'once');
    await one.done;
    const second: ChatEvent[] = [];
    const two = demo.sendMessage(session.id, 'keep it tidy', (e) => second.push(e));
    await until(() => second.some((e) => e.type === 'prompt.request'));
    const asked = second.find((e) => e.type === 'prompt.request');
    if (asked?.type !== 'prompt.request') throw new Error('no question');
    await demo.answerPrompt(asked.prompt, { kind: 'clarify', answers: { when: 'Sunday 3 AM' } });
    await two.done;

    const events: ChatEvent[] = [];
    await demo.sendMessage(session.id, 'show me the script', (e) => events.push(e)).done;
    const state = events.reduce(chatReducer, initialChatState);
    const tools = state.items.filter((i) => i.kind === 'tool');
    expect(tools.length).toBeGreaterThanOrEqual(3);
    expect(new Set(tools.map((t) => (t.kind === 'tool' ? t.tool : ''))).size).toBeGreaterThanOrEqual(2);
    expect(tools.every((t) => t.kind === 'tool' && t.status === 'done')).toBe(true);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringMatching(/```sh\n[\s\S]+```/) });
    // Later turns fall back to the plain scripted line.
    const later: ChatEvent[] = [];
    await demo.sendMessage(session.id, 'more', (e) => later.push(e)).done;
    expect(later.some((e) => e.type === 'tool.started')).toBe(false);
  });

  it('reports its home, so an approval shows the chat folder as ~/project', async () => {
    const g = new DemoGateway();
    const [first] = await g.listSessions();
    const label = folderLabel(await g.chatFolder(first!.id), { home: await g.homeFolder() });
    expect(label).toEqual({ text: '~/project', full: '/home/demo/project' });
  });
  it('answers the suggested prompts with their own replies, not the disk script', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const recent = await demo.createSession();
    const events: ChatEvent[] = [];
    await demo.sendMessage(recent.id, 'What ran in the last hour?', (e) => events.push(e)).done;
    expect(events.some((e) => e.type === 'approval.request')).toBe(false);
    const state = events.reduce(chatReducer, initialChatState);
    expect(state.items.some((i) => i.kind === 'tool' && i.status === 'done')).toBe(true);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringMatching(/Inbox triage/) });
    expect(JSON.stringify(events)).not.toMatch(/df -h|pip cache/);

    const about = await demo.createSession();
    const more: ChatEvent[] = [];
    await demo.sendMessage(about.id, 'What can you do on this computer?', (e) => more.push(e)).done;
    expect(more.some((e) => e.type === 'approval.request' || e.type === 'tool.started')).toBe(false);
    // The disk story is still there to ask for, in the same chat.
    const next: ChatEvent[] = [];
    const handle = demo.sendMessage(about.id, 'How much disk space is free?', (e) => next.push(e));
    await until(() => next.some((e) => e.type === 'approval.request'));
    handle.abort();
  });

  it('labels the disk run as a sample when the question has no script', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const session = await demo.createSession();
    const events: ChatEvent[] = [];
    const handle = demo.sendMessage(session.id, 'Book me a flight', (e) => events.push(e));
    await until(() => events.some((e) => e.type === 'approval.request'));
    const text = events.map((e) => (e.type === 'assistant.delta' ? e.delta : '')).join('');
    expect(text).toMatch(/sample run/);
    handle.abort();
  });

  it('shows the same disk use in the chat and on the Gateway screen, before and after the cleanup', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const percent = async () => (await demo.server.getSystemStats())!.disk!.percent;
    const before = await percent();
    const session = await demo.createSession();
    const events: ChatEvent[] = [];
    const handle = demo.sendMessage(session.id, 'How much disk space is free?', (e) => events.push(e));
    await until(() => events.some((e) => e.type === 'approval.request'));
    const df = events.find((e) => e.type === 'tool.completed');
    if (df?.type !== 'tool.completed') throw new Error('no df');
    expect(df.output).toContain(`${before}%`);
    const said = events.map((e) => (e.type === 'assistant.delta' ? e.delta : '')).join('');
    expect(said).toContain(`The disk is ${before}% full`);
    const req = events.find((e) => e.type === 'approval.request');
    if (req?.type !== 'approval.request') throw new Error('no approval');
    await demo.resolveApproval(req.approval, 'once');
    await handle.done;
    const after = await percent();
    expect(after).toBeLessThan(before);
    const state = events.reduce(chatReducer, initialChatState);
    expect(state.items.at(-1)).toMatchObject({ kind: 'assistant', text: expect.stringContaining(`${after}%`) });
  });

  it('dates the backup chat from today, so last night is last night', async () => {
    // Dec 22 2026, 9:58 PM local.
    const now = new Date(2026, 11, 22, 21, 58).getTime() / 1000;
    const demo = new DemoGateway({ stepMs: 0, now: () => now });
    const backup = (await demo.listSessions()).find((s) => s.title === 'Nightly backup check')!;
    const text = (await demo.getMessages(backup.id)).map((m) => m.content).join('\n');
    expect(text).toContain('2026-12-22 03:00');
    expect(text).toMatch(/\| Dec 22 \| 3:00 AM/);
    expect(text).toMatch(/\| Dec 20 \|/);
    expect(text).not.toMatch(/Nov 28|2026-11-28/);
    // Before 3 AM, last night's run is the previous day's.
    const early = backupNights(new Date(2026, 11, 22, 1, 30).getTime() / 1000, 2);
    expect(early.map((d) => d.getDate())).toEqual([21, 20]);
  });
});

describe('demoIntent', () => {
  it('reads the suggested prompts and disk questions', () => {
    expect(demoIntent('What ran in the last hour?')).toBe('recent');
    expect(demoIntent('What can you do on this computer?')).toBe('abilities');
    expect(demoIntent('How much disk space is free?')).toBe('disk');
    expect(demoIntent('free some disk')).toBe('disk');
    expect(demoIntent('The server feels sluggish. Can you take a look?')).toBe('disk');
    expect(demoIntent('Book me a flight')).toBe('other');
  });
});
