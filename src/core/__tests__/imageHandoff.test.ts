import { describe, expect, it } from 'vitest';

import { createImageHandoff, IMAGE_HANDOFF_KEEP } from '../imageHandoff';

const pic = (n: number) => ({ uri: `data:image/png;base64,AAAA${n}`, label: `Picture ${n}` });

describe('createImageHandoff', () => {
  it('returns what it was given by id', () => {
    const h = createImageHandoff();
    const id = h.hold(pic(1));
    expect(id).not.toBeNull();
    expect(h.get(id ?? undefined)?.label).toBe('Picture 1');
    expect(h.get(undefined)).toBeUndefined();
  });

  it('keeps only the last three, dropping the oldest first', () => {
    expect(IMAGE_HANDOFF_KEEP).toBe(3);
    const h = createImageHandoff();
    const ids = [1, 2, 3, 4].map((n) => h.hold(pic(n)) ?? '');
    expect(h.get(ids[0])).toBeUndefined();
    expect(ids.slice(1).map((id) => h.get(id)?.label)).toEqual(['Picture 2', 'Picture 3', 'Picture 4']);
    h.hold(pic(5));
    expect(h.get(ids[1])).toBeUndefined();
    expect(h.get(ids[2])?.label).toBe('Picture 3');
  });

  it('gives every picture a new id', () => {
    const h = createImageHandoff();
    const a = h.hold(pic(1));
    h.release(a ?? undefined);
    expect(h.hold(pic(1))).not.toBe(a);
  });

  it('forgets a released picture and ignores an unknown or missing id', () => {
    const h = createImageHandoff();
    const a = h.hold(pic(1)) ?? '';
    const b = h.hold(pic(2)) ?? '';
    h.release(a);
    h.release('img999');
    h.release(undefined);
    expect(h.get(a)).toBeUndefined();
    expect(h.get(b)?.label).toBe('Picture 2');
  });

  it('accepts data: pictures and file: addresses only', () => {
    const h = createImageHandoff();
    expect(h.hold({ uri: 'file:///var/mobile/x.png', label: 'x' })).not.toBeNull();
    for (const uri of ['https://example.com/x.png', 'http://x/y.png', 'data:text/html,<b>x</b>', 'data:application/pdf;base64,JVBERi0', 'file://host/x.png', 'javascript:alert(1)', '']) {
      expect(h.hold({ uri, label: 'x' })).toBeNull();
    }
  });

  it('does not let a refused address push a held picture out', () => {
    const h = createImageHandoff();
    const ids = [1, 2, 3].map((n) => h.hold(pic(n)) ?? '');
    h.hold({ uri: 'https://example.com/x.png', label: 'x' });
    expect(ids.map((id) => h.get(id)?.label)).toEqual(['Picture 1', 'Picture 2', 'Picture 3']);
  });
});
