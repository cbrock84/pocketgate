/**
 * The line under a chat's title on the Chats list: the newest message.
 *
 * The freshest source wins: what this app has on screen for the chat (a reply
 * that just streamed), then the gateway's newest reply, then its preview
 * (which Hermes takes from the first prompt).
 */

import type { SessionSummary } from './gateway';
import type { ChatItem } from './transcript';

const LIMIT = 200;

export function oneLine(text: string): string {
  const flat = text
    .replace(/```[\s\S]*?(```|$)/g, ' [code] ')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > LIMIT ? `${flat.slice(0, LIMIT - 1).trimEnd()}…` : flat;
}

/** The newest message text in what the app holds for a chat, or null. */
export function newestMessage(items: readonly ChatItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === 'assistant' || item.kind === 'user') {
      const text = oneLine(item.text);
      if (text !== '') return item.kind === 'user' ? `You: ${text}` : text;
    }
  }
  return null;
}

export function rowPreview(summary: SessionSummary, items: readonly ChatItem[]): string | null {
  const local = newestMessage(items);
  if (local) return local;
  if (summary.lastReply) return oneLine(summary.lastReply) || null;
  return summary.preview ? oneLine(summary.preview) || null : null;
}
