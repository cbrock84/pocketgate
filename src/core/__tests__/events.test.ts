import { describe, expect, it } from 'vitest';
import { toChatEvent } from '../events';

const f = (event: string, data: unknown) => ({ event, data: JSON.stringify(data) });

describe('toChatEvent', () => {
  it('maps the session stream lifecycle', () => {
    expect(toChatEvent(f('run.started', { run_id: 'r1', session_id: 's1' }))).toEqual({
      type: 'run.started',
      runId: 'r1',
      sessionId: 's1',
    });
    expect(toChatEvent(f('run.cancelled', { run_id: 'r1', turn_exit_reason: 'interrupted_by_user' }))).toMatchObject({
      type: 'run.terminal',
      status: 'cancelled',
      reason: 'interrupted_by_user',
    });
  });

  it('marks tool.failed and tool.completed with error=true as failed', () => {
    expect(toChatEvent(f('tool.failed', { tool_name: 'terminal' }))).toMatchObject({ type: 'tool.completed', failed: true });
    expect(toChatEvent(f('tool.completed', { tool: 'terminal', error: true }))).toMatchObject({ failed: true, tool: 'terminal' });
    expect(toChatEvent(f('tool.completed', { tool_name: 'terminal' }))).toMatchObject({ failed: false });
  });

  it('reads approval.request, keeping only known choices', () => {
    const e = toChatEvent(
      f('approval.request', {
        event: 'approval.request',
        run_id: 'r1',
        command: 'rm -rf build',
        description: 'recursive delete',
        choices: ['once', 'session', 'bogus', 'deny'],
      }),
    );
    expect(e).toEqual({
      type: 'approval.request',
      approval: { runId: 'r1', requestId: undefined, command: 'rm -rf build', description: 'recursive delete', choices: ['once', 'session', 'deny'] },
    });
  });

  it('falls back to the payload event name when the frame has none', () => {
    expect(toChatEvent({ event: 'message', data: JSON.stringify({ event: 'message.delta', delta: 'x' }) })).toMatchObject({
      type: 'assistant.delta',
      delta: 'x',
    });
  });

  it('does not throw on unknown events or bad JSON', () => {
    expect(toChatEvent(f('subagent.start', {}))).toEqual({ type: 'unknown', name: 'subagent.start' });
    expect(toChatEvent({ event: 'assistant.delta', data: '{not json' })).toMatchObject({ type: 'assistant.delta', delta: '' });
  });
});
