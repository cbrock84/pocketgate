/**
 * Sharing into Pocketgate from another app (At home on Android, D134).
 *
 * What was shared lands in a chat's composer as a draft, on the gateway the
 * person picks, and is never sent from here: the person reads it in the chat
 * and presses Send. Files go through the composer's own rules (`admit`, D21),
 * so a share can never attach what the attach button would refuse. Shared text
 * is only text: a pocketgate:// link in it is never followed (D52).
 */

import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, plainFileName, sizeLabel } from './attachmentRules';

export type ShareRefusalReason = 'too-many' | 'too-big' | 'empty' | 'not-readable';

/** The composer text after a share: the shared text below any draft already there. */
export function shareDraft(existing: string, shared: { text: string | null; subject: string | null }): string {
  const body = (shared.text ?? '').trim() !== '' ? (shared.text ?? '').trim() : (shared.subject ?? '').trim();
  if (body === '') return existing;
  return existing.trim() === '' ? body : `${existing.trimEnd()}\n\n${body}`;
}

export function refusalText(r: { name: string; reason: ShareRefusalReason }): string {
  const name = plainFileName(r.name);
  switch (r.reason) {
    case 'too-big':
      return `${name} is over ${sizeLabel(MAX_ATTACHMENT_BYTES)}, the limit per file.`;
    case 'too-many':
      return `${name} was left out: a message carries ${MAX_ATTACHMENTS} files at most.`;
    case 'empty':
      return `${name} is empty.`;
    default:
      return `${name} could not be read.`;
  }
}

const LINK = /^https?:\/\/\S+$/i;

export function shareSummary(o: { text: string | null; files: number }): string {
  const text = (o.text ?? '').trim();
  const what = text === '' ? null : LINK.test(text) ? 'A link' : 'Text';
  const files = o.files === 0 ? null : `${o.files} ${o.files === 1 ? 'file' : 'files'}`;
  if (what && files) return `${what} and ${files}`;
  return what ?? files ?? 'Nothing to add';
}
