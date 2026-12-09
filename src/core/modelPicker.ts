/**
 * The redesigned model sheet (1.2): search, favorites, how hard the agent
 * thinks for this chat, and a notice when the chat's model is gone.
 */

import type { ModelChoice, ModelList } from './gateway';

export const modelKey = (c: Pick<ModelChoice, 'provider' | 'model'>) => `${c.provider}/${c.model}`;

export interface ModelSection {
  title: string;
  choices: ModelChoice[];
}

const fold = (s: string) => s.toLowerCase().replace(/[\s._/-]+/g, '');

/** Favorites first, then one section per provider, in the gateway's order. */
export function modelSections(choices: readonly ModelChoice[], query: string, favorites: ReadonlySet<string>): ModelSection[] {
  const q = fold(query);
  const shown = q ? choices.filter((c) => fold(c.model).includes(q) || fold(c.providerName).includes(q) || fold(c.provider).includes(q)) : choices;
  const sections: ModelSection[] = [];
  const favs = shown.filter((c) => favorites.has(modelKey(c)));
  if (favs.length > 0) sections.push({ title: 'Favorites', choices: favs });
  const byProvider = new Map<string, ModelChoice[]>();
  for (const c of shown) {
    if (favorites.has(modelKey(c))) continue;
    byProvider.set(c.providerName, [...(byProvider.get(c.providerName) ?? []), c]);
  }
  for (const [title, list] of byProvider) sections.push({ title, choices: list });
  return sections;
}

/** A plain sentence when this chat's model is not among what the gateway offers now. */
export function modelNotice(list: ModelList): string | null {
  if (!list.model || list.catalogUnknown) return null;
  const offered = list.choices.some((c) => c.model === list.model && c.provider === list.provider);
  if (offered) return null;
  return `Your gateway no longer offers ${list.model}${list.provider ? ` from ${list.provider}` : ''}, or isn’t signed in to it. Replies may fail until you pick another model.`;
}

/** Hermes reasoning levels (hermes_constants.VALID_REASONING_EFFORTS) plus "none". */
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type Effort = (typeof LEVELS)[number];

const LABELS: Record<Effort, string> = {
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

/** The dial shows the common steps; a chat set elsewhere to another level still shows it. */
export const EFFORT_CHOICES: { id: Effort; label: string }[] = (['none', 'low', 'medium', 'high', 'max'] as const).map((id) => ({
  id,
  label: LABELS[id],
}));

export function parseEffort(raw: unknown): Effort | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return (LEVELS as readonly string[]).includes(v) ? (v as Effort) : null;
}

export const effortLabel = (e: Effort) => LABELS[e];

/** A level, and whether it is this chat's own or the gateway's default (chat not live yet). */
export interface EffortReading {
  level: Effort;
  scope: 'chat' | 'default';
}

export function parseFavorites(raw: string | null): Set<string> {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[^/]+\/.+/.test(x)) : []);
  } catch {
    return new Set();
  }
}
