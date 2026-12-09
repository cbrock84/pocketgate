import { describe, expect, it } from 'vitest';

import { cleanDiagramSvg, diagramPage, diagramTitle, isDiagramLang } from '../diagrams';

const colors = { bg: '#14112A', text: '#F3F0FF', accent: '#9C8CFF' };

describe('diagrams', () => {
  it('draws a mermaid flowchart as an SVG page with no way out', () => {
    const page = diagramPage('graph TD\n  A[Start] --> B{Ok?}\n  B -->|yes| C[Ship]', colors);
    expect(page?.kind).toBe('svg');
    expect(page?.title).toBe('Flowchart');
    expect(page!.source).toMatch(/^<svg/);
    expect(page!.source).not.toMatch(/@import|googleapis|<script/i);
  });

  it('keeps labels as text, never markup', () => {
    const page = diagramPage('graph LR\n  A[<img src=x onerror=alert(1)>] --> B["<a href=javascript:x>c</a>"]', colors);
    expect(page!.source).not.toMatch(/<img|<a\s/i);
    expect(page!.source).toContain('&lt;img');
  });

  it('leaves what it cannot draw as code', () => {
    expect(diagramPage('pie\n "a": 1', colors)).toBeNull();
    expect(diagramPage('', colors)).toBeNull();
    expect(diagramPage('graph TD\n' + 'A-->B\n'.repeat(5000), colors)).toBeNull();
  });

  it('strips anything that reaches out from the SVG', () => {
    const svg = '<svg><style>@import url(https://x/y.css); text{}</style><a href="https://x"><use href="#m"/></a><script>x()</script><g onclick="x()"/></svg>';
    const clean = cleanDiagramSvg(svg);
    expect(clean).not.toMatch(/@import|https:|<script|onclick/);
    expect(clean).toContain('href="#m"');
  });

  it('names the kind of diagram', () => {
    expect(isDiagramLang(' Mermaid ')).toBe(true);
    expect(diagramTitle('sequenceDiagram\n A->>B: hi')).toBe('Sequence diagram');
    expect(diagramTitle('stateDiagram-v2\n [*] --> A')).toBe('State diagram');
  });
});
