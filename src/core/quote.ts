/**
 * Quote a message into the message box (1.2.x): the message as a Markdown
 * blockquote, then a blank line, ahead of whatever the person had already
 * typed. Nothing is sent; the person reads, edits and sends it themselves.
 *
 * A fenced code block becomes one "> [code]" line: a quoted wall of code
 * crowds out the reply, and a fence inside a blockquote renders unevenly
 * across Markdown readers. The agent still has the full message in the chat.
 */

/** About this many characters of the message are quoted; the rest becomes an ellipsis. */
export const QUOTE_LIMIT = 600;

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** The message with each fenced block collapsed to "[code]", trimmed of blank edges. */
function collapseFences(text: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = FENCE.exec(line);
    if (fence !== null) {
      // A fence closes on the same character, at least as long as it opened.
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && line.trim() === m[1]) fence = null;
      continue;
    }
    if (m) {
      fence = m[1]!;
      out.push('[code]');
      continue;
    }
    out.push(line.trimEnd());
  }
  while (out.length > 0 && out[0]!.trim() === '') out.shift();
  while (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop();
  return out;
}

/** Cut to at most `limit` characters, at the last word boundary, with an ellipsis. */
export function clipOnWord(text: string, limit = QUOTE_LIMIT): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const space = cut.search(/\s\S*$/);
  // No break in the last stretch (one very long word or URL): cut it mid-word instead of losing most of the quote.
  let end = space > limit * 0.6 ? space : limit;
  // Never end on the first half of an emoji (a lone high surrogate).
  const c = cut.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return `${cut.slice(0, end).trimEnd()}…`;
}

/** The message as blockquote lines ("> " per line, ">" for a blank one), or '' when there is nothing to quote. */
export function quoteBlock(text: string, limit = QUOTE_LIMIT): string {
  const lines = collapseFences(text);
  if (lines.length === 0) return '';
  const clipped = clipOnWord(lines.join('\n'), limit);
  return clipped
    .split('\n')
    .map((l) => (l.trim() === '' ? '>' : `> ${l}`))
    .join('\n');
}

/**
 * The new message box text: the quote and a blank line, then the existing
 * draft. An empty quote leaves the draft as it was.
 */
export function withQuote(draft: string, message: string, limit = QUOTE_LIMIT): string {
  const quote = quoteBlock(message, limit);
  if (quote === '') return draft;
  const rest = draft.replace(/^\s*\n/, '');
  return rest.trim() === '' ? `${quote}\n\n` : `${quote}\n\n${rest}`;
}
