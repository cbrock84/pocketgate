import { describe, expect, it } from 'vitest';
import { contextLevel, parseContextUsage, statusSlot } from '../contextUsage';

describe('parseContextUsage', () => {
  it('reads the session.usage keys', () => {
    expect(
      parseContextUsage({
        context_used: 60000,
        context_max: 100000,
        context_percent: 60,
        cache_hit_pct: 82.5,
        compressions: 1,
        input: 1200,
        output: 300,
      }),
    ).toEqual({ used: 60000, max: 100000, percent: 60, cacheHitPct: 82.5, compressions: 1, inputTokens: 1200, outputTokens: 300 });
  });

  it('reads the session.stats keys and works out the percent', () => {
    expect(parseContextUsage({ context_tokens: 30000, context_length: 120000, compression_count: 2 })).toEqual({
      used: 30000,
      max: 120000,
      percent: 25,
      compressions: 2,
    });
  });

  it('returns null when used or max is missing or zero', () => {
    expect(parseContextUsage({ input: 10 })).toBeNull();
    expect(parseContextUsage({ context_used: 10, context_max: 0 })).toBeNull();
    expect(parseContextUsage(null)).toBeNull();
    expect(parseContextUsage('x')).toBeNull();
  });

  it('marks an estimate', () => {
    expect(parseContextUsage({ context_used: 1, context_max: 4, context_estimated: true })?.estimated).toBe(true);
  });
});

describe('contextLevel', () => {
  it('is unknown with no figures', () => expect(contextLevel(undefined)).toBe('unknown'));
  it('is ok under 75%', () => expect(contextLevel({ used: 74, max: 100, percent: 74 })).toBe('ok'));
  it('is low from 75%', () => expect(contextLevel({ used: 75, max: 100, percent: 75 })).toBe('low'));
  it('is full from 90%', () => expect(contextLevel({ used: 90, max: 100, percent: 90 })).toBe('full'));
});

describe('statusSlot', () => {
  it('shows other chats that need you first', () => {
    expect(statusSlot({ othersNeeding: 2, usage: { used: 95, max: 100, percent: 95 } })).toEqual({ kind: 'needs', count: 2 });
  });
  it('shows low context when nothing needs you', () => {
    expect(statusSlot({ othersNeeding: 0, usage: { used: 80, max: 100, percent: 80 } })).toEqual({ kind: 'context', level: 'low', percent: 80 });
  });
  it('stays hidden when context is fine or unknown', () => {
    expect(statusSlot({ othersNeeding: 0, usage: { used: 10, max: 100, percent: 10 } })).toBeNull();
    expect(statusSlot({ othersNeeding: 0 })).toBeNull();
  });
});

describe('statusSlot with a missing model (1.2)', () => {
  it('ranks a missing model after other chats needing the person and before low context', () => {
    const usage = { used: 95, max: 100, percent: 95 };
    expect(statusSlot({ othersNeeding: 1, usage, modelMissing: 'grok-4' })).toEqual({ kind: 'needs', count: 1 });
    expect(statusSlot({ othersNeeding: 0, usage, modelMissing: 'grok-4' })).toEqual({ kind: 'model', model: 'grok-4' });
    expect(statusSlot({ othersNeeding: 0, usage })).toMatchObject({ kind: 'context' });
  });
});

describe('statusSlot with a near plan limit (1.4)', () => {
  const limit = { provider: 'p', providerName: 'P', label: 'Weekly', usedPercent: 86, resetsAt: null, paused: false, pauseReason: null };
  it('puts the dot on the low-context slot', () => {
    expect(statusSlot({ othersNeeding: 0, usage: { used: 80, max: 100, percent: 80 }, limit })).toEqual({ kind: 'context', level: 'low', percent: 80, limit });
  });
  it('shows the ring with its dot when context is fine or unknown', () => {
    const usage = { used: 10, max: 100, percent: 10 };
    expect(statusSlot({ othersNeeding: 0, usage, limit })).toEqual({ kind: 'limit', limit, usage });
    expect(statusSlot({ othersNeeding: 0, limit })).toEqual({ kind: 'limit', limit });
  });
  it('ranks after other chats and a missing model, and shows nothing without a limit', () => {
    expect(statusSlot({ othersNeeding: 1, limit })).toEqual({ kind: 'needs', count: 1 });
    expect(statusSlot({ othersNeeding: 0, modelMissing: 'm', limit })).toEqual({ kind: 'model', model: 'm' });
    expect(statusSlot({ othersNeeding: 0, limit: null })).toBeNull();
  });
});
