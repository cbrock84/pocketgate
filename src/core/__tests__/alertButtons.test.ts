import { describe, expect, it } from 'vitest';

import { alertButtons, alertButtonPlan, MAX_ALERT_REPLY } from '../alertButtons';
import type { PendingApproval, PendingPrompt } from '../chatStore';

const approval = (choices: PendingApproval['approval']['choices'] = ['once', 'session', 'always', 'deny']): PendingApproval => ({
  sessionId: 's1',
  itemId: 'a1',
  approval: { runId: 'r', command: 'rm -rf /tmp/x', choices },
});
const question = (choices: string[], multi = false, more = false): PendingPrompt => ({
  sessionId: 's1',
  itemId: 'q1',
  prompt: {
    runId: 'r',
    requestId: 'req',
    kind: 'clarify',
    questions: [{ qid: 'x', question: 'Which branch?', choices, multi }, ...(more ? [{ qid: 'y', question: 'And?', choices: [], multi: false }] : [])],
  },
});

describe('alertButtons (D73 on Android, D132)', () => {
  it('offers Deny on an approval, and never Allow', () => {
    const b = alertButtons(approval());
    expect(b.map((x) => x.id)).toEqual(['deny']);
    expect(b.some((x) => /allow|approve|once|always/i.test(x.title))).toBe(false);
  });
  it('offers nothing on an approval that cannot be denied', () => {
    expect(alertButtons(approval(['once']))).toEqual([]);
  });
  it('offers only the reply field on a question while the question preview is off (D139 B)', () => {
    expect(alertButtons(question(['main', 'dev']))).toEqual([{ id: 'reply', title: 'Reply', reply: true }]);
  });
  it('with the question preview on, offers up to two answers and a reply field on a one-pick question', () => {
    expect(alertButtons(question(['main', 'dev']), { questionPreview: true })).toEqual([
      { id: 'choice:0', title: 'main' },
      { id: 'choice:1', title: 'dev' },
      { id: 'reply', title: 'Reply', reply: true },
    ]);
  });
  it('offers only the reply field when the answers do not all fit, so no answer is hidden', () => {
    expect(alertButtons(question(['a', 'b', 'c']))).toEqual([{ id: 'reply', title: 'Reply', reply: true }]);
  });
  it('offers only the reply field on a pick-several question: one tap cannot pick several', () => {
    expect(alertButtons(question(['a', 'b'], true))).toEqual([{ id: 'reply', title: 'Reply', reply: true }]);
  });
  it('offers nothing when several questions wait: they are answered in the app', () => {
    expect(alertButtons(question(['a'], false, true))).toEqual([]);
  });
  it('offers nothing for a secret or a sudo password: those are never typed into an alert', () => {
    const secret: PendingPrompt = { sessionId: 's', itemId: 'i', prompt: { runId: 'r', requestId: 'q', kind: 'secret', label: 'API key' } };
    const sudo: PendingPrompt = { sessionId: 's', itemId: 'i', prompt: { runId: 'r', requestId: 'q', kind: 'sudo', label: 'apt install' } };
    expect(alertButtons(secret)).toEqual([]);
    expect(alertButtons(sudo)).toEqual([]);
  });
  it('cuts long answer labels and drops hidden characters', () => {
    const [b] = alertButtons(question(['x'.repeat(80) + '‮', 'y']), { questionPreview: true });
    expect(b!.title.length).toBeLessThanOrEqual(30);
    expect(b!.title).not.toMatch(/‮/);
  });
});

describe('alertButtonPlan', () => {
  const data = { gatewayId: 'gw', sessionId: 's1', itemId: 'a1' };
  it('denies an approval still waiting on the open gateway', () => {
    expect(alertButtonPlan({ data, action: 'deny', text: undefined, openGatewayId: 'gw', locked: false, pending: [approval()] })).toEqual({ kind: 'deny', sessionId: 's1', itemId: 'a1' });
  });
  it('does nothing but open when the alert belongs to another gateway', () => {
    expect(alertButtonPlan({ data, action: 'deny', text: undefined, openGatewayId: 'other', locked: false, pending: [approval()] })).toEqual({ kind: 'open' });
  });
  it('does nothing but open once the approval was answered elsewhere', () => {
    expect(alertButtonPlan({ data, action: 'deny', text: undefined, openGatewayId: 'gw', locked: false, pending: [] })).toEqual({ kind: 'open' });
  });
  it('answers with the pick the button showed, checked against the question still waiting', () => {
    const q = question(['main', 'dev']);
    const d = { ...data, itemId: 'q1' };
    expect(alertButtonPlan({ data: { ...d, choices: ['main', 'dev'] }, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, questionPreview: true, pending: [q] })).toEqual({ kind: 'answer', sessionId: 's1', itemId: 'q1', answer: { kind: 'clarify', answers: { x: 'dev' } } });
    // With the preview off the alert never showed answers, so a pick is not sent (D139 B).
    expect(alertButtonPlan({ data: { ...d, choices: ['main', 'dev'] }, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, pending: [q] })).toEqual({ kind: 'open' });
    // The question changed under the alert: its buttons no longer match, so nothing is sent.
    expect(alertButtonPlan({ data: { ...d, choices: ['main', 'dev'] }, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, pending: [question(['prod', 'test'])] })).toEqual({ kind: 'open' });
    expect(alertButtonPlan({ data: { ...d, choices: ['main', 'dev'] }, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, pending: [question(['a', 'b', 'c'])] })).toEqual({ kind: 'open' });
    // An alert that did not record its answers sends none.
    expect(alertButtonPlan({ data: d, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, pending: [q] })).toEqual({ kind: 'open' });
  });
  it('sends a typed reply, trimmed and capped; an empty one only opens', () => {
    const d = { ...data, itemId: 'q1' };
    const q = question(['a', 'b', 'c']);
    expect(alertButtonPlan({ data: d, action: 'reply', text: '  feature/x  ', openGatewayId: 'gw', locked: false, pending: [q] })).toEqual({ kind: 'answer', sessionId: 's1', itemId: 'q1', answer: { kind: 'clarify', answers: { x: 'feature/x' } } });
    expect(alertButtonPlan({ data: d, action: 'reply', text: '   ', openGatewayId: 'gw', locked: false, pending: [q] })).toEqual({ kind: 'open' });
    const long = alertButtonPlan({ data: d, action: 'reply', text: 'z'.repeat(MAX_ALERT_REPLY + 50), openGatewayId: 'gw', locked: false, pending: [q] });
    expect(long.kind === 'answer' && long.answer.kind === 'clarify' && long.answer.answers.x!.length).toBe(MAX_ALERT_REPLY);
  });
  it('does nothing but open while the app lock is up (D133)', () => {
    expect(alertButtonPlan({ data, action: 'deny', text: undefined, openGatewayId: 'gw', locked: true, pending: [approval()] })).toEqual({ kind: 'open' });
  });
  it('acts only on a button the alert could have shown', () => {
    expect(alertButtonPlan({ data, action: 'deny', text: undefined, openGatewayId: 'gw', locked: false, pending: [approval(['once'])] })).toEqual({ kind: 'open' });
    const three = question(['a', 'b', 'c']);
    expect(alertButtonPlan({ data: { ...data, itemId: 'q1', choices: ['a', 'b', 'c'] }, action: 'choice:1', text: undefined, openGatewayId: 'gw', locked: false, pending: [three] })).toEqual({ kind: 'open' });
  });
  it('never turns any action into an Allow, whatever the action id says', () => {
    for (const action of ['once', 'always', 'session', 'allow', 'choice:0']) {
      expect(alertButtonPlan({ data, action, text: undefined, openGatewayId: 'gw', locked: false, pending: [approval()] })).toEqual({ kind: 'open' });
    }
  });
});
