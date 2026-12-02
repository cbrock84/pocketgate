import { describe, expect, it } from 'vitest';

import type { ChatItem } from '../transcript';
import { transcriptMarkdown } from '../transcriptText';

describe('transcript as Markdown', () => {
  it('writes who said what, the commands run, and what was allowed', () => {
    const items: ChatItem[] = [
      { kind: 'user', id: '1', text: 'Free some disk', attachments: ['df.png'] },
      { kind: 'reasoning', id: '2', text: 'private working notes', streaming: false },
      { kind: 'tool', id: '3', tool: 'terminal', args: 'df -h', input: 'df -h /', output: '91% used', status: 'done' },
      { kind: 'approval', id: '4', approval: { runId: 'r', command: 'rm -rf ~/.cache/pip', choices: ['once', 'deny'] }, status: 'approved' },
      { kind: 'prompt', id: '5', prompt: { runId: 'r', requestId: 'q', kind: 'secret', envVar: 'TOKEN' }, status: 'answered' },
      { kind: 'assistant', id: '6', text: 'Freed **6 GB**.', streaming: false },
    ];
    const md = transcriptMarkdown('Disk', items);
    expect(md).toBe(
      [
        '# Disk',
        '**You**\n\nFree some disk\n\n_Attached: df.png_',
        '_Ran terminal_\n\n```\ndf -h /\n```\n\n```\n91% used\n```',
        '_Allowed once: `rm -rf ~/.cache/pip`_',
        '_Agent asked for a secret value (answered)_',
        '**Agent**\n\nFreed **6 GB**.',
      ].join('\n\n') + '\n',
    );
    expect(md).not.toContain('private working notes');
  });

  it('fences output that itself contains a code fence', () => {
    const md = transcriptMarkdown('', [{ kind: 'tool', id: '1', tool: 'read', output: 'a\n```\nb', status: 'done' }]);
    expect(md).toContain('````\na\n```\nb\n````');
    expect(md.startsWith('# Chat')).toBe(true);
  });
});
