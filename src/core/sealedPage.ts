/**
 * Pages and charts the agent draws in a reply (1.2; D85 for named pages).
 *
 * A fenced ```html or ```svg block becomes a page the person can open. It runs
 * in a sealed view with scripts off: a Content Security Policy that allows
 * inline style and data: images and nothing else, links and meta/link/base tags
 * taken out of the markup, and a view that refuses navigation and has no bridge
 * back to the app. Scripts stay off because a policy does not govern navigation:
 * a script could send the page anywhere with location=..., and on Android the
 * navigation check gives up after 250 ms. Charts drawn in SVG or CSS still work.
 * A page is read-only: it cannot send a prompt, approve anything, or keep data
 * (D85 rejected page storage and publishing).
 *
 * A page is named by its <title> (or a `<!-- page: Name -->` comment). The name
 * is what the reply's card shows; the page reopens from that card.
 */

export interface SealedPage {
  kind: 'html' | 'svg';
  /** The page's own name, or a generic one. */
  title: string;
  /** Whether the agent named it (a <title> or a page comment). */
  named: boolean;
  source: string;
}

/** Pages over this size stay plain code: a phone view is not the place for a 2 MB document. */
export const MAX_PAGE_BYTES = 200_000;
const MAX_TITLE = 80;

/** No network of any kind: no fetch, images, fonts, frames, forms or base URL from outside the page. */
export const SEALED_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const HTML_LANGS = new Set(['html', 'htm', 'xhtml']);
const SVG_LANGS = new Set(['svg']);

/** The page a code block holds, or null when it is ordinary code. */
export function pageFromCode(lang: string, text: string): SealedPage | null {
  const l = lang.trim().toLowerCase();
  const kind = HTML_LANGS.has(l) ? 'html' : SVG_LANGS.has(l) ? 'svg' : null;
  if (!kind) return null;
  const source = text.trim();
  if (!source || utf8Length(source) > MAX_PAGE_BYTES) return null;
  if (kind === 'svg' && !/<svg[\s>]/i.test(source)) return null;
  if (kind === 'html' && !/<[a-z!][^>]*>/i.test(source)) return null;
  const name = pageName(source);
  return { kind, title: name ?? (kind === 'svg' ? 'Drawing' : 'Page'), named: name !== null, source };
}

/** The agent's name for the page: a `<!-- page: Name -->` comment wins, then <title>, then an SVG <title>. */
export function pageName(source: string): string | null {
  const comment = /<!--\s*page:\s*([^>]*?)\s*-->/i.exec(source);
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const raw = comment?.[1] ?? title?.[1] ?? null;
  if (raw === null) return null;
  const clean = decodeEntities(raw.replace(/<[^>]*>/g, ''))
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);
  return clean || null;
}

/**
 * The document the sealed view loads. Our policy comes first in <head>, before
 * any of the agent's markup, so nothing the page says can loosen it (a policy in
 * the body is ignored, and a second policy can only narrow).
 */
export function sealedDocument(page: SealedPage, colors: { bg: string; text: string }): string {
  const body = stripEscapes(page.source);
  const bg = safeColor(colors.bg, '#ffffff');
  const fg = safeColor(colors.text, '#000000');
  return [
    '<!doctype html><html><head>',
    `<meta http-equiv="Content-Security-Policy" content="${SEALED_CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<style>html,body{margin:0;background:${bg};color:${fg};font-family:-apple-system,system-ui,sans-serif}`,
    page.kind === 'svg' ? 'body{display:flex;justify-content:center;padding:12px}svg{max-width:100%;height:auto}' : 'body{padding:12px}',
    '</style></head><body>',
    body,
    '</body></html>',
  ].join('');
}

/** Only the page itself may load: a navigation to anything else is refused. */
export function allowedPageUrl(url: string): boolean {
  // Not data: URLs: a data: document would load without our policy.
  return /^about:(blank|srcdoc)(#.*)?$/.test(url);
}

/**
 * Take out what can leave the page without a script: every <meta> (refresh is a
 * navigation; matched by tag name, so an entity-encoded "refresh" cannot slip
 * past), <link> (prefetch, dns-prefetch), <base>, and every link target except
 * an in-page "#" one (a tap is a navigation, and on Android the check that
 * refuses it can time out and allow it).
 */
export function stripEscapes(markup: string): string {
  return markup
    .replace(/<\/?(meta|link|base)\b[^>]*>/gi, '')
    .replace(/\b(xlink:)?(href|action|formaction|ping)(\s*=\s*)(?!["']?#)/gi, 'data-blocked-$2$3');
}

function safeColor(value: string, fallback: string): string {
  return /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c <= 0xdbff ? (i++, 4) : 3;
  }
  return n;
}
