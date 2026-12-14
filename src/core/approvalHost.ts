/**
 * Every approval names the gateway it will run on (1.3, D111).
 *
 * By the gateway's saved name only, never its address, by the rule alerts use
 * (`nameUnfitToShow`, D105): a name that reads as an address, which is what a
 * gateway saved without a name is called, or one with hidden characters, reads
 * "This gateway". The name is taken from the gateway whose connection the
 * approval arrived on, never from anything in the approval itself: each open
 * gateway has its own chat store (D102), so an approval belongs to the gateway
 * whose store holds it, and once that gateway is closed it is named after no one.
 */

import type { OpenGateway } from './gatewaySwitch';
import { nameUnfitToShow } from './hostAlerts';

/** Shown in place of a saved name that must not be shown. */
export const NEUTRAL_HOST_NAME = 'This gateway';
/** Demo mode runs nothing anywhere. */
export const DEMO_HOST_NAME = 'Demo (no gateway)';
/** Longest name before it is cut, so the row stays one line and the Allow hold below never moves. */
export const HOST_NAME_MAX = 40;

export interface HostName {
  text: string;
  /** True when the saved name was not shown and `text` is the neutral label. */
  neutral: boolean;
}

/** A saved gateway's name as an approval shows it. */
export function gatewayNameForApproval(gateway: { name: string; baseUrl: string }): HostName {
  const name = gateway.name.trim();
  if (name === '' || nameUnfitToShow(name, gateway.baseUrl)) return { text: NEUTRAL_HOST_NAME, neutral: true };
  return { text: name.length > HOST_NAME_MAX ? `${name.slice(0, HOST_NAME_MAX - 1)}…` : name, neutral: false };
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
