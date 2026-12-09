import { describe, expect, it } from 'vitest';

import { ApprovalAlerts, type ApprovalAlert } from '../approvalAlerts';
import type { PendingApproval } from '../chatStore';

function fakeSource() {
  let pending: PendingApproval[] = [];
  const listeners = new Set<() => void>();
  return {
    pendingApprovals: () => pending,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set(next: PendingApproval[]) {
      pending = next;
      for (const l of listeners) l();
    },
  };
}

function fakeSink() {
  const shown: ApprovalAlert[] = [];
  const cleared: string[] = [];
  return { shown, cleared, show: (a: ApprovalAlert) => shown.push(a), clear: (k: string) => cleared.push(k) };
}

const approval = (sessionId: string, itemId: string, command = 'rm -rf /tmp/build'): PendingApproval => ({
  sessionId,
  itemId,
  approval: { runId: 'r1', command, choices: ['once', 'deny'] },
});

describe('approval alerts (D12)', () => {
  it('stays quiet while the app is in front', () => {
    const source = fakeSource();
    const sink = fakeSink();
    new ApprovalAlerts(source, sink).start();
    source.set([approval('s1', 'a1')]);
    expect(sink.shown).toEqual([]);
  });

  it('alerts for a waiting approval when the app leaves the foreground, once', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    source.set([approval('s1', 'a1')]);
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    alerts.setForeground(true);
    alerts.setForeground(false);
    expect(sink.shown.map((a) => a.key)).toEqual(['s1:a1']);
    expect(sink.shown[0]!.sessionId).toBe('s1');
  });

  it('alerts for an approval that arrives in the background', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    expect(sink.shown.map((a) => a.key)).toEqual(['s1:a1', 's2:a2']);
  });

  it('clears an alert once its approval is answered', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    source.set([]);
    expect(sink.cleared).toEqual(['s1:a1']);
  });

  it('never puts the command on the lock screen', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1', 'curl -H "Authorization: Bearer sk-secret" x')]);
    expect(JSON.stringify(sink.shown)).not.toContain('sk-secret');
  });

  it('stops listening when stopped', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(false);
    alerts.stop();
    source.set([approval('s1', 'a1')]);
    expect(sink.shown).toEqual([]);
  });
});

describe('alerts for questions', () => {
  it('alerts once for a question that waits while the app is in the background, without its text', () => {
    const shown: { key: string; body: string }[] = [];
    const listeners = new Set<() => void>();
    const prompts = [{ sessionId: 's1', itemId: 'i9', prompt: { runId: 'r', requestId: 'q', kind: 'clarify' as const, questions: [{ qid: 'a', question: 'Delete the production database?', choices: [], multi: false }] } }];
    const alerts = new ApprovalAlerts(
      { pendingApprovals: () => [], pendingPrompts: () => prompts, subscribe: (l) => (listeners.add(l), () => listeners.delete(l)) },
      { show: (a) => shown.push(a), clear: () => undefined },
    );
    alerts.start();
    alerts.setForeground(false);
    for (const l of listeners) l();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ key: 's1:i9', body: 'It has a question it cannot go on without.' });
    expect(JSON.stringify(shown)).not.toContain('production');
  });
});

describe('alert badge and grouping', () => {
  it('stacks each chat’s alerts together', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1'), approval('s1', 'a2'), approval('s2', 'a3')]);
    expect(sink.shown.map((a) => a.thread)).toEqual(['chat:s1', 'chat:s1', 'chat:s2']);
  });

  it('badges what waits, in front or not, and clears it when answered', () => {
    const source = fakeSource();
    const badges: number[] = [];
    const sink = { ...fakeSink(), badge: (n: number) => badges.push(n) };
    const alerts = new ApprovalAlerts(source, sink);
    alerts.start();
    alerts.setForeground(true);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    source.set([approval('s2', 'a2')]);
    source.set([]);
    expect(badges).toEqual([0, 2, 1, 0]);
  });
});
