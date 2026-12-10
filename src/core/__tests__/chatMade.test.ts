import { describe, expect, it } from 'vitest';

import { madeInChat } from '../chatMade';
import type { ChatItem } from '../transcript';

const tool = (id: string, toolName: string, extra: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}): ChatItem => ({
  kind: 'tool',
  id,
  tool: toolName,
  status: 'done',
  ...extra,
});

describe('madeInChat', () => {
  it('lists files the agent wrote, newest first, kept to the chat folder', () => {
    const items: ChatItem[] = [
      tool('1', 'write_file', { input: JSON.stringify({ path: '/srv/app/src/a.ts', content: 'x' }) }),
      tool('2', 'patch', { input: JSON.stringify({ path: 'src/b.ts', old_string: 'a', new_string: 'b' }) }),
      tool('3', 'write_file', { input: JSON.stringify({ path: '/etc/passwd', content: 'x' }) }),
      tool('4', 'write_file', { input: JSON.stringify({ path: '../up.txt' }) }),
      tool('5', 'read_file', { input: JSON.stringify({ path: 'src/c.ts' }) }),
      tool('6', 'write_file', { input: JSON.stringify({ path: 'src/a.ts' }) }),
      tool('7', 'write_file', { status: 'failed', input: JSON.stringify({ path: 'src/fail.ts' }) }),
    ];
    expect(madeInChat(items, '/srv/app').files.map((f) => f.rel)).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('reads multi-file patches and the result when the call has no input', () => {
    const patch = '*** Begin Patch\n*** Update File: src/x.ts\n@@\n-a\n+b\n*** Add File: docs/new.md\n+hi\n*** Delete File: old.txt\n*** End Patch';
    const items: ChatItem[] = [
      tool('1', 'patch', { input: JSON.stringify({ mode: 'patch', patch }) }),
      tool('2', 'write_file', { result: '{"path": "/srv/app/out.csv", "bytes_written": 12}' }),
      tool('3', 'patch', { output: '{"success": true, "files_modified": ["/srv/app/m.ts"], "files_created": ["n.ts"]}' }),
    ];
    expect(madeInChat(items, '/srv/app').files.map((f) => f.rel).sort()).toEqual(['docs/new.md', 'm.ts', 'n.ts', 'out.csv', 'src/x.ts']);
  });

  it('lists pages the agent drew in replies', () => {
    const items: ChatItem[] = [
      { kind: 'assistant', id: 'a', text: 'Here:\n\n```svg\n<svg><title>Chart</title></svg>\n```\n\n```ts\nconst x = 1;\n```', streaming: false },
      { kind: 'assistant', id: 'b', text: '```html\n<p>still</p>', streaming: true },
    ];
    const made = madeInChat(items, null);
    expect(made.pages.map((p) => p.page.title)).toEqual(['Chart']);
    expect(made.files).toEqual([]);
  });

  it('keeps only absolute paths inside the folder when the folder is unknown', () => {
    const items: ChatItem[] = [tool('1', 'write_file', { input: JSON.stringify({ path: '/srv/app/a.ts' }) })];
    expect(madeInChat(items, null).files).toEqual([]);
  });
});
