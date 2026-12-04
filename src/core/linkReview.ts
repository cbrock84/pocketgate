/**
 * What a link in an agent's reply really opens (second security pass, D46).
 *
 * A reply can be steered by anything the agent read: a web page, a file, an
 * email. Markdown lets the visible text say one thing and the address another
 * (`[github.com/login](https://evil.example)`), and a phone has no hover to
 * check. So a tap never opens a link directly: the app shows where it goes,
 * host first, and the person decides.
 */
import { revealHidden } from './hiddenText';
import type { Inline } from './markdown';

export interface LinkReview {
  href: string;
  kind: 'web' | 'mail';
  /** The host a browser will contact, or the address a mail goes to. Lowercased. */
  target: string;
  /** Plain-language cautions, most serious first. Empty for an ordinary link. */
  warnings: string[];
}

const WEB = /^(https?):\/\/([^/?#]*)(.*)$/i;
/** Something in the visible text that reads as a host name: `github.com`, `www.a.co/x`. */
const HOSTLIKE = /(?:^|[\s(/@])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(?=$|[\s/:)?#,.!])/gi;

/** The text of inline nodes, without markup. */
export function plainText(nodes: readonly Inline[]): string {
  return nodes.map((n) => ('text' in n ? n.text : plainText(n.children))).join('');
}

function registrable(host: string): string {
  return host.replace(/^www\./, '');
}

/**
 * Describe a link before it is opened. `null` means it must not open at all:
 * a scheme that can run something, an address with no host, or one carrying
 * hidden characters.
 */
export function reviewLink(href: string, label: string): LinkReview | null {
  if (revealHidden(href).hidden > 0) return null;
  if (/^mailto:/i.test(href)) {
    const [to = '', query] = href.slice(7).split('?');
    if (to === '') return null;
    return {
      href,
      kind: 'mail',
      target: to.toLowerCase(),
      warnings: query ? ['It starts an email with text already filled in. Read it before you send.'] : [],
    };
  }
  const web = WEB.exec(href);
  if (!web) return null;
  const authority = web[2]!;
  const at = authority.lastIndexOf('@');
  const hostPort = (at === -1 ? authority : authority.slice(at + 1)).toLowerCase();
  const host = hostPort.replace(/:\d+$/, '');
  if (host === '' || /[\\\s%]/.test(hostPort)) return null;

  const warnings: string[] = [];
  const named = [...label.matchAll(HOSTLIKE)].map((m) => m[1]!.toLowerCase());
  if (named.length > 0 && !named.some((n) => registrable(n) === registrable(host))) {
    warnings.push(`The text says ${named[0]}, but the link goes to ${host}.`);
  }
  if (at !== -1) warnings.push(`The part before @ is not the site. The link goes to ${host}.`);
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(host) || /(^|\.)xn--/.test(host)) {
    warnings.push('The site name uses letters from another alphabet, which can imitate a familiar name.');
  }
  if (web[1]!.toLowerCase() === 'http') warnings.push('It is not encrypted (http).');
  return { href, kind: 'web', target: hostPort, warnings };
}

const SHOWN_LIMIT = 300;

/** The words on the confirm step. The host leads; the full address follows, cut if very long. */
export function linkPrompt(r: LinkReview): { title: string; message: string } {
  const shown = r.href.length > SHOWN_LIMIT ? `${r.href.slice(0, SHOWN_LIMIT)}…` : r.href;
  const lines = r.kind === 'mail' ? [] : [shown];
  if (r.warnings.length > 0) lines.push(...r.warnings);
  return {
    title: r.kind === 'mail' ? `Write to ${r.target}?` : `Open ${r.target}?`,
    message: lines.join('\n\n'),
  };
}
