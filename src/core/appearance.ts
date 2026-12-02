export type AppearanceChoice = 'system' | 'light' | 'dark';

export const APPEARANCE_CHOICES: { id: AppearanceChoice; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** Anything unreadable in storage means "follow the phone". */
export function parseAppearance(raw: unknown): AppearanceChoice {
  return raw === 'light' || raw === 'dark' ? raw : 'system';
}
