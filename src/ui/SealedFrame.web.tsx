import { createElement } from 'react';

/**
 * The sealed view in the web build: a sandboxed frame with no scripts, forms,
 * popups, same-origin access or navigation of its own. The page's policy blocks
 * the network, and links are taken out of the markup.
 */
export function SealedFrame({ html, title }: { html: string; title: string }) {
  return createElement('iframe', {
    title,
    srcDoc: html,
    sandbox: '',
    referrerPolicy: 'no-referrer',
    style: { flex: 1, width: '100%', height: '100%', border: 0, background: 'transparent' },
  });
}
