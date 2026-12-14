/**
 * Rules for showing files the app already holds (1.2.x): the picture viewer
 * and the PDF preview. Neither ever fetches: the picture viewer takes only
 * data: and file: addresses, and the PDF view loads one temporary file and
 * refuses every other address, so a link inside a PDF goes nowhere.
 */

/** Largest PDF previewed (decoded bytes). Bigger ones offer Save a copy instead. */
export const PDF_PREVIEW_MAX_BYTES = 15 * 1024 * 1024;

/** The bytes a data: URL stands for, without decoding it, or null when it is not one. */
export function decodedDataUrlBytes(url: string): number | null {
  if (!url.startsWith('data:')) return null;
  const comma = url.indexOf(',');
  if (comma < 0) return null;
  const header = url.slice(5, comma);
  const bodyLength = url.length - comma - 1;
  if (/;base64$/i.test(header)) {
    let padding = 0;
    if (bodyLength > 0 && url.endsWith('=')) padding = url.endsWith('==') ? 2 : 1;
    return Math.max(0, Math.floor((bodyLength * 3) / 4) - padding);
  }
  let escapes = 0;
  for (let i = comma + 1; i < url.length; i++) if (url.charCodeAt(i) === 37 /* % */) escapes++;
  return bodyLength - 2 * escapes;
}

/**
 * A name for the temporary copy of a gateway file: `token-name.pdf`. Only the
 * last part of the gateway's path is kept and anything that could name a
 * folder is replaced, so the file always lands in the preview folder itself.
 */
export function previewFileName(name: string, token: string): string {
  const safeToken = token.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 'p';
  const last = name.split(/[\\/]/).pop() ?? '';
  // Plain characters only, so the file's address needs no escaping and matches what the view reports.
  const base = last
    .replace(/^[.\s]+/, '')
    .replace(/\.pdf$/i, '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 64);
  return `${safeToken}-${base || 'document'}.pdf`;
}

/** iOS reaches the app's folders through /var, a link to /private/var; the view may report either. */
function samePath(uri: string): string {
  return uri.replace(/^file:\/\/\/private\/var\//, 'file:///var/');
}

/** The PDF view loads its own file (and pages within it) and nothing else. */
export function pdfNavigationAllowed(url: string, fileUri: string): boolean {
  if (!fileUri || !url) return false;
  const hash = url.indexOf('#');
  return samePath(hash < 0 ? url : url.slice(0, hash)) === samePath(fileUri);
}

/** A picture address the viewer will show: one the app already holds, never one it would fetch. */
export function isLocalImageUri(uri: string): boolean {
  return /^data:image\/[a-z0-9.+-]+[;,]/i.test(uri) || /^file:\/\/\//i.test(uri);
}

/** "%PDF-" in base64: every PDF begins with these five bytes. */
const PDF_MAGIC_BASE64 = 'JVBERi0';

/**
 * The base64 body of a data: URL that holds a PDF, or null when it does not:
 * not a data: URL, not base64, or bytes that don't begin with "%PDF-". Only
 * such a body is written for the PDF preview, so a gateway that labels some
 * other file .pdf never has it opened by the system's PDF view.
 */
export function pdfBase64Body(url: string): string | null {
  if (!url.startsWith('data:')) return null;
  const comma = url.indexOf(',');
  if (comma < 0) return null;
  if (!/;base64$/i.test(url.slice(5, comma))) return null;
  const body = url.slice(comma + 1);
  return body.startsWith(PDF_MAGIC_BASE64) ? body : null;
}
