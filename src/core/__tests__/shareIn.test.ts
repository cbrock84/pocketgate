import { describe, expect, it } from 'vitest';

import { refusalText, shareDraft, shareSummary } from '../shareIn';

describe('shareDraft (D134)', () => {
  it('puts shared text in an empty composer as it came', () => {
    expect(shareDraft('', { text: 'https://example.com/a', subject: null })).toBe('https://example.com/a');
  });
  it('adds below a draft already there, never replacing it', () => {
    expect(shareDraft('Look at this:', { text: 'https://example.com/a', subject: 'Example' })).toBe('Look at this:\n\nhttps://example.com/a');
  });
  it('uses the subject only when no text came', () => {
    expect(shareDraft('', { text: null, subject: 'Quarterly report' })).toBe('Quarterly report');
    expect(shareDraft('', { text: '  ', subject: null })).toBe('');
  });
  it('keeps a pocketgate:// link as plain text: a share never opens Connect', () => {
    expect(shareDraft('', { text: 'pocketgate://connect?gateway=https://evil.example', subject: null })).toBe('pocketgate://connect?gateway=https://evil.example');
  });
});

describe('refusalText', () => {
  it('says why each file stayed behind', () => {
    expect(refusalText({ name: 'movie.mp4', reason: 'too-big' })).toBe('movie.mp4 is over 10 MB, the limit per file.');
    expect(refusalText({ name: 'x', reason: 'too-many' })).toBe('x was left out: a message carries 4 files at most.');
    expect(refusalText({ name: 'y', reason: 'empty' })).toBe('y is empty.');
    expect(refusalText({ name: 'z', reason: 'not-readable' })).toBe('z could not be read.');
  });
  it('shows names without hidden or reversing characters', () => {
    expect(refusalText({ name: 'cod‮gpj.exe', reason: 'empty' })).not.toMatch(/‮/);
  });
});

describe('shareSummary', () => {
  it('names what came in a few words', () => {
    expect(shareSummary({ text: 'hi', files: 0 })).toBe('Text');
    expect(shareSummary({ text: 'https://example.com', files: 0 })).toBe('A link');
    expect(shareSummary({ text: null, files: 1 })).toBe('1 file');
    expect(shareSummary({ text: 'hi', files: 3 })).toBe('Text and 3 files');
    expect(shareSummary({ text: null, files: 0 })).toBe('Nothing to add');
  });
});
