import { describe, expect, it } from 'vitest';

import { parseAppearance } from '../appearance';

describe('parseAppearance', () => {
  it('keeps a saved light or dark choice', () => {
    expect(parseAppearance('light')).toBe('light');
    expect(parseAppearance('dark')).toBe('dark');
  });

  it('follows the phone when nothing usable is saved', () => {
    expect(parseAppearance(null)).toBe('system');
    expect(parseAppearance('system')).toBe('system');
    expect(parseAppearance('sepia')).toBe('system');
    expect(parseAppearance(1)).toBe('system');
  });
});
