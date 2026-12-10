/**
 * MathJax reads navigator.appVersion and userAgent when it loads. React Native
 * defines navigator without them, so give it empty strings first. Imported
 * before MathJax in mathRender.ts; changes nothing where they already exist.
 */
const nav = (globalThis as unknown as { navigator?: Record<string, unknown> }).navigator;
if (nav && typeof nav === 'object') {
  for (const key of ['appVersion', 'userAgent']) {
    if (typeof nav[key] !== 'string') {
      try {
        Object.defineProperty(nav, key, { value: '', configurable: true });
      } catch {
        // A frozen navigator: nothing we can do, and nothing MathJax needs then.
      }
    }
  }
}

export {};
