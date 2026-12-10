import { expect, it } from 'vitest';

it('loads under React Native globals, where navigator has no appVersion', async () => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = globalThis;
  Object.defineProperty(globalThis, 'navigator', { value: { product: 'ReactNative' }, configurable: true, writable: true });
  const { mathPicture } = await import('../mathRender');
  expect(mathPicture('x^2')).not.toBeNull();
});
