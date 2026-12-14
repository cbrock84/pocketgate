/**
 * Make characters that change how a command looks without changing what runs
 * visible before anyone approves it: bidi overrides and isolates (U+202E can
 * show `rm -rf /` reversed), zero-width characters, control characters, and
 * fillers that draw as blank space without being one (Hangul fillers U+115F,
 * U+1160, U+3164, U+FFA0 and the blank Braille pattern U+2800), and spaces
 * that are not U+0020 (no-break, en/em, ideographic), so `rm -rf /\u00a0tmp`
 * can't pass for `rm -rf / tmp`. Emoji variation selectors are left alone.
 * Each one is replaced by a visible ⟨U+XXXX⟩ marker; tab and newline are kept.
 */
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180e\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufeff\uffa0\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu;

export interface RevealedText {
  text: string;
  /** How many characters were replaced by markers. */
  hidden: number;
}

export function revealHidden(raw: string): RevealedText {
  let hidden = 0;
  const text = raw.replace(HIDDEN, (ch) => {
    hidden += 1;
    return `⟨U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`;
  });
  return { text, hidden };
}

/** `raw` with every character `revealHidden` would mark removed, for comparing what two texts look like. */
export function withoutHidden(raw: string): string {
  return raw.replace(HIDDEN, '');
}
