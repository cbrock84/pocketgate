/**
 * Export a chat as a file (1.2). Two kinds: a readable Markdown transcript the
 * app writes from what it shows, and, on a dashboard gateway, the full record
 * Hermes keeps (every message and tool result, as JSON). The full record can
 * hold anything a command printed, so the person is warned before it leaves.
 */

export const EXPORT_RECORD_WARNING =
  'The full record includes every command’s output exactly as the gateway stored it. If a command printed a password, key or other secret, it is in the file. Share it only with people you trust.';

const MAX_NAME = 80;

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A file name that is safe on every file system and share target. */
export function exportFileName(title: string, when: Date, ext: 'md' | 'json'): string {
  const suffix = ` ${isoDay(when)}.${ext}`;
  const base =
    title
      // Separators, reserved characters, controls and invisible formatting characters.
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f​-‏‪-‮⁠-⁩﻿]/g, ' ')
      .replace(/\.{2,}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[.\s]+/, '') || 'Chat';
  return base.slice(0, MAX_NAME - suffix.length).trimEnd() + suffix;
}
