/**
 * Math (1.2): a display formula (```math, $$ … $$ or \[ … \]) drawn as a
 * picture in the app's own JavaScript (MathJax's TeX input and SVG output on
 * its light DOM; no browser, no network). The SVG is plain paths filled with
 * currentColor, so the app draws it natively in the text color.
 */

import './mathShim';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import '@mathjax/src/js/input/tex/base/BaseConfiguration.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js';
import { MathJaxNewcmFont } from '@mathjax/mathjax-newcm-font/js/svg.js';
// Font ranges past the basics (\mathbb, \mathcal, arrows, accented letters). MathJax
// would fetch these at run time; the app has no loader, so they ship with it.
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/double-struck.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/calligraphic.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/script.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/fraktur.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/math.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/arrows.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/symbols.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/shapes.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/accents.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/variants.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/sans-serif.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/monospace.js';
import '@mathjax/mathjax-newcm-font/js/svg/dynamic/latin.js';

export { displayMath, isMathLang } from './markdown';

export interface MathPicture {
  /** A standalone <svg> with a viewBox, filled with currentColor. */
  svg: string;
  /** Size in ex (about half the font size). */
  widthEx: number;
  heightEx: number;
}

const MAX_TEX = 1_500;
const MAX_SVG = 100_000;
const DYNAMIC = ["double-struck", "calligraphic", "script", "fraktur", "math", "arrows", "symbols", "shapes", "accents", "variants", "sans-serif", "monospace", "latin"] as const;
const CACHE_SIZE = 64;
const cache = new Map<string, MathPicture | null>();

type Doc = { convert(tex: string, options: { display: boolean }): unknown };
type Jax = { reset(tag?: number): void };
let state: { doc: Doc; adaptor: ReturnType<typeof liteAdaptor>; tex: Jax } | null = null;

function converter(): { doc: Doc; adaptor: ReturnType<typeof liteAdaptor>; tex: Jax } {
  if (!state) {
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const tex = new TeX({ packages: ['base', 'ams', 'boldsymbol', 'color'] });
    const svg = new SVG({ fontCache: 'local', fontData: MathJaxNewcmFont });
    // The ranges above are already loaded: let the font set them up now, synchronously.
    const shipped = new Set<string>(DYNAMIC.map((d) => `${MathJaxNewcmFont.OPTIONS.dynamicPrefix}/${d}.js`));
    mathjax.asyncIsSynchronous = true;
    mathjax.asyncLoad = (name: string) => {
      if (!shipped.has(name)) throw new Error(`not shipped: ${name}`);
      return {};
    };
    const font = (svg as unknown as { font: { loadDynamicFileSync(f: unknown): void; CLASS: { dynamicFiles: Record<string, unknown> } } }).font;
    for (const d of DYNAMIC) {
      const file = font.CLASS.dynamicFiles[d];
      if (file) font.loadDynamicFileSync(file);
    }
    const doc = mathjax.document('', { InputJax: tex, OutputJax: svg }) as unknown as Doc;
    state = { doc, adaptor, tex: tex as unknown as Jax };
  }
  return state;
}


/** The formula as a picture, or null when it has an error (then it stays as code). */
export function mathPicture(tex: string): MathPicture | null {
  const src = tex.trim();
  if (!src || src.length > MAX_TEX) return null;
  if (cache.has(src)) return cache.get(src)!;
  const pic = draw(src);
  cache.set(src, pic);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return pic;
}

function draw(src: string): MathPicture | null {
  try {
    const { doc, adaptor, tex } = converter();
    tex.reset(); // labels and equation numbers from an earlier formula never clash with this one
    const html = adaptor.outerHTML(doc.convert(src, { display: true }) as never);
    if (/data-mjx-error|<g[^>]*data-mml-node="merror"/.test(html)) return null;
    const raw = /<svg[\s\S]*<\/svg>/.exec(html)?.[0];
    if (!raw || raw.length > MAX_SVG) return null;
    // Sizes come in ex, except a numbered equation, which asks for the full width:
    // then the viewBox (in 1/1000 em, and one ex is 0.442 em) gives the size.
    const vb = /\sviewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(raw);
    const w = Number(/\swidth="([\d.]+)ex"/.exec(raw)?.[1] ?? (vb ? Number(vb[1]) / 442 : NaN));
    const h = Number(/\sheight="([\d.]+)ex"/.exec(raw)?.[1] ?? (vb ? Number(vb[2]) / 442 : NaN));
    if (!(w > 0) || !(h > 0)) return null;
    // The native renderer needs only shapes: drop the raw TeX copies, inline styles and links.
    const svg = raw
      .replace(/\sdata-latex(?:-item)?="[^"]*"/g, '')
      .replace(/^<svg([^>]*?)\sstyle="[^"]*"/, '<svg$1')
      .replace(/<a\b[^>]*>|<\/a>/g, '');
    return { svg, widthEx: w, heightEx: h };
  } catch {
    return null;
  }
}
