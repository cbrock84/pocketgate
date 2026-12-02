import { describe, expect, it } from 'vitest';

import { dayGroupOf, shortWhen, withDayHeaders } from '../dayGroups';

// Wed Dec 2 2026, 08:00 local.
const now = new Date(2026, 11, 2, 8, 0, 0);
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).getTime() / 1000;

describe('day groups', () => {
  it('groups by calendar day, not by 24-hour windows', () => {
    expect(dayGroupOf(at(2026, 11, 2, 0), now)).toBe('Today');
    // 11 PM last night is 9 hours ago, and still yesterday.
    expect(dayGroupOf(at(2026, 11, 1, 23), now)).toBe('Yesterday');
    expect(dayGroupOf(at(2026, 11, 1, 0), now)).toBe('Yesterday');
    expect(dayGroupOf(at(2026, 10, 30, 23), now)).toBe('This week');
    expect(dayGroupOf(at(2026, 10, 26, 12), now)).toBe('This week');
    expect(dayGroupOf(at(2026, 10, 25, 23), now)).toBe('Earlier');
    expect(dayGroupOf(null, now)).toBe('Earlier');
  });

  it('puts one header before each group’s first chat', () => {
    const rows = withDayHeaders(
      [
        { id: 'a', lastActive: at(2026, 11, 2, 7) },
        { id: 'b', lastActive: at(2026, 11, 2, 1) },
        { id: 'c', lastActive: at(2026, 11, 1, 9) },
        { id: 'd', lastActive: at(2026, 9, 1) },
        { id: 'e', lastActive: null },
      ],
      now,
    );
    expect(rows.map((r) => (r.kind === 'header' ? `# ${r.title}` : r.id))).toEqual(['# Today', 'a', 'b', '# Yesterday', 'c', '# Earlier', 'd', 'e']);
  });

  it('shows a time for recent chats and a date for older ones', () => {
    expect(shortWhen(at(2026, 11, 2, 7), now, 'en-US')).toMatch(/^7:00\sAM$/);
    expect(shortWhen(at(2026, 10, 30), now, 'en-US')).toBe('Mon');
    expect(shortWhen(at(2026, 9, 1), now, 'en-US')).toBe('Oct 1');
    expect(shortWhen(null, now)).toBe('');
  });
});
