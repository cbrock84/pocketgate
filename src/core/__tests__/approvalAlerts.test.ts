import { describe, expect, it } from 'vitest';

import { alertKey, alertTapTarget, ApprovalAlerts, legacyAlertKey, type ApprovalAlert } from '../approvalAlerts';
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

const GW = 'gw-home';
const k = (sessionId: string, itemId: string) => alertKey(GW, { sessionId, itemId });

const approval = (sessionId: string, itemId: string, command = 'rm -rf /tmp/build'): PendingApproval => ({
  sessionId,
  itemId,
  approval: { runId: 'r1', command, choices: ['once', 'deny'] },
});

describe('approval alerts (D12)', () => {
  it('stays quiet while the app is in front', () => {
    const source = fakeSource();
    const sink = fakeSink();
    new ApprovalAlerts(source, sink, GW).start();
    source.set([approval('s1', 'a1')]);
    expect(sink.shown).toEqual([]);
  });

  it('alerts for a waiting approval when the app leaves the foreground, once', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    source.set([approval('s1', 'a1')]);
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    alerts.setForeground(true);
    alerts.setForeground(false);
    expect(sink.shown.map((a) => a.key)).toEqual([k('s1', 'a1')]);
    expect(sink.shown[0]!.sessionId).toBe('s1');
  });

  it('alerts for an approval that arrives in the background', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    expect(sink.shown.map((a) => a.key)).toEqual([k('s1', 'a1'), k('s2', 'a2')]);
  });

  it('clears an alert once its approval is answered', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    source.set([]);
    expect(sink.cleared).toContain(k('s1', 'a1'));
  });

  it('never puts the command on the lock screen', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1', 'curl -H "Authorization: Bearer sk-secret" x')]);
    expect(JSON.stringify(sink.shown)).not.toContain('sk-secret');
  });

  it('stops listening when stopped', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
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
      GW,
    );
    alerts.start();
    alerts.setForeground(false);
    for (const l of listeners) l();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ key: k('s1', 'i9'), body: 'It has a question it cannot go on without.' });
    expect(JSON.stringify(shown)).not.toContain('production');
  });
});

describe('alert badge and grouping', () => {
  it('stacks each chat’s alerts together', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1'), approval('s1', 'a2'), approval('s2', 'a3')]);
    const [t1, t2, t3] = sink.shown.map((a) => a.thread);
    expect(t1).toBe(t2);
    expect(t1).not.toBe(t3);
  });

  it('badges what waits, in front or not, and clears it when answered', () => {
    const source = fakeSource();
    const badges: number[] = [];
    const sink = { ...fakeSink(), badge: (n: number) => badges.push(n) };
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(true);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    source.set([approval('s2', 'a2')]);
    source.set([]);
    expect(badges).toEqual([0, 2, 1, 0]);
  });
});

/**
 * D121: two gateways' chats can share an id, so every alert key and thread
 * names the gateway too. Alerts already delivered by 1.2, under the old key,
 * are taken down when the same approval alerts again, so it never shows twice.
 */
describe('alert keys name the gateway (D121)', () => {
  it('the same chat and item on two gateways get two keys and two threads', () => {
    const shown: ApprovalAlert[][] = [[], []];
    const sources = [fakeSource(), fakeSource()];
    ['gw-home', 'gw-lab'].forEach((gw, i) => {
      const alerts = new ApprovalAlerts(sources[i]!, { show: (a) => shown[i]!.push(a), clear: () => undefined }, gw);
      alerts.start();
      alerts.setForeground(false);
      sources[i]!.set([approval('s1', 'a1')]);
    });
    const [home, lab] = [shown[0]![0]!, shown[1]![0]!];
    expect(home.key).not.toBe(lab.key);
    expect(home.thread).not.toBe(lab.thread);
    expect(home).toMatchObject({ gatewayId: 'gw-home', sessionId: 's1' });
    expect(lab).toMatchObject({ gatewayId: 'gw-lab', sessionId: 's1' });
  });

  it('a separator inside an id cannot make two different alerts share a key', () => {
    expect(alertKey('gw-a', { sessionId: 'b/c', itemId: 'd' })).not.toBe(alertKey('gw-a/b', { sessionId: 'c', itemId: 'd' }));
    expect(alertKey('gw-a', { sessionId: 's#1', itemId: 'i' })).not.toBe(alertKey('gw-a', { sessionId: 's', itemId: '1#i' }));
    expect(alertKey('gw-a', { sessionId: 's:1', itemId: 'i' })).not.toBe(alertKey('gw-a', { sessionId: 's', itemId: '1:i' }));
  });

  it('a new key is never the key 1.2 gave the same approval', () => {
    expect(legacyAlertKey({ sessionId: 's1', itemId: 'a1' })).toBe('s1:a1');
    expect(k('s1', 'a1')).not.toBe('s1:a1');
  });

  it('before alerting, the alert 1.2 may have left for the same approval is taken down, so it shows once', () => {
    const source = fakeSource();
    const events: string[] = [];
    const alerts = new ApprovalAlerts(source, { show: (a) => events.push(`show ${a.key}`), clear: (key) => events.push(`clear ${key}`) }, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    expect(events).toEqual(['clear s1:a1', `show ${k('s1', 'a1')}`]);
  });

  it('answering takes down the alert under its new key', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1')]);
    sink.cleared.length = 0;
    source.set([]);
    expect(sink.cleared).toEqual([k('s1', 'a1')]);
  });

  it('the badge still counts every waiting item once', () => {
    const source = fakeSource();
    const badges: number[] = [];
    const alerts = new ApprovalAlerts(source, { ...fakeSink(), badge: (n: number) => badges.push(n) }, GW);
    alerts.start();
    source.set([approval('s1', 'a1'), approval('s1', 'a2')]);
    expect(badges).toEqual([2]);
  });
});

describe('taking alerts down when the gateway closes', () => {
  it('takes down every alert it delivered, and alerts again only for what waits after', () => {
    const source = fakeSource();
    const sink = fakeSink();
    const alerts = new ApprovalAlerts(source, sink, GW);
    alerts.start();
    alerts.setForeground(false);
    source.set([approval('s1', 'a1'), approval('s2', 'a2')]);
    sink.cleared.length = 0;
    alerts.stop();
    alerts.takeDown();
    expect(sink.cleared).toEqual([k('s1', 'a1'), k('s2', 'a2')]);
    // Stopped: nothing it no longer listens to shows again, and a second take-down clears nothing more.
    source.set([approval('s1', 'a1'), approval('s3', 'a3')]);
    alerts.takeDown();
    expect(sink.cleared).toEqual([k('s1', 'a1'), k('s2', 'a2')]);
    expect(sink.shown.map((a) => a.key)).toEqual([k('s1', 'a1'), k('s2', 'a2')]);
  });
});

/**
 * Where a tapped approval alert goes (D121). Its data names the chat and, from
 * 1.3, the gateway; a chat id means nothing on any other gateway, so a tap
 * never opens it on whichever gateway happens to be open.
 */
describe('alertTapTarget', () => {
  const saved = ['gw-home', 'gw-lab'];

  it('an alert from the open gateway opens its chat', () => {
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-home' }, 'gw-home', saved)).toEqual({ kind: 'open', sessionId: 's1' });
  });

  it('an alert from another saved gateway asks to switch, and never opens the chat here', () => {
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-lab' }, 'gw-home', saved)).toEqual({ kind: 'switch', gatewayId: 'gw-lab', sessionId: 's1' });
    // From the demo to a saved gateway, too.
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-lab' }, 'demo', saved)).toEqual({ kind: 'switch', gatewayId: 'gw-lab', sessionId: 's1' });
  });

  it('a 1.2 alert names no gateway, and opens on the gateway that is open', () => {
    expect(alertTapTarget({ sessionId: 's1' }, 'gw-home', saved)).toEqual({ kind: 'open', sessionId: 's1' });
    expect(alertTapTarget({ sessionId: 's1' }, 'demo', saved)).toEqual({ kind: 'open', sessionId: 's1' });
  });

  it('a demo alert opens only in the demo', () => {
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'demo' }, 'demo', saved)).toEqual({ kind: 'open', sessionId: 's1' });
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'demo' }, 'gw-home', saved)).toEqual({ kind: 'ignore' });
    // Even beside a saved gateway whose stored id reads 'demo'.
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'demo' }, 'gw-home', [...saved, 'demo'])).toEqual({ kind: 'ignore' });
  });

  it('an alert from a gateway no longer saved is ignored', () => {
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-gone' }, 'gw-home', saved)).toEqual({ kind: 'ignore' });
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-gone' }, 'demo', saved)).toEqual({ kind: 'ignore' });
  });

  it('with nothing open, only an alert from a saved gateway goes anywhere', () => {
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'gw-lab' }, null, saved)).toEqual({ kind: 'switch', gatewayId: 'gw-lab', sessionId: 's1' });
    expect(alertTapTarget({ sessionId: 's1' }, null, saved)).toEqual({ kind: 'ignore' });
    expect(alertTapTarget({ sessionId: 's1', gatewayId: 'demo' }, null, saved)).toEqual({ kind: 'ignore' });
    expect(alertTapTarget({ sessionId: 's1', gatewayId: null }, null, saved)).toEqual({ kind: 'ignore' });
  });

  it('data of the wrong shape is ignored', () => {
    for (const data of [null, undefined, 'x', [], {}, { sessionId: '' }, { sessionId: 7 }, { sessionId: 's1', gatewayId: 7 }, { sessionId: 's1', gatewayId: '' }, { sessionId: 's1', gatewayId: null }]) {
      expect(alertTapTarget(data, 'gw-home', saved)).toEqual({ kind: 'ignore' });
    }
  });
});
