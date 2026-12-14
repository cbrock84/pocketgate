import { describe, expect, it } from 'vitest';

import { QUICK_ACTIONS, quickActionTarget, shortcutAction, SHORTCUT_TYPES } from '../quickActions';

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
