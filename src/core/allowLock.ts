/**
 * "Ask for Face ID before allowing" (D53): an optional second check on the one
 * action that lets an agent run a command. Off by default. The hold (D7) guards
 * against an accidental touch; this guards against someone else holding the
 * unlocked phone. Deny never asks: refusing is always one tap.
 *
 * The rules live here so they can be tested without a device. Every doubt
 * fails closed: with the setting on, no answer from the system means no Allow.
 */
export interface AuthResult {
  success: boolean;
}

export type Authenticate = () => Promise<AuthResult>;

/** Anything unreadable in storage means the setting was never turned on. */
export function parseAllowLock(raw: unknown): boolean {
  return raw === 'on';
}

/** May this Allow go to the server? */
export async function mayAllow(required: boolean, authenticate: Authenticate): Promise<boolean> {
  if (!required) return true;
  try {
    return (await authenticate()).success === true;
  } catch {
    return false;
  }
}

export type LockChange = { ok: true } | { ok: false; message: string | null };

export const NO_DEVICE_LOCK_MESSAGE =
  'This device has no passcode, Face ID or fingerprint set up. Set one in the device settings first.';

/**
 * Turning the setting on needs a device lock to exist and one successful check,
 * so it is never switched on in a state where Allow could not be confirmed.
 * Turning it off needs the same check, or the person it guards against could
 * switch it off first. A cancelled check changes nothing and says nothing.
 */
export async function mayChangeLock(deviceHasLock: boolean, authenticate: Authenticate): Promise<LockChange> {
  if (!deviceHasLock) return { ok: false, message: NO_DEVICE_LOCK_MESSAGE };
  return (await mayAllow(true, authenticate)) ? { ok: true } : { ok: false, message: null };
}
