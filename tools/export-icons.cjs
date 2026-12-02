/**
 * Rasterizes assets/brand/*.svg into the PNGs app.json points at.
 * Needs Playwright with Chromium on the machine; it is not a project dependency
 * because the icons change rarely. Run: node tools/export-icons.cjs
 * The ink texture is an SVG filter with fixed seeds, so output is repeatable.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..', 'assets');
const jobs = [
  // [source svg, output png, size, opaque background or null for transparent]
  ['icon.svg', 'icon.png', 1024, '#14112A'],
  ['android-foreground.svg', 'android-icon-foreground.png', 512, null],
  ['android-monochrome.svg', 'android-icon-monochrome.png', 432, null],
  ['icon-small.svg', 'favicon.png', 48, '#14112A'],
];

(async () => {
  const browser = await chromium.launch();
  for (const [src, out, size, bg] of jobs) {
    const svg = fs.readFileSync(path.join(root, 'brand', src), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `);
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<body style="margin:0;background:${bg || 'transparent'}">${svg}</body>`);
    await page.screenshot({ path: path.join(root, out), omitBackground: !bg });
    await page.close();
  }
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  await page.setContent('<body style="margin:0;background:#14112A"></body>');
  await page.screenshot({ path: path.join(root, 'android-icon-background.png') });
  await browser.close();
})();
