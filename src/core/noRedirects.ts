/**
 * Gateway requests never follow redirects (security pass, D31).
 *
 * A followed redirect can replay a request body (prompts, files, the refresh
 * token, a password) to wherever the redirect points, and whether the bearer
 * header goes along depends on the platform's HTTP stack. A Hermes gateway has
 * no reason to redirect; a proxy or sign-in page in front of it does, and that
 * was never going to work anyway. The one sign-in step that expects a redirect
 * asks for 'manual' and keeps it.
 */
import { HermesError, type FetchLike, type FetchResponseLike } from './hermesClient';

export const REDIRECT_MESSAGE =
  'The server answered with a redirect, so Pocketgate stopped before sending anything there. A proxy or sign-in page is probably in front of Hermes. Use the final https:// address of the gateway itself.';

function isRedirectRefusal(e: unknown): boolean {
  return e instanceof Error && /redirect/i.test(e.message) && !(e instanceof HermesError);
}

function mapped(e: unknown): unknown {
  return isRedirectRefusal(e) ? new HermesError(REDIRECT_MESSAGE, undefined, 'redirect') : e;
}

export function refuseRedirects(fetch: FetchLike): FetchLike {
  return async (url, init) => {
    const redirect = init.redirect === 'manual' ? 'manual' : 'error';
    let res: FetchResponseLike;
    try {
      res = await fetch(url, { ...init, redirect });
    } catch (e) {
      throw mapped(e);
    }
    // iOS can report the refusal only once the body is read.
    const body = res.body;
    return {
      ok: res.ok,
      status: res.status,
      headers: res.headers,
      text: () => res.text().catch((e: unknown) => Promise.reject(mapped(e))),
      body:
        body === null
          ? null
          : {
              getReader() {
                const reader = body.getReader();
                return {
                  read: () => reader.read().catch((e: unknown) => Promise.reject(mapped(e))),
                  cancel: (reason?: unknown) => reader.cancel(reason),
                };
              },
            },
    };
  };
}
