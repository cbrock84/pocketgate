import { describe, expect, it } from 'vitest';

import type { FetchInitLike, FetchLike, FetchResponseLike } from '../hermesClient';
import { HermesError } from '../hermesClient';
import { refuseRedirects, REDIRECT_MESSAGE } from '../noRedirects';

function okResponse(text = '{}', reader?: FetchResponseLike['body']): FetchResponseLike {
  return { ok: true, status: 200, text: async () => text, body: reader ?? null };
}

describe('refuseRedirects', () => {
  it("asks the native fetch to refuse redirects unless a step chose 'manual'", async () => {
    const seen: (FetchInitLike['redirect'] | undefined)[] = [];
    const inner: FetchLike = async (_url, init) => {
      seen.push(init.redirect);
      return okResponse();
    };
    const f = refuseRedirects(inner);
    await f('https://h/a', { method: 'GET', headers: {} });
    await f('https://h/b', { method: 'POST', headers: {}, redirect: 'manual' });
    await f('https://h/c', { method: 'POST', headers: {}, redirect: 'follow' });
    expect(seen).toEqual(['error', 'manual', 'error']);
  });

  it("sends no cookies unless a sign-in step asked for 'include' (D45)", async () => {
    const seen: (FetchInitLike['credentials'] | undefined)[] = [];
    const inner: FetchLike = async (_url, init) => {
      seen.push(init.credentials);
      return okResponse();
    };
    const f = refuseRedirects(inner);
    await f('https://h/a', { method: 'GET', headers: {} });
    await f('https://h/b', { method: 'POST', headers: {}, credentials: 'include' });
    expect(seen).toEqual(['omit', 'include']);
  });

  it('turns the native redirect refusal into a message that says what to do', async () => {
    const inner: FetchLike = async () => {
      throw new Error("Redirect is not allowed when redirect mode is 'error'");
    };
    const err = await refuseRedirects(inner)('https://h/a', { method: 'GET', headers: {} }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HermesError);
    expect((err as Error).message).toBe(REDIRECT_MESSAGE);
  });

  it('maps a refusal that only surfaces when the body is read (iOS streams)', async () => {
    const boom = () => Promise.reject(new Error('FetchRedirectException: redirect rejected'));
    const reader = { read: boom, cancel: async () => undefined };
    const inner: FetchLike = async () => ({ ok: true, status: 200, text: boom, body: { getReader: () => reader } });
    const res = await refuseRedirects(inner)('https://h/a', { method: 'GET', headers: {} });
    await expect(res.text()).rejects.toThrow(REDIRECT_MESSAGE);
    await expect(res.body!.getReader().read()).rejects.toThrow(REDIRECT_MESSAGE);
  });

  it('passes other failures through unchanged', async () => {
    const inner: FetchLike = async () => {
      throw new Error('Network request failed');
    };
    await expect(refuseRedirects(inner)('https://h/a', { method: 'GET', headers: {} })).rejects.toThrow('Network request failed');
  });
});
