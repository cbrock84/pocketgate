import { describe, expect, it } from 'vitest';
import { editTarget, locateTurn, parseTranscriptRows } from '../editResend';
import type { ChatItem } from '../transcript';

const rows = parseTranscriptRows({
  messages: [
    { id: 1, role: 'user', content: 'continue' },
    { id: 2, role: 'assistant', content: '' }, // a tool-call turn with no text: not visible to a branch
    { id: 3, role: 'tool', content: '91% full' },
    { id: 4, role: 'assistant', content: 'It is 91% full.' },
    { id: 5, role: 'user', content: 'Model switched', display_kind: 'model_switch' },
    { id: 6, role: 'user', content: [{ type: 'text', text: 'continue' }] },
    { id: 7, role: 'assistant', content: 'Done.' },
    { id: 8, role: 'user', content: 'continue' },
  ],
});

describe('parseTranscriptRows', () => {
  it('reads ids, roles, text parts and markers', () => {
    expect(rows[5]).toEqual({ rowId: 6, role: 'user', text: 'continue' });
    expect(rows[4]!.marker).toBe(true);
    expect(parseTranscriptRows({ messages: [{ id: 'x', role: 'user', content: 'a' }] })[0]!.rowId).toBeNull();
    expect(parseTranscriptRows(null)).toEqual([]);
  });
});

describe('locateTurn', () => {
  it('finds a stored message by row id, counting visible rows before it (markers included)', () => {
    expect(locateTurn(rows, { rowId: 1 }, 'continue')).toEqual({ count: 0, rowId: 1 });
    expect(locateTurn(rows, { rowId: 6 }, 'continue')).toEqual({ count: 3, rowId: 6 });
    expect(locateTurn(rows, { rowId: 8 }, 'continue')).toEqual({ count: 5, rowId: 8 });
  });
  it('finds a message sent here by its place from the newest, skipping markers, even with repeated text', () => {
    expect(locateTurn(rows, { fromEnd: 0 }, 'continue')).toEqual({ count: 5, rowId: 8 });
    expect(locateTurn(rows, { fromEnd: 1 }, 'continue')).toEqual({ count: 3, rowId: 6 });
    expect(locateTurn(rows, { fromEnd: 2 }, 'continue')).toEqual({ count: 0, rowId: 1 });
  });
  it('refuses a marker, a non-user row, different text, or a missing row', () => {
    expect(locateTurn(rows, { rowId: 5 }, 'Model switched')).toBeNull();
    expect(locateTurn(rows, { rowId: 4 }, 'It is 91% full.')).toBeNull();
    expect(locateTurn(rows, { rowId: 6 }, 'something else')).toBeNull();
    expect(locateTurn(rows, { rowId: 99 }, 'continue')).toBeNull();
    expect(locateTurn(rows, { fromEnd: 3 }, 'continue')).toBeNull();
  });
});

describe('editTarget', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'h12', text: 'stored' },
    { kind: 'assistant', id: 'h13', text: 'r', streaming: false },
    { kind: 'user', id: 'i4', text: 'sent here' },
    { kind: 'user', id: 'i5', text: 'steer', steer: true },
    { kind: 'user', id: 'i6', text: 'newest' },
    { kind: 'user', id: 'i7', text: 'file', attachments: ['a.png'] },
  ];
  it('uses the stored row id when the item came from the gateway', () => {
    expect(editTarget(items, 'h12')).toEqual({ rowId: 12 });
  });
  it('counts later messages for one sent here, skipping steers', () => {
    expect(editTarget(items, 'i4')).toEqual({ fromEnd: 2 });
    expect(editTarget(items, 'i6')).toEqual({ fromEnd: 1 });
  });
  it('refuses steers, messages with files, replies and unknown ids', () => {
    expect(editTarget(items, 'i5')).toBeNull();
    expect(editTarget(items, 'i7')).toBeNull();
    expect(editTarget(items, 'h13')).toBeNull();
    expect(editTarget(items, 'zz')).toBeNull();
  });
});
