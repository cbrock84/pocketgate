import { describe, expect, it } from 'vitest';
import { parseMarkdown, tableToTsv } from '../markdown';

const txt = (text: string) => [{ type: 'text', text }];

describe('tables', () => {
  it('reads a header, alignment row and body rows into a grid', () => {
    const blocks = parseMarkdown('| Disk | Used |\n|:---|---:|\n| / | 81% |\n| /data | **12%** |');
    expect(blocks).toEqual([
      {
        type: 'table',
        align: ['left', 'right'],
        header: [txt('Disk'), txt('Used')],
        rows: [
          [txt('/'), txt('81%')],
          [txt('/data'), [{ type: 'strong', children: txt('12%') }]],
        ],
      },
    ]);
  });

  it('accepts rows without outer pipes and pads short rows', () => {
    const [t] = parseMarkdown('a | b | c\n--- | --- | ---\n1 | 2');
    expect(t).toMatchObject({ type: 'table', align: [null, null, null] });
    expect(t && t.type === 'table' ? t.rows[0] : null).toEqual([txt('1'), txt('2'), []]);
  });

  it('keeps an escaped pipe inside a cell', () => {
    const [t] = parseMarkdown('| cmd |\n|---|\n| a \\| b |');
    expect(t && t.type === 'table' ? t.rows[0] : null).toEqual([txt('a | b')]);
  });

  it('stays a paragraph while the alignment row has not arrived yet', () => {
    expect(parseMarkdown('| Disk | Used |')).toEqual([{ type: 'paragraph', inline: txt('| Disk | Used |') }]);
  });

  it('does not take a lone pipe sentence followed by a rule as a table', () => {
    expect(parseMarkdown('a | b\n---')[0]?.type).not.toBe('table');
  });

  it('ends the table at the first line without a pipe', () => {
    const blocks = parseMarkdown('| a |\n|---|\n| 1 |\nafter');
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
  });
});

describe('tableToTsv', () => {
  it('copies as tab-separated plain text', () => {
    const [t] = parseMarkdown('| a | b |\n|---|---|\n| **x** | [y](https://e.x) |');
    expect(t && t.type === 'table' ? tableToTsv(t) : '').toBe('a\tb\nx\ty');
  });

  it('neutralizes cells a spreadsheet would run as formulas', () => {
    const [t] = parseMarkdown('| v |\n|---|\n| =HYPERLINK("x") |\n| +1 |\n| -2+3 |\n| @SUM |\n| ok |');
    expect(t && t.type === 'table' ? tableToTsv(t) : '').toBe("v\n'=HYPERLINK(\"x\")\n'+1\n'-2+3\n'@SUM\nok");
  });

  it('flattens tabs and line breaks inside a cell', () => {
    const [t] = parseMarkdown('| v |\n|---|\n| a\tb |');
    expect(t && t.type === 'table' ? tableToTsv(t) : '').toBe('v\na b');
  });
});

describe('checklists', () => {
  it('marks task list items checked or open', () => {
    const [list] = parseMarkdown('- [ ] back up\n- [x] update\n- plain');
    expect(list).toEqual({
      type: 'list',
      ordered: false,
      start: 1,
      items: [txt('back up'), txt('update'), txt('plain')],
      checks: [false, true, null],
    });
  });

  it('leaves checks off a list with no task items', () => {
    const [list] = parseMarkdown('- a\n- b');
    expect(list).not.toHaveProperty('checks');
  });
});

describe('tableToTsv numbers', () => {
  it('leaves plain negative numbers alone', () => {
    const [t] = parseMarkdown('| v |\n|---|\n| -5 |\n| -2.5% |\n| -x |');
    expect(t && t.type === 'table' ? tableToTsv(t) : '').toBe("v\n-5\n-2.5%\n'-x");
  });
});
