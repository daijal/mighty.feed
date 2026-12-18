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
  // Pick a view the way a new user does: the "How much should each post show?" card on Today.
  const pick = async (page, view) => {
    await page.goto('about:blank'); await page.goto(DEMO + '#/settings'); await page.waitForTimeout(600);
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark', exact: true }).click();
    const adv = page.locator('.fr-adv-toggle input');   // List is only offered with Advanced settings on
    if (view === 'List' && !(await adv.isChecked())) await adv.check();
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: view, exact: true }).click();
    if (view === 'List') await adv.uncheck();
    await page.waitForTimeout(300);
  };
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  // first start: the view chooser, before anything is picked
  await shot(page, '8-pick-a-view.png', '#/home', { clip: { x: 0, y: 0, width: 1280, height: 600 } });
  await page.locator('.fr-chooser-opt', { hasText: 'Magazine' }).click(); await page.waitForTimeout(600);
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
  await pick(page, 'List');
  await shot(page, '9-view-titles.png', '#/home');
  await pick(page, 'dynomight');
  // Minimal hides everything but "Title (5m)": point at one post to show its preview card
  await shot(page, '10-view-minimal.png', '#/home', { before: p => p.locator('.fr-min .fr-t').nth(2).hover().then(() => p.waitForTimeout(500)) });
  // Advanced settings opened, with a custom profile started from Minimal
  await shot(page, '13-advanced-settings.png', '#/settings', { before: async p => {
    await p.getByText('Advanced settings', { exact: false }).first().click(); await p.waitForTimeout(300);
    await p.locator('.fr-advanced').scrollIntoViewIfNeeded(); await p.evaluate(() => scrollBy(0, -120));
  } });
  await ctx.close();
  const phone = await browser.newContext({ ...pw.devices['Pixel 7'] });
  const pp = await phone.newPage();
  await shot(pp, '11-phone-pick-a-view.png', '#/home');
  await pp.locator('.fr-chooser-opt', { hasText: 'Magazine' }).click(); await pp.waitForTimeout(800);
  await shot(pp, '7-phone.png', '#/home');
  // Minimal on a phone: tap a post's (5m) and its preview opens in place
  await pick(pp, 'dynomight');
  await shot(pp, '12-phone-preview.png', '#/home', { before: p => p.locator('button.fr-len').nth(1).tap() });
  await browser.close();
  console.log('screenshots written to', OUT);
})();
