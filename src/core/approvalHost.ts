/**
 * Every approval names the gateway it will run on (1.3, D111).
 *
 * By the gateway's saved name only, never its address, by the rule alerts use
 * (`nameUnfitToShow`, D105): a name that reads as an address, which is what a
 * gateway saved without a name is called, one with hidden or control
 * characters, or one of the labels shown in place of a name, reads "This
 * gateway". So does a name mixing Latin with Cyrillic or Greek letters, which
 * can be made to look like another gateway's name. The name is taken from the
 * gateway whose connection the approval arrived on, never from anything in the
 * approval itself: each open gateway has its own chat store (D102), so an
 * approval belongs to the gateway whose store holds it, and once that gateway
 * is closed it is named after no one.
 */

import { DEMO_HOST_NAME, mixedScript, NEUTRAL_HOST_NAME } from './gatewayNames';
import type { OpenGateway } from './gatewaySwitch';
import { nameUnfitToShow } from './hostAlerts';
import { cutText } from './textCut';

export { DEMO_HOST_NAME, mixedScript, NEUTRAL_HOST_NAME } from './gatewayNames';

/** Longest name, in characters a person sees, before it is cut, so the row stays one line and the Allow hold below never moves. */
export const HOST_NAME_MAX = 40;

export interface HostName {
  text: string;
  /** True when the saved name was not shown and `text` is the neutral label. */
  neutral: boolean;
}

/** A saved gateway's name as an approval shows it. */
export function gatewayNameForApproval(gateway: { name: string; baseUrl: string }): HostName {
  const name = gateway.name.trim();
  if (name === '' || nameUnfitToShow(name, gateway.baseUrl) || mixedScript(name)) return { text: NEUTRAL_HOST_NAME, neutral: true };
  // Cut by grapheme where the runtime can, else by code point: never through an emoji.
  return { text: cutText(name, HOST_NAME_MAX), neutral: false };
}

/**
 * The gateway an approval runs on, for the approval's own chat store (`owner`):
 * named only when that store is the open gateway's (`GatewaySwitch.open`).
 * Null when it is not (the approval came from a gateway that has since been
 * closed, or nothing is open): the caller then shows no approval rather than
 * one named after the wrong gateway.
 */
export function approvalHost(owner: object | null, open: Pick<OpenGateway, 'target' | 'chats'> | null): HostName | null {
  if (owner === null || open === null || open.chats !== owner) return null;
  if (open.target === 'demo') return { text: DEMO_HOST_NAME, neutral: false };
  return gatewayNameForApproval(open.target);
}

/** The chat store a pane holds approvals from, and the scope (`chatScope`) it was taken under. */
export interface ScopedOwner<S> {
  readonly scope: string | null;
  readonly owner: S;
}

/**
 * The store a chat pane's approvals belong to, kept from render to render
 * (D111). A pane mounts for one gateway: it takes the store open then, and
 * follows a new store only while the scope (gateway id and address) stays the
 * same, as when a rename or new tokens reopen the same gateway. Once the scope
 * is another gateway's, the pane keeps its old store, so `approvalHost` names
 * no one and the pane shows no approval sheet, rather than show one under the
 * gateway that is open now.
 */
export function ownerForScope<S>(pinned: ScopedOwner<S> | null, scope: string | null, live: S): ScopedOwner<S> {
  if (pinned === null) return { scope, owner: live };
  if (pinned.scope !== scope) return pinned;
  return pinned.owner === live ? pinned : { scope, owner: live };
}

/**
 * The name the approval sheet shows: the live one while an approval is on
 * screen (a rename shows at once), and the last one while the sheet slides
 * away, together with the approval it keeps for that, so a sheet leaving after
 * a switch never shows the new gateway's name over the old gateway's command.
 */
export function hostWhileShown(last: string, live: string, visible: boolean): string {
  return visible ? live : last;
}
