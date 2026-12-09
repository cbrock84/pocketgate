import { createElement } from 'react';

/**
 * The sealed view in the web build: a sandboxed frame with scripts but no
 * same-origin access, no forms, popups or top-level navigation. The page's own
 * policy blocks the network.
 */
export function SealedFrame({ html, title }: { html: string; title: string }) {
  return createElement('iframe', {
    title,
    srcDoc: html,
    sandbox: 'allow-scripts',
    referrerPolicy: 'no-referrer',
    style: { flex: 1, width: '100%', height: '100%', border: 0, background: 'transparent' },
  });
}
