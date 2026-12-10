import { describe, expect, it } from 'vitest';

import type { ModelChoice, ModelList } from '../gateway';
import { EFFORT_CHOICES, effortLabel, modelKey, modelNotice, modelSections, parseEffort, parseFavorites } from '../modelPicker';

const c = (provider: string, model: string, current = false): ModelChoice => ({ provider, model, providerName: provider.toUpperCase(), current });
const list = (choices: ModelChoice[], model = 'm1', provider = 'a'): ModelList => ({ model, provider, choices });

describe('modelSections', () => {
  const choices = [c('a', 'grok-4', true), c('a', 'grok-3-mini'), c('b', 'claude-opus'), c('b', 'claude-haiku')];

  it('puts favorites first, then each provider, without repeating a favorite', () => {
    const sections = modelSections(choices, '', new Set([modelKey(choices[2]!)]));
    expect(sections.map((s) => [s.title, s.choices.map((x) => x.model)])).toEqual([
      ['Favorites', ['claude-opus']],
      ['A', ['grok-4', 'grok-3-mini']],
      ['B', ['claude-haiku']],
    ]);
  });

  it('filters by model or provider name, ignoring case and separators', () => {
    expect(modelSections(choices, 'GROK 3', new Set()).flatMap((s) => s.choices.map((x) => x.model))).toEqual(['grok-3-mini']);
    expect(modelSections(choices, 'b', new Set()).flatMap((s) => s.choices.map((x) => x.model))).toEqual(['claude-opus', 'claude-haiku']);
  });

  it('returns no sections when nothing matches', () => {
    expect(modelSections(choices, 'zzz', new Set())).toEqual([]);
  });
});

describe('modelNotice', () => {
  it('says so when the chat\'s model is not offered by the gateway', () => {
    expect(modelNotice(list([c('a', 'm2')], 'm1', 'a'))).toMatch(/no longer offers m1/);
  });

  it('is quiet when the model is offered, or when the gateway reports none', () => {
    expect(modelNotice(list([c('a', 'm1', true)], 'm1', 'a'))).toBeNull();
    expect(modelNotice(list([], '', ''))).toBeNull();
  });

  it('matches on provider too', () => {
    expect(modelNotice(list([c('b', 'm1')], 'm1', 'a'))).not.toBeNull();
  });
});

describe('effort', () => {
  it('reads the gateway\'s words and rejects anything else', () => {
    expect(parseEffort('HIGH')).toBe('high');
    expect(parseEffort('none')).toBe('none');
    expect(parseEffort('ultra')).toBe('ultra');
    expect(parseEffort('hgih')).toBeNull();
    expect(parseEffort(undefined)).toBeNull();
  });

  it('labels a level outside the dial instead of hiding it', () => {
    expect(effortLabel('ultra')).toBe('Ultra');
    expect(EFFORT_CHOICES.map((e) => e.id)).toContain('medium');
    expect(EFFORT_CHOICES[0]!.id).toBe('none');
  });
});

describe('parseFavorites', () => {
  it('keeps only provider/model strings', () => {
    expect([...parseFavorites(JSON.stringify(['a/x', 3, 'nope', 'b/y']))]).toEqual(['a/x', 'b/y']);
    expect(parseFavorites('{')).toEqual(new Set());
  });
});

describe('modelNotice when the catalog is unknown', () => {
  it('stays quiet when the gateway has not listed its provider\'s models yet', () => {
    expect(modelNotice({ ...list([], 'm1', 'a'), catalogUnknown: true })).toBeNull();
  });
});
