import { describe, expect, it } from 'vitest';

import { decodedDataUrlBytes, isLocalImageUri, PDF_PREVIEW_MAX_BYTES, pdfNavigationAllowed, previewFileName } from '../localMedia';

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
