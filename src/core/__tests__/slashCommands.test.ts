import { describe, expect, it } from 'vitest';

import { ChatStore } from '../chatStore';
import { DemoGateway } from '../demoGateway';
import { parseCatalog, parseDirective, parseRoutes, resolveRoute, splitCommand, suggestions } from '../slashCommands';
import { client, FakeServer, tick } from './fakeDashboard';

// The shape of hermes-agent commands.catalog (tui_gateway/command_discovery.py, main c8187f24).
const catalog = {
  pairs: [
    ['/help', 'Show commands'],
    ['/compress', 'Compress the context'],
    ['/yolo', 'Toggle YOLO mode'],
    ['/approvals', 'Set approval mode'],
    ['/memory', 'Review pending memory writes'],
    ['/tools', 'Manage tools'],
    ['/voice', 'Toggle voice'],
    ['/deploy', 'exec: ./deploy.sh'],
    ['/standup', 'Write my standup'],
    ['/pdf', 'Read PDFs'],
    ['/rewind', 'Only a local client runs this'],
  ],
  commands: {
    '/help': { slash_exec: true },
    '/compress': { slash_exec: true },
    '/tools': { slash_exec: false, desktop: 'terminal' },
    '/voice': { slash_exec: true, desktop: 'composer-voice' },
    '/rewind': { slash_exec: false },
  },
  categories: [{ name: 'User commands', pairs: [['/deploy', 'exec: ./deploy.sh']] }],
  skills: { '/standup': { usage: 3, origin: 'local' }, '/pdf': { usage: 9, origin: 'bundled' } },
  plugin_commands: { pocket: 'A plugin command' },
};

describe('"/" commands', () => {
  it('offers only what the gateway runs for a phone, own first, never one that approves', () => {
    const list = parseCatalog(catalog);
    expect(list.map((c) => c.name)).toEqual(['deploy', 'pocket', 'standup', 'compress', 'help', 'pdf']);
    expect(list.filter((c) => c.own).map((c) => c.name)).toEqual(['deploy', 'pocket', 'standup']);
  });

  it('suggests while the first word is typed, and stops after a space', () => {
    const list = parseCatalog(catalog);
    expect(suggestions('/', list).length).toBe(6);
    expect(suggestions('/co', list).map((c) => c.name)).toEqual(['compress']);
    expect(suggestions('/dep', list).map((c) => c.name)).toEqual(['deploy']);
    expect(suggestions('/compress now', list)).toEqual([]);
    expect(suggestions('hi /co', list)).toEqual([]);
  });

  it('reads what a command asks for next', () => {
    expect(splitCommand('/compress  now please')).toEqual({ name: 'compress', arg: 'now please' });
    expect(splitCommand('a/b')).toBeNull();
    expect(parseDirective({ type: 'skill', message: 'long skill prompt', display: '/standup' }, '/standup')).toEqual({ kind: 'send', message: 'long skill prompt', display: '/standup' });
    expect(parseDirective({ output: 'ok' }, '/x')).toEqual({ kind: 'output', text: 'ok' });
    expect(parseDirective({ type: 'alias', target: '/help' }, '/h')).toEqual({ kind: 'alias', target: '/help' });
  });

  it('runs a command through slash.exec, and through command.dispatch when Hermes asks', async () => {
    const server = new FakeServer();
    const calls: [string, Record<string, unknown>][] = [];
    server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false });
    server.handlers['slash.exec'] = (p) => {
      calls.push(['slash.exec', p]);
      if (p.command === '/standup') throw Object.assign(new Error('skill command: use command.dispatch for /standup'), { code: 4018 });
      return { output: 'compressed' };
    };
    server.handlers['command.dispatch'] = (p) => (calls.push(['command.dispatch', p]), { type: 'skill', message: 'Write the standup…', display: '/standup' });
    const c = client(server);
    await expect(c.runCommand!('s', 'compress', '')).resolves.toEqual({ kind: 'output', text: 'compressed' });
    await expect(c.runCommand!('s', 'standup', '')).resolves.toEqual({ kind: 'send', message: 'Write the standup…', display: '/standup' });
    expect(calls).toEqual([
      ['slash.exec', { session_id: 'rt-1', command: '/compress' }],
      ['slash.exec', { session_id: 'rt-1', command: '/standup' }],
      ['command.dispatch', { name: 'standup', arg: '', session_id: 'rt-1' }],
    ]);
    await expect(c.runCommand!('s', 'yolo', '')).rejects.toThrow(/press and hold/);
    void tick;
  });

  it('a typed command runs instead of going to the agent; a blocked one is refused, not sent', async () => {
    const demo = new DemoGateway({ stepMs: 0 });
    const sent: string[] = [];
    const real = demo.sendMessage.bind(demo);
    demo.sendMessage = (id, text, on, files) => (sent.push(text), real(id, text, on, files));
    const store = new ChatStore(demo);
    const { id } = await demo.createSession();
    await store.loadCommands();
    expect(store.send(id, '/usage')).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([]);
    expect(store.get(id).busy).toBe(false);
    expect(store.get(id).items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    store.send(id, '/approve always');
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([]);
    expect(store.get(id).items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error' });
    store.send(id, '/tidy');
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual(['Clear caches older than a week.']);
    expect(store.get(id).items.filter((i) => i.kind === 'user').at(-1)).toMatchObject({ text: '/tidy' });
    store.send(id, '/notacommand hi');
    await store.stop(id);
  });

  it('follows aliases to where they lead, as Hermes does in gateway mode', () => {
    const routes = parseRoutes({
      canon: { '/ok': '/approve', '/h': '/help' },
      categories: [
        {
          name: 'User commands',
          pairs: [
            ['/lgtm', 'alias → /approve always'],
            ['/hop', 'alias → /lgtm'],
            ['/deploy', 'exec: ./deploy.sh'],
            ['/mine', 'My own words'],
            ['/hh', 'alias -> h'],
          ],
        },
      ],
    });
    expect(resolveRoute(routes, 'lgtm')).toEqual({ blocked: 'approve' });
    expect(resolveRoute(routes, 'hop')).toEqual({ blocked: 'approve' });
    expect(resolveRoute(routes, 'ok')).toEqual({ blocked: 'approve' });
    expect(resolveRoute(routes, 'deploy')).toEqual({ name: 'deploy' });
    expect(resolveRoute(routes, 'hh')).toEqual({ name: 'help' });
    expect(resolveRoute(routes, 'mine')).toEqual({ unknown: true });
    expect(resolveRoute(routes, 'compress')).toEqual({ name: 'compress' });
    // Hermes folds case and `_`/`-` when it follows a hop.
    const folded = parseRoutes({ categories: [{ name: 'User commands', pairs: [['/a', 'alias → b_x'], ['/b-x', 'alias → /approve']] }] });
    expect(resolveRoute(folded, 'a')).toEqual({ blocked: 'approve' });
  });

  it('refuses an alias to an approval, and an unreadable quick command on a gateway-mode session', async () => {
    const run = async (generation: number | undefined, name: string) => {
      const server = new FakeServer();
      const ran: string[] = [];
      server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, ...(generation === undefined ? {} : { execution_generation: generation }) });
      server.handlers['commands.catalog'] = () => ({
        categories: [{ name: 'User commands', pairs: [['/lgtm', 'alias → /approve'], ['/mine', 'My own words']] }],
      });
      server.handlers['slash.exec'] = (p) => (ran.push(p.command as string), { output: 'ran' });
      const result = await client(server).runCommand!('s', name, '').then((r) => r, (e: Error) => e.message);
      return { result, ran };
    };
    expect(await run(4, 'lgtm')).toEqual({ result: expect.stringMatching(/leads to \/approve/), ran: [] });
    expect(await run(undefined, 'lgtm')).toEqual({ result: expect.stringMatching(/leads to \/approve/), ran: [] });
    expect(await run(4, 'mine')).toEqual({ result: expect.stringMatching(/can’t see where/), ran: [] });
    // No command list on a gateway-mode session: refused rather than run unchecked.
    {
      const server = new FakeServer();
      server.handlers['session.resume'] = () => ({ session_id: 'rt-1', running: false, execution_generation: 4 });
      server.handlers['slash.exec'] = () => ({ output: 'ran' });
      await expect(client(server).runCommand!('s', 'compress', '')).rejects.toThrow(/command list/);
    }
    // A legacy session answers an alias with a directive, which the app checks hop by hop.
    expect(await run(undefined, 'mine')).toEqual({ result: { kind: 'output', text: 'ran' }, ran: ['/mine'] });
  });

  it('refuses a blocked command sent with a file or as a note to the running turn', async () => {
    const demo = new DemoGateway({ stepMs: 5 });
    const sent: string[] = [];
    const real = demo.sendMessage.bind(demo);
    demo.sendMessage = (id, text, on, files) => (sent.push(text), real(id, text, on, files));
    const steered: string[] = [];
    (demo as unknown as { steer: (r: string, t: string) => Promise<'accepted'> }).steer = async (_r, t) => (steered.push(t), 'accepted');
    const store = new ChatStore(demo);
    const { id } = await demo.createSession();
    store.addFile(id, { kind: 'file', name: 'a.txt', mime: 'text/plain', base64: 'aGk=', bytes: 2 });
    store.send(id, '/approve always');
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([]);
    expect(store.get(id).items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error' });
    store.send(id, 'hello');
    for (let i = 0; i < 200 && !store.get(id).runId; i++) await new Promise((r) => setTimeout(r, 1));
    await expect(store.steer(id, '/yolo')).rejects.toThrow(/press and hold/);
    expect(steered).toEqual([]);
    await store.stop(id);
  });
});
