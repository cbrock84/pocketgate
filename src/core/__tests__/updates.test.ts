import { describe, expect, it } from 'vitest';

import { PLUGIN_REF, PLUGIN_VERSION, updateNotices } from '../updates';

describe('updateNotices', () => {
  it('says nothing for a current gateway, a source checkout, or one that did not say', () => {
    expect(updateNotices({ hermes: '0.23.6', plugin: PLUGIN_VERSION })).toEqual([]);
    expect(updateNotices({ hermes: '0.0.0', plugin: null })).toEqual([]);
    expect(updateNotices({ hermes: null, plugin: null })).toEqual([]);
  });

  it('names an old Hermes and the version it needs', () => {
    const [n] = updateNotices({ hermes: '0.21.1', plugin: null });
    expect(n).toMatchObject({ id: 'hermes' });
    expect(n!.text).toMatch(/0\.21\.1.*0\.21\.6/);
  });

  it('gives a pinned install command for an old plugin, never an unpinned one', () => {
    const [n] = updateNotices({ hermes: '1.0.0', plugin: '1.0.0' });
    expect(n).toMatchObject({ id: 'plugin' });
    expect(n!.command).toContain(`--ref ${PLUGIN_REF}`);
    expect(PLUGIN_REF).toMatch(/^[0-9a-f]{40}$/);
  });
});
