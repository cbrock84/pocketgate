/**
 * Diagrams (1.2): a ```mermaid block drawn as a picture.
 *
 * The drawing happens in the app's own JavaScript (beautiful-mermaid, no DOM,
 * no network); the sealed view (D85, scripts off) only shows the finished SVG.
 * Labels come out as escaped text, never markup. A diagram type the renderer
 * does not know stays an ordinary code block.
 */

import { parseMermaid, renderMermaidSync } from 'beautiful-mermaid';

import { diagramTitle } from './diagramInfo';
import type { SealedPage } from './sealedPage';
import { MAX_PAGE_BYTES } from './sealedPage';

export { diagramTitle, isDiagramLang } from './diagramInfo';

const MAX_SOURCE = 6_000;
/** Layout time grows fast with size and cannot be interrupted, so big diagrams stay as code. */
const MAX_NODES = 50;
const MAX_EDGES = 80;
const MAX_STATEMENTS = 80;
const CACHE_SIZE = 16;
const cache = new Map<string, SealedPage | null>();

/** Whether a diagram is small enough to lay out on a phone without freezing the app. */
export function drawable(source: string): boolean {
  const src = source.trim();
  if (!src || src.length > MAX_SOURCE) return false;
  const statements = src.split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('%%')).length;
  if (statements > MAX_STATEMENTS + 1) return false;
  if (/^(graph|flowchart|statediagram)/i.test(src)) {
    try {
      const g = parseMermaid(src) as { nodes: Map<unknown, unknown> | Record<string, unknown>; edges: unknown[] };
      const nodes = g.nodes instanceof Map ? g.nodes.size : Object.keys(g.nodes).length;
      return nodes <= MAX_NODES && g.edges.length <= MAX_EDGES;
    } catch {
      return false;
    }
  }
  return true;
}



/** The finished SVG with nothing that reaches out: no @import, no script, no links. */
export function cleanDiagramSvg(svg: string): string {
  return svg
    .replace(/@import[^;]*;/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*')/gi, (m, v: string) => (/^["']#/.test(v) ? m : ''))
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
}

/** A mermaid block as a sealed page, or null when it cannot (or should not) be drawn. */
export function diagramPage(source: string, colors: { bg: string; text: string; accent: string }): SealedPage | null {
  const src = source.trim();
  const key = `${colors.bg}|${colors.text}|${colors.accent}|${src}`;
  if (cache.has(key)) return cache.get(key)!;
  const page = drawable(src) ? draw(src, colors) : null;
  cache.set(key, page);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return page;
}

function draw(src: string, colors: { bg: string; text: string; accent: string }): SealedPage | null {
  let svg: string;
  try {
    svg = renderMermaidSync(src, { bg: colors.bg, fg: colors.text, accent: colors.accent });
  } catch {
    return null;
  }
  if (!svg.startsWith('<svg') || svg.length > MAX_PAGE_BYTES) return null;
  return { kind: 'svg', title: diagramTitle(src), named: true, source: cleanDiagramSvg(svg) };
}
