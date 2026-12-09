import { describe, expect, it } from 'vitest';

import { speakableText } from '../speakable';

describe('speakableText', () => {
  it('reads paragraphs and headings as plain sentences without markup', () => {
    expect(speakableText('# Done\n\nThe **disk** is at `81%`. See [the docs](https://x.y).')).toBe(
      'Done.\nThe disk is at 81%. See the docs.',
    );
  });

  it('names a code block instead of reading it out', () => {
    expect(speakableText('Run this:\n```sh\nrm -rf /tmp/a\nls\n```\nThen check.')).toBe(
      'Run this:\nCode block, 2 lines, not read aloud.\nThen check.',
    );
    expect(speakableText('```\none\n```')).toBe('Code block, 1 line, not read aloud.');
  });

  it('names a table by its size', () => {
    expect(speakableText('| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |')).toBe('A table with 2 columns and 2 rows, not read aloud.');
  });

  it('reads list items and says which tasks are done', () => {
    expect(speakableText('- [x] back up\n- [ ] update\n1. first')).toBe('Done: back up.\nTo do: update.\nfirst.');
  });

  it('does not double the stop after text that already ends a sentence', () => {
    expect(speakableText('- Is it up?\n- Yes!')).toBe('Is it up?\nYes!');
  });

  it('reads nothing for an empty reply', () => {
    expect(speakableText('  \n')).toBe('');
  });
});
