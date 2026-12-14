import { describe, expect, it } from 'vitest';

import { rowFacts, sourceLabel, stepCountLabel } from '../chatRowFacts';
import { toSessionSummary } from '../hermesClient';

describe('list rows: steps, folder and source (D117)', () => {
  it('reads tool_call_count, cwd and source from a Hermes v1.0.0 /api/sessions row', () => {
    expect(
      toSessionSummary({ id: 's1', title: 'T', preview: 'p', last_active: 5, message_count: 9, tool_call_count: 4, cwd: '/home/chris/app', source: 'Telegram' }),
    ).toEqual({ id: 's1', title: 'T', preview: 'p', lastActive: 5, messageCount: 9, toolCalls: 4, folder: '/home/chris/app', source: 'telegram' });
  });

  it('keeps today’s row when a gateway (Hermes 0.23) sends none of them', () => {
    expect(toSessionSummary({ id: 's1', title: 'T', preview: 'p', last_active: 5, message_count: 2 })).toEqual({
      id: 's1',
      title: 'T',
      preview: 'p',
      lastActive: 5,
      messageCount: 2,
    });
  });

  it('drops a step count that is not a whole number of zero or more', () => {
    for (const bad of [-1, 1.5, '4', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(toSessionSummary({ id: 's', tool_call_count: bad })).not.toHaveProperty('toolCalls');
    }
    expect(toSessionSummary({ id: 's', tool_call_count: 0 })?.toolCalls).toBe(0);
  });

  it('keeps a folder only when usableFolder would: never the root, a relative path or a dot segment', () => {
    for (const bad of ['/', 'C:\\', 'relative/dir', '~/app', '/home/../etc', '/a/./b', '', 7, '/bad\u0007name']) {
      expect(toSessionSummary({ id: 's', cwd: bad })).not.toHaveProperty('folder');
    }
    expect(toSessionSummary({ id: 's', cwd: 'D:\\work\\site' })?.folder).toBe('D:\\work\\site');
  });

  it('keeps a source only when it is a plain platform word', () => {
    for (const bad of ['', '  ', 'tele gram', 'x'.repeat(40), '<b>slack</b>', 3]) {
      expect(toSessionSummary({ id: 's', source: bad })).not.toHaveProperty('source');
    }
  });

  it('counts steps the way the chat does, and shows nothing for none or unknown', () => {
    expect(stepCountLabel(undefined)).toBeNull();
    expect(stepCountLabel(0)).toBeNull();
    expect(stepCountLabel(1)).toBe('1 step');
    expect(stepCountLabel(12)).toBe('12 steps');
    expect(stepCountLabel(1234)).toBe('1,234 steps');
    expect(stepCountLabel(10000)).toBe('9,999+ steps');
  });

  it('names messaging platforms only: the gateway’s own surfaces say nothing, as Pocketgate’s chats are stored as one of them', () => {
    expect(sourceLabel('telegram')).toBe('Telegram');
    expect(sourceLabel('whatsapp_cloud')).toBe('WhatsApp');
    expect(sourceLabel('sms')).toBe('SMS');
    // Gateway-mode session.create stores "cli" when no source is given; the dashboard socket stores "tui".
    for (const own of ['cli', 'tui', 'gui', 'desktop', 'local', 'acp', 'api_server', 'cron', 'unknown', 'irc', 'constructor', 'tostring', undefined]) {
      expect(sourceLabel(own)).toBeNull();
    }
  });

  it('gives the row’s facts in reading order, or none at all', () => {
    expect(rowFacts({ toolCalls: 3, source: 'discord' })).toEqual(['Discord', '3 steps']);
    expect(rowFacts({ toolCalls: 3 })).toEqual(['3 steps']);
    expect(rowFacts({ source: 'slack', toolCalls: 0 })).toEqual(['Slack']);
    expect(rowFacts({ source: 'tui', toolCalls: 0 })).toEqual([]);
    expect(rowFacts({})).toEqual([]);
  });
});
