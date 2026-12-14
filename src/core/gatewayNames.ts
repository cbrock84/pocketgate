/**
 * What a gateway's saved name looks like, for telling two apart and for
 * deciding whether a name may be shown (D111, D113).
 *
 * Two saved gateways may not have names that look the same: an approval names
 * the gateway it runs on, and "Home" beside "Hоme" (a Cyrillic о) would name
 * two gateways with one word. `nameKey` is what a name looks like: NFKC
 * (fullwidth and compatibility forms folded), hidden characters removed,
 * spacing collapsed, Cyrillic and Greek letters that draw like Latin ones
 * folded to them, then lower case. Two names with one key are one name.
 */

import { withoutHidden } from './hiddenText';

/** Shown in place of a saved name that must not be shown. */
export const NEUTRAL_HOST_NAME = 'This gateway';
/** Demo mode runs nothing anywhere. */
export const DEMO_HOST_NAME = 'Demo (no gateway)';

/**
 * Cyrillic and Greek letters, upper and lower case, that draw like a Latin
 * letter in common fonts, folded to that letter in lower case. Small on
 * purpose: the letters a look-alike name is made of, not every confusable.
 */
const LOOK_ALIKE: Record<string, string> = {
  // Cyrillic capitals
  А: 'a', В: 'b', Е: 'e', Ё: 'e', К: 'k', М: 'm', Н: 'h', О: 'o', Р: 'p', С: 'c', Т: 't', У: 'y', Х: 'x',
  Ѕ: 's', І: 'i', Ї: 'i', Ј: 'j', Һ: 'h', Ӏ: 'l', Ԛ: 'q', Ԝ: 'w',
  // Cyrillic small letters
  а: 'a', е: 'e', ё: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', і: 'i', ї: 'i', ј: 'j', һ: 'h',
  ӏ: 'l', ԁ: 'd', ԛ: 'q', ԝ: 'w', к: 'k', м: 'm', н: 'h', т: 't', в: 'b',
  // Greek capitals
  Α: 'a', Β: 'b', Ε: 'e', Ζ: 'z', Η: 'h', Ι: 'i', Κ: 'k', Μ: 'm', Ν: 'n', Ο: 'o', Ρ: 'p', Τ: 't', Υ: 'y', Χ: 'x',
  // Greek small letters
  α: 'a', ο: 'o', ρ: 'p', ι: 'i', κ: 'k', ν: 'v', υ: 'u', χ: 'x', γ: 'y', ω: 'w', ε: 'e',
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
  return Array.from(plain, (c) => LOOK_ALIKE[c] ?? c)
    .join('')
    .toLowerCase();
}

/** The scripts whose letters pass for one another (Latin, Cyrillic, Greek, Armenian, Cherokee). */
const LOOK_ALIKE_SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Armenian}/u, /\p{Script=Cherokee}/u];

/**
 * Whether a name mixes letters from two scripts that pass for one another,
 * such as Latin with Cyrillic ("Hоme"): it may be made to look like another
 * name. Latin beside a script with no Latin look-alikes ("Home 家") is not.
 */
export function mixedScript(name: string): boolean {
  let scripts = 0;
  for (const script of LOOK_ALIKE_SCRIPTS) if (script.test(name)) scripts += 1;
  return scripts > 1;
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
