// SPDX-License-Identifier: MIT
/* global window, document, location -- used inside page.evaluate, which runs in the phone's web view */
// Drives the real app on a virtual Android phone (GitHub Actions starts the
// emulator; see .github/workflows/build.yml, job "Phone test").
//
//   node android-app/test/phone/phone-test.mjs <app-debug.apk> <output folder>
//
// It installs the test copy, starts it, connects to its web view (debug builds
// allow that; release builds don't) and goes through what a person does:
// subscribe to a blog, read a post, go back, fill the app with a big library,
// make a backup file through Android's own "save" screen, restore it, and
// checks the app never crashes or shows a script error. Screenshots of every
// step land in the output folder.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '..', '..', 'package.json'));
const { chromium } = require('playwright-core');

const [apk, out = 'phone-test-output'] = process.argv.slice(2);
if (!apk) { console.error('usage: phone-test.mjs <apk> [output folder]'); process.exit(2); }
mkdirSync(out, { recursive: true });

const APP = 'io.github.daijal.mightyfeed';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const steps = [];
let shot = 0;
const screenshot = name => {
  const file = join(out, `${String(++shot).padStart(2, '0')}-${name}.png`);
  try { writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 })); } catch { /* best effort */ }
};
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    steps.push(`✅ ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
    console.log('ok  ', name);
    screenshot(name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  } catch (e) {
    steps.push(`❌ ${name}: ${String(e.message || e).split('\n')[0]}`);
    console.log('FAIL', name, '\n', e);
    screenshot('failed-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    try { writeFileSync(join(out, 'ui-at-failure.xml'), uiDump()); } catch { /* best effort */ }
    throw e;
  }
}
const pid = () => adb('shell', 'pidof', APP).trim();

// ---- Android's own screens (the "save as" and "open" pickers) -------------
function uiDump() {
  adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
  return adb('shell', 'cat', '/sdcard/ui.xml');
}
/** Taps the first on-screen element whose text matches, waiting for it to appear. */
async function tapText(re, what, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const xml = uiDump();
    for (const m of xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
      if (re.test(m[1])) {
        const x = (+m[2] + +m[4]) >> 1, y = (+m[3] + +m[5]) >> 1;
        adb('shell', 'input', 'tap', String(x), String(y));
        return m[1];
      }
    }
    await sleep(1000);
  }
  throw new Error(`couldn’t find ${what} on screen`);
}

// ---- a small blog the phone can reach (10.0.2.2 is this computer, seen from the emulator)
const day = 864e5;
const feed = `<?xml version="1.0"?><rss version="2.0"><channel><title>Phone Test Blog</title><link>http://10.0.2.2:8123/</link>
<description>A blog that only exists during the phone test</description>
${[1, 2, 3].map(i => `<item><title>Phone test post ${i}</title><link>http://10.0.2.2:8123/p${i}</link><guid>p${i}</guid>
<pubDate>${new Date(Date.now() - i * day).toUTCString()}</pubDate>
<description><![CDATA[<p>Post ${i} has a first paragraph long enough to be shown as a summary on the card.</p><p>${'More words follow here. '.repeat(80)}</p>]]></description></item>`).join('')}
</channel></rss>`;
const site = createServer((req, res) => {
  if (req.url === '/feed.xml') { res.writeHead(200, { 'Content-Type': 'application/rss+xml' }); return res.end(feed); }
  if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html><head><title>Phone Test Blog</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body>hi</body></html>'); }
  res.writeHead(404); res.end();
});
await new Promise(r => site.listen(8123, '0.0.0.0', r));

let browser, page, firstPid;
const pageErrors = [];
let failed = false;
try {
  await step('Install the test copy', async () => {
    adb('install', '-r', '-g', apk);
  });
  await step('Start the app', async () => {
    adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`);
    let sock = '';
    for (let i = 0; i < 60 && !sock; i++) {
      const p = pid();
      sock = p && adb('shell', 'cat', '/proc/net/unix').includes(`webview_devtools_remote_${p}`) ? `webview_devtools_remote_${p}` : '';
      if (!sock) await sleep(1000);
    }
    if (!sock) throw new Error('the app’s web view never appeared');
    firstPid = pid();
    adb('forward', 'tcp:9222', `localabstract:${sock}`);
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
    for (let i = 0; i < 30 && !page; i++) {
      page = browser.contexts().flatMap(c => c.pages()).find(p => /^https?:\/\/localhost/.test(p.url()));
      if (!page) await sleep(1000);
    }
    if (!page) throw new Error('couldn’t connect to the app’s page');
    page.on('pageerror', e => pageErrors.push(String(e)));
    await page.waitForSelector('#fr-main > *', { timeout: 60000 });
  });

  await step('Subscribe to a blog', async () => {
    await page.evaluate(() => { location.hash = '#/subs'; });
    const input = page.locator('input[aria-label="Blog address"]');
    await input.fill('http://10.0.2.2:8123/');
    await page.locator('button:has-text("Subscribe")').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.fr-subrow')].some(r => r.textContent.includes('Phone Test Blog')), null, { timeout: 60000 });
  });

  await step('Today shows the blog’s posts', async () => {
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForFunction(() => document.body.textContent.includes('Phone test post 1'), null, { timeout: 30000 });
  });

  await step('Open a post, then go back with Android’s back button', async () => {
    await page.locator('a:has-text("Phone test post 2")').first().click();
    await page.waitForFunction(() => location.hash.startsWith('#/post/') && document.body.textContent.includes('More words follow here'), null, { timeout: 30000 });
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await page.waitForFunction(() => !location.hash.startsWith('#/post/'), null, { timeout: 15000 });
    if (pid() !== firstPid) throw new Error('the app restarted');
  });

  await step('Fill the app with a big library (130 blogs, 13,000 posts)', async () => {
    // Built inside the app, in pieces, then restored the way a backup file is.
    const r = await page.evaluate(async () => {
      const B = 130, P = 100, now = Date.now() / 1000;
      const body = '<p>' + 'Words about things, quite a few of them, in sentences. '.repeat(70) + '</p>';
      const feeds = {}, posts = {}, ids = [];
      for (let b = 0; b < B; b++) {
        const fid = 'b' + b.toString(16).padStart(11, '0');
        feeds[fid] = { id: fid, url: `https://blog${b}.example/feed`, site: `https://blog${b}.example/`, title: `Blog ${b}`, level: 'normal', added: now - b, lastPost: now - b * 600, lastFetch: now };
        for (let i = 0; i < P; i++) {
          const pid = (b * 100000 + i).toString(16).padStart(16, '0'); ids.push(pid);
          posts[pid] = { id: pid, feed: fid, title: `Post ${i} from blog ${b}`, link: `https://blog${b}.example/p${i}`, date: now - b * 600 - i * 86400 * 3, summary: 'A summary of the post.', words: 900 };
        }
      }
      const state = { feeds, posts, user: { saved: {}, later: {}, ratings: {}, reads: {}, prefs: {}, rules: [] } };
      const B_ = window.MF_BACKEND;
      if (B_.restoreFile) {
        const parts = ['{"format":"mightyfeed-backup","version":1,"exported":"2026-01-01T00:00:00Z","state":', JSON.stringify(state), ',"content":{'];
        ids.forEach((pid, i) => parts.push((i ? ',' : '') + JSON.stringify(pid) + ':' + JSON.stringify(body)));
        parts.push('}}');
        const blob = new Blob(parts);
        await B_.restoreFile(blob);
        return { mb: Math.round(blob.size / 1e6), how: 'in pieces' };
      }
      // Older app: one request, smaller texts so it fits.
      const content = Object.fromEntries(ids.map(id => [id, '<p>short</p>']));
      await B_.request('POST', '/api/restore', { backup: { format: 'mightyfeed-backup', version: 1, exported: 'x', state, content } });
      return { mb: 0, how: 'in one go' };
    });
    console.log('     library:', r);
    await page.reload();
    await page.waitForSelector('.fr-item', { timeout: 120000 });
  });

  await step('Make a backup file through Android’s save screen', async () => {
    await page.evaluate(() => { location.hash = '#/settings'; });
    await page.locator('button:has-text("Make a backup file")').click();
    await tapText(/^(SAVE|Save)$/, 'the Save button');
    await page.waitForFunction(() => !document.body.textContent.includes('Saving…'), null, { timeout: 240000 });
    await sleep(2000);
    if (pid() !== firstPid) throw new Error('the app crashed while writing the backup');
    const found = adb('shell', 'find', '/sdcard/', '-name', 'mightyfeed-backup-*.json').trim().split('\n').filter(Boolean);
    if (!found.length) throw new Error('no backup file was saved');
    const size = +adb('shell', 'stat', '-c', '%s', found[0]).trim();
    console.log('     backup file:', found[0], size, 'bytes');
    if (!(size > 20e6) && (await page.evaluate(() => !!window.MF_BACKEND.restoreFile))) throw new Error('the backup file is too small: ' + size + ' bytes');
  });

  await step('Restore that backup file through Android’s open screen', async () => {
    page.once('dialog', d => d.accept());           // "Replace everything here with this backup…?"
    await page.evaluate(() => { location.hash = '#/settings'; });
    // A plain click: Android's own picker opens (Playwright's file-chooser
    // hook would stop it from opening, so it isn't used here).
    await page.locator('input[aria-label="Backup file"]').click();
    await tapText(/^mightyfeed-backup-.*\.json$/, 'the backup file in the picker', 45000);
    await page.waitForFunction(() => document.body.textContent.includes('Restored.'), null, { timeout: 300000 });
    if (pid() !== firstPid) throw new Error('the app crashed while restoring');
    const n = await page.evaluate(async () => Object.keys((await window.MF_BACKEND.request('GET', '/api/state')).posts).length);
    if (n < 13000) throw new Error('only ' + n + ' posts after restoring');
  });

  await step('No script errors anywhere', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });
} catch {
  failed = true;
} finally {
  try { writeFileSync(join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'time')); } catch { /* best effort */ }
  await browser?.close().catch(() => {});
  site.close();
}
const summary = `${failed ? '❌ **The phone test found a problem.**' : '✅ **The app works on a virtual Android phone.**'}\n\n${steps.map(s => '- ' + s).join('\n')}\n\nScreenshots of every step are in the **phone-test** download of this run.\n`;
console.log('\n' + summary);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, summary, { flag: 'a' });
process.exit(failed ? 1 : 0);
