/**
 * A long paste can go as a file instead (1.2.x), but only when the person
 * says so. The message box notices a single change that adds a lot of text at
 * once by comparing it with the value before; the clipboard is never read.
 * The person then picks "Attach as file" or "Keep as text", and an attached
 * paste can be put back as text until the message is sent or the chat is left.
 */

import type { PickedFile } from './attachmentRules';

/** One change that adds at least this many characters counts as a long paste. */
export const LONG_PASTE_CHARS = 4000;

export const PASTE_MIME = 'text/plain';

export interface PastedSpan {
  /** Where the pasted text starts in the new value. */
  start: number;
  text: string;
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/**
 * The text one change put into the box: what lies between the part both
 * values start with and the part both end with. Typing over a selection still
 * counts; only the new text is measured.
 */
export function insertedSpan(prev: string, next: string): PastedSpan | null {
  if (next === prev) return null;
  let start = 0;
  const max = Math.min(prev.length, next.length);
  while (start < max && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  // Keep whole code points: an emoji's two halves never end up on different sides of the span.
  if (start > 0 && isHigh(next.charCodeAt(start - 1))) start--;
  let tail = 0;
  while (tail < max - start && prev.charCodeAt(prev.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)) tail++;
  if (tail > 0 && isLow(next.charCodeAt(next.length - tail))) tail--;
  const text = next.slice(start, next.length - tail);
  return text === '' ? null : { start, text };
}

/** The pasted span when one change added `threshold` characters or more, else null. */
export function detectLongPaste(prev: string, next: string, threshold = LONG_PASTE_CHARS): PastedSpan | null {
  if (next.length - prev.length < threshold && next.length < threshold) return null;
  const span = insertedSpan(prev, next);
  return span && span.text.length >= threshold ? span : null;
}

/**
 * The draft without the pasted text. It is looked for where it went in first
 * and anywhere after that, in case the person typed around it; null when it is
 * no longer there whole, so nothing they wrote is cut by mistake.
 */
export function removePasted(draft: string, span: PastedSpan): { draft: string; at: number } | null {
  const at = draft.slice(span.start, span.start + span.text.length) === span.text ? span.start : draft.indexOf(span.text);
  if (at < 0) return null;
  return { draft: draft.slice(0, at) + draft.slice(at + span.text.length), at };
}

/**
 * Put the text back into the draft. `after` is the draft as it was right after
 * the paste was taken out: while the draft still reads exactly that, the text
 * goes back where it came from. Once the person has changed it (typed, quoted
 * a message), the old position may fall mid-word or inside a quote, so the
 * text goes at the end instead, on a new line when the draft does not already
 * end in a space or line break.
 */
export function putBack(draft: string, text: string, at: number, after: string): string {
  if (draft === after) return draft.slice(0, at) + text + draft.slice(at);
  if (draft === '' || /\s$/.test(draft)) return draft + text;
  return `${draft}\n${text}`;
}

/** "Pasted text.txt", then "Pasted text 2.txt", "Pasted text 3.txt" beside files already attached. */
export function pastedFileName(taken: readonly string[]): string {
  const names = new Set(taken.map((n) => n.toLowerCase()));
  if (!names.has('pasted text.txt')) return 'Pasted text.txt';
  for (let n = 2; ; n++) if (!names.has(`pasted text ${n}.txt`)) return `Pasted text ${n}.txt`;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** UTF-8 bytes of a string; a lone surrogate becomes U+FFFD, as TextEncoder does. */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (low >= 0xdc00 && low <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (low - 0xdc00);
        i++;
      } else c = 0xfffd;
    } else if (c >= 0xdc00 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** Base64 of the text's UTF-8 bytes. Written out here because the core has no Buffer or TextEncoder. */
export function utf8Base64(text: string): string {
  const bytes = utf8Bytes(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += ALPHABET[a >> 2]! + ALPHABET[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? '=' : ALPHABET[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? '=' : ALPHABET[c & 63]!;
  }
  return out;
}

/** The paste as a picked file, ready for the same checks a file from Files goes through (`admit`). */
export function pastedFile(text: string, taken: readonly string[]): PickedFile {
  return { name: pastedFileName(taken), mime: PASTE_MIME, base64: utf8Base64(text) };
}
