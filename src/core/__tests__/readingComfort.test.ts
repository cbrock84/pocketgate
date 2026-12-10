import { describe, expect, it } from 'vitest';

import { contrast, dark, trueDark } from '../palette';
import { DEFAULT_READING, parseReading, readingMetrics } from '../readingComfort';

describe('parseReading', () => {
  it('falls back to the defaults for anything unreadable', () => {
    expect(parseReading(null)).toEqual(DEFAULT_READING);
    expect(parseReading('{oops')).toEqual(DEFAULT_READING);
    expect(parseReading(JSON.stringify({ size: 'huge', spacing: 7, trueDark: 'yes' }))).toEqual(DEFAULT_READING);
  });

  it('keeps each valid field on its own', () => {
    expect(parseReading(JSON.stringify({ size: 'large', spacing: 'nope', trueDark: true }))).toEqual({
      ...DEFAULT_READING,
      size: 'large',
      trueDark: true,
    });
  });
});

describe('readingMetrics', () => {
  it('gives today\'s 16/24 reply text at the defaults', () => {
    expect(readingMetrics(DEFAULT_READING)).toMatchObject({ body: 16, lineHeight: 24 });
  });

  it('grows text and line height together and keeps whole points', () => {
    const m = readingMetrics({ ...DEFAULT_READING, size: 'largest', spacing: 'relaxed' });
    expect(m.body).toBe(21);
    expect(m.lineHeight).toBe(Math.round(21 * 1.7));
    expect(Number.isInteger(m.code)).toBe(true);
  });

  it('never sets a line height shorter than the text', () => {
    for (const size of ['small', 'default', 'large', 'largest'] as const) {
      for (const spacing of ['compact', 'default', 'relaxed'] as const) {
        const m = readingMetrics({ size, spacing, trueDark: false });
        expect(m.lineHeight).toBeGreaterThan(m.body);
        expect(m.codeLineHeight).toBeGreaterThan(m.code);
      }
    }
  });
});

describe('true dark palette', () => {
  it('is black behind everything and keeps the dark palette\'s accents', () => {
    expect(trueDark.bg).toBe('#000000');
    expect(trueDark.scheme).toBe('dark');
    expect(trueDark.amber).toBe(dark.amber);
  });

  it('keeps text at 4.5:1 and control outlines at 3:1', () => {
    const t = trueDark;
    for (const fg of [t.text, t.muted, t.success, t.error, t.amberText, t.link]) {
      for (const bg of [t.bg, t.surface]) expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
    for (const bg of [t.bg, t.surface, t.fieldBg]) expect(contrast(t.controlBorder, bg)).toBeGreaterThanOrEqual(3);
    for (const bg of [t.bg, t.surface]) expect(contrast(t.amberOutline, bg)).toBeGreaterThanOrEqual(3);
  });
});
