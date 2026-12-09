/**
 * Report a reply (D64). Google Play's AI-generated content policy asks for a
 * way to flag offensive AI output from inside the app. Pocketgate has no
 * server, so the report is an email the person reviews and sends themselves:
 * nothing leaves the device unless they press Send in their mail app.
 */

export const REPORT_ADDRESS = 'hello@chrisbrockllc.com';

/** Mail apps and Android intents cope badly with very long mailto URLs. */
export const REPORT_QUOTE_LIMIT = 1500;

export function reportQuote(text: string, limit = REPORT_QUOTE_LIMIT): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit)}\n[cut at ${limit} characters]`;
}

export function reportMailto(reply: string, appVersion: string, platform: string): string {
  const subject = `Pocketgate: reported reply (${appVersion}, ${platform})`;
  const body = [
    'What is wrong with this reply? (optional)',
    '',
    '',
    '--- Reported reply ---',
    reportQuote(reply),
  ].join('\n');
  return `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
