import { describe, expect, it } from 'vitest';

import { compareVersions, notesFor, RELEASE_NOTES, whatsNewToShow, type ReleaseNotes } from '../whatsNew';

const notes: ReleaseNotes[] = [
  { version: '1.3.0', items: ['c'] },
  { version: '1.2.0', items: ['b'] },
  { version: '1.1.0', items: ['a'] },
];

describe('compareVersions', () => {
  it('compares numerically, part by part', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.1.0', '1.2.0')).toBeLessThan(0);
  });
});

describe('whatsNewToShow', () => {
  it('shows what changed since the version last seen, newest first', () => {
    expect(whatsNewToShow({ current: '1.3.0', lastSeen: '1.1.0', hadAppBefore: true }, notes).map((n) => n.version)).toEqual([
      '1.3.0',
      '1.2.0',
    ]);
  });

  it('never shows notes for a version newer than the one installed', () => {
    expect(whatsNewToShow({ current: '1.2.0', lastSeen: '1.1.0', hadAppBefore: true }, notes).map((n) => n.version)).toEqual(['1.2.0']);
  });

  it('shows nothing on a brand-new install', () => {
    expect(whatsNewToShow({ current: '1.3.0', lastSeen: null, hadAppBefore: false }, notes)).toEqual([]);
  });

  it('treats an update from before this sheet existed as coming from the previous version', () => {
    expect(whatsNewToShow({ current: '1.2.0', lastSeen: null, hadAppBefore: true }, notes).map((n) => n.version)).toEqual(['1.2.0']);
  });

  it('shows nothing once the current version was seen, or after a downgrade', () => {
    expect(whatsNewToShow({ current: '1.2.0', lastSeen: '1.2.0', hadAppBefore: true }, notes)).toEqual([]);
    expect(whatsNewToShow({ current: '1.1.0', lastSeen: '1.2.0', hadAppBefore: true }, notes)).toEqual([]);
  });

  it('caps a long gap at three versions', () => {
    const many = ['1.6.0', '1.5.0', '1.4.0', '1.3.0'].map((version) => ({ version, items: ['x'] }));
    expect(whatsNewToShow({ current: '1.6.0', lastSeen: '1.0.0', hadAppBefore: true }, many)).toHaveLength(3);
  });

  it('ignores a patch release with no notes of its own', () => {
    expect(whatsNewToShow({ current: '1.2.1', lastSeen: '1.2.0', hadAppBefore: true }, notes)).toEqual([]);
  });
});

describe('notesFor', () => {
  it('finds the notes for the installed version or the nearest older one', () => {
    expect(notesFor('1.2.3', notes)?.version).toBe('1.2.0');
    expect(notesFor('1.0.0', notes)).toBeNull();
  });
});

describe('RELEASE_NOTES', () => {
  it('lists versions newest first with short, plain items', () => {
    for (let i = 1; i < RELEASE_NOTES.length; i++) {
      expect(compareVersions(RELEASE_NOTES[i - 1]!.version, RELEASE_NOTES[i]!.version)).toBeGreaterThan(0);
    }
    for (const n of RELEASE_NOTES) {
      expect(n.items.length).toBeGreaterThan(0);
      expect(n.items.length).toBeLessThanOrEqual(6);
      for (const item of n.items) expect(item.length).toBeLessThanOrEqual(110);
    }
  });
});
