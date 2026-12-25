/*
  Drive phone.html in a touch-enabled Chromium against a real gate on localhost.

    node gate/tests/page.cjs [gateDir]

  Needs Playwright with Chromium, which the repo doesn't install, so CI doesn't run this.
  Exits 1 if a check fails.
*/
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const gateDir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const ALLOW = 'button[data-act=allow]', DENY = 'button[data-act=deny]';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const freePort = () => new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

async function startGate() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-page-')), port = await freePort(), base = `http://127.0.0.1:${port}`;
  const proc = spawn('python3', [path.join(gateDir, 'pocketgate_gate.py'), '--port', String(port)], { env: { ...process.env, POCKETGATE_GATE_HOME: home }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { await sleep(50); } }
  const token = fs.readFileSync(path.join(home, 'token'), 'utf8').trim();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => (await fetch(base + url, { method, headers, body: body && JSON.stringify(body) })).json();
  const waits = new AbortController();
  return {
    base, token,
    // Like the hook: post a request, then keep waiting on it.
    async ask(summary, extra) {
      const { id } = await call('POST', '/v1/requests', { source: 'Claude Code', tool: 'Bash', summary, cwd: '/repo', ...extra });
      fetch(`${base}/v1/requests/${id}/wait?timeout=50`, { headers, signal: waits.signal }).catch(() => {});
      return id;
    },
    decide: (id, decision) => call('POST', `/v1/requests/${id}/decision`, { decision }),
    state: async (id) => (await call('GET', `/v1/requests/${id}/wait?timeout=0`)).state,
    stop: () => new Promise((done) => { waits.abort(); proc.on('exit', () => { fs.rmSync(home, { recursive: true }); done(); }); proc.kill(); }),
  };
}

async function openPhone(browser, gate) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${gate.base}/#t=${gate.token}`);
  const middle = async (selector, n = 0) => { const b = await page.locator(selector).nth(n).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const touch = (type, ...points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  const press = async (at, ms) => { await touch('touchStart', at); await sleep(ms); await touch('touchEnd'); };
  // Wait for the cards, then let the page settle: it ignores a press right after it redraws.
  const cards = async (n) => { await page.waitForFunction((want) => document.querySelectorAll('.card[data-id]').length === want, n); await sleep(600); };
  return { context, page, errors, middle, touch, press, cards, note: () => page.locator('#note').innerText({ timeout: 1000 }) };
}

const checks = {
  async 'a short tap on Allow leaves the request waiting'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    await phone.press(await phone.middle(ALLOW), 200); await sleep(800);
    assert.equal(await gate.state(id), 'pending');
  },
  async 'a steady press allows'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    await phone.press(await phone.middle(ALLOW), 750); await sleep(400);
    assert.equal(await gate.state(id), 'allow');
  },
  async 'a press ends when a second finger lands'(gate, phone) {
    const one = await gate.ask('one'), two = await gate.ask('two'); await phone.cards(2);
    const a = await phone.middle(ALLOW, 0), b = await phone.middle(ALLOW, 1);
    await phone.touch('touchStart', a); await phone.touch('touchStart', a, b); await sleep(150); await phone.touch('touchEnd'); await sleep(900);
    await phone.touch('touchStart', a); await phone.touch('touchStart', a, { x: a.x + 30, y: a.y }); await sleep(900); await phone.touch('touchEnd');
    assert.deepEqual([await gate.state(one), await gate.state(two)], ['pending', 'pending']);
  },
  async 'a press ends when the finger slides off the button'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    const from = await phone.middle(ALLOW);
    for (const to of [await phone.middle(DENY), await phone.middle('.card pre')]) {
      await phone.touch('touchStart', from); await sleep(80); await phone.touch('touchMove', to); await sleep(800); await phone.touch('touchEnd');
      assert.equal(await gate.state(id), 'pending');
    }
    await phone.page.mouse.move(from.x, from.y); await phone.page.mouse.down(); await sleep(80);
    await phone.page.mouse.move(from.x, from.y - 120, { steps: 4 }); await sleep(800); await phone.page.mouse.up();
    assert.equal(await gate.state(id), 'pending');
  },
  async 'a small wobble does not end a press'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    const { x, y } = await phone.middle(ALLOW);
    await phone.touch('touchStart', { x, y });
    for (let i = 1; i <= 7; i++) { await sleep(100); await phone.touch('touchMove', { x: x + (i % 2) * 6, y: y - (i % 3) * 4 }); }
    await phone.touch('touchEnd'); await sleep(400);
    assert.equal(await gate.state(id), 'allow');
  },
  async 'the keyboard allows only while Enter is held on the button'(gate, phone) {
    const { keyboard } = phone.page;
    const id = await gate.ask('one'); await phone.cards(1);
    await phone.page.focus(ALLOW); await keyboard.down('Enter'); await sleep(80);
    await phone.page.evaluate(() => document.activeElement.blur()); await sleep(800); await keyboard.up('Enter');
    assert.equal(await gate.state(id), 'pending');
    await phone.page.focus(ALLOW); await keyboard.down('Enter'); await sleep(750); await keyboard.up('Enter'); await sleep(400);
    assert.equal(await gate.state(id), 'allow');
  },
  async 'a new request does not end a press'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    let polls = 0; await phone.page.route('**/v1/requests', async (route) => { polls++; const response = await route.fetch(); await sleep(250); await route.fulfill({ response }); });
    await gate.ask('two'); await phone.page.waitForRequest('**/v1/requests');
    await phone.press(await phone.middle(ALLOW), 750); await sleep(400);
    assert.ok(polls > 0); assert.equal(await gate.state(id), 'allow');
  },
  async 'a double tap on Deny answers one request'(gate, phone) {
    const one = await gate.ask('one'), two = await gate.ask('two'); await phone.cards(2);
    const at = await phone.middle(DENY);
    await phone.press(at, 40); await sleep(250); await phone.press(at, 40); await sleep(500);
    assert.deepEqual([await gate.state(one), await gate.state(two)], ['deny', 'pending']);
    await sleep(300); await phone.press(await phone.middle(DENY), 40); await sleep(400);
    assert.equal(await gate.state(two), 'deny');
  },
  async 'an answer that came too late says so'(gate, phone) {
    const id = await gate.ask('one'); await phone.cards(1);
    await phone.page.route('**/v1/requests', async (route) => { await sleep(1500); await route.continue().catch(() => {}); });
    await gate.decide(id, 'deny');
    await phone.press(await phone.middle(ALLOW), 750); await sleep(2500);
    assert.match(await phone.note(), /already denied/i);
  },
  async 'an answer that could not be sent says so'(gate, phone) {
    await gate.ask('one'); await phone.cards(1);
    await phone.page.route('**/decision', (route) => route.fulfill({ status: 500, body: '{}' }));
    await phone.press(await phone.middle(DENY), 40); await sleep(1000);
    assert.match(await phone.note(), /could not send/i);
  },
  async 'a new token brings the list back'(gate, phone) {
    const { page } = phone;
    await page.waitForFunction(() => /Nothing waits/.test(document.getElementById('status').innerText));
    let refuse = true; await page.route('**/v1/requests', (route) => (refuse ? route.fulfill({ status: 401, body: '{}' }) : route.continue()));
    await page.waitForSelector('#tok');
    await page.fill('#tok', 'half a tok'); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await page.inputValue('#tok'), 'half a tok');
    refuse = false; await page.fill('#tok', `${gate.base}/#t=${gate.token}`); await page.click('#save'); await sleep(600);
    assert.equal(await page.locator('#tok').count(), 0);
    assert.match(await page.innerText('#status'), /Nothing waits/);
  },
  async 'every input field is shown, as text'(gate, phone) {
    const markup = '<img src=x onerror=window.pwn=1>';
    await gate.ask(markup, { tool: markup, cwd: markup, session: markup, fields: [['content', `${markup}\nline two`], [markup, 'v']] }); await phone.cards(1);
    const text = await phone.page.innerText('.card');
    assert.match(text, /content/); assert.match(text, /line two/);
    assert.equal(await phone.page.locator('.card img').count(), 0); assert.equal(await phone.page.evaluate(() => typeof window.pwn), 'undefined');
  },
  async 'hidden characters are marked'(gate, phone) {
    await gate.ask('rm -rf /\u00a0tmp', { fields: [['note', 'a\u202eb']] }); await phone.cards(1);
    const text = await phone.page.innerText('.card');
    assert.match(text, /⟨U\+00A0⟩/); assert.match(text, /⟨U\+202E⟩/); assert.match(text, /2 hidden characters/);
  },
  async 'a text longer than its box says there is more'(gate, phone) {
    await gate.ask('short', { fields: [['content', 'line\n'.repeat(200)]] }); await phone.cards(1);
    assert.deepEqual(await phone.page.locator('.card .more').evaluateAll((all) => all.map((e) => !e.hidden)), [false, true]);
  },
};

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, check] of Object.entries(checks)) {
    const gate = await startGate(), phone = await openPhone(browser, gate);
    try {
      await check(gate, phone); assert.deepEqual(phone.errors, []);
      console.log(`ok    ${name}`);
    } catch (e) {
      failed++; console.log(`FAIL  ${name}: ${e.message.split('\n').filter(Boolean).slice(0, 8).join(' ').slice(0, 220)}`);
    }
    await phone.context.close(); await gate.stop();
  }
  await browser.close();
  console.log(failed ? `${failed} failed` : 'All page checks passed');
  process.exit(failed ? 1 : 0);
})();
