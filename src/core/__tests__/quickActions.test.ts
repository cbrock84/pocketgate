import { describe, expect, it } from 'vitest';

import { createQuickHandoff, QUICK_ACTIONS, quickActionTarget, shortcutAction, SHORTCUT_TYPES } from '../quickActions';

describe('quickActionTarget', () => {
  it('reads the two actions', () => {
    expect(quickActionTarget({ a: 'new-chat' })).toBe('new-chat');
    expect(quickActionTarget({ a: 'needs-you' })).toBe('needs-you');
  });
  it('refuses anything else: unknown actions, lists, missing or extra fields', () => {
    expect(quickActionTarget({ a: 'delete-all' })).toBeNull();
    expect(quickActionTarget({ a: ['new-chat', 'needs-you'] })).toBeNull();
    expect(quickActionTarget({})).toBeNull();
    expect(quickActionTarget({ a: 'new-chat', text: 'rm -rf ~' })).toBeNull();
    expect(quickActionTarget({ a: 'needs-you', s: 'chat-1' })).toBeNull();
    expect(quickActionTarget({ b: 'new-chat' })).toBeNull();
  });
  it('ignores fields the router left undefined', () => {
    expect(quickActionTarget({ a: 'new-chat', other: undefined })).toBe('new-chat');
  });
});

describe('quick action links and shortcut types', () => {
  it('every link carries only its action, and reads back as that action', () => {
    for (const q of QUICK_ACTIONS) {
      const query = new URL(q.url).searchParams;
      expect([...query.keys()]).toEqual(['a']);
      expect(quickActionTarget({ a: query.get('a') ?? undefined })).toBe(q.action);
    }
  });
  it('maps only declared shortcut types', () => {
    expect(shortcutAction('com.chrisbrockllc.pocketgate.new-chat')).toBe('new-chat');
    expect(shortcutAction('com.chrisbrockllc.pocketgate.needs-you')).toBe('needs-you');
    expect(shortcutAction('toString')).toBeNull();
    expect(shortcutAction('com.example.other')).toBeNull();
    expect(shortcutAction(7)).toBeNull();
    expect(Object.values(SHORTCUT_TYPES).sort()).toEqual(['needs-you', 'new-chat']);
  });
});

describe('createQuickHandoff', () => {
  it('hands an action over exactly once', () => {
    const h = createQuickHandoff();
    expect(h.take()).toBeNull();
    h.give('new-chat');
    expect(h.take()).toBe('new-chat');
    expect(h.take()).toBeNull();
  });
  it('tells a listener after each give, and stops once unsubscribed', () => {
    const h = createQuickHandoff();
    const seen: (string | null)[] = [];
    const off = h.subscribe(() => seen.push(h.take()));
    h.give('needs-you');
    h.give('new-chat');
    off();
    h.give('needs-you');
    expect(seen).toEqual(['needs-you', 'new-chat']);
    expect(h.take()).toBe('needs-you');
  });
  it('drops an action not yet taken when the gateway changes (D102)', () => {
    const h = createQuickHandoff();
    h.give('new-chat');
    h.clear();
    expect(h.take()).toBeNull();
    // Clearing leaves the slot usable for the next gateway.
    h.give('needs-you');
    expect(h.take()).toBe('needs-you');
  });
});
