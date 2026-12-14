/**
 * Rules for showing files the app already holds (1.2.x): the picture viewer,
 * the PDF preview and the small video and audio preview. None ever fetches:
 * the picture viewer takes only data: and file: addresses, the PDF view loads
 * one temporary file and refuses every other address, so a link inside a PDF
 * goes nowhere, and the player is handed one temporary file and nothing else.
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
export function previewFileName(name: string, token: string, ext = 'pdf'): string {
  const safeToken = token.replace(/[^A-Za-z0-9]/g, '').slice(0, 24) || 'p';
  const safeExt = ext.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'bin';
  const last = name.split(/[\\/]/).pop() ?? '';
  // The gateway's own extension is dropped when it is the one added, or any media one for a media copy.
  const drop = safeExt === 'pdf' ? /\.pdf$/i : /\.(mp4|mov|m4v|webm|mp3|m4a|wav|aac|ogg|opus|flac)$/i;
  // Plain characters only, so the file's address needs no escaping and matches what the view reports.
  const base = last
    .replace(/^[.\s]+/, '')
    .replace(drop, '')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .slice(0, 64);
  return `${safeToken}-${base || (safeExt === 'pdf' ? 'document' : 'media')}.${safeExt}`;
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

/**
 * Whether an address is a file on this phone (`file:///…`), the only kind the
 * media player is handed (D96). Anything it would have to fetch or resolve, such
 * as http:, https:, data: or an Android content: address, is not.
 */
export function isLocalFileUri(uri: string): boolean {
  return /^file:\/\/\//i.test(uri);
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

/**
 * Largest video or audio previewed (decoded bytes). The whole file arrives as
 * base64 inside one JSON answer and is held in memory three times over (the
 * answer, the data: URL, the bytes written), so this stays well under what a
 * phone will hold; bigger ones offer Save a copy instead.
 */
export const MEDIA_PREVIEW_MAX_BYTES = 25 * 1024 * 1024;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The first bytes of a base64 data: URL's body, decoded, or null when it is not one. */
export function leadingBytes(url: string, count: number): number[] | null {
  if (!url.startsWith('data:')) return null;
  const comma = url.indexOf(',');
  if (comma < 0 || !/;base64$/i.test(url.slice(5, comma))) return null;
  const chars = url.slice(comma + 1, comma + 1 + Math.ceil(count / 3) * 4);
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of chars) {
    if (ch === '=') break;
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    value = (value << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return out.slice(0, count);
}

/** What a media file's first bytes say it is, whatever it is called. */
export type MediaContainer = 'iso' | 'webm' | 'mp3' | 'wav' | 'ogg' | 'flac';

const ascii = (bytes: readonly number[], at: number, text: string) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/**
 * An MPEG audio Layer III frame header (an MP3 with no ID3 tag): the frame
 * sync, eleven set bits (FF, then the top three bits of the next byte); a
 * version that isn't the reserved 01; layer III (01) only; and a bitrate index
 * that isn't the invalid 1111 with a sample rate that isn't the reserved 11.
 * Layer III only, because Layers I and II aren't MP3, and because FF FE, the
 * UTF-16 byte order mark that opens many text files, reads as a Layer I header.
 */
function mpegLayer3Header(bytes: readonly number[]): boolean {
  const [b0, b1, b2] = bytes;
  if (b0 !== 0xff || b1 === undefined || b2 === undefined) return false;
  if ((b1 & 0xe0) !== 0xe0) return false; // the rest of the sync
  if ((b1 & 0x18) === 0x08) return false; // reserved version
  if ((b1 & 0x06) !== 0x02) return false; // layer III
  if ((b2 & 0xf0) === 0xf0) return false; // invalid bitrate
  if ((b2 & 0x0c) === 0x0c) return false; // reserved sample rate
  return true;
}

/**
 * MP4, MOV, M4V and M4A carry an 'ftyp' box at byte 4; WebM opens with the
 * EBML header 1A 45 DF A3; WAV is RIFF....WAVE; Ogg (and Opus in it) OggS;
 * FLAC fLaC; MP3 opens with an ID3 tag or an MPEG frame sync. Anything else is null and is not handed to the player.
 */
export function mediaContainer(bytes: readonly number[]): MediaContainer | null {
  if (ascii(bytes, 4, 'ftyp')) return 'iso';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return 'wav';
  if (ascii(bytes, 0, 'OggS')) return 'ogg';
  if (ascii(bytes, 0, 'fLaC')) return 'flac';
  if (ascii(bytes, 0, 'ID3')) return 'mp3';
  if (mpegLayer3Header(bytes)) return 'mp3';
  return null;
}

export type MediaPreview =
  | { ok: true; body: string; ext: string }
  /** mismatch: the bytes aren't the kind of file the name claims. platform: this phone's player can't play it. */
  | { ok: false; reason: 'mismatch' | 'platform' };

/**
 * Whether a gateway file named as video or audio may go to the player, and
 * the extension its temporary copy gets. The bytes decide, not the name: a
 * file called .mp4 that holds anything else is refused. WebM, Ogg and FLAC
 * play on Android only: iPhone's player has no WebM or Ogg, and FLAC there is
 * left unclaimed until it has been tried on a device.
 */
export function mediaPreview(url: string, kind: 'video' | 'audio', name: string, os: string): MediaPreview {
  const bytes = leadingBytes(url, 12);
  const container = bytes ? mediaContainer(bytes) : null;
  const comma = url.indexOf(',');
  const body = url.slice(comma + 1);
  const own = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  if (kind === 'video') {
    if (container === 'iso') return { ok: true, body, ext: ['mov', 'm4v'].includes(own) ? own : 'mp4' };
    if (container === 'webm') return os === 'android' ? { ok: true, body, ext: 'webm' } : { ok: false, reason: 'platform' };
    return { ok: false, reason: 'mismatch' };
  }
  if (container === 'iso') return { ok: true, body, ext: 'm4a' };
  if (container === 'mp3') return { ok: true, body, ext: 'mp3' };
  if (container === 'wav') return { ok: true, body, ext: 'wav' };
  if (container === 'ogg' || container === 'flac') return os === 'android' ? { ok: true, body, ext: container } : { ok: false, reason: 'platform' };
  return { ok: false, reason: 'mismatch' };
}
