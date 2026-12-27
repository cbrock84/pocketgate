/*
  Drive the web preview through demo mode: open the demo, start a chat, hold to allow the
  command, and wait for the reply. Exits 1 on any failed step or page error.

    node .claude/skills/verify/drive.cjs [distDir] [shotsDir] [light|dark]
*/
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const [dist = '/tmp/pocketgate-web/dist', shots = '/tmp/pocketgate-shots', colorScheme = 'light'] = process.argv.slice(2);
const index = path.join(dist, 'index.html');
if (!fs.existsSync(index)) { console.error(`${index} is missing; run web-preview.sh first`); process.exit(2); }
fs.mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(req.url.split('?')[0]));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = index;
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 402, height: 874 }, colorScheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const step = async (name, run) => {
    await run();
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
    console.log(`ok    ${name}`);
  };
  try {
    await step('1-welcome', async () => {
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.getByText('Try the demo').waitFor({ timeout: 20000 });
    });
    await step('2-chats', async () => {
      await page.getByText('Try the demo').click();
      await page.getByText('Nightly backup check').first().waitFor();
    });
    const allow = page.getByText('Hold to allow once');
    await step('3-approval', async () => {
      await page.getByLabel('New chat').first().click();
      await page.getByPlaceholder(/message/i).first().fill('The server feels sluggish. Can you take a look?');
      await page.getByLabel('Send', { exact: true }).click();
      await allow.waitFor();
      // The sheet springs in; a hold that starts while it moves is let go.
      await page.waitForTimeout(1500);
    });
    await step('4-allowed', async () => {
      const box = await allow.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(1500);
      await page.mouse.up();
      await page.getByText(/The disk is now 76% full/).first().waitFor();
    });
  } catch (e) {
    errors.push(e.message);
    await page.screenshot({ path: path.join(shots, 'failed.png') });
  }
  await browser.close();
  server.close();
  if (errors.length) { console.error(`FAIL\n${errors.join('\n')}`); process.exit(1); }
  console.log(`Passed. Screenshots in ${shots}`);
})();
