import { describe, expect, it } from 'vitest';
import { SseParser } from '../sse';

describe('SseParser', () => {
  it('parses named events with JSON data', () => {
    const p = new SseParser();
    const frames = p.feed('event: assistant.delta\ndata: {"delta":"hi"}\n\n');
    expect(frames).toEqual([{ event: 'assistant.delta', data: '{"delta":"hi"}' }]);
  });

  it('skips the keepalive comment Hermes sends every 10 seconds', () => {
    const p = new SseParser();
    expect(p.feed(': keepalive\n\n')).toEqual([]);
    expect(p.feed(': keepalive\n\nevent: done\ndata: {}\n\n')).toEqual([{ event: 'done', data: '{}' }]);
  });

  it('reassembles a frame split at every possible byte boundary', () => {
    const wire = 'id: 7\r\nevent: tool.started\r\ndata: {"tool_name":"terminal"}\r\n\r\n';
    for (let cut = 1; cut < wire.length; cut++) {
      const p = new SseParser();
      const frames = [...p.feed(wire.slice(0, cut)), ...p.feed(wire.slice(cut))];
      expect(frames, `cut at ${cut}`).toEqual([{ event: 'tool.started', data: '{"tool_name":"terminal"}', id: '7' }]);
    }
  });

  it('joins multi-line data and defaults the event name', () => {
    const p = new SseParser();
    expect(p.feed('data: a\ndata: b\n\n')).toEqual([{ event: 'message', data: 'a\nb' }]);
  });

  it('does not leak an event name into the next frame', () => {
    const p = new SseParser();
    expect(p.feed('event: orphan\n\ndata: x\n\n')).toEqual([{ event: 'message', data: 'x' }]);
  });

  it('flushes a last frame the server closed without a blank line', () => {
    const p = new SseParser();
    expect(p.feed('event: done\ndata: {}')).toEqual([]);
    expect(p.end()).toEqual([{ event: 'done', data: '{}' }]);
  });
});
