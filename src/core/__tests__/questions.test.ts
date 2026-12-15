/**
 * Questions the agent asks (D125). Wire facts from hermes-agent v1.0.0 (tag v1.0.0, 2e0157d), read, not run:
 * a multi-select answer is read as a JSON array of labels, and any other string as one answer
 * (`_clean_answer`, tools/clarify_tool.py:36); a gateway question says how long the gateway waits
 * (`timeout_s`, gateway/local_viewer_events.py:248).
 */
import { describe, expect, it } from 'vitest';

import type { ClarifyQuestion, PromptRequest } from '../events';
import type { ChatItem } from '../transcript';
import { clarifyValue, promptWaitLine, questionNumber, readableAnswer, waitWords } from '../questions';

const one: ClarifyQuestion = { qid: 'q1', question: 'Which branch?', choices: ['main', 'dev'], multi: false };
const many: ClarifyQuestion = { qid: 'q2', question: 'Which checks?', choices: ['lint', 'test', 'build'], multi: true };

/** Hermes's reading of a multi-select answer string (tools/clarify_tool.py:36-47), for the assertions. */
function hermesReadsMulti(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String).filter((s) => s.trim() !== '');
  } catch {
    // Not JSON: one typed answer.
  }
  return [raw];
}

describe('clarifyValue', () => {
  it('sends several picks so Hermes reads each one, not one joined answer', () => {
    const value = clarifyValue(many, ['lint', 'build'], '');
    expect(value).not.toBeNull();
    expect(hermesReadsMulti(value!)).toEqual(['lint', 'build']);
  });

  it('sends one pick of a multi-select question as a list of one', () => {
    expect(hermesReadsMulti(clarifyValue(many, ['test'], '')!)).toEqual(['test']);
  });

  it('sends a single-choice pick as the label itself', () => {
    expect(clarifyValue(one, ['dev'], '')).toBe('dev');
  });

  it('lets typed text win over picks, sent as typed', () => {
    expect(clarifyValue(many, ['lint'], '  only lint on CI  ')).toBe('only lint on CI');
    expect(clarifyValue(one, [], 'staging')).toBe('staging');
  });

  it('is null with nothing picked or typed', () => {
    expect(clarifyValue(many, [], '   ')).toBeNull();
    expect(clarifyValue(one, [], '')).toBeNull();
  });
});

describe('readableAnswer', () => {
  it('reads a multi-select list back as words for a joined answer', () => {
    expect(readableAnswer(many, '["lint","build"]')).toBe('lint, build');
  });

  it('leaves typed text and single answers alone', () => {
    expect(readableAnswer(many, 'only lint')).toBe('only lint');
    expect(readableAnswer(one, '["main"]')).toBe('["main"]');
  });
});

describe('waitWords', () => {
  it('says the wait in plain words', () => {
    expect(waitWords(30)).toBe('30 seconds');
    expect(waitWords(90)).toBe('90 seconds');
    expect(waitWords(120)).toBe('2 minutes');
    expect(waitWords(60)).toBe('1 minute');
    expect(waitWords(150)).toBe('about 3 minutes');
    expect(waitWords(3600)).toBe('1 hour');
    expect(waitWords(5400)).toBe('about 2 hours');
  });
});

describe('promptWaitLine', () => {
  const base: PromptRequest = { runId: 'r', requestId: 'p', kind: 'clarify', questions: [one] };

  it('says the agent is paused and how long the gateway waits, when it says', () => {
    expect(promptWaitLine({ ...base, waitSeconds: 90 })).toBe(
      'Your agent is paused until you answer. Your gateway waits up to 90 seconds, then the agent carries on without an answer.',
    );
  });

  it('never claims the agent keeps working, and does not invent a wait it was not told', () => {
    const line = promptWaitLine(base);
    expect(line).toBe('Your agent is paused until you answer, or until your gateway stops waiting.');
    expect(line).not.toMatch(/keeps working|while you/i);
  });

  it('ignores a wait that is not a positive number of seconds', () => {
    expect(promptWaitLine({ ...base, waitSeconds: 0 })).toBe(promptWaitLine(base));
  });

  it('has no line for a secret, sudo or unknown request: the wait it describes is the question wait', () => {
    for (const kind of ['secret', 'sudo', 'unsupported'] as const) {
      expect(promptWaitLine({ runId: 'r', requestId: 'p', kind, waitSeconds: 90 })).toBeNull();
    }
  });
});

describe('questionNumber', () => {
  const user = (id: string): ChatItem => ({ kind: 'user', id, text: 'go' });
  const ask = (id: string, requestId: string, status: 'pending' | 'answered' = 'answered'): ChatItem => ({
    kind: 'prompt',
    id,
    status,
    prompt: { runId: 'rt-1', requestId, kind: 'clarify', questions: [one] },
  });
  const secret = (id: string): ChatItem => ({ kind: 'prompt', id, status: 'answered', prompt: { runId: 'rt-1', requestId: id, kind: 'secret' } });

  it('numbers questions asked one after another in the same turn', () => {
    const items = [user('u1'), ask('a', 'p1'), ask('b', 'p2'), ask('c', 'p3', 'pending')];
    expect(questionNumber(items, 'a')).toBe(1);
    expect(questionNumber(items, 'b')).toBe(2);
    expect(questionNumber(items, 'c')).toBe(3);
  });

  it('starts again at each message the person sends', () => {
    const items = [user('u1'), ask('a', 'p1'), ask('b', 'p2'), user('u2'), ask('c', 'p3', 'pending')];
    expect(questionNumber(items, 'c')).toBe(1);
  });

  it('counts only questions, not secret or password requests', () => {
    const items = [user('u1'), secret('s'), ask('a', 'p1', 'pending')];
    expect(questionNumber(items, 'a')).toBe(1);
  });

  it('is 0 for an item it cannot find', () => {
    expect(questionNumber([user('u1')], 'nope')).toBe(0);
  });
});
