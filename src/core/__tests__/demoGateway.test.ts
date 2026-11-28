import { describe, expect, it } from 'vitest';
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
});
