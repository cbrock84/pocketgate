import { describe, expect, it } from 'vitest';

import { revealHidden } from '../hiddenText';

describe('revealHidden', () => {
  it('leaves an ordinary command alone', () => {
    expect(revealHidden('rm -rf ~/.cache/pip\n\techo "naïve ✓"')).toEqual({ text: 'rm -rf ~/.cache/pip\n\techo "naïve ✓"', hidden: 0 });
  });

  it('marks a right-to-left override that would show the command reversed', () => {
    const r = revealHidden('echo safe \u202E/ fr- mr');
    expect(r.hidden).toBe(1);
    expect(r.text).toBe('echo safe ⟨U+202E⟩/ fr- mr');
  });

  it('marks zero-width, isolate, BOM, control and tag characters', () => {
    const r = revealHidden('a\u200Bb\u2066c\uFEFFd\u001Be\u{E0041}f');
    expect(r.hidden).toBe(5);
    expect(r.text).toBe('a⟨U+200B⟩b⟨U+2066⟩c⟨U+FEFF⟩d⟨U+001B⟩e⟨U+E0041⟩f');
  });
});
