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

  it('marks spaces that are not U+0020', () => {
    for (const ch of ['\u00a0', '\u1680', '\u2003', '\u202f', '\u205f', '\u3000', '\u034f', '\u17b4']) {
      const r = revealHidden(`rm -rf /${ch}tmp`);
      expect(r.hidden).toBe(1);
      expect(r.text).not.toContain(ch);
    }
    expect(revealHidden('ok \u2764\ufe0f').hidden).toBe(0);
  });

  it('marks blank-looking fillers that render as a space but are not one', () => {
    // Hangul fillers and the blank Braille pattern draw nothing, so `rm -rf /\u3164tmp` reads as `rm -rf / tmp`.
    for (const ch of ['\u115F', '\u1160', '\u2800', '\u3164', '\uFFA0']) {
      const r = revealHidden(`rm -rf /${ch}tmp`);
      expect(r.hidden).toBe(1);
      expect(r.text).toBe(`rm -rf /⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase()}⟩tmp`);
    }
    // Real Hangul and Braille that draw something are left alone.
    expect(revealHidden('echo 한글 ⠁').hidden).toBe(0);
  });
});
