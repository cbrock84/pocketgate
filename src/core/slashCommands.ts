/**
 * Type "/" for a list of commands (roadmap 1.1, D86 amendment): only the ones
 * the gateway says it accepts, the person's own first (quick commands, skills,
 * plugins), and never one that approves or turns approvals down.
 *
 * Read from Hermes `commands.catalog`, run with `slash.exec` (falling back to
 * `command.dispatch` where Hermes asks for it). Wire shapes from hermes-agent
 * tui_gateway/contracts/tools_commands.py (main c8187f24), not a live gateway.
 */

export interface SlashCommand {
  name: string;
  description: string;
  /** A quick command, skill or plugin the person or their profile added. */
  own: boolean;
}

/** What running a command asks the app to do next. */
export type CommandResult =
  | { kind: 'output'; text: string }
  /** Send `message` as the next prompt, showing `display` in the chat (Hermes: UIs show display, never message). */
  | { kind: 'send'; message: string; display: string }
  | { kind: 'prefill'; message: string }
  | { kind: 'none' };

/**
 * Never offered and never run from the phone: approving stays a press and hold
 * in the approval sheet (D7, D69), and these change or answer approvals.
 * `memory` and `skills` carry approve subcommands; `busy` and `stop` have their
 * own controls in the composer.
 */
export const BLOCKED_COMMANDS: ReadonlySet<string> = new Set([
  'approve',
  'deny',
  'yolo',
  'approvals',
  'memory',
  'skills',
  'busy',
  'stop',
]);

/** Commands whose Hermes surface is a terminal, a messaging app or desktop voice: nothing for a phone to show. */
const NOT_FOR_PHONE = new Set(['terminal', 'messaging', 'composer-voice']);

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const NAME = /^[a-z0-9][a-z0-9_:-]{0,63}$/i;

const bare = (name: string) => name.replace(/^\//, '').trim().toLowerCase();

export function parseCatalog(raw: unknown): SlashCommand[] {
  const o = obj(raw);
  const meta = obj(o.commands);
  const skills = obj(o.skills);
  const plugins = obj(o.plugin_commands);
  // Own: user quick commands, plugin commands, and skills made on this gateway (origin "local", not bundled or from the hub).
  const own = new Set<string>([
    ...Object.keys(plugins),
    ...Object.entries(skills).filter(([, e]) => obj(e).origin === 'local').map(([k]) => k),
  ].map(bare));
  for (const c of Array.isArray(o.categories) ? o.categories : []) {
    const cat = obj(c);
    if (typeof cat.name !== 'string' || !/^(user commands|plugin commands)$/i.test(cat.name)) continue;
    for (const pair of Array.isArray(cat.pairs) ? cat.pairs : []) if (Array.isArray(pair) && typeof pair[0] === 'string') own.add(bare(pair[0]));
  }
  const seen = new Map<string, SlashCommand>();
  const add = (rawName: unknown, rawDesc: unknown) => {
    if (typeof rawName !== 'string') return;
    const name = bare(rawName);
    if (!NAME.test(name) || seen.has(name) || BLOCKED_COMMANDS.has(name)) return;
    const m = obj(meta[`/${name}`] ?? meta[name]);
    if (m.slash_exec === false) return;
    if (typeof m.desktop === 'string' && NOT_FOR_PHONE.has(m.desktop)) return;
    seen.set(name, { name, description: typeof rawDesc === 'string' ? rawDesc.trim().slice(0, 140) : '', own: own.has(name) });
  };
  for (const pair of Array.isArray(o.pairs) ? o.pairs : []) if (Array.isArray(pair)) add(pair[0], pair[1]);
  for (const c of Array.isArray(o.categories) ? o.categories : []) {
    for (const pair of Array.isArray(obj(c).pairs) ? (obj(c).pairs as unknown[]) : []) if (Array.isArray(pair)) add(pair[0], pair[1]);
  }
  for (const [name, desc] of Object.entries(plugins)) add(name, desc);
  return [...seen.values()].sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name));
}

/**
 * Where a typed name leads, as far as the catalog tells: Hermes resolves registry
 * aliases (`canon`) and quick-command aliases itself in gateway mode, so the app
 * must check the end of the chain, not the name typed. A quick command's type is
 * only visible through its default description ("alias → /x", "exec: ...");
 * one with its own description is unknown.
 */
export interface CommandRoutes {
  canon: Record<string, string>;
  /** Quick command → its alias target, '' for a shell (exec) command, null when unknown. */
  quick: Record<string, string | null>;
}

export function parseRoutes(raw: unknown): CommandRoutes {
  const o = obj(raw);
  const canon: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(o.canon))) if (typeof v === 'string') canon[bare(k)] = bare(v);
  const quick: Record<string, string | null> = {};
  for (const c of Array.isArray(o.categories) ? o.categories : []) {
    const cat = obj(c);
    if (typeof cat.name !== 'string' || !/^user commands$/i.test(cat.name)) continue;
    for (const pair of Array.isArray(cat.pairs) ? cat.pairs : []) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
      const desc = typeof pair[1] === 'string' ? pair[1].trim() : '';
      const alias = /^alias\s*(?:→|->)\s*(\S+)/.exec(desc);
      quick[bare(pair[0])] = alias ? (splitCommand(alias[1]!.startsWith('/') ? alias[1]! : `/${alias[1]}`)?.name ?? null) : desc.startsWith('exec:') ? '' : null;
    }
  }
  return { canon, quick };
}

/**
 * The command a typed name ends up running: `blocked` when any step is a
 * blocked command, `unknown` when a quick command's target can't be seen.
 */
export function resolveRoute(routes: CommandRoutes, name: string): { name: string } | { blocked: string } | { unknown: true } {
  // Hermes matches names with case and `_`/`-` folded (hermes_cli/commands.py registered_command_key).
  const fold = (k: string) => k.toLowerCase().replace(/_/g, '-');
  const canon = new Map(Object.entries(routes.canon).map(([k, v]) => [fold(k), v]));
  const quick = new Map(Object.entries(routes.quick).map(([k, v]) => [fold(k), v]));
  let n = bare(name);
  for (let hop = 0; hop < 8; hop++) {
    n = canon.get(fold(n)) ?? n;
    if (BLOCKED_COMMANDS.has(fold(n)) || BLOCKED_COMMANDS.has(n)) return { blocked: fold(n) };
    if (!quick.has(fold(n))) return { name: n };
    const target = quick.get(fold(n));
    if (target === null || target === undefined) return { unknown: true };
    if (target === '') return { name: n };
    n = target;
  }
  return { unknown: true };
}

/** "/name rest" split, or null when the text is not a command. */
export function splitCommand(text: string): { name: string; arg: string } | null {
  const m = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { name: m[1]!.toLowerCase(), arg: (m[2] ?? '').trim() } : null;
}

/** The commands to offer for what is typed so far: only while the first word is still being typed. */
export function suggestions(draft: string, commands: readonly SlashCommand[], limit = 6): SlashCommand[] {
  const m = /^\/([^\s]*)$/.exec(draft);
  if (!m) return [];
  const q = m[1]!.toLowerCase();
  const starts = commands.filter((c) => c.name.startsWith(q));
  const contains = q ? commands.filter((c) => !c.name.startsWith(q) && c.name.includes(q)) : [];
  return [...starts, ...contains].slice(0, limit);
}

/** A Hermes dispatch directive as the app acts on it. */
export function parseDirective(raw: unknown, typed: string): CommandResult | { kind: 'alias'; target: string } {
  const o = obj(raw);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (o.type) {
    case 'alias':
      return str(o.target) ? { kind: 'alias', target: str(o.target) } : { kind: 'none' };
    case 'send':
    case 'skill':
      return str(o.message) ? { kind: 'send', message: str(o.message), display: str(o.display) || typed } : { kind: 'none' };
    case 'prefill':
      return str(o.message) ? { kind: 'prefill', message: str(o.message) } : { kind: 'none' };
    default: {
      const text = [str(o.output), str(o.notice), str(o.warning)].filter((s) => s.trim() !== '').join('\n\n');
      return text ? { kind: 'output', text: text.slice(0, 8000) } : { kind: 'none' };
    }
  }
}
