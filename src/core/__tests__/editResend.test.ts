import { describe, expect, it } from 'vitest';
import { editTarget, locateReply, locateTurn, newestReplyId, parseTranscriptRows, replyTarget } from '../editResend';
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

describe('replyTarget', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'h1', text: 'continue' },
    { kind: 'tool', id: 'h3', tool: 'df', status: 'done' },
    { kind: 'assistant', id: 'h4', text: 'It is 91% full.', streaming: false },
    { kind: 'user', id: 'h6', text: 'continue' },
    { kind: 'assistant', id: 'h7', text: 'Done.', streaming: false },
    { kind: 'user', id: 'i1', text: 'and now?' },
    { kind: 'assistant', id: 'i2', text: 'Checking.', streaming: false },
    { kind: 'tool', id: 'i3', tool: 'ls', status: 'done' },
    { kind: 'assistant', id: 'i4', text: 'All clear.', streaming: false },
  ];
  it('pairs a stored reply with the message that produced it', () => {
    expect(replyTarget(items, 'h4')).toEqual({ prompt: { rowId: 1 }, promptText: 'continue', reply: { rowId: 4 }, replyText: 'It is 91% full.' });
  });
  it('places a reply streamed here by its order among the turn’s replies', () => {
    expect(replyTarget(items, 'i2')).toMatchObject({ prompt: { fromEnd: 0 }, reply: { ordinal: 0 } });
    expect(replyTarget(items, 'i4')).toMatchObject({ prompt: { fromEnd: 0 }, reply: { ordinal: 1 } });
    const quiet: ChatItem[] = [
      { kind: 'user', id: 'u', text: 'q' },
      { kind: 'assistant', id: 'a0', text: '', streaming: false },
      { kind: 'assistant', id: 'a1', text: 'ok', streaming: false },
    ];
    expect(replyTarget(quiet, 'a1')).toMatchObject({ reply: { ordinal: 0 } });
  });
  it('refuses messages of yours, streaming or empty replies, turns with files or notes, and replies with no message before them', () => {
    expect(replyTarget(items, 'h1')).toBeNull();
    expect(replyTarget([{ kind: 'user', id: 'u', text: 'q' }, { kind: 'assistant', id: 'a', text: 'par', streaming: true }], 'a')).toBeNull();
    expect(replyTarget([{ kind: 'user', id: 'u', text: 'q' }, { kind: 'assistant', id: 'a', text: ' ', streaming: false }], 'a')).toBeNull();
    expect(replyTarget([{ kind: 'user', id: 'u', text: 'see', attachments: ['a.png'] }, { kind: 'assistant', id: 'a', text: 'ok', streaming: false }], 'a')).toBeNull();
    const steered: ChatItem[] = [
      { kind: 'user', id: 'u', text: 'q' },
      { kind: 'user', id: 's', text: 'also', steer: true },
      { kind: 'assistant', id: 'a', text: 'ok', streaming: false },
    ];
    expect(replyTarget(steered, 'a')).toBeNull();
    expect(replyTarget([{ kind: 'assistant', id: 'a', text: 'hello', streaming: false }], 'a')).toBeNull();
  });
});

describe('newestReplyId', () => {
  it('is the last reply with text, only when nothing of yours follows it and it has finished', () => {
    expect(newestReplyId([{ kind: 'user', id: 'u', text: 'q' }, { kind: 'assistant', id: 'a', text: 'ok', streaming: false }, { kind: 'notice', id: 'n', text: 'x', tone: 'info' }])).toBe('a');
    expect(newestReplyId([{ kind: 'assistant', id: 'a', text: 'ok', streaming: false }, { kind: 'user', id: 'u', text: 'q' }])).toBeNull();
    expect(newestReplyId([{ kind: 'user', id: 'u', text: 'q' }, { kind: 'assistant', id: 'a', text: 'o', streaming: true }])).toBeNull();
    expect(newestReplyId([])).toBeNull();
  });
});

describe('locateReply', () => {
  // rows: 1 user, 2 empty assistant, 3 tool, 4 assistant, 5 marker, 6 user, 7 assistant, 8 user
  it('counts through the reply for a branch, and before its message for a regenerate', () => {
    expect(locateReply(rows, { prompt: { rowId: 1 }, promptText: 'continue', reply: { rowId: 4 }, replyText: 'It is 91% full.' })).toEqual({
      through: 2,
      before: 0,
      promptText: 'continue',
    });
    expect(locateReply(rows, { prompt: { rowId: 6 }, promptText: 'continue', reply: { rowId: 7 }, replyText: 'Done.' })).toEqual({
      through: 5,
      before: 3,
      promptText: 'continue',
    });
  });
  it('finds a reply sent here by order within its turn, skipping replies with no text', () => {
    expect(locateReply(rows, { prompt: { fromEnd: 2 }, promptText: 'continue', reply: { ordinal: 0 }, replyText: 'It is 91% full.' })).toMatchObject({ through: 2, before: 0 });
    expect(locateReply(rows, { prompt: { fromEnd: 1 }, promptText: 'continue', reply: { ordinal: 0 }, replyText: 'Done.' })).toMatchObject({ through: 5, before: 3 });
  });
  it('refuses a reply outside its turn, with other text, or past the turn’s replies', () => {
    // Row 7 belongs to the turn of row 6, not row 1.
    expect(locateReply(rows, { prompt: { rowId: 1 }, promptText: 'continue', reply: { rowId: 7 }, replyText: 'Done.' })).toBeNull();
    expect(locateReply(rows, { prompt: { rowId: 6 }, promptText: 'continue', reply: { rowId: 7 }, replyText: 'Different.' })).toBeNull();
    expect(locateReply(rows, { prompt: { rowId: 1 }, promptText: 'continue', reply: { ordinal: 1 }, replyText: 'Done.' })).toBeNull();
    expect(locateReply(rows, { prompt: { rowId: 6 }, promptText: 'changed', reply: { rowId: 7 }, replyText: 'Done.' })).toBeNull();
    expect(locateReply(rows, { prompt: { fromEnd: 0 }, promptText: 'continue', reply: { ordinal: 0 }, replyText: 'Done.' })).toBeNull();
  });
});
