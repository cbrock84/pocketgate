import { describe, expect, it } from 'vitest';

import { exportFileName, EXPORT_RECORD_WARNING } from '../chatExport';

describe('exportFileName', () => {
  const day = new Date(2026, 11, 9, 15, 4);

  it('makes a safe, dated file name from the chat title', () => {
    expect(exportFileName('Fix the disk / cleanup?', day, 'md')).toBe('Fix the disk cleanup 2026-12-09.md');
  });

  it('drops path tricks, control and hidden characters', () => {
    expect(exportFileName('../../etc/passwd‮\u0000', day, 'json')).toBe('etc passwd 2026-12-09.json');
  });

  it('falls back to "Chat" and keeps names short', () => {
    expect(exportFileName('   ', day, 'md')).toBe('Chat 2026-12-09.md');
    const long = exportFileName('x'.repeat(300), day, 'md');
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith(' 2026-12-09.md')).toBe(true);
  });
});

describe('EXPORT_RECORD_WARNING', () => {
  it('says the record may hold secrets', () => {
    expect(EXPORT_RECORD_WARNING).toMatch(/secret|password|key/i);
  });
});
