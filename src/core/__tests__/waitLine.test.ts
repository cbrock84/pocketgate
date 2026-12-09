import { describe, expect, it } from 'vitest';

import { plainStatus, waitLineFor } from '../waitLine';

describe('plainStatus', () => {
  it('drops terminal decoration and keeps the words', () => {
    expect(plainStatus('⏳ Rate limited, retrying in 30s...')).toBe('Rate limited, retrying in 30s');
    expect(plainStatus('🗜️ Compressed 40 → 12 messages, retrying...')).toBe('Compressed 40 → 12 messages, retrying');
    expect(plainStatus('(◕‿◕) pondering...')).toBe('Pondering');
    expect(plainStatus('🔄')).toBe('');
  });

  it('caps a long line', () => {
    expect(plainStatus(`x${'y'.repeat(300)}`).length).toBeLessThanOrEqual(120);
  });
});

describe('waitLineFor', () => {
  it('shows rate limits, retries and compaction', () => {
    expect(waitLineFor('lifecycle', '⚠️ Rate limited by provider, retrying in 12s')).toBe('Rate limited by provider, retrying in 12s');
    expect(waitLineFor('compacting', '🗜️ Compacting context…')).toBe('Compacting context');
    expect(waitLineFor('compacting', '')).toBe('Compacting the conversation');
  });

  it('turns thinking chunks into one word and clears on an empty one', () => {
    expect(waitLineFor('thinking', '(◕‿◕) contemplating...')).toBe('Thinking');
    expect(waitLineFor('thinking', '')).toBe('');
  });

  it('clears when the agent is ready and ignores unrelated kinds', () => {
    expect(waitLineFor('ready', 'ready')).toBe('');
    expect(waitLineFor('compacted', '✓ Context compression complete')).toBe('');
    expect(waitLineFor('heartbeat', '♥ heartbeat #3 firing…')).toBeNull();
    expect(waitLineFor('process', 'build finished')).toBeNull();
  });
});
