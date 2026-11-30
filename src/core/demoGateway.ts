/**
 * Offline demo gateway.
 *
 * App Review cannot reach anyone's Hermes server, so the app ships a demo
 * that drives the real chat UI with scripted events: streaming text, a tool
 * card, and an approval prompt that waits for the person's choice. Nothing
 * here touches the network. Every reply is labeled as a demo in the UI.
 */

import type { ApprovalChoice, ApprovalRequest, ChatEvent } from './events';
import { demoServer } from './demoServer';
import type { ConnectionReport, Gateway, HistoryMessage, SessionSummary, StreamHandle } from './gateway';
import type { ServerSource } from './serverStats';

export interface DemoOptions {
  /** Milliseconds between scripted steps. Tests pass 0. */
  stepMs?: number;
  now?: () => number;
}

interface DemoSession {
  summary: SessionSummary;
  messages: HistoryMessage[];
  turns: number;
}

class Cancelled extends Error {}

const SEED: Array<{ title: string; messages: Array<[HistoryMessage['role'], string, string?]> }> = [
  {
    title: 'Nightly backup check',
    messages: [
      ['user', 'Did last night’s backup finish?'],
      ['tool', 'restic snapshots --latest 1\n2026-11-28 03:00  host=homelab  1.2 GiB', 'terminal'],
      ['assistant', 'Yes. The latest snapshot finished at 3:00 AM and is 1.2 GiB.'],
    ],
  },
  {
    title: 'Summarize open PRs',
    messages: [
      ['user', 'Summarize my open pull requests.'],
      [
        'assistant',
        'You have **two** open pull requests, and neither has failing checks:\n\n1. **Bump `expo` to 58.1**: dependency update, ready to merge.\n2. **Fix README typos**: waiting on review.',
      ],
    ],
  },
];

export class DemoGateway implements Gateway {
  readonly kind = 'demo' as const;
  private readonly stepMs: number;
  private readonly now: () => number;
  private sessions: DemoSession[] = [];
  private nextId = 1;
  private pending = new Map<string, (choice: ApprovalChoice) => void>();
  private cancels = new Map<string, () => void>();
  readonly server: ServerSource;

  constructor(options: DemoOptions = {}) {
    this.stepMs = options.stepMs ?? 350;
    this.now = options.now ?? (() => Date.now() / 1000);
    this.server = demoServer(this.now);
    SEED.forEach((seed, i) => {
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
  }

  async testConnection(): Promise<ConnectionReport> {
    return { ok: true, features: {}, missing: [], message: 'Demo mode. No server is contacted.' };
  }

  async listSessions(): Promise<SessionSummary[]> {
    return [...this.sessions]
      .sort((a, b) => (b.summary.lastActive ?? 0) - (a.summary.lastActive ?? 0))
      .map((s) => ({ ...s.summary }));
  }

  async createSession(title?: string): Promise<SessionSummary> {
    const session: DemoSession = {
      summary: { id: `demo-${this.nextId++}`, title: title ?? null, preview: null, lastActive: this.now(), messageCount: 0 },
      messages: [],
      turns: 0,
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

  async getMessages(sessionId: string): Promise<HistoryMessage[]> {
    return this.find(sessionId).messages.map((m) => ({ ...m }));
  }

  sendMessage(sessionId: string, text: string, onEvent: (event: ChatEvent) => void): StreamHandle {
    const session = this.find(sessionId);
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

    const streamText = async (value: string) => {
      for (const word of value.split(/(?<= )/)) {
        await sleep();
        onEvent({ type: 'assistant.delta', runId, delta: word });
      }
    };

    session.messages.push({ id: `${sessionId}-${session.messages.length}`, role: 'user', content: text });
    if (!session.summary.title) session.summary.title = text.slice(0, 40);
    session.summary.preview = text;
    session.summary.lastActive = this.now();
    const firstTurn = session.turns === 0;
    session.turns += 1;

    const run = async () => {
      let answer: string;
      onEvent({ type: 'run.started', runId, sessionId });
      try {
        if (firstTurn) {
          await streamText('I’ll check disk usage first. ');
          await sleep();
          onEvent({ type: 'tool.started', runId, tool: 'terminal', preview: 'df -h /' });
          await sleep();
          onEvent({
            type: 'tool.completed',
            runId,
            tool: 'terminal',
            preview: 'Filesystem  Size  Used  Avail  Use%\n/dev/sda1   100G   91G   9.0G   91%',
            failed: false,
          });
          await streamText('The disk is 91% full. The pip cache is the largest item I can safely clear. ');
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
            answer = 'Done. I cleared the pip cache and freed about **6 GB**. The disk is now `85%` full.';
          }
        } else {
          answer =
            'This is demo mode, so replies are scripted. Connect your own Hermes gateway in Settings to talk to your agent.';
        }
        await streamText(answer);
        onEvent({ type: 'assistant.completed', runId, content: answer });
        session.messages.push({ id: `${sessionId}-${session.messages.length}`, role: 'assistant', content: answer });
        session.summary.messageCount = session.messages.length;
        onEvent({ type: 'run.terminal', runId, status: 'completed' });
      } catch (e) {
        if (!(e instanceof Cancelled)) throw e;
        onEvent({ type: 'run.terminal', runId, status: 'cancelled' });
      } finally {
        this.cancels.delete(runId);
        this.pending.delete(runId);
        onEvent({ type: 'done' });
      }
    };

    return { done: run(), abort: cancel };
  }

  async stopRun(runId: string): Promise<void> {
    this.cancels.get(runId)?.();
  }

  async resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void> {
    const resolve = this.pending.get(approval.runId);
    if (!resolve) throw new Error('This approval is no longer pending.');
    this.pending.delete(approval.runId);
    resolve(choice);
  }

  private find(id: string): DemoSession {
    const session = this.sessions.find((s) => s.summary.id === id);
    if (!session) throw new Error(`Unknown demo session ${id}`);
    return session;
  }
}
