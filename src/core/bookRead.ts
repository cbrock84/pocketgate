/**
 * Reading the saved gateways from the keychain, and when to offer Start over.
 *
 * A failed read is usually an iPhone not yet unlocked since it restarted:
 * unlocking and trying again reads the book. On Android the keystore key that
 * guards it can be lost for good (a changed screen lock, a restored backup),
 * and then no number of tries will read it. Start over, which removes the
 * saved gateways, is offered only once the person has pressed Try again and
 * that read failed too, so the before-first-unlock case never shows it.
 *
 * Pure TypeScript: the provider in `src/platform/GatewayProvider.tsx` drives it.
 */

export interface BookRead {
  /** A read is under way. */
  readonly reading: boolean;
  /** The read under way was asked for with Try again. */
  readonly manual: boolean;
  /** Reads asked for with Try again that failed. Automatic reads (launch, return to the app) are not counted. */
  readonly failedRetries: number;
}

export const initialBookRead: BookRead = { reading: false, manual: false, failedRetries: 0 };

export function readStarted(state: BookRead, manual: boolean): BookRead {
  return { ...state, reading: true, manual };
}

export function readFailed(state: BookRead): BookRead {
  return { reading: false, manual: false, failedRetries: state.failedRetries + (state.manual ? 1 : 0) };
}

/** A read succeeded, or the person started over: nothing is owed. */
export function readSucceeded(): BookRead {
  return initialBookRead;
}

/** Whether the locked screen offers Start over. */
export function offerStartOver(state: BookRead): boolean {
  return !state.reading && state.failedRetries > 0;
}

export const LOCKED_TITLE = 'Pocketgate can’t read your saved gateways.';
export const LOCKED_BODY = 'If this device was just restarted, unlock it and try again.';
export const START_OVER_BODY =
  'Still can’t read them? You can start over. The saved gateways on this device will be removed, and you will need to add them again.';
export const START_OVER_CONFIRM_TITLE = 'Remove your saved gateways?';
export const START_OVER_CONFIRM_BODY =
  'The saved gateways on this device will be removed, and you will need to add each one again. Your gateways themselves are not changed.';
