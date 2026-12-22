import { describe, expect, it } from 'vitest';
import { fitTableColumns, TABLE_MIN_COLUMN } from '../layout';

describe('fitTableColumns', () => {
  it('widens the last column of a table that already fits, so the heading band reaches the edge', () => {
    expect(fitTableColumns([80, 90, 70], 300)).toEqual([80, 90, 130]);
    expect(fitTableColumns([80, 90, 70], 240)).toEqual([80, 90, 70]);
  });

  it('never shrinks a column below its longest word', () => {
    // "Finished" needs 90 and "Status" 80; the room left goes to the others.
    const fitted = fitTableColumns([74, 99, 82, 98], 330, [60, 90, 60, 80]);
    expect(fitted[1]).toBeGreaterThanOrEqual(90);
    expect(fitted[3]).toBeGreaterThanOrEqual(80);
    expect(fitted.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(330);
  });

  it('scrolls instead when the words alone do not fit', () => {
    expect(fitTableColumns([74, 99, 82, 98], 330, [74, 99, 82, 98])).toEqual([74, 99, 82, 98]);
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

  it('keeps a table whose words do not fit scrolling sideways', () => {
    const wide = [200, 200, 200, 200, 200, 200];
    expect(fitTableColumns(wide, 330, [70, 80, 90, 80, 180, 90])).toEqual(wide);
  });

  it('wraps a long prose cell to fit rather than scrolling', () => {
    // "Job | When | Result" with a sentence in Result: well past the bubble, but its words fit.
    const fitted = fitTableColumns([140, 90, 260], 290, [70, 80, 100]);
    expect(fitted.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(290);
    expect(fitted[2]).toBeGreaterThanOrEqual(100);
  });

  it('does nothing before the bubble has been measured', () => {
    expect(fitTableColumns([200, 200], 0)).toEqual([200, 200]);
  });
});
