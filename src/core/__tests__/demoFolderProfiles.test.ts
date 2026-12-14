import { describe, expect, it } from 'vitest';

import { DemoGateway } from '../demoGateway';

describe('demo: change folder and profiles (1.3)', () => {
  it('moves one chat to another folder, lists that folder, and leaves other chats where they were', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const [a, b] = await demo.listSessions();
    expect(await demo.chatFolder(a!.id)).toBe('/home/demo/project');
    expect(await demo.gatewayFolders('/home/demo/project')).toEqual([
      { name: 'docs', path: '/home/demo/project/docs' },
      { name: 'src', path: '/home/demo/project/src' },
    ]);
    expect(await demo.setChatFolder(a!.id, '/home/demo/project/src')).toBe('/home/demo/project/src');
    expect(await demo.chatFolder(a!.id)).toBe('/home/demo/project/src');
    expect(await demo.chatFolder(b!.id)).toBe('/home/demo/project');
    expect((await demo.listFolder(a!.id, '')).map((e) => e.name)).toEqual(['routes', 'app.ts']);
    expect((await demo.readFile(a!.id, 'app.ts')).kind).toBe('text');
  });

  it('refuses a folder the demo does not have, and the root', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const [a] = await demo.listSessions();
    await expect(demo.setChatFolder(a!.id, '/etc')).rejects.toThrow(/no longer there/);
    await expect(demo.setChatFolder(a!.id, '/')).rejects.toThrow();
    await expect(demo.gatewayFolders('/')).rejects.toThrow();
    expect(await demo.chatFolder(a!.id)).toBe('/home/demo/project');
  });

  it('shows two sample profiles, the default one shown in Chats', async () => {
    const roster = await new DemoGateway({ stepMs: 0 }).profiles();
    expect(roster.shown).toBe('default');
    expect(roster.profiles.map((p) => p.name)).toEqual(['default', 'research']);
  });
});
