/**
 * What a gateway's saved name looks like, for telling two apart and for
 * deciding whether a name may be shown (D111, D113).
 *
 * Two saved gateways may not have names that look the same: an approval names
 * the gateway it runs on, and "Home" beside "Hоme" (a Cyrillic о) would name
 * two gateways with one word. `nameKey` is what a name looks like: NFKC
 * (fullwidth and compatibility forms folded), hidden characters removed,
 * spacing collapsed, lower case, then Cyrillic and Greek letters that draw
 * like Latin ones folded to them. Two names with one key are one name.
 */

import { withoutHidden } from './hiddenText';

/** Shown in place of a saved name that must not be shown. */
export const NEUTRAL_HOST_NAME = 'This gateway';
/** Demo mode runs nothing anywhere. */
export const DEMO_HOST_NAME = 'Demo (no gateway)';

/**
 * Cyrillic and Greek small letters whose capital or small form draws like a
 * Latin letter in common fonts, folded to that letter. Names are lowercased
 * before this table is read, so a capital and its small letter always fold
 * alike ("ΝΑΣ" and "νασ" are one name). Where the two forms pass for
 * different Latin letters, the capital's wins, since a capital draws exactly
 * like its Latin twin: ν (Ν, N) folds to n, υ (Υ, Y) to y, η (Η, H) to h.
 * Final sigma is read as sigma. Small on purpose: the letters a look-alike
 * name is made of, not every confusable.
 */
const LOOK_ALIKE: Record<string, string> = {
  // Cyrillic
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x',
  ѕ: 's', і: 'i', ї: 'i', ј: 'j', һ: 'h', ӏ: 'l', ԛ: 'q', ԝ: 'w', ԁ: 'd',
  // Greek
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'h', ι: 'i', κ: 'k', μ: 'm', ν: 'n', ο: 'o', ρ: 'p', τ: 't', υ: 'y', χ: 'x',
  γ: 'y', ω: 'w', ς: 'σ',
};

function nfkc(text: string): string {
  try {
    return text.normalize('NFKC');
  } catch {
    return text;
  }
}

/** What a name looks like, for comparing two: see the module comment. */
export function nameKey(name: string): string {
  const plain = withoutHidden(nfkc(name))
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Lower case first, so the table below sees one form of each letter.
  return Array.from(plain.toLowerCase(), (c) => LOOK_ALIKE[c] ?? c).join('');
}

/** The scripts whose letters pass for one another (Latin, Cyrillic, Greek, Armenian, Cherokee). */
const LOOK_ALIKE_SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u, /\p{Script=Cherokee}/u];

/**
 * Whether a word of a name mixes letters from two scripts that pass for one
 * another, such as Latin with Cyrillic in "Hоme": that word may be made to
 * look like another. Each word is tested on its own, split at spaces and
 * punctuation, so a name with whole words in two scripts ("Дом Mac", "Lab α")
 * is not mixed; nor is Latin beside a script with no Latin look-alikes
 * ("Home 家").
 */
export function mixedScript(name: string): boolean {
  return name.split(/[\s\p{P}\p{Z}]+/u).some((word) => {
    let scripts = 0;
    for (const script of LOOK_ALIKE_SCRIPTS) if (script.test(word)) scripts += 1;
    return scripts > 1;
  });
}

const RESERVED = new Set([nameKey(NEUTRAL_HOST_NAME), nameKey(DEMO_HOST_NAME)]);

/** Whether a name is one of the labels the app shows in place of a name, in any case or look-alike letters. */
export function reservedName(name: string): boolean {
  return RESERVED.has(nameKey(name));
}

/** Whether a name holds a tab, a line break or another control character. */
export function hasControlCharacter(name: string): boolean {
  return /\p{Cc}/u.test(name);
}
