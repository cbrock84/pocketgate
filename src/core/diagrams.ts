/**
 * Diagrams (1.2): a ```mermaid block drawn as a picture.
 *
 * The drawing happens in the app's own JavaScript (beautiful-mermaid, no DOM,
 * no network); the sealed view (D85, scripts off) only shows the finished SVG.
 * Labels come out as escaped text, never markup. A diagram type the renderer
 * does not know stays an ordinary code block.
 */

import { renderMermaidSync } from 'beautiful-mermaid';

import type { SealedPage } from './sealedPage';
import { MAX_PAGE_BYTES } from './sealedPage';

const MAX_SOURCE = 20_000;

export function isDiagramLang(lang: string): boolean {
  return lang.trim().toLowerCase() === 'mermaid';
}

/** What kind of diagram the source says it is, for the card ("Flowchart", "Sequence diagram"). */
export function diagramTitle(source: string): string {
  const head = source.trim().split('\n')[0]?.trim().toLowerCase() ?? '';
  if (/^(graph|flowchart)\b/.test(head)) return 'Flowchart';
  if (head.startsWith('sequencediagram')) return 'Sequence diagram';
  if (head.startsWith('statediagram')) return 'State diagram';
  if (head.startsWith('classdiagram')) return 'Class diagram';
  if (head.startsWith('erdiagram')) return 'Entity diagram';
  return 'Diagram';
}

/** The finished SVG with nothing that reaches out: no @import, no script, no links. */
export function cleanDiagramSvg(svg: string): string {
  return svg
    .replace(/@import[^;]*;/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*("[^"]*"|'[^']*')/gi, (m, v: string) => (/^["']#/.test(v) ? m : ''))
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');
}

/** A mermaid block as a sealed page, or null when it cannot be drawn. */
export function diagramPage(source: string, colors: { bg: string; text: string; accent: string }): SealedPage | null {
  const src = source.trim();
  if (!src || src.length > MAX_SOURCE) return null;
  let svg: string;
  try {
    svg = renderMermaidSync(src, { bg: colors.bg, fg: colors.text, accent: colors.accent });
  } catch {
    return null;
  }
  if (!svg.startsWith('<svg') || svg.length > MAX_PAGE_BYTES * 5) return null;
  return { kind: 'svg', title: diagramTitle(src), named: true, source: cleanDiagramSvg(svg) };
}
