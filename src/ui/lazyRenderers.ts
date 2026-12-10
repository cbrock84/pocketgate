/**
 * The diagram and math renderers are large (about 3 MB of JavaScript), so they
 * load the first time a reply needs one, not when the chat screen opens.
 */
type Diagrams = typeof import('../core/diagrams');
type MathRender = typeof import('../core/mathRender');

let diagrams: Diagrams | null = null;
let math: MathRender | null = null;

export function diagramRenderer(): Diagrams {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  diagrams ??= require('../core/diagrams') as Diagrams;
  return diagrams;
}

export function mathRenderer(): MathRender {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  math ??= require('../core/mathRender') as MathRender;
  return math;
}
