import { describe, expect, it } from 'vitest';

import { toTurnEvent } from '../dashboardClient';
import { chatReducer, initialChatState, type ChatAction, type ChatState } from '../transcript';

const run = (actions: ChatAction[], from: ChatState = initialChatState) => actions.reduce(chatReducer, from);
const started = (): ChatAction[] => [{ type: 'local.send', text: 'hi' }, { type: 'run.started', runId: 'r1' }];

describe('wait line', () => {
  it('shows why a running turn is quiet, and clears when output resumes', () => {
    const waiting = run([...started(), { type: 'status', line: 'Rate limited, retrying in 30s' }]);
    expect(waiting.waitLine).toBe('Rate limited, retrying in 30s');
    expect(waiting.items.map((i) => i.kind)).toEqual(['user']);
    expect(chatReducer(waiting, { type: 'assistant.delta', delta: 'Hi' }).waitLine).toBeUndefined();
    expect(chatReducer(waiting, { type: 'tool.started', tool: 'terminal' }).waitLine).toBeUndefined();
    expect(chatReducer(waiting, { type: 'assistant.reasoning', delta: 'hm' }).waitLine).toBeUndefined();
    expect(chatReducer(waiting, { type: 'status', line: '' }).waitLine).toBeUndefined();
  });

  it('never outlives the turn', () => {
    const waiting = run([...started(), { type: 'status', line: 'Compacting the conversation' }]);
    expect(chatReducer(waiting, { type: 'run.terminal', status: 'completed' }).waitLine).toBeUndefined();
    expect(chatReducer(waiting, { type: 'error', message: 'x' }).waitLine).toBeUndefined();
    expect(chatReducer(waiting, { type: 'local.released' }).waitLine).toBeUndefined();
    // A late line after the turn ended is dropped.
    expect(run([{ type: 'status', line: 'Thinking' }]).waitLine).toBeUndefined();
  });

  it('maps the dashboard status and thinking events', () => {
    expect(toTurnEvent({ type: 'status.update', sessionId: 's', seq: 1, payload: { kind: 'lifecycle', text: '⏳ Retrying in 4s...' } })).toEqual({
      type: 'status',
      runId: 's',
      line: 'Retrying in 4s',
    });
    expect(toTurnEvent({ type: 'thinking.delta', sessionId: 's', seq: 2, payload: { text: '(◕‿◕) pondering...' } })).toMatchObject({ line: 'Thinking' });
    expect(toTurnEvent({ type: 'status.update', sessionId: 's', seq: 3, payload: { kind: 'heartbeat', text: '♥' } })).toBeNull();
  });
});
