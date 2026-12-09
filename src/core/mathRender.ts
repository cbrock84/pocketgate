/**
 * Math (1.2): a display formula (```math, $$ … $$ or \[ … \]) drawn as a
 * picture in the app's own JavaScript (MathJax's TeX input and SVG output on
 * its light DOM; no browser, no network). The SVG is plain paths filled with
 * currentColor, so the app draws it natively in the text color.
 */

import { mathjax } from '@mathjax/src/js/mathjax.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import { MathJaxNewcmFont } from '@mathjax/mathjax-newcm-font/js/svg.js';

export { displayMath } from './markdown';

export interface MathPicture {
  /** A standalone <svg> with a viewBox, filled with currentColor. */
  svg: string;
  /** Size in ex (about half the font size). */
  widthEx: number;
  heightEx: number;
}

const MAX_TEX = 4_000;

type Doc = { convert(tex: string, options: { display: boolean }): unknown };
let doc: Doc | null = null;
let adaptor: ReturnType<typeof liteAdaptor> | null = null;

function converter(): { doc: Doc; adaptor: ReturnType<typeof liteAdaptor> } {
  if (!doc || !adaptor) {
    adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    doc = mathjax.document('', {
      InputJax: new TeX({ packages: ['base', 'ams'] }),
      OutputJax: new SVG({ fontCache: 'local', fontData: MathJaxNewcmFont }),
    }) as unknown as Doc;
  }
  return { doc, adaptor };
}

export function isMathLang(lang: string): boolean {
  const l = lang.trim().toLowerCase();
  return l === 'math' || l === 'katex';
}

/** The formula as a picture, or null when it has an error (then it stays as code). */
export function mathPicture(tex: string): MathPicture | null {
  const src = tex.trim();
  if (!src || src.length > MAX_TEX) return null;
  try {
    const { doc, adaptor } = converter();
    const html = adaptor.outerHTML(doc.convert(src, { display: true }) as never);
    if (/data-mjx-error|<g[^>]*data-mml-node="merror"/.test(html)) return null;
    const svg = /<svg[\s\S]*<\/svg>/.exec(html)?.[0];
    const w = /\swidth="([\d.]+)ex"/.exec(svg ?? '')?.[1];
    const h = /\sheight="([\d.]+)ex"/.exec(svg ?? '')?.[1];
    if (!svg || !w || !h) return null;
    return { svg, widthEx: Number(w), heightEx: Number(h) };
  } catch {
    return null;
  }
}
