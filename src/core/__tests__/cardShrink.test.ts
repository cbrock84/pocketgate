import { describe, expect, it } from 'vitest';

import type { ChatItem } from '../transcript';
import type { ApprovalRequest, PromptKind } from '../events';
import {
  allowWhenConfirmed,
  approvalPlace,
  cachedWaitingCardKeys,
  dropScopes,
  QUEUED_APPROVAL,
  scopeOfKey,
  cardKey,
  dockPrompt,
  itemCardKey,
  sheetChoiceTarget,
  ShrinkStore,
  waitingCardKeys,
  type ChatsSource,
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
import { isScopeOf } from '../gatewayBook';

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

const approvalItem = (id: string, requestId: string, status: 'pending' | 'sending' | 'approved' = 'pending') => {
  const approval: ApprovalRequest = { runId: 'run-1', requestId, command: 'ls', choices: ['once', 'deny'] };
  return { kind: 'approval' as const, id, approval, status };
};
const promptItem = (id: string, requestId: string, kind: PromptKind = 'clarify', status: 'pending' | 'answered' = 'pending'): ChatItem => ({
  kind: 'prompt',
  id,
  prompt: { runId: 'run-1', requestId, kind, questions: [] },
  status,
});

describe('arrivals', () => {
  it('count every kind of prompt, though only questions and approvals shrink', () => {
    for (const kind of ['secret', 'sudo', 'unsupported'] as PromptKind[]) {
      const items: ChatItem[] = [promptItem('r1', 'req-1')];
      let s = observe(EMPTY_SHRINK, preA, waitingCardKeys('gw-1', 'chat-a', items));
      s = shrink(s, A, 'question');
      items.push(promptItem('r2', 'req-2', kind));
      s = observe(s, preA, waitingCardKeys('gw-1', 'chat-a', items));
      expect(isShrunk(s, A)).toBe(false);
    }
  });
  it('leave settled cards out', () => {
    const items: ChatItem[] = [promptItem('r1', 'req-1', 'clarify', 'answered'), approvalItem('r2', 'req-2', 'approved'), approvalItem('r3', 'req-3', 'sending')];
    expect(waitingCardKeys('gw-1', 'chat-a', items)).toEqual([cardKey('gw-1', 'chat-a', 'run-1', 'req-3')]);
  });
});

describe('the approval sheet', () => {
  const item = approvalItem('r1', 'req-1');
  const key = itemCardKey('gw-1', 'chat-a', item);
  const keyOf = (i: typeof item) => itemCardKey('gw-1', 'chat-a', i);
  it('sends a choice only for an unshrunk card', () => {
    const s = observe(EMPTY_SHRINK, preA, [key]);
    expect(sheetChoiceTarget(item.approval, item, true, s, keyOf)).toBe(item);
    expect(sheetChoiceTarget(item.approval, item, true, shrink(s, key, 'approval'), keyOf)).toBe(null);
    expect(sheetChoiceTarget(item.approval, item, false, s, keyOf)).toBe(null);
  });
  it('sends no Allow when the card shrank while the device check was up', async () => {
    const store = new ShrinkStore();
    store.update((s) => observe(s, preA, [key]));
    let sent = 0;
    await allowWhenConfirmed({
      confirm: async () => {
        store.update((s) => shrink(s, key, 'approval'));
        return true;
      },
      stillMayAnswer: () => mayAnswer(store.read(), key),
      send: () => sent++,
      refused: () => undefined,
    });
    expect(sent).toBe(0);
    store.update((s) => restore(s, key));
    await allowWhenConfirmed({ confirm: async () => true, stillMayAnswer: () => mayAnswer(store.read(), key), send: () => sent++, refused: () => undefined });
    expect(sent).toBe(1);
  });
  it('sends nothing when the device check fails', async () => {
    let sent = 0;
    let refused = 0;
    await allowWhenConfirmed({ confirm: async () => false, stillMayAnswer: () => true, send: () => sent++, refused: () => refused++ });
    expect([sent, refused]).toEqual([0, 1]);
  });
});

describe('approvalPlace', () => {
  const base = { host: true, status: 'pending' as const, dismissed: false, shrunk: false, sheetAllowed: true };
  it('is the sheet when nothing holds it back', () => {
    expect(approvalPlace(base)).toBe('sheet');
  });
  it('is the pill while shrunk', () => {
    expect(approvalPlace({ ...base, shrunk: true })).toBe('pill');
  });
  it('is a plain queued note, not a pill, when never shrunk and the other pane holds the sheet', () => {
    expect(approvalPlace({ ...base, sheetAllowed: false })).toBe('queued');
    expect(approvalPlace({ ...base, sheetAllowed: false, status: 'sending' })).toBe('none');
    expect(QUEUED_APPROVAL).toBe("Approval waiting. Answer the other chat's first.");
  });
  it('keeps the pill for a shrunk approval while the other pane holds the sheet, so it can be restored', () => {
    expect(approvalPlace({ ...base, shrunk: true, sheetAllowed: false })).toBe('pill');
  });
  it('is nowhere when put off, being sent, or with no gateway to name', () => {
    expect(approvalPlace({ ...base, shrunk: true, dismissed: true })).toBe('none');
    expect(approvalPlace({ ...base, shrunk: true, status: 'sending' })).toBe('none');
    expect(approvalPlace({ ...base, host: false })).toBe('none');
    expect(approvalPlace({ ...base, status: null })).toBe('none');
  });
});

describe('dockPrompt', () => {
  it('goes to a question in full view before a shrunk one', () => {
    expect(dockPrompt(['q1', 'q2'], (q) => q === 'q1')).toBe('q2');
  });
  it('goes to the first shrunk one when every one is shrunk', () => {
    expect(dockPrompt(['q1', 'q2'], () => true)).toBe('q1');
    expect(dockPrompt([], () => false)).toBe(null);
  });
});

describe('the pill wording', () => {
  it('says plainly that a question stops being waited on', () => {
    expect(PILL.question.a11yHint).toMatch(/stops waiting/);
    expect(PILL.approval.a11yHint).not.toMatch(/stops waiting/);
  });
});

describe('ShrinkStore.follow', () => {
  function fakeChats(chats: Record<string, ChatItem[]>, loaded = Object.keys(chats)): ChatsSource & { emit(): void } {
    const listeners = new Set<() => void>();
    return {
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      sessionIds: () => Object.keys(chats),
      isLoaded: (id) => loaded.includes(id),
      get: (id) => ({ items: chats[id] ?? [] }),
      emit: () => listeners.forEach((l) => l()),
    };
  }
  it('drops a draft once its request settles in a chat that is not open', () => {
    const chats = { 'chat-a': [promptItem('r1', 'req-1')], 'chat-b': [] as ChatItem[] };
    const source = fakeChats(chats);
    const store = new ShrinkStore();
    const stop = store.follow(source, 'gw-1');
    store.update((s) => shrink(saveDraft(s, A, draft), A, 'question'));
    chats['chat-a'] = [promptItem('r1', 'req-1', 'clarify', 'answered')];
    source.emit();
    expect(draftFor(store.read(), A)).toBeUndefined();
    expect(isShrunk(store.read(), A)).toBe(false);
    stop();
  });
  it('restores a shrunk card when a new request arrives in a chat that is not open', () => {
    const chats = { 'chat-a': [promptItem('r1', 'req-1')] as ChatItem[] };
    const source = fakeChats(chats);
    const store = new ShrinkStore();
    store.follow(source, 'gw-1');
    store.update((s) => shrink(s, A, 'question'));
    chats['chat-a'] = [...chats['chat-a'], promptItem('r2', 'req-2', 'sudo')];
    source.emit();
    expect(isShrunk(store.read(), A)).toBe(false);
  });
  it('leaves a chat whose transcript is not read yet alone', () => {
    const chats = { 'chat-a': [] as ChatItem[] };
    const store = new ShrinkStore();
    store.update((s) => saveDraft(s, A, draft));
    store.follow(fakeChats(chats, []), 'gw-1');
    expect(draftFor(store.read(), A)).toEqual(draft);
  });
  it('stops following on teardown', () => {
    const chats = { 'chat-a': [promptItem('r1', 'req-1')] };
    const source = fakeChats(chats);
    const store = new ShrinkStore();
    const stop = store.follow(source, 'gw-1');
    store.update((s) => saveDraft(s, A, draft));
    stop();
    chats['chat-a'] = [];
    source.emit();
    expect(draftFor(store.read(), A)).toEqual(draft);
  });
  it('drops what was kept under another scope when it starts following one', () => {
    const other = cardKey('gw-2 https://b', 'chat-a', 'run-1', 'req-1');
    const store = new ShrinkStore();
    store.update((s) => shrink(saveDraft(saveDraft(s, A, draft), other, draft), other, 'question'));
    store.follow(fakeChats({}), 'gw-1');
    expect(draftFor(store.read(), A)).toEqual(draft);
    expect(draftFor(store.read(), other)).toBeUndefined();
    expect(isShrunk(store.read(), other)).toBe(false);
  });
  it('forgetScopes drops only the forgotten gateway, at any address it has had', () => {
    const open = cardKey('gw-1 https://a', 'chat-a', 'run-1', 'req-1');
    const moved = cardKey('gw-2 https://old', 'chat-a', 'run-1', 'req-1');
    const gone = cardKey('gw-2 https://b', 'chat-b', 'run-1', 'req-1');
    const store = new ShrinkStore();
    store.update((s) => shrink(saveDraft(saveDraft(saveDraft(s, open, draft), gone, draft), moved, draft), open, 'question'));
    store.forgetScopes((scope) => isScopeOf(scope, 'gw-2'));
    expect(draftFor(store.read(), open)).toEqual(draft);
    expect(isShrunk(store.read(), open)).toBe(true);
    expect(draftFor(store.read(), gone)).toBeUndefined();
    expect(draftFor(store.read(), moved)).toBeUndefined();
    expect(isScopeOf('gw-22 https://a', 'gw-2')).toBe(false);
  });
  it('reset drops every pill and draft (Sign out)', () => {
    const store = new ShrinkStore();
    let heard = 0;
    store.subscribe(() => heard++);
    store.update((s) => shrink(saveDraft(s, A, draft), B, 'approval'));
    store.reset();
    expect(store.read()).toEqual(EMPTY_SHRINK);
    expect(heard).toBe(2);
  });
});

describe('scopes', () => {
  it('reads the scope back from a key, whatever the scope holds', () => {
    expect(scopeOfKey(cardKey('gw-1 https://a/"x"\u0000', 'c', 'r', 'q'))).toBe('gw-1 https://a/"x"\u0000');
    expect(scopeOfKey('nonsense')).toBe(null);
  });
  it('dropScopes returns the same state when nothing goes', () => {
    const s = saveDraft(EMPTY_SHRINK, A, draft);
    expect(dropScopes(s, () => false)).toBe(s);
  });
});

describe('cachedWaitingCardKeys', () => {
  it('scans a transcript items array once per scope and chat', () => {
    const items: ChatItem[] = [promptItem('r1', 'req-1')];
    const first = cachedWaitingCardKeys('gw-1', 'chat-a', items);
    expect(first).toEqual(waitingCardKeys('gw-1', 'chat-a', items));
    expect(cachedWaitingCardKeys('gw-1', 'chat-a', items)).toBe(first);
    expect(cachedWaitingCardKeys('gw-1', 'chat-b', items)).not.toBe(first);
    expect(cachedWaitingCardKeys('gw-1', 'chat-a', [...items])).not.toBe(first);
  });
});
