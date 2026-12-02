/**
 * Incremental Server-Sent Events parser.
 *
 * Hermes streams arrive as arbitrary byte chunks, so a frame can be split
 * anywhere, including inside a line or between `\r` and `\n`. The parser keeps
 * the unfinished tail between calls and only emits a frame at a blank line.
 *
 * Comment lines (starting with `:`) are skipped. Hermes sends `: keepalive`
 * every 10 seconds while a tool runs; a parser that treats it as data breaks.
 */

export interface SseFrame {
  /** The `event:` field, or "message" when the frame had none. */
  event: string;
  /** Every `data:` line of the frame, joined with "\n". */
  data: string;
  id?: string;
}

export class SseParser {
  private buffer = '';
  private event = '';
  private dataLines: string[] = [];
  private id: string | undefined;
  private hasData = false;

  /** Feed a decoded text chunk; returns the frames it completed. */
  feed(chunk: string): SseFrame[] {
    this.buffer += chunk;
    const frames: SseFrame[] = [];
    for (;;) {
      const lineEnd = this.findLineEnd();
      if (lineEnd === null) break;
      const line = this.buffer.slice(0, lineEnd.index);
      this.buffer = this.buffer.slice(lineEnd.index + lineEnd.length);
      const frame = this.processLine(line);
      if (frame) frames.push(frame);
    }
    return frames;
  }

  /** Flush a final frame that the server closed without a trailing blank line. */
  end(): SseFrame[] {
    const frames: SseFrame[] = [];
    if (this.buffer.length > 0) {
      const frame = this.processLine(this.buffer);
      this.buffer = '';
      if (frame) frames.push(frame);
    }
    const last = this.dispatch();
    if (last) frames.push(last);
    return frames;
  }

  private findLineEnd(): { index: number; length: number } | null {
    for (let i = 0; i < this.buffer.length; i++) {
      const c = this.buffer[i];
      if (c === '\n') return { index: i, length: 1 };
      if (c === '\r') {
        // A lone trailing "\r" may be the first half of "\r\n"; wait for more.
        if (i === this.buffer.length - 1) return null;
        return { index: i, length: this.buffer[i + 1] === '\n' ? 2 : 1 };
      }
    }
    return null;
  }

  private processLine(line: string): SseFrame | null {
    if (line === '') return this.dispatch();
    const colon = line.indexOf(':');
    // A comment line (`: keepalive`) has an empty field name, which the switch ignores.
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'event':
        this.event = value;
        break;
      case 'data':
        this.dataLines.push(value);
        this.hasData = true;
        break;
      case 'id':
        this.id = value;
        break;
      default:
        // `retry` and unknown fields are ignored, per the SSE spec.
        break;
    }
    return null;
  }

  private dispatch(): SseFrame | null {
    if (!this.hasData) {
      this.event = '';
      return null;
    }
    const frame: SseFrame = { event: this.event || 'message', data: this.dataLines.join('\n') };
    if (this.id !== undefined) frame.id = this.id;
    this.event = '';
    this.dataLines = [];
    this.hasData = false;
    return frame;
  }
}
