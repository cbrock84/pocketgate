/**
 * What a message to the demo agent is about, so its scripted reply answers the
 * question asked. The audit of 1.2 found every first message, the suggested
 * "What ran in the last hour?" included, getting the disk-cleanup script.
 *
 * Plain keyword matching: the demo is scripted and says so on every reply.
 */

export type DemoIntent = 'disk' | 'recent' | 'abilities' | 'other';

const DISK = /\b(disk|disks|storage|space|df|full|clean ?up|cleanup|clear|cache|caches|tidy|free up|slow|sluggish)\b/i;
const RECENT = /\b(last|past) (hour|60 minutes)\b|\bwhat (ran|happened|ran recently)\b|\brecent(ly)?\b|\blogs?\b|\bjournal\b/i;
const ABILITIES = /\bwhat can you do\b|\bwhat do you do\b|\bhelp\b|\bcapabilit(y|ies)\b|\bwho are you\b|\bwhat are you\b/i;

export function demoIntent(text: string): DemoIntent {
  const t = text.trim();
  // Asked first: "What ran in the last hour?" must not read as a disk question because of a word in it.
  if (RECENT.test(t)) return 'recent';
  if (ABILITIES.test(t)) return 'abilities';
  if (DISK.test(t)) return 'disk';
  return 'other';
}
