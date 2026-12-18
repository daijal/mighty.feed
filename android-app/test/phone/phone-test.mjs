// SPDX-License-Identifier: MIT
/* global window, document, location, MutationObserver -- used inside run(), which runs in the phone's web view */
// Drives the real app on a virtual Android phone (GitHub Actions starts the
// emulator; see .github/workflows/build.yml, job "Phone test").
//
//   node android-app/test/phone/phone-test.mjs <app-debug.apk> <output folder>
//
// It installs the test copy, starts it, connects to its web view over the
// DevTools protocol (debug builds allow that; release builds don't) and goes through what a person does:
// subscribe to a blog, read a post, go back, fill the app with a big library,
// make a backup file through Android's own "save" screen, restore it, and
// checks the app never crashes or shows a script error. Screenshots of every
// step land in the output folder.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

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
    // What the page showed, in the log itself (the run's downloads aren't always at hand).
    try {
      console.log('     page address:', await run(() => location.href));
      console.log('     message shown:', await run(() => document.querySelector('#fr-toast')?.textContent || '(none)'));
      console.log('     page text:', (await run(() => document.querySelector('#fr-main')?.innerText || '')).replace(/\s+/g, ' ').slice(0, 800));
    } catch { /* page not reachable */ }
    try { console.log('     messages the app showed:', JSON.stringify(await run(() => window.__toasts || []))); } catch { /* page not reachable */ }
    try {
      const p = pid() || firstPid;
      console.log('     app log:\n' + adb('logcat', '-d', '-v', 'brief', ...(p ? ['--pid=' + p] : [])).split('\n').filter(l => !/ (V|D)\//.test(l)).slice(-60).join('\n'));
      console.log('     crashes:\n' + adb('logcat', '-d', '-v', 'brief', '-s', 'AndroidRuntime:E', 'chromium:E', 'Capacitor:E').split('\n').slice(-30).join('\n'));
    } catch { /* best effort */ }
    try { writeFileSync(join(out, 'ui-at-failure.xml'), uiDump()); } catch { /* best effort */ }
    throw e;
  }
}
const pid = () => adb('shell', 'pidof', APP).trim();

// ---- a minimal DevTools-protocol client for the app's web view ------------
// (Playwright's connectOverCDP asks for browser features a web view lacks.)
function cdpClient(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let next = 1;
  const waiting = new Map(), handlers = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) { const { ok, ko } = waiting.get(m.id); waiting.delete(m.id); return m.error ? ko(new Error(m.error.message)) : ok(m.result); }
    for (const h of handlers) h(m);
  };
  const opened = new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('couldn’t connect to the app’s page')); });
  const send = (method, params = {}) => new Promise((ok, ko) => { const id = next++; waiting.set(id, { ok, ko }); ws.send(JSON.stringify({ id, method, params })); });
  return { opened, send, on: h => handlers.push(h), close: () => ws.close() };
}
let cdp;
/** Runs a function in the app's page and returns its (JSON) result. */
async function run(fn, ...args) {
  const r = await cdp.send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function waitFor(fn, timeout, what, ...args) {
  const end = Date.now() + timeout;
  for (;;) {
    try { if (await run(fn, ...args)) return; } catch { /* page busy or reloading */ }
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await sleep(500);
  }
}
const clickText = (sel, text) => run((sel, text) => {
  const el = [...document.querySelectorAll(sel)].find(e => e.textContent.includes(text));
  if (!el) throw new Error('nothing to click: ' + text);
  el.click(); return true;
}, sel, text);

// ---- Android's own screens (the "save as" and "open" pickers) -------------
// While Android swaps windows (the app → a picker) uiautomator can briefly find no
// screen at all ("null root node") and write no file: that reads as "nothing yet", and
// tapText below simply looks again a second later.
function uiDump() {
  try {
    adb('shell', 'rm', '-f', '/sdcard/ui.xml');
    adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
    return adb('shell', 'cat', '/sdcard/ui.xml');
  } catch { return ''; }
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

let firstPid;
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
    let target;
    for (let i = 0; i < 30 && !target; i++) {
      try { target = (await (await fetch('http://127.0.0.1:9222/json')).json()).find(t => t.type === 'page' && /^https?:\/\/localhost/.test(t.url)); } catch { /* not ready */ }
      if (!target) await sleep(1000);
    }
    if (!target) throw new Error('couldn’t find the app’s page');
    cdp = cdpClient(target.webSocketDebuggerUrl);
    await cdp.opened;
    cdp.on(m => { if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
    await cdp.send('Runtime.enable');
    await waitFor(() => document.querySelector('#fr-main > *'), 60000, 'the app to show its first page');
  });

  await step('Subscribe to a blog', async () => {
    await run(() => { location.hash = '#/subs'; });
    await waitFor(() => document.querySelector('input[aria-label="Blog address"]'), 15000, 'the address box');
    await run(() => { const i = document.querySelector('input[aria-label="Blog address"]'); i.value = 'http://10.0.2.2:8123/'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    await clickText('button', 'Subscribe');
    // The app jumps to the new blog's page; the toast says "Subscribed to …".
    await waitFor(() => location.hash.startsWith('#/feed/') && document.body.textContent.includes('Phone Test Blog'), 60000, 'the new blog’s page');
  });

  await step('Today shows the blog’s posts', async () => {
    await run(() => { location.hash = '#/'; });
    await waitFor(() => document.body.textContent.includes('Phone test post 1'), 30000, 'the posts on Today');
  });

  await step('Open a post, then go back with Android’s back button', async () => {
    await clickText('a', 'Phone test post 2');
    await waitFor(() => location.hash.startsWith('#/post/') && document.body.textContent.includes('More words follow here'), 30000, 'the post to open');
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    await waitFor(() => !location.hash.startsWith('#/post/'), 15000, 'the back button to leave the post');
    if (pid() !== firstPid) throw new Error('the app restarted');
  });

  await step('Fill the app with a big library (130 blogs, 13,000 posts)', async () => {
    // Built inside the app, in pieces, then restored the way a backup file is.
    const r = await run(async () => {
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
    await cdp.send('Page.reload');
    await sleep(2000);
    await waitFor(() => document.querySelector('.fr-item'), 120000, 'the app to open with the big library');
  });

  await step('Make a backup file through Android’s save screen', async () => {
    await run(() => { location.hash = '#/settings'; });
    await waitFor(() => document.body.textContent.includes('Make a backup file'), 15000, 'Settings');
    // Record every message (toast) the app shows, to know how the backup ended.
    await run(() => {
      window.__toasts = [];
      const t = document.querySelector('#fr-toast');
      new MutationObserver(() => { if (t.textContent) window.__toasts.push(t.textContent); }).observe(t, { childList: true, subtree: true, characterData: true });
    });
    // The button sits in the folded "Create backups" section: open it first, as a person would.
    await run(() => { for (const d of document.querySelectorAll('details.fr-fold')) if (d.textContent.includes('Make a backup file')) d.open = true; });
    await clickText('button', 'Make a backup file');
    await tapText(/^(SAVE|Save)$/, 'the Save button');
    // Wait for the app's own "Saved." (or a failure), not just for "Saving…" to go away.
    await waitFor(() => /^(Saved|Backup failed)/.test(document.getElementById('fr-toast')?.textContent || ''), 240000, 'the backup to finish');
    const saveMsg = await run(() => document.getElementById('fr-toast')?.textContent || '');
    if (saveMsg.startsWith('Backup failed')) throw new Error(saveMsg);
    await sleep(2000);
    if (pid() !== firstPid) throw new Error('the app crashed while writing the backup');
    const found = adb('shell', 'find', '/sdcard/', '-name', 'mightyfeed-backup-*.json').trim().split('\n').filter(Boolean);
    if (!found.length) throw new Error('no backup file was saved');
    const size = +adb('shell', 'stat', '-c', '%s', found[0]).trim();
    console.log('     backup file:', found[0], size, 'bytes');
    // Backups hold links, not article texts: a few MB for 13,000 posts, and the file must be complete.
    if (!(size > 1e6 && size < 20e6)) throw new Error('unexpected backup size: ' + size + ' bytes');
    const end = adb('shell', 'tail', '-c', '16', found[0]).trim();
    if (!end.endsWith('"content":{}}')) throw new Error('the backup file is cut off: …' + end);
  });

  await step('Restore that backup file through Android’s open screen', async () => {
    await run(() => { window.confirm = () => true; location.hash = '#/settings'; });   // "Replace everything here…?" → yes
    await waitFor(() => document.querySelector('input[aria-label="Backup file"]'), 15000, 'the restore button');
    await run(() => { for (const d of document.querySelectorAll('details.fr-fold')) d.open = true; });   // Settings sections are folded
    await run(() => { document.querySelector('input[aria-label="Backup file"]').click(); });   // Android's own picker opens
    await tapText(/^mightyfeed-backup-.*\.json$/, 'the backup file in the picker', 45000);
    await waitFor(() => document.body.textContent.includes('Restored.'), 300000, 'the restore to finish');
    if (pid() !== firstPid) throw new Error('the app crashed while restoring');
    const n = await run(async () => Object.keys((await window.MF_BACKEND.request('GET', '/api/state')).posts).length);
    if (n < 13000) throw new Error('only ' + n + ' posts after restoring');
  });

  await step('Restore a big older backup that still has article texts (53 MB)', async () => {
    // Backups made before 1.0.5 carry every article's text. Make one from the file just saved.
    const saved = adb('shell', 'find', '/sdcard/', '-name', 'mightyfeed-backup-*.json').trim().split('\n').filter(Boolean)[0];
    const local = join(out, 'saved-backup.json');
    adb('pull', saved, local);
    const b = JSON.parse(readFileSync(local, 'utf8'));
    const body = '<p>' + 'Words about things, quite a few of them, in sentences. '.repeat(70) + '</p>';
    b.content = Object.fromEntries(Object.keys(b.state.posts).map(id => [id, body]));
    const big = join(out, 'mightyfeed-old-backup-big.json');
    writeFileSync(big, JSON.stringify(b));
    b.content = null;
    const remote = '/sdcard/Download/mightyfeed-old-backup-big.json';
    adb('push', big, remote);
    adb('shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE', '-d', 'file://' + remote);
    console.log('     old backup:', statSync(big).size, 'bytes');
    await run(() => { window.confirm = () => true; location.hash = '#/'; });
    await sleep(500);
    await run(() => { location.hash = '#/settings'; });
    await waitFor(() => document.querySelector('input[aria-label="Backup file"]'), 15000, 'the restore button');
    await run(() => { for (const d of document.querySelectorAll('details.fr-fold')) d.open = true; });   // Settings sections are folded
    await run(() => { const t = document.getElementById('fr-toast'); if (t) t.textContent = ''; document.querySelector('input[aria-label="Backup file"]').click(); });
    await tapText(/^mightyfeed-old-backup-big\.json$/, 'the old backup in the picker', 45000);
    await waitFor(() => /^(Restored|Restore failed)/.test(document.getElementById('fr-toast')?.textContent || ''), 300000, 'the restore to finish');
    const failedMsg = await run(() => { const t = document.getElementById('fr-toast')?.textContent || ''; return t.startsWith('Restore failed') ? t : ''; });
    if (failedMsg) throw new Error(failedMsg);
    if (pid() !== firstPid) throw new Error('the app crashed while restoring');
    const html = await run(async () => (await window.MF_BACKEND.request('GET', '/api/content/' + Object.keys((await window.MF_BACKEND.request('GET', '/api/state')).posts)[0])).html);
    if (!html.includes('Words about things')) throw new Error('the article texts were not restored');
  });

  await step('No script errors anywhere', async () => {
    if (pageErrors.length) throw new Error(pageErrors.join(' | '));
  });
} catch {
  failed = true;
} finally {
  try { writeFileSync(join(out, 'logcat.txt'), adb('logcat', '-d', '-v', 'time')); } catch { /* best effort */ }
  cdp?.close();
  site.close();
}
const summary = `${failed ? '❌ **The phone test found a problem.**' : '✅ **The app works on a virtual Android phone.**'}\n\n${steps.map(s => '- ' + s).join('\n')}\n\nScreenshots of every step are in the **phone-test** download of this run.\n`;
console.log('\n' + summary);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, summary, { flag: 'a' });
process.exit(failed ? 1 : 0);
