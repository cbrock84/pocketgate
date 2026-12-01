/**
 * What the phone will send as an attachment (D21).
 *
 * The server accepts very large frames, but a phone on a cell connection does
 * not: a file is read into memory, base64-encoded (a third larger) and sent in
 * one message. The cap keeps that under what a mid-range phone and a slow
 * uplink handle without the app looking frozen.
 */

import type { Attachment } from './gateway';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;

/** Bytes a base64 string decodes to. */
export function base64Bytes(base64: string): number {
  const len = base64.length;
  if (len === 0) return 0;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((len * 3) / 4) - padding;
}

export function attachmentKind(mime: string, name: string): Attachment['kind'] {
  const m = mime.toLowerCase();
  const n = name.toLowerCase();
  if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/.test(n)) return 'image';
  if (m === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  return 'file';
}

/** "840 KB", "2.4 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

export interface PickedFile {
  name: string;
  mime: string;
  base64: string;
}

export type Admitted = { ok: true; file: Attachment } | { ok: false; reason: string };

/** Turn a picked file into an attachment, or say plainly why it cannot be sent. */
export function admit(picked: PickedFile, alreadyAttached: number): Admitted {
  if (alreadyAttached >= MAX_ATTACHMENTS) return { ok: false, reason: `A message can carry ${MAX_ATTACHMENTS} files at most.` };
  const bytes = base64Bytes(picked.base64);
  if (bytes === 0) return { ok: false, reason: `${picked.name} is empty.` };
  if (bytes > MAX_ATTACHMENT_BYTES) {
    return { ok: false, reason: `${picked.name} is ${sizeLabel(bytes)}. The limit is ${sizeLabel(MAX_ATTACHMENT_BYTES)} per file.` };
  }
  const name = plainFileName(picked.name);
  const mime = picked.mime || 'application/octet-stream';
  return { ok: true, file: { kind: attachmentKind(mime, name), name, mime, base64: picked.base64, bytes } };
}

const MAX_NAME = 120;

/**
 * The last path segment, with control and bidi-override characters removed and
 * the length capped (extension kept). The name goes to a shell-capable agent
 * on the server, so it should never carry folders or text that renders reversed.
 */
export function plainFileName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  const last = (cleaned.split(/[\\/]/).pop() ?? '').trim();
  if (last === '' || /^\.+$/.test(last)) return 'file';
  if (last.length <= MAX_NAME) return last;
  const dot = last.lastIndexOf('.');
  const ext = dot > 0 && last.length - dot <= 10 ? last.slice(dot) : '';
  return last.slice(0, MAX_NAME - ext.length) + ext;
}
