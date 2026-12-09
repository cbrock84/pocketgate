/**
 * Files (1.2): what the agent made in a chat, read from the transcript.
 *
 * Hermes has no list of a chat's outputs, so Pocketgate reads its own copy of
 * the chat: files the agent's write tools touched (`write_file`, `patch`) and
 * pages it drew in replies. Paths are kept to the chat folder, like every other
 * file Pocketgate opens (chatFiles.ts).
 */

import { relativeTo } from './chatFiles';
import { insideFolder } from './atPaths';
import { parseMarkdown, type Block } from './markdown';
import { pageFromCode, type SealedPage } from './sealedPage';
import type { ChatItem } from './transcript';

export interface MadeFile {
  rel: string;
  /** The tool that last touched it. */
  tool: string;
  /** The chat item that last touched it. */
  itemId: string;
}

export interface MadePage {
  itemId: string;
  page: SealedPage;
}

const WRITE_TOOLS: ReadonlySet<string> = new Set(['write_file', 'patch']);
const PATCH_FILE = /^\*\*\* (?:Update|Add) File: (.+)$/gm;
const MAX_FILES = 200;

function json(text: string | undefined): Record<string, unknown> | null {
  if (!text) return null;
  const t = text.trim();
  if (!t.startsWith('{')) return null;
  try {
    const v: unknown = JSON.parse(t);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

/** Every path a write call names, from its arguments, then its result. */
function pathsOf(item: Extract<ChatItem, { kind: 'tool' }>): string[] {
  const out: string[] = [];
  const args = json(item.input);
  if (args) {
    out.push(...strings(args.path), ...strings(args.file_path));
    if (typeof args.patch === 'string') for (const m of args.patch.matchAll(PATCH_FILE)) out.push(m[1]!.trim());
  }
  for (const text of [item.output, item.result]) {
    const res = json(text);
    if (res) out.push(...strings(res.path), ...strings(res.files_modified), ...strings(res.files_created));
  }
  return out;
}

function confine(path: string, folder: string): string | null {
  const p = path.trim();
  if (!p || /[\u0000-\u001f]/.test(p)) return null;
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) return relativeTo(folder, p) || null;
  const rel = p.replace(/^\.\//, '');
  return insideFolder(rel) ? rel : null;
}

function codeBlocks(blocks: readonly Block[], out: Extract<Block, { type: 'code' }>[]): void {
  for (const b of blocks) {
    if (b.type === 'code') out.push(b);
    else if (b.type === 'quote') codeBlocks(b.blocks, out);
  }
}

export function madeInChat(items: readonly ChatItem[], folder: string | null): { files: MadeFile[]; pages: MadePage[] } {
  const files = new Map<string, MadeFile>();
  const pages: MadePage[] = [];
  for (const item of items) {
    if (item.kind === 'tool' && folder && WRITE_TOOLS.has(item.tool) && item.status !== 'failed') {
      for (const path of pathsOf(item)) {
        const rel = confine(path, folder);
        if (rel === null) continue;
        files.delete(rel); // re-insert so the latest touch sorts first
        files.set(rel, { rel, tool: item.tool, itemId: item.id });
      }
    } else if (item.kind === 'assistant' && !item.streaming) {
      const found: Extract<Block, { type: 'code' }>[] = [];
      codeBlocks(parseMarkdown(item.text), found);
      for (const b of found) {
        const page = pageFromCode(b.lang, b.text);
        if (page) pages.push({ itemId: item.id, page });
      }
    }
  }
  return { files: [...files.values()].reverse().slice(0, MAX_FILES), pages: pages.reverse() };
}
