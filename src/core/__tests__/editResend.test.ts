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
    expect(locateTurn(rows, { rowId: 1 }, 'continue')).toEqual({ count: 0, rowId: 1, beforeRowId: null });
    expect(locateTurn(rows, { rowId: 6 }, 'continue')).toEqual({ count: 3, rowId: 6, beforeRowId: null });
    expect(locateTurn(rows, { rowId: 8 }, 'continue')).toEqual({ count: 5, rowId: 8, beforeRowId: null });
  });
  it('finds a message sent here by its place from the newest, skipping markers, even with repeated text', () => {
    expect(locateTurn(rows, { fromEnd: 0 }, 'continue')).toEqual({ count: 5, rowId: 8, beforeRowId: null });
    expect(locateTurn(rows, { fromEnd: 1 }, 'continue')).toEqual({ count: 3, rowId: 6, beforeRowId: null });
    expect(locateTurn(rows, { fromEnd: 2 }, 'continue')).toEqual({ count: 0, rowId: 1, beforeRowId: null });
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
      throughRowId: null,
      beforeRowId: null,
    });
    expect(locateReply(rows, { prompt: { rowId: 6 }, promptText: 'continue', reply: { rowId: 7 }, replyText: 'Done.' })).toEqual({
      through: 5,
      before: 3,
      promptText: 'continue',
      throughRowId: null,
      beforeRowId: null,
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

describe('row ids for a gateway-mode branch (D124)', () => {
  // A Hermes 1.0 gateway's display read: every row says whether it is still active. Rows 1-4 were
  // compressed away (active 0, compacted 1); row 20 is the compression summary; 21 on are the live chat.
  const gatewayRows = parseTranscriptRows({
    messages: [
      { id: 1, role: 'user', content: 'one', active: 0, compacted: 1 },
      { id: 2, role: 'assistant', content: 'r1', active: 0, compacted: 1 },
      { id: 3, role: 'user', content: 'two', active: 0, compacted: 1 },
      { id: 4, role: 'assistant', content: 'r2', active: 0, compacted: 1 },
      { id: 21, role: 'user', content: 'three', active: 1, compacted: 0 },
      { id: 22, role: 'assistant', content: '', active: 1, compacted: 0 },
      { id: 23, role: 'tool', content: 'ok', active: 1, compacted: 0 },
      { id: 24, role: 'assistant', content: 'r3', active: 1, compacted: 0 },
      { id: 25, role: 'user', content: 'four', active: 1, compacted: 0 },
      { id: 26, role: 'assistant', content: 'r4', active: 1, compacted: 0 },
    ],
  });

  it('reads whether a row is active, only when the gateway says', () => {
    expect(gatewayRows[0]!.active).toBe(false);
    expect(gatewayRows[4]!.active).toBe(true);
    expect(rows[0]!.active).toBeUndefined();
  });

  it('branches through the reply’s own row, and regenerates through the last row shown before its message', () => {
    expect(locateReply(gatewayRows, { prompt: { rowId: 25 }, promptText: 'four', reply: { rowId: 26 }, replyText: 'r4' })).toMatchObject({
      throughRowId: 26,
      beforeRowId: 24,
    });
    // The empty tool-call reply (22) and the tool row (23) are not what the person saw: the reply (24) is.
    expect(locateReply(gatewayRows, { prompt: { rowId: 21 }, promptText: 'three', reply: { rowId: 24 }, replyText: 'r3' })).toMatchObject({
      throughRowId: 24,
      beforeRowId: null,
    });
  });

  it('gives no row id for a row the gateway compressed away, since Hermes copies only active rows', () => {
    expect(locateReply(gatewayRows, { prompt: { rowId: 3 }, promptText: 'two', reply: { rowId: 4 }, replyText: 'r2' })).toMatchObject({
      throughRowId: null,
      beforeRowId: null,
    });
  });

  it('gives the edit a row to copy through too: the last row shown before the edited message', () => {
    expect(locateTurn(gatewayRows, { rowId: 25 }, 'four')).toEqual({ count: 6, rowId: 25, beforeRowId: 24 });
    expect(locateTurn(gatewayRows, { rowId: 21 }, 'three')).toMatchObject({ beforeRowId: null });
  });

  it('copies through the last row the person saw, not a hidden row after it', () => {
    // An interrupted turn can leave an empty reply row (33) after the reply that was shown (32).
    const trailing = parseTranscriptRows({
      messages: [
        { id: 31, role: 'user', content: 'a', active: 1 },
        { id: 32, role: 'assistant', content: 'ra', active: 1 },
        { id: 33, role: 'assistant', content: '', active: 1 },
        { id: 34, role: 'user', content: 'b', active: 1 },
        { id: 35, role: 'assistant', content: 'rb', active: 1 },
      ],
    });
    expect(locateReply(trailing, { prompt: { rowId: 34 }, promptText: 'b', reply: { rowId: 35 }, replyText: 'rb' })).toMatchObject({ beforeRowId: 32 });
    expect(locateTurn(trailing, { rowId: 34 }, 'b')).toMatchObject({ count: 2, beforeRowId: 32 });
  });

  it('gives none on a legacy dashboard, whose rows do not say whether they are active', () => {
    expect(locateReply(rows, { prompt: { rowId: 6 }, promptText: 'continue', reply: { rowId: 7 }, replyText: 'Done.' })).toMatchObject({
      throughRowId: null,
      beforeRowId: null,
    });
  });
});
