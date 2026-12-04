/**
 * The iOS Keychain outlives the app: delete Pocketgate, install it again, and
 * the saved gateways and their keys would still be there (D49). A person who
 * deleted the app expects its sign-ins gone, so the first launch of a new
 * install forgets whatever an earlier install left behind.
 *
 * "New install" is a missing marker in app storage (which iOS does remove with
 * the app) together with an app container created on or after the day this
 * shipped. The date keeps installs from before the marker existed signed in:
 * they have no marker either, but their container is older.
 */
export const FRESH_INSTALL_CUTOFF_MS = Date.UTC(2026, 11, 3);

export interface InstallFacts {
  platform: string;
  /** The marker written on first launch is present. */
  marked: boolean;
  /** When the app's data container was created, ms since 1970; null when unknown. */
  containerCreatedMs: number | null;
  cutoffMs?: number;
}

/** True only when every fact says so; anything unknown keeps the sign-ins. */
export function shouldForgetLeftoverSignIns(facts: InstallFacts): boolean {
  if (facts.platform !== 'ios' || facts.marked) return false;
  const created = facts.containerCreatedMs;
  if (created === null || !Number.isFinite(created)) return false;
  return created >= (facts.cutoffMs ?? FRESH_INSTALL_CUTOFF_MS);
}
