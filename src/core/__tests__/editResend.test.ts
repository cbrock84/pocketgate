import { describe, expect, it } from 'vitest';
import { locateTurn, parseTranscriptRows, userOrdinal } from '../editResend';
import type { ChatItem } from '../transcript';

const rows = parseTranscriptRows({
  messages: [
    { id: 1, role: 'user', content: 'Check the disk' },
    { id: 2, role: 'assistant', content: '' }, // a tool-call turn with no text: Hermes does not copy it as visible
    { id: 3, role: 'tool', content: '91% full' },
    { id: 4, role: 'assistant', content: 'It is 91% full.' },
    { id: 5, role: 'user', content: [{ type: 'text', text: 'Clear the  pip cache' }] },
    { id: 6, role: 'assistant', content: 'Done.' },
    { id: 7, role: 'user', content: 'Thanks' },
  ],
});

describe('parseTranscriptRows', () => {
  it('reads ids, roles and text parts', () => {
    expect(rows[4]).toEqual({ rowId: 5, role: 'user', text: 'Clear the  pip cache' });
    expect(parseTranscriptRows({ messages: [{ id: 'x', role: 'user', content: 'a' }] })[0]!.rowId).toBeNull();
    expect(parseTranscriptRows(null)).toEqual([]);
  });
});

describe('locateTurn', () => {
  it('counts only visible user and assistant rows before the edited message', () => {
    expect(locateTurn(rows, 0, 'Check the disk')).toEqual({ count: 0, rowId: 1 });
    expect(locateTurn(rows, 1, 'Clear the pip cache')).toEqual({ count: 2, rowId: 5 });
    expect(locateTurn(rows, 2, 'Thanks')).toEqual({ count: 4, rowId: 7 });
  });
  it('refuses when the stored message reads differently or is missing', () => {
    expect(locateTurn(rows, 1, 'Something else')).toBeNull();
    expect(locateTurn(rows, 3, 'Thanks')).toBeNull();
  });
});

describe('userOrdinal', () => {
  it('skips steers and other items', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: 'a', text: 'one' },
      { kind: 'assistant', id: 'b', text: 'r', streaming: false },
      { kind: 'user', id: 'c', text: 'steer', steer: true },
      { kind: 'user', id: 'd', text: 'two' },
    ];
    expect(userOrdinal(items, 'd')).toBe(1);
    expect(userOrdinal(items, 'c')).toBeNull();
    expect(userOrdinal(items, 'zz')).toBeNull();
  });
});
