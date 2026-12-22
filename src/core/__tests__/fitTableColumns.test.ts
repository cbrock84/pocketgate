import { describe, expect, it } from 'vitest';
import { fitTableColumns, TABLE_MIN_COLUMN } from '../layout';

describe('fitTableColumns', () => {
  it('leaves a table that already fits alone', () => {
    expect(fitTableColumns([80, 90, 70], 300)).toEqual([80, 90, 70]);
  });

  it('fits a table that is a little too wide, so the last column is not cut off', () => {
    // The 1.2 backup table: four columns, a bubble about 330 wide.
    const fitted = fitTableColumns([74, 99, 82, 98], 330);
    expect(fitted.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(330);
    expect(fitted.reduce((a, b) => a + b, 0)).toBeGreaterThan(325);
    expect(Math.min(...fitted)).toBeGreaterThanOrEqual(TABLE_MIN_COLUMN);
    // Wider columns give up more.
    expect(99 - fitted[1]!).toBeGreaterThan(74 - fitted[0]!);
  });

  it('keeps a much wider table scrolling sideways', () => {
    const wide = [200, 200, 200, 200];
    expect(fitTableColumns(wide, 330)).toEqual(wide);
  });

  it('does nothing before the bubble has been measured', () => {
    expect(fitTableColumns([200, 200], 0)).toEqual([200, 200]);
  });
});
