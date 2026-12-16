import { describe, expect, it } from 'vitest';

import {
  cardKey,
  chatPrefix,
  draftFor,
  EMPTY_SHRINK,
  isShrunk,
  mayAnswer,
  observe,
  PILL,
  restore,
  saveDraft,
  shrink,
} from '../cardShrink';

const A = cardKey('gw-1', 'chat-a', 'run-1', 'req-1');
const A2 = cardKey('gw-1', 'chat-a', 'run-1', 'req-2');
const B = cardKey('gw-1', 'chat-b', 'run-9', 'req-1');
const preA = chatPrefix('gw-1', 'chat-a');
const preB = chatPrefix('gw-1', 'chat-b');
const draft = { picked: { q1: ['Blue'] }, typed: { q2: 'tomorrow' } };

describe('cardKey', () => {
  it('is per gateway, chat, run and request', () => {
    const keys = new Set([
      A,
      A2,
      B,
      cardKey('gw-2', 'chat-a', 'run-1', 'req-1'),
      cardKey('gw-1', 'chat-a', 'run-2', 'req-1'),
    ]);
    expect(keys.size).toBe(5);
    expect(A.startsWith(preA)).toBe(true);
    expect(B.startsWith(preA)).toBe(false);
  });
  it('does not let one chat id read as the start of another', () => {
    expect(cardKey('gw', 'chat-1', 'r', 'q').startsWith(chatPrefix('gw', 'chat-'))).toBe(false);
  });
});

describe('the pill', () => {
  it('only restores: it never allows, denies or answers', () => {
    for (const pill of Object.values(PILL)) expect(pill.action).toBe('restore');
    expect(PILL.approval.label).toBe('Approval waiting');
    expect(PILL.question.label).toBe('Question waiting');
  });
  it('sends no answer while its card is shrunk', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    expect(mayAnswer(s, A)).toBe(true);
    s = shrink(s, A, 'approval');
    expect(isShrunk(s, A)).toBe(true);
    expect(mayAnswer(s, A)).toBe(false);
    s = restore(s, A);
    expect(mayAnswer(s, A)).toBe(true);
  });
});

describe('drafts', () => {
  it('keep what was picked and typed through shrink and restore', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = saveDraft(s, A, draft);
    s = shrink(s, A, 'question');
    s = observe(s, preA, [A]);
    s = restore(s, A);
    expect(draftFor(s, A)).toEqual(draft);
  });
  it('are kept per card', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = saveDraft(s, A, draft);
    expect(draftFor(s, A2)).toBeUndefined();
    expect(draftFor(s, B)).toBeUndefined();
  });
  it('drop an empty draft', () => {
    let s = saveDraft(EMPTY_SHRINK, A, draft);
    s = saveDraft(s, A, { picked: { q1: [] }, typed: { q2: '' } });
    expect(draftFor(s, A)).toBeUndefined();
  });
});

describe('observe', () => {
  it('drops the pill and the draft once the card is answered or expires', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = saveDraft(s, A, draft);
    s = shrink(s, A, 'question');
    s = observe(s, preA, []);
    expect(isShrunk(s, A)).toBe(false);
    expect(draftFor(s, A)).toBeUndefined();
    expect(s.seen[A]).toBeUndefined();
  });
  it('leaves other chats alone', () => {
    let s = observe(EMPTY_SHRINK, preB, [B]);
    s = saveDraft(s, B, draft);
    s = shrink(s, B, 'question');
    s = observe(s, preA, []);
    expect(isShrunk(s, B)).toBe(true);
    expect(draftFor(s, B)).toEqual(draft);
  });
  it('restores the shrunk card when a new request arrives in the chat, keeping its draft', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = saveDraft(s, A, draft);
    s = shrink(s, A, 'question');
    s = observe(s, preA, [A, A2]);
    expect(isShrunk(s, A)).toBe(false);
    expect(isShrunk(s, A2)).toBe(false);
    expect(draftFor(s, A)).toEqual(draft);
  });
  it('keeps the card shrunk while nothing new arrives', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = shrink(s, A, 'approval');
    const again = observe(s, preA, [A]);
    expect(again).toBe(s);
    expect(isShrunk(again, A)).toBe(true);
  });
  it('a new request in another chat does not restore this one', () => {
    let s = observe(EMPTY_SHRINK, preA, [A]);
    s = shrink(s, A, 'approval');
    s = observe(s, preB, [B]);
    expect(isShrunk(s, A)).toBe(true);
  });
  it('a card shrunk before it was observed is not taken for a new arrival', () => {
    let s = shrink(EMPTY_SHRINK, A, 'approval');
    s = observe(s, preA, [A]);
    expect(isShrunk(s, A)).toBe(true);
  });
});
