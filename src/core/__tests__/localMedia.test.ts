import { describe, expect, it } from 'vitest';

import {
  decodedDataUrlBytes,
  isLocalFileUri,
  isLocalImageUri,
  leadingBytes,
  MEDIA_PREVIEW_MAX_BYTES,
  mediaContainer,
  mediaPreview,
  pdfBase64Body,
  PDF_PREVIEW_MAX_BYTES,
  pdfNavigationAllowed,
  previewFileName,
} from '../localMedia';

describe('decodedDataUrlBytes', () => {
  it('counts the bytes base64 stands for, padding left out', () => {
    expect(decodedDataUrlBytes('data:application/pdf;base64,QUJD')).toBe(3); // "ABC"
    expect(decodedDataUrlBytes('data:application/pdf;base64,QUI=')).toBe(2);
    expect(decodedDataUrlBytes('data:application/pdf;base64,QQ==')).toBe(1);
    expect(decodedDataUrlBytes('data:application/pdf;base64,')).toBe(0);
  });

  it('counts a percent escape as one byte in a plain data URL', () => {
    expect(decodedDataUrlBytes('data:text/plain,a%20b')).toBe(3);
  });

  it('reads parameters before base64', () => {
    expect(decodedDataUrlBytes('data:application/pdf;name=x.pdf;base64,QUJDRA==')).toBe(4);
  });

  it('is null for anything that is not a data URL', () => {
    expect(decodedDataUrlBytes('https://example.com/a.pdf')).toBeNull();
    expect(decodedDataUrlBytes('data:no-comma')).toBeNull();
  });

  it('puts a file just over the cap over it', () => {
    const chars = Math.ceil(((PDF_PREVIEW_MAX_BYTES + 3) * 4) / 3);
    const big = 'data:application/pdf;base64,' + 'A'.repeat(chars - (chars % 4));
    expect(decodedDataUrlBytes(big)!).toBeGreaterThan(PDF_PREVIEW_MAX_BYTES);
    expect(PDF_PREVIEW_MAX_BYTES).toBe(15 * 1024 * 1024);
  });
});

describe('previewFileName', () => {
  it('keeps a plain name and marks it with the token', () => {
    expect(previewFileName('report.pdf', 'a1')).toBe('a1-report.pdf');
  });

  it('can never climb out of the folder', () => {
    for (const evil of ['../../Library/Preferences/x.pdf', '..\\..\\x.pdf', '/etc/passwd', '..', '.', 'a/../../b.pdf']) {
      const out = previewFileName(evil, 't');
      expect(out).not.toMatch(/[\\/]/);
      expect(out).not.toMatch(/^\.|\.\./);
      expect(out.startsWith('t-')).toBe(true);
      expect(out.endsWith('.pdf')).toBe(true);
    }
  });

  it('drops control and reserved characters and keeps names short', () => {
    expect(previewFileName('a\u0000b:c*?.pdf', 't')).toBe('t-a_b_c__.pdf');
    expect(previewFileName('x'.repeat(500) + '.pdf', 't').length).toBeLessThanOrEqual(100);
  });

  it('always ends in .pdf, so the view treats it as one', () => {
    expect(previewFileName('notes', 't')).toBe('t-notes.pdf');
    expect(previewFileName('', 't')).toBe('t-document.pdf');
  });

  it('keeps only plain characters, so the address never needs escaping', () => {
    expect(previewFileName('my report (final).pdf', 't')).toBe('t-my_report__final_.pdf');
    expect(previewFileName('résumé.pdf', 't')).toBe('t-r_sum_.pdf');
  });

  it('cleans the token too', () => {
    expect(previewFileName('a.pdf', '../x')).toBe('x-a.pdf');
  });
});

describe('pdfNavigationAllowed', () => {
  const file = 'file:///var/mobile/Caches/pdf-preview/t-a.pdf';

  it('allows the file itself and a page within it', () => {
    expect(pdfNavigationAllowed(file, file)).toBe(true);
    expect(pdfNavigationAllowed(`${file}#page=3`, file)).toBe(true);
  });

  it('treats the system’s /private/var spelling of the same file as the same file', () => {
    const real = 'file:///var/mobile/Containers/Data/Application/X/Library/Caches/pdf-preview/t-a.pdf';
    expect(pdfNavigationAllowed(real.replace('file:///var/', 'file:///private/var/'), real)).toBe(true);
    expect(pdfNavigationAllowed('file:///private/var/other/t-a.pdf', real)).toBe(false);
  });

  it('refuses every other address, links in the PDF included', () => {
    expect(pdfNavigationAllowed('https://example.com', file)).toBe(false);
    expect(pdfNavigationAllowed('file:///var/mobile/Caches/pdf-preview/other.pdf', file)).toBe(false);
    expect(pdfNavigationAllowed(`${file}?x=1`, file)).toBe(false);
    expect(pdfNavigationAllowed('about:blank', file)).toBe(false);
    expect(pdfNavigationAllowed('mailto:a@b.c', file)).toBe(false);
  });

  it('refuses everything before there is a file', () => {
    expect(pdfNavigationAllowed('', '')).toBe(false);
  });
});

describe('isLocalImageUri', () => {
  it('takes pictures the app already holds', () => {
    expect(isLocalImageUri('data:image/png;base64,AAAA')).toBe(true);
    expect(isLocalImageUri('data:image/svg+xml,<svg/>')).toBe(true);
    expect(isLocalImageUri('file:///var/mobile/a.jpg')).toBe(true);
  });

  it('never takes anything it would have to fetch', () => {
    expect(isLocalImageUri('https://example.com/a.png')).toBe(false);
    expect(isLocalImageUri('http://192.168.1.2/a.png')).toBe(false);
    expect(isLocalImageUri('//example.com/a.png')).toBe(false);
    expect(isLocalImageUri('content://media/1')).toBe(false);
    expect(isLocalImageUri('data:text/html,<b>')).toBe(false);
    expect(isLocalImageUri('')).toBe(false);
  });
});

describe('pdfBase64Body', () => {
  // "%PDF-1.7\n" in base64.
  const PDF = 'JVBERi0xLjcK';

  it('returns the body of a base64 data URL whose bytes begin with %PDF-', () => {
    expect(pdfBase64Body(`data:application/pdf;base64,${PDF}`)).toBe(PDF);
    expect(pdfBase64Body(`data:application/pdf;name=a.pdf;BASE64,${PDF}`)).toBe(PDF);
    // The label does not decide: the bytes do.
    expect(pdfBase64Body(`data:application/octet-stream;base64,${PDF}`)).toBe(PDF);
  });

  it('refuses bytes that are not a PDF, even when labelled one', () => {
    expect(pdfBase64Body('data:application/pdf;base64,PGh0bWw+')).toBeNull(); // "<html>"
    expect(pdfBase64Body('data:application/pdf;base64,JVBERg==')).toBeNull(); // "%PDF" without the dash
    expect(pdfBase64Body('data:application/pdf;base64,')).toBeNull();
  });

  it('refuses a data URL that is not base64', () => {
    expect(pdfBase64Body('data:application/pdf,%25PDF-1.7')).toBeNull();
    expect(pdfBase64Body(`data:application/pdf,${PDF}`)).toBeNull();
    expect(pdfBase64Body(`data:application/pdf;base64x,${PDF}`)).toBeNull();
  });

  it('refuses anything that is not a data URL', () => {
    expect(pdfBase64Body(`file:///tmp/a.pdf;base64,${PDF}`)).toBeNull();
    expect(pdfBase64Body(`data:application/pdf;base64${PDF}`)).toBeNull();
    expect(pdfBase64Body('')).toBeNull();
  });
});

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Plain base64, written out here so the test doesn't lean on the code it checks. */
function b64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]! + (b === undefined ? '=' : ALPHABET[(n >> 6) & 63]!) + (c === undefined ? '=' : ALPHABET[n & 63]!);
  }
  return out;
}
const dataUrl = (mime: string, bytes: number[]) => `data:${mime};base64,${b64(bytes)}`;
const text = (t: string) => [...t].map((c) => c.charCodeAt(0));
const MP4 = [0, 0, 0, 0x20, ...text('ftypisom'), 0, 0, 2, 0];
const WEBM = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81];
const WAV = [...text('RIFF'), 0x24, 0, 0, 0, ...text('WAVEfmt ')];

describe('leadingBytes', () => {
  it('decodes the first bytes of a base64 body, and nothing else', () => {
    expect(leadingBytes(dataUrl('video/mp4', MP4), 12)).toEqual(MP4.slice(0, 12));
    expect(leadingBytes(dataUrl('video/mp4', [1, 2]), 12)).toEqual([1, 2]);
    expect(leadingBytes('data:video/mp4,ftyp', 12)).toBeNull();
    expect(leadingBytes('data:video/mp4;base64,@@@@', 3)).toBeNull();
    expect(leadingBytes('https://example.com/a.mp4', 12)).toBeNull();
  });
});

describe('isLocalFileUri', () => {
  it('takes a file on this phone', () => {
    expect(isLocalFileUri('file:///data/user/0/app/cache/media-preview/a.mp4')).toBe(true);
    expect(isLocalFileUri('FILE:///var/mobile/a.m4a')).toBe(true);
  });
  it('refuses anything the player would fetch or resolve', () => {
    expect(isLocalFileUri('http://192.168.1.2/a.mp4')).toBe(false);
    expect(isLocalFileUri('https://example.com/a.mp4')).toBe(false);
    expect(isLocalFileUri('data:video/mp4;base64,AAAA')).toBe(false);
    expect(isLocalFileUri('content://media/external/video/1')).toBe(false);
    expect(isLocalFileUri('file://host/a.mp4')).toBe(false);
    expect(isLocalFileUri(' file:///a.mp4')).toBe(false);
    expect(isLocalFileUri('')).toBe(false);
  });
});

describe('mediaContainer', () => {
  it('tells containers by their first bytes', () => {
    expect(mediaContainer(MP4)).toBe('iso');
    expect(mediaContainer(WEBM)).toBe('webm');
    expect(mediaContainer(WAV)).toBe('wav');
    expect(mediaContainer(text('ID3\u0004\u0000'))).toBe('mp3');
    expect(b64(text('Man'))).toBe('TWFu'); // the helper itself is right
    expect(mediaContainer([0xff, 0xfb, 0x90, 0x64])).toBe('mp3');
    expect(mediaContainer(text('OggS'))).toBe('ogg');
    expect(mediaContainer(text('fLaC'))).toBe('flac');
  });
  it('knows nothing else: a PDF, HTML, a reserved MPEG layer, or ftyp in the wrong place', () => {
    expect(mediaContainer(text('%PDF-1.7'))).toBeNull();
    expect(mediaContainer(text('<html><body>'))).toBeNull();
    expect(mediaContainer([0xff, 0xf8, 0, 0])).toBeNull();
  });
  it('takes MPEG Layer III frames only, not a UTF-16 text file or other layers', () => {
    expect(mediaContainer([0xff, 0xf3, 0x64, 0xc4])).toBe('mp3'); // MPEG-2 Layer III
    expect(mediaContainer([0xff, 0xe3, 0x18, 0xc4])).toBe('mp3'); // MPEG-2.5 Layer III
    // FF FE is the UTF-16 little-endian byte order mark; followed by "h" it is a text file.
    expect(mediaContainer([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])).toBeNull();
    expect(mediaContainer([0xff, 0xfe, 0x3c, 0x00])).toBeNull(); // "<" in UTF-16
    expect(mediaContainer([0xff, 0xfd, 0x90, 0x64])).toBeNull(); // MPEG-1 Layer II
    expect(mediaContainer([0xff, 0xeb, 0x90, 0x64])).toBeNull(); // reserved version
    expect(mediaContainer([0xff, 0xfb, 0xf0, 0x64])).toBeNull(); // invalid bitrate
    expect(mediaContainer([0xff, 0xfb, 0x9c, 0x64])).toBeNull(); // reserved sample rate
    expect(mediaContainer([0xff, 0xfb])).toBeNull(); // too short to tell
    expect(mediaContainer(text('ftypisom0000'))).toBeNull();
    expect(mediaContainer(text('RIFF0000AVI '))).toBeNull();
    expect(mediaContainer([])).toBeNull();
  });
});

describe('mediaPreview', () => {
  it('passes a real MP4 or MOV through with the body and a matching extension', () => {
    const url = dataUrl('video/mp4', MP4);
    expect(mediaPreview(url, 'video', 'clip.mp4', 'ios')).toEqual({ ok: true, body: b64(MP4), ext: 'mp4' });
    expect(mediaPreview(url, 'video', 'clip.MOV', 'ios')).toMatchObject({ ok: true, ext: 'mov' });
    expect(mediaPreview(url, 'video', 'clip.webm', 'android')).toMatchObject({ ok: true, ext: 'mp4' });
  });
  it('plays WebM on Android only', () => {
    expect(mediaPreview(dataUrl('video/webm', WEBM), 'video', 'a.webm', 'android')).toMatchObject({ ok: true, ext: 'webm' });
    expect(mediaPreview(dataUrl('video/webm', WEBM), 'video', 'a.webm', 'ios')).toEqual({ ok: false, reason: 'platform' });
  });
  it('refuses a file named as video that holds something else', () => {
    expect(mediaPreview(dataUrl('video/mp4', text('<html><script>')), 'video', 'a.mp4', 'ios')).toEqual({ ok: false, reason: 'mismatch' });
    expect(mediaPreview(dataUrl('video/mp4', WAV), 'video', 'a.mp4', 'android')).toEqual({ ok: false, reason: 'mismatch' });
    expect(mediaPreview('data:video/mp4,plain', 'video', 'a.mp4', 'ios')).toEqual({ ok: false, reason: 'mismatch' });
  });
  it('plays M4A, MP3 and WAV audio on both, Ogg and FLAC on Android only', () => {
    expect(mediaPreview(dataUrl('audio/mp4', MP4), 'audio', 'a.m4a', 'ios')).toMatchObject({ ok: true, ext: 'm4a' });
    expect(mediaPreview(dataUrl('audio/mpeg', text('ID3\u0004')), 'audio', 'a.mp3', 'ios')).toMatchObject({ ok: true, ext: 'mp3' });
    expect(mediaPreview(dataUrl('audio/wav', WAV), 'audio', 'a.wav', 'ios')).toMatchObject({ ok: true, ext: 'wav' });
    expect(mediaPreview(dataUrl('audio/ogg', text('OggS')), 'audio', 'a.ogg', 'android')).toMatchObject({ ok: true, ext: 'ogg' });
    expect(mediaPreview(dataUrl('audio/ogg', text('OggS')), 'audio', 'a.opus', 'ios')).toEqual({ ok: false, reason: 'platform' });
    expect(mediaPreview(dataUrl('audio/mpeg', WEBM), 'audio', 'a.mp3', 'android')).toEqual({ ok: false, reason: 'mismatch' });
  });
  it('caps previews at 25 MB, above the PDF cap', () => {
    expect(MEDIA_PREVIEW_MAX_BYTES).toBe(25 * 1024 * 1024);
  });
});

describe('previewFileName for media', () => {
  it('swaps the gateway’s extension for the one the bytes earned, and stays inside the folder', () => {
    expect(previewFileName('clips/demo.webm', 't', 'mp4')).toBe('t-demo.mp4');
    expect(previewFileName('../../x.mov', 't', 'mov')).toBe('t-x.mov');
    expect(previewFileName('', 't', 'mp3')).toBe('t-media.mp3');
    expect(previewFileName('a.pdf', 't', 'mp4')).toBe('t-a.pdf.mp4');
  });
});
