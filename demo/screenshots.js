// SPDX-License-Identifier: MIT
// Retake the README screenshots from the demo (invented sample blogs).
// Run: python3 demo/build_demo.py && node demo/screenshots.js
// Needs Playwright (npm i -D playwright) or playwright-core with CHROME_PATH set.
const path = require('path');
let pw;
try { pw = require('playwright'); } catch { pw = require(path.join(__dirname, '..', 'android-app', 'node_modules', 'playwright-core')); }
const DEMO = 'file://' + path.join(__dirname, 'dist', 'index.html');
const OUT = path.join(__dirname, '..', 'screenshots');

(async () => {
  const browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const shot = async (page, name, hash, opts = {}) => {
    await page.goto('about:blank'); await page.goto(DEMO + hash); await page.waitForTimeout(2500);  // pictures load lazily
    await page.evaluate(() => document.getElementById('mf-demo')?.remove());   // the demo's notice bar
    if (opts.before) { await opts.before(page); await page.waitForTimeout(600); }
    await page.screenshot({ path: path.join(OUT, name), clip: opts.clip });
  };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(DEMO + '#/home'); await page.waitForTimeout(1200);
  // favourite two posts (heart) and mark one read, so Saved and the read tick have something to show
  const stars = page.locator('button.star'); for (const i of [0, 3]) await stars.nth(i).click();
  // mark a post in the second card read: the first card is dynomight's pinned post, which stays on top only while unread
  await page.locator('.fr-blog').nth(1).locator('button.read').first().click();
  await shot(page, '1-today.png', '#/home');
  const first = await page.evaluate(() => document.querySelector('a.fr-t').getAttribute('href'));
  await shot(page, '3-reader.png', first);
  await shot(page, '4-blogs.png', '#/blogs');
  await shot(page, '5-saved.png', '#/saved');
  const feed = await page.evaluate(() => document.querySelector('a[href^="#/feed/"]')?.getAttribute('href'));
  await shot(page, '6-blog-page.png', feed || '#/blogs');
  await shot(page, '2-today-light.png', '#/settings', { before: async p => {
    await p.getByRole('button', { name: 'Light', exact: true }).click();
    await p.goto('about:blank'); await p.goto(DEMO + '#/home'); await p.waitForTimeout(1000);
    await p.evaluate(() => document.getElementById('mf-demo')?.remove());
  } });
  await ctx.close();
  const phone = await browser.newContext({ ...pw.devices['Pixel 7'] });
  const pp = await phone.newPage();
  await shot(pp, '7-phone.png', '#/home');
  await browser.close();
  console.log('screenshots written to', OUT);
})();
