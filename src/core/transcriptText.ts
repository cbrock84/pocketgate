/**
 * A chat as Markdown, for the share sheet.
 *
 * What a person would paste into a note or an issue: who said what, the
 * commands the agent ran, and what was allowed or denied. Secrets typed into a
 * secret or sudo prompt are never in the transcript, so they cannot leak here.
 */

import type { ChatItem } from './transcript';

const OUTPUT_LIMIT = 1200;

function fence(text: string): string {
  // A fence longer than any run of backticks inside the text.
  const longest = Math.max(2, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

function cut(text: string): string {
  return text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}\n… (${text.length - OUTPUT_LIMIT} more characters)` : text;
}

export function transcriptMarkdown(title: string, items: readonly ChatItem[]): string {
  const parts: string[] = [`# ${title.trim() || 'Chat'}`];
  for (const item of items) {
    switch (item.kind) {
      case 'user': {
        const files = item.attachments?.length ? `\n\n_Attached: ${item.attachments.join(', ')}_` : '';
        parts.push(`**You**\n\n${item.text}${files}`);
        break;
      }
      case 'assistant':
        if (item.text.trim() !== '') parts.push(`**Agent**\n\n${item.text}`);
        break;
      case 'tool': {
        const call = item.input ?? item.args;
        const out = item.output ?? item.result;
        const lines = [`_Ran ${item.tool}${item.status === 'failed' ? ' (failed)' : ''}_`];
        if (call) lines.push(fence(cut(call)));
        if (out) lines.push(fence(cut(out)));
        parts.push(lines.join('\n\n'));
        break;
      }
      case 'approval': {
        const outcome = item.status === 'approved' ? 'Allowed once' : item.status === 'denied' ? 'Denied' : item.status === 'expired' ? 'Approval expired' : 'Waiting for approval';
        parts.push(`_${outcome}${item.approval.command ? `: \`${item.approval.command}\`` : ''}_`);
        break;
      }
      case 'prompt': {
        const what = item.prompt.kind === 'clarify' ? (item.prompt.questions ?? []).map((q) => q.question).join(' / ') : item.prompt.kind === 'secret' ? 'a secret value' : item.prompt.kind === 'sudo' ? 'the sudo password' : 'input';
        const outcome = item.status === 'answered' ? 'answered' : item.status === 'skipped' ? 'skipped' : item.status === 'expired' ? 'expired' : 'waiting';
        parts.push(`_Agent asked for ${what} (${outcome})_`);
        break;
      }
      case 'notice':
        parts.push(`_${item.text}_`);
        break;
      case 'reasoning':
        break; // Working notes, not part of the conversation.
    }
  }
  return `${parts.join('\n\n')}\n`;
}
