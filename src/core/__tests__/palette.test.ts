import { describe, expect, it } from 'vitest';

import { contrast, dark, light } from '../palette';

describe('contrast', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#FFFFFF')).toBeCloseTo(4.48, 2);
  });
});

describe.each([
  ['dark', dark],
  ['light', light],
])('%s palette', (_name, t) => {
  it('keeps text-colored tokens at 4.5:1 on the page and on cards', () => {
    for (const fg of [t.text, t.muted, t.success, t.error, t.amberText, t.link]) {
      for (const bg of [t.bg, t.surface]) {
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps control outlines at 3:1 against every surface a control sits on', () => {
    for (const bg of [t.bg, t.surface, t.fieldBg]) {
      expect(contrast(t.controlBorder, bg), `control border on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps the meaningful amber outline at 3:1', () => {
    for (const bg of [t.bg, t.surface]) {
      expect(contrast(t.amberOutline, bg), `amber outline on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
});
