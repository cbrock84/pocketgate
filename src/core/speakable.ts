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
