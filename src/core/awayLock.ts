/**
 * Privacy on a shared or borrowed phone (At home on Android, D133): hide
 * Pocketgate's picture in recent apps, and ask for the device's own check
 * when the app comes back after a minute or more away. Both off by default.
 *
 * The lock reuses D53's check (fingerprint, face or screen lock, through the
 * system) and fails closed: an unknown time away, such as a fresh launch, a
 * clock that ran backwards, or a check that errors, keeps the app locked.
 */

import { mayAllow, type Authenticate } from './allowLock';

export interface PrivacySettings {
  hideInRecents: boolean;
  lockAway: boolean;
}

export const PRIVACY_OFF: PrivacySettings = { hideInRecents: false, lockAway: false };

/** How long away before the app asks again. */
export const AWAY_LOCK_MS = 60_000;

export function parsePrivacy(raw: string | null | undefined): PrivacySettings {
  if (!raw) return PRIVACY_OFF;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    return { hideInRecents: o.hideInRecents === true, lockAway: o.lockAway === true };
  } catch {
    return PRIVACY_OFF;
  }
}

export function serializePrivacy(s: PrivacySettings): string {
  return JSON.stringify({ hideInRecents: s.hideInRecents, lockAway: s.lockAway });
}

/** Should the app be locked now? `awayAt` is when it left the foreground, null when that is not known. */
export function lockOnReturn(s: Pick<PrivacySettings, 'lockAway'>, awayAt: number | null, now: number): boolean {
  if (!s.lockAway) return false;
  if (awayAt === null || now < awayAt) return true;
  return now - awayAt >= AWAY_LOCK_MS;
}

/** True when stored text exists but is not a settings object: the lock may have been on, so it fails closed. */
export function privacyUnreadable(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const o: unknown = JSON.parse(raw);
    return typeof o !== 'object' || o === null || Array.isArray(o);
  } catch {
    return true;
  }
}

export interface AwayClock {
  /** Wall clock (counts device sleep, can be set back). */
  wall: number;
  /** Monotonic clock (never runs backwards, may not count device sleep). */
  mono: number;
}

/**
 * Locks when either clock says a minute or more passed (or ran backwards):
 * the monotonic clock covers a wall clock set back, the wall clock covers a
 * phone that slept while the monotonic clock stood still.
 */
export function lockAfterAway(s: Pick<PrivacySettings, 'lockAway'>, away: AwayClock | null, now: AwayClock): boolean {
  if (!s.lockAway) return false;
  if (away === null) return true;
  return lockOnReturn(s, away.wall, now.wall) || lockOnReturn(s, away.mono, now.mono);
}

/** One unlock attempt: true only when the system says the check passed. */
export function unlocked(authenticate: Authenticate): Promise<boolean> {
  return mayAllow(true, authenticate);
}
