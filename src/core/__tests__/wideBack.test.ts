import { describe, expect, it } from 'vitest';

import { emptySplit, openBeside, openChat, wideBack } from '../splitChats';

const one = openChat(emptySplit('s'), 'a');
const two = openBeside(one, 'b');

describe('wideBack (Android back on a wide window, D131)', () => {
  it('does nothing while an approval sheet is up: the sheet takes back itself, and back never decides', () => {
    expect(wideBack({ split: two, listShown: true, sheetUp: true })).toBe('system');
  });
  it('closes the second chat first', () => {
    expect(wideBack({ split: two, listShown: true, sheetUp: false })).toBe('closeSecondary');
  });
  it('brings a hidden list back before it closes the chat', () => {
    expect(wideBack({ split: one, listShown: false, sheetUp: false })).toBe('showList');
  });
  it('closes the open chat, leaving the list', () => {
    expect(wideBack({ split: one, listShown: true, sheetUp: false })).toBe('closeChat');
  });
  it('leaves back to the system with only the list on screen', () => {
    expect(wideBack({ split: emptySplit('s'), listShown: true, sheetUp: false })).toBe('system');
  });
});
