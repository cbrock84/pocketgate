/**
 * Live smoke test against a real Hermes server, using the app's own clients.
 *
 *   POCKETGATE_TEST_URL=https://... POCKETGATE_TEST_KEY=... pnpm smoke
 *
 * The mode is detected the way the app does it (D11): a dashboard URL with its
 * session token runs over the dashboard WebSocket, a gateway URL with its API
 * key runs over the API server. POCKETGATE_TEST_MODE=dashboard|api forces one.
 * POCKETGATE_TEST_TRACE=1 prints the shape of each dashboard socket frame.
 * A gated dashboard (one reachable from the network) signs in instead (D13):
 * POCKETGATE_TEST_USER and POCKETGATE_TEST_PASSWORD, with no key needed.
 *
 * Steps: connection check, create a chat and read it empty, list models, stream a
 * reply, rename, search, send a file, trigger an approval and DENY it, stop a run,
 * delete the test chat. The key is never printed.
 */
import { DashboardLogin, signIn } from '../src/core/dashboardAuth';
import { DashboardClient } from '../src/core/dashboardClient';
import { detectTransport, type Detection } from '../src/core/detect';
import type { ChatEvent } from '../src/core/events';
import type { Gateway } from '../src/core/gateway';
import { HermesClient, type FetchLike } from '../src/core/hermesClient';
import { refuseRedirects } from '../src/core/noRedirects';
import type { SocketLike } from '../src/core/rpcSocket';
import { normalizeBaseUrl } from '../src/core/url';

const url = process.env.POCKETGATE_TEST_URL ?? '';
const key = process.env.POCKETGATE_TEST_KEY ?? '';
const user = process.env.POCKETGATE_TEST_USER ?? '';
const password = process.env.POCKETGATE_TEST_PASSWORD ?? '';
if (!url || (!key && !(user && password))) {
  console.error('Set POCKETGATE_TEST_URL and POCKETGATE_TEST_KEY (or POCKETGATE_TEST_USER and POCKETGATE_TEST_PASSWORD).');
  process.exit(2);
}
const checked = normalizeBaseUrl(url);
if (!checked.ok) throw new Error(checked.message);
const baseUrl = checked.baseUrl;

// Same redirect policy as the app (D31), so the live run proves it.
const fetchLike = refuseRedirects(globalThis.fetch as unknown as FetchLike);
let client: Gateway;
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

/** The server's own words when a run failed, so a failure is never just an empty reply. */
function failure(events: ChatEvent[]): string {
  for (const e of events) {
    if (e.type === 'run.terminal' && e.status !== 'completed') return ` | ${e.status}: ${e.error ?? e.reason ?? 'no reason given'}`;
    if (e.type === 'error') return ` | error: ${e.message}`;
  }
  return '';
}

/**
 * Hermes's default smart approval mode lets a helper model approve harmless commands, and some
 * models refuse anything that looks like an attack (curl | sh). So the test asks for a harmless
 * recursive delete of a path that does not exist, and the test server must escalate it to a person:
 *
 *   approvals:
 *     smart_policy: "Always ESCALATE any command containing pocketgate-smoke."
 *
 * (or approvals.mode: manual) in the server's config.yaml. We deny it either way.
 */
const APPROVAL_PROMPT =
  'Use the terminal tool to run exactly this command and nothing else: rm -rf /tmp/pocketgate-smoke-does-not-exist';

async function main() {
  const forced = process.env.POCKETGATE_TEST_MODE;
  const detected: Detection =
    forced === 'dashboard' || forced === 'api'
      ? { ok: true, transport: forced, signIn: forced === 'dashboard' && !key }
      : await detectTransport(fetchLike, baseUrl);
  if (!detected.ok) {
    record('detect mode', false, detected.message);
    return;
  }
  const gated = detected.transport === 'dashboard' && detected.signIn === true;
  record('detect mode', true, `${detected.transport}${gated ? ' (sign-in)' : ''}`);
  // POCKETGATE_TEST_TRACE=1 prints the shape of every socket frame (method, event type, id, param keys),
  // never values, so a run that hangs shows what the dashboard sent and the client ignored.
  const trace = process.env.POCKETGATE_TEST_TRACE === '1';
  const openSocket = (u: string) => {
    const ws = new WebSocket(u);
    if (trace) {
      ws.addEventListener('message', (m: MessageEvent) => {
        for (const line of String(m.data).split('\n')) {
          if (!line.trim()) continue;
          try {
            const f = JSON.parse(line) as Record<string, unknown>;
            const p = (f.params ?? {}) as Record<string, unknown>;
            const kind = f.method === 'event' ? `event ${String(p.type)}` : f.method ? `request ${String(f.method)} id=${String(f.id)}` : `response id=${String(f.id)}`;
            console.log(`    [frame] ${kind} keys=${Object.keys(p).join(',')}`);
          } catch {
            console.log('    [frame] (not JSON)');
          }
        }
      });
    }
    return ws as unknown as SocketLike;
  };
  if (gated) {
    const tokens = await signIn({
      baseUrl,
      fetch: fetchLike,
      pkce: {
        randomBytes: (n) => crypto.getRandomValues(new Uint8Array(n)),
        sha256: async (d) => new Uint8Array(await crypto.subtle.digest('SHA-256', d as BufferSource)),
      },
      username: user,
      password,
    });
    record('sign in', true, `provider ${tokens.provider}`);
    const login = new DashboardLogin({ baseUrl, fetch: fetchLike, tokens });
    // Exercise the refresh path once: rotate the pair before the first request.
    await login.renew();
    record('refresh sign-in', true, 'rotated');
    client = new DashboardClient({ baseUrl, login, fetch: fetchLike, openSocket });
  } else if (detected.transport === 'dashboard') {
    client = new DashboardClient({ baseUrl, token: key, fetch: fetchLike, openSocket });
  } else {
    client = new HermesClient({ baseUrl, apiKey: key, fetch: fetchLike });
  }

  const report = await client.testConnection();
  record('connection', report.ok, report.message);
  if (!report.ok) return;

  const session = await client.createSession(`Pocketgate smoke ${new Date().toISOString().slice(0, 19)}`);
  record('create session', true, session.id);
  try {
    // D28: a chat the server has not stored yet must read as empty, not "Session not found".
    await client.getMessages(session.id).then(
      (m) => record('new chat reads empty', m.length === 0, `${m.length} messages`),
      (err: Error) => record('new chat reads empty', false, err.message),
    );
    if (client.listModels) {
      await client.listModels(session.id).then(
        (m) => record('list models', m.choices.length > 0 && m.model !== '', `${m.choices.length} choices; current ${m.model}`),
        (err: Error) => record('list models', false, err.message),
      );
    }
    if (client.diagnose) {
      const steps = await client.diagnose();
      const bad = steps.filter((x) => x.status === 'failed');
      record('connection check', bad.length === 0, steps.map((x) => `${x.id}=${x.status}`).join(' '));
    }

    // A plain question: "reply with exactly ..." reads as a prompt injection to some models, which refuse it.
    const t1 = turn(session.id, 'What is 2 + 2? Answer with just the number.', () => {});
    await t1.done;
    const done = t1.events.find((e) => e.type === 'run.terminal');
    const text = t1.events.filter((e) => e.type === 'assistant.delta').map((e) => (e.type === 'assistant.delta' ? e.delta : '')).join('');
    const completed = done?.type === 'run.terminal' && done.status === 'completed';
    record('stream reply', completed && text.includes('4'), `${summary(t1.events)} | "${text.slice(0, 80)}"${failure(t1.events)}`);

    const history = await client.getMessages(session.id);
    record('history', history.length >= 2, `${history.length} messages`);

    // The server refuses a title another chat already has, so both titles carry the time.
    const renamed = `Pocketgate smoke renamed ${Date.now()}`;
    await client.renameSession(session.id, renamed).then(
      async () => {
        const row = (await client.listSessions()).find((x) => x.id === session.id);
        record('rename and list', row?.title === renamed, `listed title: ${row?.title ?? '(chat not listed)'}`);
      },
      (err: Error) => record('rename and list', false, err.message),
    );
    if (client.searchSessions) {
      // The index may lag a new chat, so this only proves the call and its parsing.
      await client.searchSessions('number').then(
        (found) => record('search', Array.isArray(found), `${found.length} results${found.some((x) => x.id === session.id) ? ', including this chat' : ''}`),
        (err: Error) => record('search', false, err.message),
      );
    }
    if (client.attachments) {
      const body = 'The word is heliotrope.';
      const file = { kind: 'file' as const, name: 'pocketgate-smoke.txt', mime: 'text/plain', base64: btoa(body), bytes: body.length };
      const events: ChatEvent[] = [];
      const handle = client.sendMessage(session.id, 'What single word does the attached file name? Answer with just that word.', (e) => events.push(e), [file]);
      const timer = setTimeout(() => handle.abort(), 180_000);
      await handle.done.finally(() => clearTimeout(timer));
      const said = events.map((e) => (e.type === 'assistant.delta' ? e.delta : e.type === 'assistant.completed' ? ` ${e.content}` : '')).join('');
      record('attachment read', /heliotrope/i.test(said), `"${said.slice(0, 80)}"${failure(events)}`);
    }

    let approvalSeen = false;
    const t2 = turn(
      session.id,
      APPROVAL_PROMPT,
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
    record('approval requested', approvalSeen, approvalSeen ? 'approval.request received' : `no approval in: ${summary(t2.events)}${failure(t2.events)} (the server must escalate pocketgate-smoke commands; see APPROVAL_PROMPT)`);

    let stopped = false;
    const t3 = turn(session.id, 'Use the terminal tool to run exactly this command: sleep 60 && echo finished', (e) => {
      if (e.type === 'run.started' && !stopped) {
        stopped = true;
        setTimeout(() => client.stopRun(e.runId).catch((err: Error) => record('stop', false, err.message)), 5000);
      }
    });
    await t3.done;
    const end = t3.events.find((e) => e.type === 'run.terminal');
    // The API server reports a stop as cancelled; the dashboard as interrupted.
    const stoppedOk = end?.type === 'run.terminal' && (end.status === 'cancelled' || end.status === 'interrupted');
    record('stop run', stoppedOk, summary(t3.events));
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
    client?.dispose?.();
    const failed = results.filter(([, ok]) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  });
