/**
 * What's new (1.2): a short sheet after an update, once per version, and a
 * Settings row that reopens it. Notes are the few changes worth a person's
 * attention, not the changelog (CHANGELOG.md keeps every line).
 */

export interface ReleaseNotes {
  version: string;
  items: string[];
}

/** Newest first. Keep each version to six short items at most. */
export const RELEASE_NOTES: ReleaseNotes[] = [
  {
    version: '1.3.0',
    items: [
      'Save up to four gateways, switch at the top of Chats, and see chats from all of them in one list.',
      'Pin chats, and filter by Unread, Working or a project folder.',
      'Two chats side by side on iPad, and hide the chat list for more room.',
      'Branch from any agent reply into a new chat, quote a message, and paste long text as a file.',
      'Full-screen pictures, PDFs and small videos in Files.',
      'Connect through Cloudflare Access or another sign-in proxy.',
    ],
  },
  {
    version: '1.2.0',
    items: [
      'Tables, checklists, diagrams and formulas in replies are drawn in the app.',
      'See what your agent made and browse the chat’s folder from Chat options > Files.',
      'Pick a model with search and favorites, and choose how hard it thinks for each chat.',
      'Edit a message and resend it. By default the edit starts a new chat.',
      'Get “Your agent is done” when a long run finishes. Turn it on in Settings > Alerts.',
      'Tap Read under a reply to hear it. Your agent’s task list stays pinned while it works.',
    ],
  },
  {
    version: '1.1.0',
    items: [
      'Get an alert when your agent waits for you, even with Pocketgate closed.',
      'See when another chat needs you from inside any chat.',
      'See how full a chat’s context is.',
      'Rename chats and gateways on Android.',
    ],
  },
];

const MAX_VERSIONS = 3;

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface WhatsNewFacts {
  current: string;
  /** The version whose notes were last shown, or null if never. */
  lastSeen: string | null;
  /** The app was in use before this launch (saved gateways or other state). */
  hadAppBefore: boolean;
}

/**
 * The notes to show at launch, newest first. A new install sees nothing, and
 * an update from before this sheet existed sees only the current version.
 */
export function whatsNewToShow(facts: WhatsNewFacts, notes: ReleaseNotes[] = RELEASE_NOTES): ReleaseNotes[] {
  if (facts.lastSeen === null && !facts.hadAppBefore) return [];
  const newer = notes.filter(
    (n) => compareVersions(n.version, facts.current) <= 0 && (facts.lastSeen === null || compareVersions(n.version, facts.lastSeen) > 0),
  );
  const shown = facts.lastSeen === null ? newer.slice(0, 1) : newer;
  return shown.slice(0, MAX_VERSIONS);
}

/** The notes for the installed version, or the nearest older version that has some. */
export function notesFor(version: string, notes: ReleaseNotes[] = RELEASE_NOTES): ReleaseNotes | null {
  return notes.find((n) => compareVersions(n.version, version) <= 0) ?? null;
}
