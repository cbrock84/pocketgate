import { describe, expect, it } from 'vitest';
import { REPORT_ADDRESS, reportMailto, reportQuote } from '../reportReply';

describe('reportReply', () => {
  it('quotes a short reply whole', () => {
    expect(reportQuote('  hello  ')).toBe('hello');
  });

  it('cuts a long reply and says so', () => {
    const q = reportQuote('x'.repeat(20), 5);
    expect(q).toBe('xxxxx\n[cut at 5 characters]');
  });

  it('builds a mailto to the report address with the reply encoded', () => {
    const url = reportMailto('rm -rf / & more?', '1.0.0', 'android');
    expect(url.startsWith(`mailto:${REPORT_ADDRESS}?subject=`)).toBe(true);
    const [head, rawBody = ''] = url.split('&body=');
    expect(decodeURIComponent(rawBody)).toContain('--- Reported reply ---\nrm -rf / & more?');
    // An unencoded & or ? in the reply would end the body early.
    expect(rawBody).not.toMatch(/[&?]/);
    expect(decodeURIComponent(head?.split('subject=')[1] ?? '')).toBe('Pocketgate: reported reply (1.0.0, android)');
  });

  it('keeps the URL bounded for a huge reply', () => {
    expect(reportMailto('y'.repeat(100_000), '1.0.0', 'ios').length).toBeLessThan(3000);
  });
});
