import { describe, expect, it } from 'vitest';
import { folderLabel } from '../chatFiles';
import { DemoGateway } from '../demoGateway';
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
});
