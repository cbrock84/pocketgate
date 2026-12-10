/** What a mermaid block is, without loading the renderer (diagrams.ts). */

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
