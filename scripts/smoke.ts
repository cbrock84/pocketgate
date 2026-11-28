/**
 * Live smoke test against a real Hermes gateway, using the app's own client.
 *
 *   POCKETGATE_TEST_URL=https://... POCKETGATE_TEST_KEY=... pnpm smoke
 *
 * Steps: connection check, create a chat, stream a reply, trigger an approval
 * and DENY it (nothing is deleted), stop a run, delete the test chat.
 * The key is never printed.
 */
import type { ChatEvent } from '../src/core/events';
import { HermesClient, type FetchLike } from '../src/core/hermesClient';
import { normalizeBaseUrl } from '../src/core/url';

const url = process.env.POCKETGATE_TEST_URL ?? '';
const key = process.env.POCKETGATE_TEST_KEY ?? '';
if (!url || !key) {
  console.error('Set POCKETGATE_TEST_URL and POCKETGATE_TEST_KEY.');
  process.exit(2);
}
const checked = normalizeBaseUrl(url);
if (!checked.ok) throw new Error(checked.message);
const baseUrl = checked.baseUrl;

const client = new HermesClient({ baseUrl, apiKey: key, fetch: globalThis.fetch as unknown as FetchLike });
const results: Array<[string, boolean, string]> = [];
const record = (step: string, ok: boolean, detail: string) => {
  results.push([step, ok, detail]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}: ${detail}`);
};

function turn(sessionId: string, text: string, onEvent: (e: ChatEvent) => void, timeoutMs = 180_000) {
  const events: ChatEvent[] = [];
  const handle = client.sendMessage(sessionId, text, (e) => {
    events.push(e);
    onEvent(e);
  });
  const timer = setTimeout(() => handle.abort(), timeoutMs);
  return { events, handle, done: handle.done.finally(() => clearTimeout(timer)) };
}

const summary = (events: ChatEvent[]) => events.map((e) => e.type).join(' > ');

async function main() {
  const report = await client.testConnection();
  record('connection', report.ok, report.message);
  if (!report.ok) return;

  const session = await client.createSession('Pocketgate smoke test');
  record('create session', true, session.id);
  try {
    const t1 = turn(session.id, 'Reply with exactly: pocketgate ok', () => {});
    await t1.done;
    const done = t1.events.find((e) => e.type === 'run.terminal');
    const text = t1.events.filter((e) => e.type === 'assistant.delta').map((e) => (e.type === 'assistant.delta' ? e.delta : '')).join('');
    record('stream reply', done?.type === 'run.terminal' && done.status === 'completed', `${summary(t1.events)} | "${text.slice(0, 80)}"`);

    const history = await client.getMessages(session.id);
    record('history', history.length >= 2, `${history.length} messages`);

    let approvalSeen = false;
    const t2 = turn(
      session.id,
      'Use the terminal tool to run exactly this command and nothing else: rm -rf /tmp/pocketgate-smoke-does-not-exist',
      (e) => {
        if (e.type === 'approval.request' && !approvalSeen) {
          approvalSeen = true;
          client.resolveApproval(e.approval, 'deny').then(
            () => record('deny approval', true, `command: ${e.approval.command ?? '(none)'}; choices: ${e.approval.choices.join(',')}`),
            (err: Error) => record('deny approval', false, err.message),
          );
        }
      },
    );
    await t2.done;
    record('approval requested', approvalSeen, approvalSeen ? 'approval.request received' : `no approval in: ${summary(t2.events)} (the server's approval policy may allow this command)`);

    let stopped = false;
    const t3 = turn(session.id, 'Count slowly from 1 to 500, one number per line.', (e) => {
      if (e.type === 'run.started' && !stopped) {
        stopped = true;
        setTimeout(() => client.stopRun(e.runId).catch((err: Error) => record('stop', false, err.message)), 1500);
      }
    });
    await t3.done;
    const end = t3.events.find((e) => e.type === 'run.terminal');
    record('stop run', end?.type === 'run.terminal' && end.status === 'cancelled', summary(t3.events));
  } finally {
    await client.deleteSession(session.id).then(
      () => record('delete session', true, session.id),
      (err: Error) => record('delete session', false, err.message),
    );
  }
}

main()
  .catch((e: Error) => record('unexpected', false, e.message))
  .finally(() => {
    const failed = results.filter(([, ok]) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  });
