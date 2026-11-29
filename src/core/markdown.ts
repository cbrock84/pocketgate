/**
 * A small Markdown parser for agent replies.
 *
 * It covers what agents actually write: paragraphs, headings, fenced code,
 * bullet and numbered lists, quotes, rules, and inline bold, italic, strike,
 * code, and links. Anything else stays literal text.
 *
 * Replies arrive token by token, so input is often half-written. An unclosed
 * fence renders as code up to the end, and an unclosed inline marker stays as
 * its literal characters until its closing marker arrives.
 */

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'strike'; children: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: Inline[] };

export type Block =
  | { type: 'paragraph'; inline: Inline[] }
  | { type: 'heading'; level: number; inline: Inline[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'rule' };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^ {0,3}[-*+]\s+(.*)$/;
const ORDERED = /^ {0,3}(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'));
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', inline: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1]!;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) body.push(lines[i++]!);
      i += 1; // the closing fence, or past the end while it is still streaming
      blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    if (line.trim() === '') {
      flush();
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1]!.length, inline: parseInline(heading[2]!) });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) inner.push(QUOTE.exec(lines[i++]!)![1]!);
      blocks.push({ type: 'quote', blocks: parseBlocks(inner) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);
    if (bullet || ordered) {
      flush();
      const isOrdered = !bullet;
      const items: string[][] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        const b = isOrdered ? ORDERED.exec(l) : BULLET.exec(l);
        if (b) {
          items.push([b[isOrdered ? 2 : 1]!]);
        } else if (l.trim() !== '' && /^\s{2,}/.test(l) && items.length > 0) {
          items[items.length - 1]!.push(l.trim()); // a wrapped or nested line stays in its item
        } else {
          break;
        }
        i += 1;
      }
      blocks.push({
        type: 'list',
        ordered: isOrdered,
        start: isOrdered ? Number(ordered![1]) : 1,
        items: items.map((parts) => parseInline(parts.join('\n'))),
      });
      continue;
    }
    paragraph.push(line);
    i += 1;
  }
  flush();
  return blocks;
}

type Delim = { marker: string; type: 'strong' | 'em' | 'strike' };
const DELIMS: Delim[] = [
  { marker: '**', type: 'strong' },
  { marker: '__', type: 'strong' },
  { marker: '~~', type: 'strike' },
  { marker: '*', type: 'em' },
  { marker: '_', type: 'em' },
];

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = '';
  const push = (node: Inline) => {
    if (buffer) out.push({ type: 'text', text: buffer });
    buffer = '';
    out.push(node);
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length && /[\\`*_~[\]()#>-]/.test(text[i + 1]!)) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      const run = /^`+/.exec(text.slice(i))![0];
      const close = text.indexOf(run, i + run.length);
      if (close !== -1) {
        push({ type: 'code', text: text.slice(i + run.length, close).replace(/^ (.*) $/s, '$1') });
        i = close + run.length;
        continue;
      }
    }
    if (ch === '[') {
      const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(text.slice(i));
      if (link) {
        push({ type: 'link', href: link[2]!, children: parseInline(link[1]!) });
        i += link[0].length;
        continue;
      }
    }
    const delim = DELIMS.find((d) => text.startsWith(d.marker, i));
    if (delim && canOpen(text, i, delim.marker)) {
      const close = findClose(text, i + delim.marker.length, delim.marker);
      if (close !== -1) {
        push({ type: delim.type, children: parseInline(text.slice(i + delim.marker.length, close)) });
        i = close + delim.marker.length;
        continue;
      }
    }
    buffer += ch;
    i += 1;
  }
  if (buffer) out.push({ type: 'text', text: buffer });
  return out;
}

/** An opener needs a non-space after it; `_` inside a word (snake_case) is not markup. */
function canOpen(text: string, at: number, marker: string): boolean {
  const next = text[at + marker.length];
  if (next === undefined || /\s/.test(next)) return false;
  if (marker[0] === '_' && at > 0 && /\w/.test(text[at - 1]!)) return false;
  return true;
}

function findClose(text: string, from: number, marker: string): number {
  let at = text.indexOf(marker, from);
  while (at !== -1) {
    const before = text[at - 1];
    const after = text[at + marker.length];
    const single = marker.length === 1;
    const ok =
      at > from &&
      before !== undefined &&
      !/\s/.test(before) &&
      // `*a **b** c*`: a single marker must not match half of a double one.
      !(single && (after === marker || before === marker)) &&
      !(marker[0] === '_' && after !== undefined && /\w/.test(after));
    if (ok) return at;
    at = text.indexOf(marker, at + marker.length);
  }
  return -1;
}

/** Links open only on schemes that cannot run anything. */
export function isSafeLink(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href);
}
