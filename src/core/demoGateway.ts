/**
 * Offline demo gateway.
 *
 * App Review cannot reach anyone's Hermes server, so the app ships a demo
 * that drives the real chat UI with scripted events: streaming text, a tool
 * card, and an approval prompt that waits for the person's choice. Nothing
 * here touches the network. Every reply is labeled as a demo in the UI.
 */

import type { ApprovalPolicy } from './approvalPolicy';
import { locateReply, locateTurn, type EditTarget, type ReplyAddress, type ReplyTarget, type TurnAddress } from './editResend';
import { completionWord, parsePathItems, type PathItem } from './atPaths';
import { joinFolder, relativeTo, type FileContent, type FolderEntry } from './chatFiles';
import { folderChangeRefusal, parentFolder, planFolderChange, sameFolder, type GatewayFolder } from './folderChange';
import type { ProfileRoster } from './hermesProfiles';
import type { Agent, AgentRoster } from './agents';
import { oneLine } from './rowPreview';
import type { Effort, EffortReading } from './modelPicker';
import type { CommandResult, SlashCommand } from './slashCommands';
import type { ContextUsage } from './contextUsage';
import type { ApprovalChoice, ApprovalRequest, ChatEvent, PromptAnswer, PromptRequest } from './events';
import { demoServer, diskPercent, newDemoDisk, type DemoDisk } from './demoServer';
import { demoIntent } from './demoIntent';
import { isJobResult, JOB_SOURCE } from './jobInbox';
import type { Attachment, CheckStep, CompressResult, ConnectionReport, Gateway, HistoryMessage, ModelChoice, ModelList, SessionSummary, StreamHandle } from './gateway';
import type { ServerSource } from './serverStats';
import { demoHostAlerts } from './demoHostAlerts';
import type { HostAlertsSource } from './hostAlerts';

/** A small project folder for "@" lookups in the demo. */
const DEMO_HOME = '/home/demo';
const DEMO_FOLDER = `${DEMO_HOME}/project`;
/** What the demo's files say. A 1x1 PNG stands in for an image. */
const DEMO_FILES: Record<string, string> = {
  'README.md': '# Demo project\n\nA small web app the demo agent looks after.\n\n- `src/app.ts` starts the app\n- `docs/setup.md` says how to run it\n\n| Script | Does |\n|:--|:--|\n| `npm start` | Runs the app |\n| `npm test` | Runs the tests |',
  'package.json': '{\n  "name": "demo-project",\n  "version": "1.0.0",\n  "scripts": { "start": "node dist/app.js", "test": "vitest" }\n}',
  'src/app.ts': "import { home } from './routes/home';\nimport { settings } from './routes/settings';\n\nexport function start(port = 8080) {\n  console.log(`Listening on ${port}`);\n  return [home, settings];\n}",
  'src/routes/home.ts': "export const home = { path: '/', title: 'Home' };",
  'src/routes/settings.ts': "export const settings = { path: '/settings', title: 'Settings' };",
  'docs/setup.md': '# Setup\n\n1. Install Node 22.\n2. Run `npm install`.\n3. Run `npm start` and open http://localhost:8080.',
  'docs/logo.png': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
};
const DEMO_TREE = ['README.md', 'package.json', 'src/', 'src/app.ts', 'src/routes/', 'src/routes/home.ts', 'src/routes/settings.ts', 'docs/', 'docs/setup.md', 'docs/logo.png'];

export interface DemoOptions {
  /** Milliseconds between scripted steps. Tests pass 0. */
  stepMs?: number;
  now?: () => number;
}

interface DemoSession {
  summary: SessionSummary;
  messages: HistoryMessage[];
  turns: number;
  /** How far the disk-cleanup story has gone: 0 not started, 1 cleaned, 2 schedule asked, 3 script written. */
  diskStep?: number;
  /** Message count at the last compression, so the demo ring empties. */
  compressedAt?: number;
  /** An agent's chat (D150): left out of Chats, which shows the default profile's chats only, as Hermes's does. */
  agentChat?: true;
  /** The agent this chat belongs to when it is not the default one (D150). */
  agent?: string;
}

class Cancelled extends Error {}

/** The Research agent's ongoing chat in the demo. */
const AGENT_SEED = [
  'Anything new in the papers I follow?',
  'Two new preprints since Monday. The one on retrieval for long chats is worth a read. Want a short summary?',
] as const;

/**
 * The nights the demo's backup chat reports, dated from the clock so "last night" is always last night:
 * the latest 3:00 AM before now, then the nights before it, newest first.
 */
export function backupNights(nowSeconds: number, count: number): Date[] {
  const latest = new Date(nowSeconds * 1000);
  if (latest.getHours() < 3) latest.setDate(latest.getDate() - 1);
  latest.setHours(3, 0, 0, 0);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(latest);
    d.setDate(latest.getDate() - i);
    return d;
  });
}

/** The demo backup chat, built from today's date (the audit of 1.2 found it stuck on Nov 28). */
function backupChat(nowSeconds: number): { title: string; messages: Array<[HistoryMessage['role'], string, string?]> } {
  const nights = backupNights(nowSeconds, 7);
  const two = (n: number) => String(n).padStart(2, '0');
  const iso = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const label = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const finished = ['3:00 AM', '3:01 AM', '3:04 AM'];
  const sizes = ['1.2 GiB', '1.2 GiB', '1.1 GiB'];
  const rows = [0, 1, 2].map((i) => `| ${label(nights[i]!)} | ${finished[i]} | ${sizes[i]} |`).join('\n');
  const heights = [90, 94, 99, 99, 103, 108, 108];
  const bars = heights
    .map((h, i) => `<rect x="${12 + 40 * i}" y="${130 - h}" width="28" height="${h}" rx="4" fill="#7B6CF6"/>`)
    .join('');
  const days = [...nights]
    .reverse()
    .map((d, i) => `<text x="${26 + 40 * i}" y="148" font-size="10" text-anchor="middle" fill="#8A84B0">${d.getDate()}</text>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 292 156"><title>Backup size, last 7 nights</title>${bars}${days}</svg>`;
  return {
    title: 'Nightly backup check',
    messages: [
      ['user', 'Did last night’s backup finish?'],
      ['tool', `restic snapshots --latest 1\n${iso(nights[0]!)} 03:00  host=homelab  1.2 GiB`, 'terminal'],
      [
        'assistant',
        `Yes. The latest snapshot finished at 3:00 AM and is 1.2 GiB. The two nights before it finished too.\n\n| Night | Finished | Size |\n|:--|:--|--:|\n${rows}\n\nSize over the last week:\n\n\`\`\`svg\n${svg}\n\`\`\``,
      ],
    ],
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const SEED: Array<{ title: string; messages: Array<[HistoryMessage['role'], string, string?]> }> = [
  {
    title: 'Summarize open PRs',
    messages: [
      ['user', 'Summarize my open pull requests.'],
      [
        'assistant',
        'You have **two** open pull requests, and neither has failing checks:\n\n1. **Bump `expo` to 58.1**: dependency update, ready to merge.\n2. **Fix README typos**: waiting on review.\n\nBefore the Expo bump merges:\n\n- [x] Checks pass\n- [x] Changelog entry added\n- [ ] Tested on a device',
      ],
    ],
  },
  {
    title: 'Fix the healthcheck timeout',
    messages: [
      ['user', 'The healthcheck keeps timing out during deploys. Can you fix it?'],
      [
        'assistant',
        'The check gives the app 2 seconds, but a cold start takes about 5. Here is the change I suggest. I have not applied it:\n\n```diff\ndiff --git a/deploy/compose.yml b/deploy/compose.yml\n--- a/deploy/compose.yml\n+++ b/deploy/compose.yml\n@@ -12,6 +12,7 @@ services:\n     healthcheck:\n       test: ["CMD", "curl", "-f", "http://localhost:8080/health"]\n-      timeout: 2s\n+      timeout: 10s\n+      start_period: 30s\n       retries: 3\n```\n\nShould I go ahead?',
      ],
    ],
  },
  {
    title: 'Write the setup guide',
    messages: [
      ['user', 'Write a short setup guide for the project.'],
      ['tool', '{"path": "/home/demo/project/docs/setup.md", "bytes_written": 214}', 'write_file'],
      [
        'assistant',
        'Done. The guide is in `docs/setup.md`. It covers installing, running and testing. The app starts in `src/app.ts:4` if you want to change the port.',
      ],
    ],
  },
  {
    title: 'How does a deploy work?',
    messages: [
      ['user', 'Draw how a deploy goes, and how long the healthcheck waits in total.'],
      [
        'assistant',
        'Each deploy builds, starts the new container, and waits for the healthcheck before it switches traffic:\n\n```mermaid\ngraph TD\n  A[Push to main] --> B[Build image]\n  B --> C[Start new container]\n  C --> D{Healthcheck passes?}\n  D -->|yes| E[Switch traffic]\n  D -->|no| F[Keep old container]\n```\n\nThe longest wait before a deploy gives up is the start period plus every retry:\n\n$$\nT = t_{start} + r \\cdot (t_{interval} + t_{timeout}) = 30 + 3 \\cdot (10 + 10) = 90\\,\\text{s}\n$$',
      ],
    ],
  },
  {
    title: 'Why is the site slow?',
    messages: [
      ['user', 'The site felt slow this morning. What happened?'],
      ['tool', 'uptime\n 09:12:04 up 41 days, load average: 6.21, 5.80, 3.10', 'terminal'],
      ['tool', 'ps aux --sort=-%cpu | head -3\npostgres  autovacuum worker  96.0', 'terminal'],
      [
        'assistant',
        'Load peaked around **9:10 AM** while Postgres ran an autovacuum on the `events` table. It finished on its own after 14 minutes.\n\nTo move that work off peak hours:\n\n```sql\nALTER TABLE events SET (autovacuum_vacuum_scale_factor = 0.05);\n```\n\nSay the word and I will apply it. I will ask before running anything that changes the database.',
      ],
    ],
  },
];

/**
 * Two scheduled jobs' results for the Inbox (D145): stored chats whose `source` is `cron`, titled as
 * Hermes titles a run ("<job name> · <Mon DD HH:MM>"), and left out of the chat listing as a Hermes 1.0
 * dashboard leaves them out. `hoursAgo` places each run.
 */
const JOB_SEED: Array<{ name: string; hoursAgo: number; prompt: string; result: string }> = [
  {
    name: 'Morning briefing',
    hoursAgo: 2,
    prompt: 'Summarize my calendar and anything urgent in my mail for today.',
    result:
      'Good morning. Today you have **3 meetings**: design review at 10:00, lunch with Sam at 12:30, and the release check-in at 16:00.\n\nOne thing looks urgent: the domain renewal for `example.org` is due tomorrow.\n\nThis is a demo result; nothing was read.',
  },
  {
    name: 'Repository digest',
    hoursAgo: 26,
    prompt: 'Tell me what changed in my repositories since yesterday.',
    result: 'Three repositories changed since yesterday:\n\n- **pocketgate**: 14 commits, mostly the Tasks board.\n- **notes**: 2 commits.\n- **site**: 1 commit fixing a broken link.\n\nThis is a demo result; no repository was read.',
  },
];

/** "Dec 16 07:00" in UTC, as the stamp on a run's title reads; the demo does not need the phone's time zone. */
function runStamp(seconds: number): string {
  const d = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${MONTHS[d.getUTCMonth()]} ${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

export class DemoGateway implements Gateway {
  readonly kind = 'demo' as const;
  /** Files are accepted and named back; nothing leaves the phone. */
  readonly attachments = true;
  private readonly efforts = new Map<string, Effort>();
  private readonly stepMs: number;
  private readonly now: () => number;
  private sessions: DemoSession[] = [];
  private nextId = 1;
  private pending = new Map<string, (choice: ApprovalChoice) => void>();
  private cancels = new Map<string, () => void>();
  /** Prompt ids already taken (D147): a resend of one adds nothing, as a Hermes gateway session drops it. */
  private readonly submitted = new Set<string>();
  readonly server: ServerSource;
  readonly hostAlerts: HostAlertsSource;
  private asked = new Map<string, (answer: PromptAnswer) => void>();
  /** Chats moved to another folder with Change folder; every other chat works in DEMO_FOLDER. */
  private readonly folders = new Map<string, string>();
  private model = 'demo-large';
  /** Each agent's ongoing chat, by profile name (D150). */
  private readonly agentChats = new Map<string, string>();
  private provider = 'demo';
  /** One disk for the chat's `df` and the Gateway screen, so they agree. */
  private readonly disk: DemoDisk = newDemoDisk();

  constructor(options: DemoOptions = {}) {
    this.stepMs = options.stepMs ?? 350;
    this.now = options.now ?? (() => Date.now() / 1000);
    this.server = demoServer(this.now, this.disk);
    this.hostAlerts = demoHostAlerts(this.now);
    [backupChat(this.now()), ...SEED].forEach((seed, i) => {
      const id = `demo-${this.nextId++}`;
      this.sessions.push({
        summary: {
          id,
          title: seed.title,
          preview: seed.messages[0]?.[1] ?? null,
          lastActive: this.now() - (i + 1) * 3600,
          messageCount: seed.messages.length,
        },
        messages: seed.messages.map(([role, content, toolName], j) => ({
          id: `${id}-${j}`,
          role,
          content,
          ...(toolName ? { toolName } : {}),
        })),
        turns: 1,
      });
    });
    // The Research agent's ongoing chat (D150); the default agent has none until it is opened.
    const research = `demo-${this.nextId++}`;
    this.sessions.push({
      summary: { id: research, title: null, preview: AGENT_SEED[0], lastActive: this.now() - 1800, messageCount: 2 },
      messages: [
        { id: `${research}-0`, role: 'user', content: AGENT_SEED[0] },
        { id: `${research}-1`, role: 'assistant', content: AGENT_SEED[1] },
      ],
      turns: 1,
      agentChat: true,
      agent: 'research',
    });
    this.agentChats.set('research', research);
    for (const job of JOB_SEED) {
      const id = `demo-job-${this.nextId++}`;
      const at = this.now() - job.hoursAgo * 3600;
      this.sessions.push({
        summary: { id, title: `${job.name} · ${runStamp(at)}`, preview: job.prompt, lastActive: at, messageCount: 2, source: JOB_SOURCE },
        messages: [
          { id: `${id}-0`, role: 'user', content: job.prompt },
          { id: `${id}-1`, role: 'assistant', content: job.result },
        ],
        turns: 1,
      });
    }
  }

  async testConnection(): Promise<ConnectionReport> {
    return { ok: true, features: {}, missing: [], message: 'Demo mode. No gateway is contacted.' };
  }

  async listSessions(): Promise<SessionSummary[]> {
    // Each row carries its folder and step count, as a Hermes 1.0 dashboard row does (D117, D118).
    // Scheduled jobs' runs are listed apart (listJobResults), as Hermes 1.0's `exclude_sources=cron` leaves them out.
    return [...this.sessions]
      .filter((s) => !isJobResult(s.summary) && !s.agentChat)
      .sort((a, b) => (b.summary.lastActive ?? 0) - (a.summary.lastActive ?? 0))
      .map((s) => ({
        ...s.summary,
        toolCalls: s.messages.filter((m) => m.role === 'tool').length,
        folder: this.folders.get(s.summary.id) ?? DEMO_FOLDER,
      }));
  }

  /** Scheduled jobs' runs for the Inbox (D145), newest first, each with its folder as a Hermes 1.0 row has. */
  async listJobResults(): Promise<SessionSummary[]> {
    return this.sessions
      .filter((s) => isJobResult(s.summary))
      .sort((a, b) => (b.summary.lastActive ?? 0) - (a.summary.lastActive ?? 0))
      .map((s) => ({ ...s.summary, folder: this.folders.get(s.summary.id) ?? DEMO_FOLDER }));
  }

  /** Titles and message text, matched on the phone. Nothing is sent anywhere. */
  async searchSessions(query: string): Promise<SessionSummary[]> {
    const q = query.trim().toLowerCase();
    if (q === '') return [];
    const found: SessionSummary[] = [];
    for (const s of this.sessions) {
      if (s.agentChat) continue;
      const hit = s.messages.find((m) => m.content.toLowerCase().includes(q));
      if (hit) found.push({ ...s.summary, preview: hit.content.split('\n')[0] ?? null });
      else if ((s.summary.title ?? '').toLowerCase().includes(q)) found.push({ ...s.summary });
    }
    return found.sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0));
  }

  async createSession(title?: string, like?: string): Promise<SessionSummary> {
    // Made like another chat: with that chat's agent (D150).
    const agent = like ? this.sessions.find((s) => s.summary.id === like)?.agent : undefined;
    const session: DemoSession = {
      summary: { id: `demo-${this.nextId++}`, title: title ?? null, preview: null, lastActive: this.now(), messageCount: 0 },
      messages: [],
      turns: 0,
      ...(agent ? { agent, agentChat: true as const } : {}),
    };
    this.sessions.push(session);
    return { ...session.summary };
  }

  async renameSession(id: string, title: string): Promise<void> {
    this.find(id).summary.title = title;
  }

  async deleteSession(id: string): Promise<void> {
    this.sessions = this.sessions.filter((s) => s.summary.id !== id);
  }

  async locateTurn(sessionId: string, target: EditTarget, text: string): Promise<TurnAddress | null> {
    const rows = this.find(sessionId).messages.map((m, i) => ({ rowId: i + 1, role: m.role, text: m.content }));
    return locateTurn(rows, target, text);
  }

  async locateReply(sessionId: string, target: ReplyTarget): Promise<ReplyAddress | null> {
    const rows = this.find(sessionId).messages.map((m, i) => ({ rowId: i + 1, role: m.role, text: m.content }));
    return locateReply(rows, target);
  }

  canFork(_sessionId: string): boolean {
    return true;
  }

  // The demo counts messages, as a legacy dashboard does; the stored row a gateway session needs is unused here.
  async forkChat(sessionId: string, count: number, _throughRowId?: number | null): Promise<{ sessionId: string; title: string }> {
    const source = this.find(sessionId);
    const kept: HistoryMessage[] = [];
    let visible = 0;
    for (const m of source.messages) {
      const shown = (m.role === 'user' || m.role === 'assistant') && m.content.trim() !== '';
      if (shown && visible >= count) break;
      if (shown) visible += 1;
      kept.push({ ...m });
    }
    const title = `${source.summary.title ?? 'Chat'} (edited)`;
    const created = await this.createSession(title, sessionId);
    const session = this.find(created.id);
    session.messages = kept;
    session.turns = source.turns;
    session.diskStep = source.diskStep;
    session.summary.messageCount = kept.length;
    return { sessionId: created.id, title };
  }

  async canReplace(_sessionId: string): Promise<boolean> {
    return true;
  }

  async chatFolder(sessionId: string): Promise<string | null> {
    this.find(sessionId);
    return this.folders.get(sessionId) ?? DEMO_FOLDER;
  }

  async homeFolder(): Promise<string | null> {
    return DEMO_HOME;
  }

  /** Where `rel` in this chat's folder sits: 'home', a path in DEMO_TREE ("" for the project), or null when the demo has nothing there. */
  private demoPath(sessionId: string, rel: string): 'home' | string | null {
    const full = joinFolder(this.folders.get(sessionId) ?? DEMO_FOLDER, rel);
    if (full === null) throw new Error('That folder is outside the chat’s folder.');
    if (sameFolder(full, DEMO_HOME)) return 'home';
    return relativeTo(DEMO_FOLDER, full);
  }

  async listFolder(sessionId: string, rel: string): Promise<FolderEntry[]> {
    this.find(sessionId);
    const at = this.demoPath(sessionId, rel);
    const base = rel.replace(/\/+$/, '');
    const relOf = (name: string) => (base ? `${base}/${name}` : name);
    if (at === 'home') return [{ name: 'project', rel: relOf('project'), isDir: true }];
    if (at === null) throw new Error('This folder is gone.');
    const dir = at === '' ? '' : `${at}/`;
    return DEMO_TREE.filter((p) => p.startsWith(dir) && p !== dir && !p.slice(dir.length).replace(/\/$/, '').includes('/'))
      .map((p) => {
        const name = p.slice(dir.length).replace(/\/$/, '');
        return { name, rel: relOf(name), isDir: p.endsWith('/') };
      })
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  }

  private demoFile(sessionId: string, rel: string): string {
    this.find(sessionId);
    const at = this.demoPath(sessionId, rel);
    const text = at && at !== 'home' ? DEMO_FILES[at] : undefined;
    if (text === undefined) throw new Error('This file is gone.');
    return text;
  }

  async readFile(sessionId: string, rel: string): Promise<FileContent> {
    const text = this.demoFile(sessionId, rel);
    if (text.startsWith('data:')) return { kind: 'binary', size: 68, mime: 'image/png' };
    return { kind: 'text', text, truncated: false, size: text.length, language: rel.endsWith('.md') ? 'markdown' : 'text' };
  }

  async fileDataUrl(sessionId: string, rel: string): Promise<string> {
    const text = this.demoFile(sessionId, rel);
    return text.startsWith('data:') ? text : `data:text/plain;base64,${btoa(unescape(encodeURIComponent(text)))}`;
  }

  /** The demo's folders: its home, the project and the project's folders. Nothing else exists here. */
  async gatewayFolders(path: string): Promise<GatewayFolder[]> {
    const plan = planFolderChange(null, path);
    if (!plan.ok) throw new Error('Pocketgate doesn’t list that folder.');
    if (sameFolder(plan.to, DEMO_HOME)) return [{ name: 'project', path: DEMO_FOLDER }];
    const at = relativeTo(DEMO_FOLDER, plan.to);
    if (at === null) {
      // Above the demo's home: show the way back down, nothing else.
      return parentFolder(DEMO_HOME) && sameFolder(plan.to, parentFolder(DEMO_HOME)!) ? [{ name: 'demo', path: DEMO_HOME }] : [];
    }
    const dir = at === '' ? '' : `${at}/`;
    return DEMO_TREE.filter((p) => p.endsWith('/') && p.startsWith(dir) && p !== dir && !p.slice(dir.length, -1).includes('/'))
      .map((p) => ({ name: p.slice(dir.length, -1), path: `${DEMO_FOLDER}/${p.slice(0, -1)}` }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  canSetFolder(_sessionId: string): boolean {
    return true;
  }

  async setChatFolder(sessionId: string, path: string): Promise<string> {
    this.find(sessionId);
    const plan = planFolderChange(null, path);
    if (!plan.ok) throw new Error('Pocketgate won’t move a chat to that folder.');
    const at = relativeTo(DEMO_FOLDER, plan.to);
    const exists = sameFolder(plan.to, DEMO_HOME) || at === '' || (at !== null && DEMO_TREE.includes(`${at}/`));
    if (!exists) throw new Error(folderChangeRefusal(4017));
    const cwd = plan.to.replace(/\/+$/, '');
    if (sameFolder(cwd, DEMO_FOLDER)) this.folders.delete(sessionId);
    else this.folders.set(sessionId, cwd);
    return cwd;
  }

  /** The two sample profiles as agents, each with its own ongoing chat (D150). */
  async agents(): Promise<AgentRoster> {
    const chatOf = (name: string) => {
      const id = this.agentChats.get(name);
      const s = id ? this.sessions.find((x) => x.summary.id === id) : undefined;
      if (!id || !s) return null;
      const last = [...s.messages].reverse().find((m) => m.role === 'user' || m.role === 'assistant');
      return { id, preview: last ? oneLine(last.content) || null : null, lastActive: s.summary.lastActive };
    };
    return {
      agents: [
        { name: 'default', label: 'default', isHome: true, reachable: true, chat: chatOf('default') },
        { name: 'research', label: 'Research', isHome: false, reachable: true, chat: chatOf('research') },
      ],
    };
  }

  async openAgentChat(agent: Agent): Promise<string> {
    const known = this.agentChats.get(agent.name);
    if (known && this.sessions.some((s) => s.summary.id === known)) return known;
    const made = await this.createSession();
    const session = this.find(made.id);
    session.agentChat = true;
    if (!agent.isHome) session.agent = agent.name;
    this.agentChats.set(agent.name, made.id);
    return made.id;
  }

  agentOf(sessionId: string): string | null {
    return this.sessions.find((s) => s.summary.id === sessionId)?.agent ?? null;
  }

  /** Two sample profiles; the demo's chats belong to the default one. */
  async profiles(): Promise<ProfileRoster> {
    return {
      shown: 'default',
      profiles: [
        { name: 'default', label: 'default', isDefault: true, model: this.model, shownInChats: true, chats: this.sessions.filter((x) => x.messages.length > 0).length },
        { name: 'research', label: 'Research', isDefault: false, model: 'demo-small', shownInChats: false, chats: 3 },
      ],
    };
  }

  async completePath(sessionId: string, query: string): Promise<PathItem[] | null> {
    this.find(sessionId);
    const word = completionWord(query);
    if (word === null) return [];
    const at = this.demoPath(sessionId, '');
    // The demo completes only inside its project; a chat moved to its home folder completes nothing.
    if (at === null || at === 'home') return [];
    const prefix = at === '' ? '' : `${at}/`;
    const q = word === '@./' ? '' : word.slice(1).replace(/^(file|folder):/, '');
    const dir = q.includes('/') ? q.slice(0, q.lastIndexOf('/') + 1) : '';
    const rest = q.slice(dir.length).toLowerCase();
    const items = DEMO_TREE.filter((p) => p.startsWith(prefix + dir) && p !== prefix + dir)
      .map((p) => p.slice(prefix.length))
      .filter((p) => !p.slice(dir.length).replace(/\/$/, '').includes('/'))
      .filter((p) => p.slice(dir.length).toLowerCase().startsWith(rest))
      .map((p) => ({ text: `@${p.endsWith('/') ? 'folder' : 'file'}:${p}` }));
    return parsePathItems({ items });
  }

  async getApprovalPolicy(): Promise<ApprovalPolicy> {
    return 'manual';
  }

  async exportSession(sessionId: string): Promise<string> {
    const s = this.find(sessionId);
    return JSON.stringify({ id: s.summary.id, title: s.summary.title, source: 'demo', messages: s.messages }, null, 2);
  }

  async getMessages(sessionId: string): Promise<HistoryMessage[]> {
    return this.find(sessionId).messages.map((m) => ({ ...m }));
  }

  sendMessage(
    sessionId: string,
    text: string,
    onEvent: (event: ChatEvent) => void,
    attachments?: readonly Attachment[],
    options?: { truncateBeforeRowId?: number; submissionId?: string; instruction?: string },
  ): StreamHandle {
    const session = this.find(sessionId);
    // D148: the demo takes a starting instruction as a gateway would; nothing leaves the phone.
    if (options?.instruction) onEvent({ type: 'instruction.carried', carried: true });
    if (options?.submissionId !== undefined) {
      if (this.submitted.has(options.submissionId)) {
        // Already here: nothing is added or run again; the stored chat is the record.
        onEvent({ type: 'prompt.accepted' });
        onEvent({ type: 'history.reload' });
        onEvent({ type: 'done' });
        return { done: Promise.resolve(), abort: () => undefined };
      }
      this.submitted.add(options.submissionId);
    }
    // Demo row ids are 1-based message positions (see locateTurn above).
    if (options?.truncateBeforeRowId !== undefined) session.messages = session.messages.slice(0, options.truncateBeforeRowId - 1);
    const runId = `demo-run-${this.nextId++}`;
    let cancelled = false;
    let wake: (() => void) | undefined;
    const cancel = () => {
      cancelled = true;
      wake?.();
    };
    this.cancels.set(runId, cancel);

    const sleep = () =>
      new Promise<void>((resolve, reject) => {
        if (cancelled) return reject(new Cancelled());
        const t = setTimeout(() => (cancelled ? reject(new Cancelled()) : resolve()), this.stepMs);
        wake = () => {
          clearTimeout(t);
          reject(new Cancelled());
        };
      });

    const waitForApproval = (approval: ApprovalRequest) =>
      new Promise<ApprovalChoice>((resolve, reject) => {
        this.pending.set(approval.runId, resolve);
        wake = () => {
          this.pending.delete(approval.runId);
          reject(new Cancelled());
        };
      });

    const waitForAnswer = (prompt: PromptRequest) =>
      new Promise<PromptAnswer>((resolve, reject) => {
        this.asked.set(prompt.requestId, resolve);
        wake = () => {
          this.asked.delete(prompt.requestId);
          reject(new Cancelled());
        };
      });

    const streamText = async (value: string) => {
      for (const word of value.split(/(?<= )/)) {
        await sleep();
        onEvent({ type: 'assistant.delta', runId, delta: word });
      }
    };

    const files = attachments ?? [];
    const said = text || files.map((f) => f.name).join(', ');
    session.messages.push({ id: `${sessionId}-${session.messages.length}`, role: 'user', content: said });
    if (!session.summary.title) session.summary.title = said.slice(0, 40);
    session.summary.preview = said;
    session.summary.lastActive = this.now();
    if (files.length === 0) session.turns += 1;
    // Answer what was asked (audit of 1.2): the disk story runs when asked about the disk, or as a labeled sample
    // for a question the script has no answer for, and its follow-ups come only after it.
    const intent = files.length === 0 ? demoIntent(said) : null;
    const step = session.diskStep ?? 0;

    const run = async () => {
      let answer: string;
      onEvent({ type: 'run.started', runId, sessionId });
      onEvent({ type: 'prompt.accepted' });
      // The wait line a real gateway sends while the model thinks.
      onEvent({ type: 'status', runId, line: 'Thinking' });
      try {
        // Inside the try: a Stop during this first pause must still end the run.
        await sleep();
        if (files.length > 0) {
          const names = files.map((f) => `**${f.name}**`).join(', ');
          answer = `I received ${names}. This is demo mode, so ${files.length === 1 ? 'the file' : 'the files'} stayed on this device. On your own gateway the agent reads what you attach.`;
        } else if (intent === 'recent') {
          answer = await this.recentReply(runId, onEvent, sleep, streamText);
        } else if (intent === 'abilities') {
          answer =
            'On your own gateway I can run commands, read and write files in this chat’s folder, search the web, and run scheduled jobs. I ask before anything risky, and you approve or deny it here.\n\nThis is demo mode, so replies are scripted. Ask **How much disk space is free?** to see an approval.';
        } else if (step === 0) {
          session.diskStep = 1;
          const before = diskPercent(this.disk);
          const used = Math.round(this.disk.usedGiB);
          const avail = Math.round(this.disk.totalGiB - this.disk.usedGiB);
          const pad = (v: string, n: number) => v.padStart(n);
          await streamText(
            intent === 'disk'
              ? 'I’ll check disk usage first. '
              : 'Demo replies are scripted and there is no script for that, so here is a sample run. I’ll check disk usage. ',
          );
          await sleep();
          onEvent({ type: 'tool.started', runId, tool: 'terminal', preview: 'df -h /', toolId: `${runId}-t1`, input: 'df -h /' });
          await sleep();
          onEvent({
            type: 'tool.completed',
            runId,
            tool: 'terminal',
            toolId: `${runId}-t1`,
            preview: `Filesystem  Size  Used  Avail  Use%\n/dev/sda1   ${this.disk.totalGiB}G   ${used}G   ${avail}G   ${before}%`,
            output: `Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1       ${pad(`${this.disk.totalGiB}G`, 4)} ${pad(`${used}G`, 5)} ${pad(`${avail}G`, 5)} ${pad(`${before}%`, 4)} /`,
            seconds: 0.2,
            failed: false,
          });
          await streamText(`The disk is ${before}% full. The pip cache is the largest item I can safely clear. `);
          const approval: ApprovalRequest = {
            runId,
            requestId: `${runId}-approval`,
            command: 'rm -rf ~/.cache/pip',
            description: 'Recursive delete in your home directory',
            choices: ['once', 'deny'],
          };
          await sleep();
          onEvent({ type: 'approval.request', approval });
          const choice = await waitForApproval(approval);
          if (choice === 'deny') {
            onEvent({ type: 'tool.completed', runId, tool: 'terminal', preview: 'BLOCKED: denied by user', failed: true });
            answer = 'Understood, I left the pip cache alone. Nothing was deleted.';
          } else {
            onEvent({ type: 'tool.started', runId, tool: 'terminal', preview: 'rm -rf ~/.cache/pip' });
            await sleep();
            onEvent({ type: 'tool.completed', runId, tool: 'terminal', preview: '', failed: false });
            this.disk.usedGiB = Math.max(0, this.disk.usedGiB - 6);
            answer = `Done. I cleared the pip cache and freed about **6 GB**. The disk is now \`${diskPercent(this.disk)}%\` full.`;
          }
        } else if (step === 1) {
          session.diskStep = 2;
          onEvent({ type: 'assistant.reasoning', runId, delta: 'A weekly cleanup would keep the disk from filling again. The schedule is theirs to pick.' });
          await sleep();
          const prompt: PromptRequest = {
            runId,
            requestId: `${runId}-question`,
            kind: 'clarify',
            questions: [{ qid: 'when', question: 'When should the weekly cleanup run?', choices: ['Sunday 3 AM', 'Monday 3 AM', 'Do not schedule it'], multi: false }],
          };
          onEvent({ type: 'prompt.request', prompt });
          const reply = await waitForAnswer(prompt);
          const picked = reply.kind === 'clarify' ? (reply.answers.when ?? '') : '';
          answer =
            picked === '' || picked === 'Do not schedule it'
              ? 'No schedule set. This is demo mode, so nothing would have changed anyway.'
              : `Noted: **${picked}**. This is demo mode, so nothing was scheduled. Connect your own Hermes gateway in Settings to talk to your agent.`;
        } else if (step === 2) {
          session.diskStep = 3;
          await streamText('I’ll look at what is on the schedule, then write the script. ');
          const step = async (tool: string, n: number, input: string, output: string, seconds: number) => {
            const toolId = `${runId}-t${n}`;
            await sleep();
            onEvent({ type: 'tool.started', runId, tool, preview: input, toolId, input });
            await sleep();
            onEvent({ type: 'tool.completed', runId, tool, toolId, preview: output.split('\n')[0] ?? '', output, seconds, failed: false });
          };
          // The task list a real agent keeps with its todo tool (1.2 pinned list).
          const plan = ['Read the schedule', 'Write the cleanup script', 'Check the script'];
          const todos = (done: number) => {
            onEvent({
              type: 'todo.updated',
              revision: done + 1,
              todos: plan.map((content, i) => ({ id: `t${i}`, content, status: i < done ? 'completed' : i === done ? 'in_progress' : 'pending' })),
            });
          };
          todos(0);
          await step('terminal', 1, 'crontab -l', '0 3 * * * restic backup /srv', 0.1);
          todos(1);
          await step('read_file', 2, '~/bin/cleanup.sh', 'No such file', 0.1);
          await step('write_file', 3, '~/bin/cleanup.sh', 'Wrote 4 lines', 0.2);
          todos(2);
          await step('terminal', 4, 'sh -n ~/bin/cleanup.sh', 'Syntax OK', 0.1);
          todos(3);
          answer =
            'Here is the cleanup script. It checks out clean and sits next to your nightly backup:\n\n```sh\n#!/bin/sh\n# Weekly cleanup: caches and logs older than 14 days\nrm -rf ~/.cache/pip\nfind /var/log -name "*.gz" -mtime +14 -delete\n```\n\nThis is demo mode, so no file was written.';
        } else {
          answer =
            'This is demo mode, so replies are scripted. Connect your own Hermes gateway in Settings to talk to your agent.';
        }
        await streamText(answer);
        onEvent({ type: 'assistant.completed', runId, content: answer });
        session.messages.push({ id: `${sessionId}-${session.messages.length}`, role: 'assistant', content: answer });
        session.summary.messageCount = session.messages.length;
        onEvent({ type: 'session.usage', runId, usage: this.usageOf(session) });
        onEvent({ type: 'run.terminal', runId, status: 'completed' });
      } catch (e) {
        if (!(e instanceof Cancelled)) throw e;
        onEvent({ type: 'run.terminal', runId, status: 'cancelled' });
      } finally {
        this.cancels.delete(runId);
        this.pending.delete(runId);
        this.asked.delete(`${runId}-question`);
        onEvent({ type: 'done' });
      }
    };

    return { done: run(), abort: cancel };
  }

  /**
   * "What ran in the last hour?": the gateway log for the hour, which agrees with the demo's scheduled jobs
   * (Inbox triage last ran 41 minutes ago and runs every 2 hours).
   */
  private async recentReply(
    runId: string,
    onEvent: (event: ChatEvent) => void,
    sleep: () => Promise<void>,
    streamText: (value: string) => Promise<void>,
  ): Promise<string> {
    const t = this.now();
    const clock = (secondsAgo: number) => {
      const d = new Date((t - secondsAgo) * 1000);
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    /** "1:27 AM" in the reply; the log keeps its 24-hour stamps. */
    const spoken = (secondsAgo: number) => {
      const d = new Date((t - secondsAgo) * 1000);
      const h = d.getHours() % 12 || 12;
      return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
    };
    const lines = [
      `${clock(41 * 60)} cron: Inbox triage started`,
      `${clock(40 * 60)} cron: Inbox triage finished ok (52s)`,
      `${clock(15 * 60)} healthcheck: ok (12 of 12 in the last hour)`,
      `${clock(2 * 60)} gateway: chat opened from Pocketgate`,
    ];
    const input = 'journalctl -u hermes-gateway --since "1 hour ago"';
    await streamText('I’ll read the gateway log for the last hour. ');
    await sleep();
    onEvent({ type: 'tool.started', runId, tool: 'terminal', preview: input, toolId: `${runId}-t1`, input });
    await sleep();
    onEvent({ type: 'tool.completed', runId, tool: 'terminal', toolId: `${runId}-t1`, preview: lines[0]!, output: lines.join('\n'), seconds: 0.3, failed: false });
    return `One scheduled job ran: **Inbox triage**, at ${spoken(41 * 60)}. It finished in 52 seconds with no errors. The healthcheck passed all 12 times, and nothing failed.\n\nInbox triage runs every 2 hours, so the next run is at about ${spoken(-79 * 60)}. This is demo mode, so the log is scripted.`;
  }

  /** Demo mode drops a prompt id it already has (D147). */
  repeatSafe(): boolean {
    return true;
  }

  async stopRun(runId: string): Promise<void> {
    this.cancels.get(runId)?.();
  }

  async commands(): Promise<SlashCommand[]> {
    return [
      { name: 'tidy', description: 'Your own command: clear caches older than a week', own: true },
      { name: 'help', description: 'What this gateway can do', own: false },
      { name: 'usage', description: 'Tokens and cost for this chat', own: false },
    ];
  }

  async runCommand(_sessionId: string, name: string): Promise<CommandResult> {
    if (name === 'tidy') return { kind: 'send', message: 'Clear caches older than a week.', display: '/tidy' };
    if (name === 'usage') return { kind: 'output', text: 'Demo mode: no tokens used. On your own gateway this shows the chat’s tokens and cost.' };
    if (name === 'help') return { kind: 'output', text: 'Demo mode. Type / to see the commands your own gateway accepts.' };
    throw new Error(`/${name} is not a command on this gateway.`);
  }

  /** The demo agent takes every note while a reply runs. */
  async steer(runId: string): Promise<'accepted' | 'ended'> {
    return this.cancels.has(runId) ? 'accepted' : 'ended';
  }

  async resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void> {
    const resolve = this.pending.get(approval.runId);
    if (!resolve) throw new Error('This approval is no longer pending.');
    this.pending.delete(approval.runId);
    resolve(choice);
  }

  async answerPrompt(prompt: PromptRequest, answer: PromptAnswer): Promise<void> {
    const resolve = this.asked.get(prompt.requestId);
    if (!resolve) throw new Error('This question is no longer open.');
    this.asked.delete(prompt.requestId);
    resolve(answer);
  }

  async listModels(): Promise<ModelList> {
    const choices: ModelChoice[] = [
      ...['demo-large', 'demo-small'].map((model) => ({
        model,
        provider: 'demo',
        providerName: 'Demo models',
        current: model === this.model && this.provider === 'demo',
        price: model === 'demo-small' ? 'Free' : '$3 in · $15 out',
      })),
      { model: 'demo-reasoner', provider: 'demo-two', providerName: 'Second demo provider', current: this.model === 'demo-reasoner', price: '$1 in · $4 out' },
    ];
    return { model: this.model, provider: this.provider, choices, forChat: true };
  }

  /** Scripted context figures: a little fuller with every message, until compressed. */
  private usageOf(session: DemoSession): ContextUsage {
    const max = 128000;
    const used = Math.min(max, 9000 + (session.messages.length - (session.compressedAt ?? 0)) * 4200);
    return { used, max, percent: Math.round((used / max) * 1000) / 10, cacheHitPct: 71 };
  }

  async contextUsage(sessionId: string): Promise<ContextUsage | null> {
    const session = this.sessions.find((s) => s.summary.id === sessionId);
    return session ? this.usageOf(session) : null;
  }

  async compress(sessionId: string): Promise<CompressResult> {
    const session = this.sessions.find((s) => s.summary.id === sessionId);
    if (!session) return { ok: false, message: 'That chat is gone.' };
    session.compressedAt = session.messages.length;
    return { ok: true, usage: this.usageOf(session) };
  }

  async getEffort(sessionId: string): Promise<EffortReading | null> {
    const own = this.efforts.get(sessionId);
    return own ? { level: own, scope: 'chat' } : { level: 'medium', scope: 'default' };
  }

  async setEffort(sessionId: string, effort: Effort): Promise<void> {
    this.efforts.set(sessionId, effort);
  }

  async setModel(_sessionId: string, choice: Pick<ModelChoice, 'model' | 'provider'>): Promise<{ needsConfirm?: string; warning?: string }> {
    this.model = choice.model;
    this.provider = choice.provider;
    return {};
  }

  async diagnose(): Promise<CheckStep[]> {
    return [{ id: 'live', label: 'Demo mode', status: 'ok', detail: 'No gateway is contacted in demo mode.' }];
  }

  private find(id: string): DemoSession {
    const session = this.sessions.find((s) => s.summary.id === id);
    if (!session) throw new Error(`Unknown demo session ${id}`);
    return session;
  }
}
