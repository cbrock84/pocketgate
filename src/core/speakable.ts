/**
 * The words to say when a reply is read aloud (1.2). Markup is dropped; code
 * and tables are named, not spelled out, because a voice reading `rm -rf` or a
 * grid cell by cell helps nobody.
 */

import { parseMarkdown, type Block, type Inline } from './markdown';

function words(nodes: readonly Inline[]): string {
  return nodes.map((n) => ('text' in n ? n.text : words(n.children))).join('').replace(/\s+/g, ' ').trim();
}

/** End a spoken line with a stop unless it already ends a sentence. */
function sentence(text: string): string {
  if (!text) return '';
  return /[.!?:;…]$/.test(text) ? text : `${text}.`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function blockLines(block: Block): string[] {
  switch (block.type) {
    case 'paragraph':
      return [words(block.inline)];
    case 'heading':
      return [sentence(words(block.inline))];
    case 'code': {
      const lines = block.text.split('\n').filter((l, i, all) => l !== '' || i < all.length - 1).length;
      return [`Code block, ${plural(Math.max(1, lines), 'line')}, not read aloud.`];
    }
    case 'math':
      return ['A formula, not read aloud.'];
    case 'table':
      return [`A table with ${plural(block.header.length, 'column')} and ${plural(block.rows.length, 'row')}, not read aloud.`];
    case 'list':
      return block.items.map((item, i) => {
        const check = block.checks?.[i];
        const prefix = check === true ? 'Done: ' : check === false ? 'To do: ' : '';
        return sentence(prefix + words(item));
      });
    case 'quote':
      return block.blocks.flatMap(blockLines);
    case 'rule':
      return [];
  }
}

export function speakableText(markdown: string): string {
  return parseMarkdown(markdown)
    .flatMap(blockLines)
    .filter((l) => l.trim() !== '')
    .join('\n');
}

/**
 * Android's speech engine refuses text over a length limit, so a long reply is
 * spoken in pieces, split at sentence or line ends and only at a space when one
 * sentence alone is too long.
 */
export function speechChunks(text: string, max: number): string[] {
  const pieces = text.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  const pushWords = (piece: string) => {
    for (const word of piece.split(/\s+/).filter(Boolean)) {
      if (cur && cur.length + 1 + word.length > max) {
        out.push(cur);
        cur = '';
      }
      cur = cur ? `${cur} ${word}` : word.slice(0, max);
    }
  };
  for (const raw of pieces) {
    const piece = raw.trim();
    if (!piece) continue;
    if (piece.length > max) {
      pushWords(piece);
      continue;
    }
    if (cur && cur.length + 1 + piece.length > max) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur} ${piece}` : piece;
  }
  if (cur) out.push(cur);
  return out;
}
