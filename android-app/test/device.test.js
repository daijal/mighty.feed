// SPDX-License-Identifier: MIT
// Device-mode tests: the Android data layer against fake blogs (no network).
// MF_TEST_HTTP stands in for the phone's native HTTP.
import { test, eq, ok, run } from './harness.js';

const rss = (title, items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>https://a.example/</link>
  <description>A blog about testing things carefully</description>
  ${items.map(([t, d, body]) => `<item><title>${t}</title><link>https://a.example/${encodeURIComponent(t)}</link><guid>${t}</guid>
  <pubDate>${new Date(d).toUTCString()}</pubDate><description><![CDATA[${body || '<p>' + t + ' is a post with enough words in its first paragraph to be used as a summary.</p>'}]]></description></item>`).join('')}
  </channel></rss>`;
const SITE = {
  'https://a.example/': { body: '<html><head><meta name="description" content="Alice writes about testing feed readers."><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head></html>', type: 'text/html' },
  'https://a.example/feed.xml': { body: rss('Alice', [['First', Date.now() - 864e5], ['Second', Date.now() - 2 * 864e5, '<p>Hi<script>alert(1)</script><img src=x onerror=alert(1)></p>']]), type: 'application/rss+xml', etag: '"v1"' },
  'http://old.example/feed': { redirect: 'https://b.example/feed' },
  'https://evil.example/': { redirect: 'http://192.168.1.1/admin' },
  'http://192.168.1.1/admin': { body: '<rss version="2.0"><channel><title>Router</title></channel></rss>', type: 'text/xml' },
  'https://off.example/': { body: '<html><head><link rel="alternate" type="application/rss+xml" href="/feed/"></head></html>', type: 'text/html' },
  'https://off.example/feed/': { status: 500, body: '<error><code>wp_die</code><message><![CDATA[No feed available, please visit the homepage!]]></message></error>', type: 'text/xml' },
  'https://b.example/feed': { body: new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><rss version="2.0"><channel><title>Caf'), 0xe9, ...new TextEncoder().encode('</title><item><title>x</title><link>https://b.example/x</link></item></channel></rss>')]), type: 'text/xml' },
};
// 123 small blogs for the big-import test, a few of them Atom. `net.downAfter`
// makes the network vanish after that many feeds, the way Android cuts it off.
const atom = (title, host) => `<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title>
  <link href="https://${host}/"/><entry><title>Hello from ${title}</title><link href="https://${host}/hello"/><id>${host}-1</id>
  <updated>2026-12-01T10:00:00Z</updated><summary>A post with enough words in it to make a summary for the test.</summary></entry></feed>`;
for (let i = 1; i <= 123; i++) {
  const host = `n${i}.example`;
  SITE[`https://${host}/feed.xml`] = i % 10 === 0
    ? { body: atom('Blog ' + i, host), type: 'application/atom+xml' }
    : { body: rss('Blog ' + i, [['Post ' + i, Date.now() - 864e5]]).replaceAll('a.example', host), type: 'application/rss+xml' };
}
const net = { downAfter: Infinity, fetched: 0, down: false };
const log = [];
window.MF_NO_SEED = true;
window.MF_IMPORT_WAITS = [5, 10];
window.MF_TEST_HTTP = async (url, headers) => {
  log.push(url);
  if (/^https:\/\/n\d+\.example\//.test(url)) {
    if (net.down || (url.endsWith('/feed.xml') && net.fetched >= net.downAfter)) { net.down = true; throw new Error(`Unable to resolve host "${new URL(url).hostname}": No address associated with hostname`); }
    if (url.endsWith('/feed.xml')) net.fetched++;
  }
  const s = SITE[url];
  if (!s) return { status: 404, headers: {}, data: 'not found', error: true };
  if (s.redirect) return { status: 301, headers: { Location: s.redirect }, data: '' };
  if (s.status >= 400) return { status: s.status, headers: { 'Content-Type': s.type }, data: s.body, error: true };
  if (s.etag && headers['If-None-Match'] === s.etag) return { status: 304, headers: {}, data: '' };
  const bytes = typeof s.body === 'string' ? new TextEncoder().encode(s.body) : s.body;
  return { status: 200, headers: { 'Content-Type': s.type, ...(s.etag ? { ETag: s.etag } : {}) }, data: btoa(String.fromCharCode(...bytes)) };
};

// Stand-in for the Android folder picker and file writing (automatic backups).
const folderFiles = [];
const openFiles = new Map();
let nextId = 0;
const fakeNative = {
  fail: false, pieces: 0, picked: null,
  async pickBackupFolder() { return { chosen: true, folder: 'content://tree/backups', name: 'Backups' }; },
  async openFolderFile({ folder, name }) {
    const id = 'f' + nextId++; openFiles.set(id, { folder, name, parts: [] }); return { id };
  },
  async openPickedFile({ name }) { const id = 'p' + nextId++; openFiles.set(id, { name, parts: [], picked: true }); return { chosen: true, id }; },
  async appendFile({ id, text }) {
    if (fakeNative.fail) throw new Error('the folder is gone');
    ok(text.length <= 256 * 1024, 'pieces stay small: ' + text.length);
    ok(!/[\ud800-\udbff]$/.test(text) && !/^[\udc00-\udfff]/.test(text), 'no character is cut in half');
    fakeNative.pieces++; openFiles.get(id).parts.push(text);
  },
  async closeFile({ id, keep }) {
    const f = openFiles.get(id); openFiles.delete(id);
    const file = { folder: f.folder, name: f.name, text: f.parts.join('') };
    if (f.picked) { fakeNative.picked = file; return { saved: true }; }
    folderFiles.push(file);
    if (keep) folderFiles.sort((x, y) => y.name.localeCompare(x.name)).splice(keep);
    return { saved: true };
  },
  async abortFile({ id }) { openFiles.delete(id); fakeNative.aborted = (fakeNative.aborted || 0) + 1; },
  async forgetBackupFolder() { fakeNative.forgotten = true; },
};
window.MF_TEST_NATIVE = fakeNative;

await import('../src/device.js');
const B = window.MF_BACKEND;
const api = (m, p, b) => B.request(m, p, b);

test('back button: post → its list, then Today, then leaves', async () => {
  const wait = () => new Promise(r => setTimeout(r, 150));
  location.hash = '#/home'; await wait();
  eq(window.MF_BACK(), false, 'on Today, back leaves the app');
  location.hash = '#/blogs'; await wait();
  location.hash = '#/post/0123456789abcdef'; await wait();
  eq(window.MF_BACK(), true); await wait(); eq(location.hash, '#/blogs', 'from a post: the list it came from');
  eq(window.MF_BACK(), true); await wait();
  ok(/^#?\/?(home)?$/.test(location.hash), 'then Today (got ' + location.hash + ')');
  eq(window.MF_BACK(), false);
  location.hash = '#/blogs'; await wait();
  location.hash = '#/settings'; await wait();
  eq(window.MF_BACK(), true); await wait();
  ok(/^#?\/?(home)?$/.test(location.hash), 'from any other page: Today (got ' + location.hash + ')');
  // opened straight on a page (e.g. from Share): back goes to Today
  history.replaceState(null, '', '#/subs');
  eq(window.MF_BACK(), true); await wait();
  ok(/^#?\/?(home)?$/.test(location.hash), 'back on Today (got ' + location.hash + ')');
  location.hash = ''; await wait();
});

test('starts empty, with default settings', async () => {
  const s = await api('GET', '/api/state');
  eq([Object.keys(s.feeds).length, s.user.prefs.perBlog], [0, 3]);
});

test('subscribe from a blog page: finds the feed, description, posts', async () => {
  const r = await api('POST', '/api/subscribe', { url: 'a.example/' });
  eq([r.existed, r.feed.title, r.feed.siteDescription], [false, 'Alice', 'Alice writes about testing feed readers.']);
  const s = await api('GET', '/api/state');
  const posts = Object.values(s.posts);
  eq(posts.length, 2);
  ok(posts.every(p => /^[0-9a-f]{16}$/.test(p.id) && p.link.startsWith('https://a.example/')));
  ok(posts.find(p => p.title === 'First').summary.startsWith('First is a post'));
});

test('stored post content is sanitised', async () => {
  const s = await api('GET', '/api/state');
  const p = Object.values(s.posts).find(p => p.title === 'Second');
  const { html } = await api('GET', '/api/content/' + p.id);
  ok(html.startsWith('<p>Hi') && !html.includes('script') && !html.includes('onerror'), html);
});

test('refresh sends the ETag and handles "not modified"', async () => {
  log.length = 0;
  eq((await api('POST', '/api/refresh', {})).new, 0);
  ok(log.includes('https://a.example/feed.xml'));
  const s = await api('GET', '/api/state');
  eq(Object.values(s.feeds)[0].lastError, null);
});

test('redirects (http → https) and other charsets', async () => {
  const r = await api('POST', '/api/subscribe', { url: 'http://old.example/feed' });
  eq([r.feed.url, r.feed.title], ['https://b.example/feed', 'Café']);
});

test('a site that switched its feed off gets a clear reason', async () => {
  let err;
  try { await api('POST', '/api/subscribe', { url: 'https://off.example/' }); } catch (e) { err = e; }
  ok(err && /switched off its feed/.test(err.message), 'got: ' + err?.message);
});

test('feeds and redirects can’t reach your own network, unless you typed the address', async () => {
  let err;
  try { await api('POST', '/api/subscribe', { url: 'https://evil.example/' }); } catch (e) { err = e; }
  ok(err && /private network/.test(err.message), 'got: ' + err?.message);
  const r = await api('POST', '/api/subscribe', { url: 'http://192.168.1.1/admin' });
  eq(r.feed.title, 'Router');
  await api('POST', '/api/feeds/' + r.feed.id, { delete: true });
});

test('user changes: saved, votes; bad paths refused', async () => {
  const s = await api('GET', '/api/state');
  const pid = Object.keys(s.posts)[0];
  await api('POST', '/api/user', { ops: [{ path: ['saved', pid], value: { at: 1 } }, { path: ['ratings', pid], value: 1 }] });
  const s2 = await api('GET', '/api/state');
  eq([s2.user.saved[pid], s2.user.ratings[pid]], [{ at: 1 }, 1]);
  for (const path of [['__proto__', 'x'], ['prefs', '__proto__', 'polluted'], ['nope'], []]) {
    let refused = false;
    try { await api('POST', '/api/user', { ops: [{ path, value: 1 }] }); } catch { refused = true; }
    ok(refused, 'accepted ' + JSON.stringify(path));
  }
  eq(({}).polluted, undefined);
});

test('feed settings: level, note, title', async () => {
  const fid = Object.values((await api('GET', '/api/state')).feeds).find(f => f.title === 'Alice').id;
  await api('POST', '/api/feeds/' + fid, { level: 'pin', note: '  my note ', title: 'Alice B.' });
  const f = (await api('GET', '/api/state')).feeds[fid];
  eq([f.level, f.note, f.title, f.customTitle], ['pin', 'my note', 'Alice B.', true]);
});

test('OPML export and background import', async () => {
  const opml = await api('GET', '/api/opml');
  ok(opml.includes('mightyfeedLevel="pin"') && opml.includes('description="my note"'), opml);
  const text = '<opml version="2.0"><body><outline text="X" xmlUrl="https://missing.example/feed" htmlUrl="https://missing.example/"/></body></opml>';
  eq((await api('POST', '/api/opml', { text })).queued, 1);
  for (let i = 0; i < 50 && (await api('GET', '/api/import')).running; i++) await new Promise(r => setTimeout(r, 50));
  const st = await api('GET', '/api/import');
  eq([st.running, st.added.length, st.failed.length], [false, 0, 1]);
  ok(st.failed[0].error.length > 0);
});

test('backup → restore round trip; unsubscribe keeps saved posts', async () => {
  const before = await api('GET', '/api/state');
  const backup = JSON.parse(JSON.stringify(await api('GET', '/api/backup')));
  eq(backup.format, 'mightyfeed-backup');
  eq(Object.keys(backup.content).length, 0, 'backups hold links, not article texts');
  const fid = Object.values(before.feeds).find(f => f.title === 'Alice B.').id;
  const savedPid = Object.keys(before.user.saved)[0];
  await api('POST', '/api/feeds/' + fid, { delete: true });
  const after = await api('GET', '/api/state');
  ok(!after.feeds[fid] && after.posts[savedPid], 'saved post kept after unsubscribe');
  await api('POST', '/api/restore', { backup });
  const restored = await api('GET', '/api/state');
  eq(Object.keys(restored.feeds).sort(), Object.keys(before.feeds).sort());
  eq(restored.user.saved, before.user.saved);
});

test('hostile backup: bad ids, javascript: links and scripts are cleaned', async () => {
  const evil = { format: 'mightyfeed-backup', version: 1, state: {
    feeds: { abcdef012345: { url: 'https://x.example/', site: 'javascript:alert(1)', level: 'root', title: 'X' }, '../evil': { url: 'https://x/' } },
    posts: { '0123456789abcdef': { feed: 'abcdef012345', title: 'x', link: 'javascript:alert(1)', date: 1 }, 'not-an-id': { feed: 'abcdef012345' } },
    user: { prefs: {}, evil: 1 } },
    content: { '0123456789abcdef': '<img src=x onerror="alert(1)"><script>alert(2)</script><p>ok</p>' } };
  await api('POST', '/api/restore', { backup: evil });
  const s = await api('GET', '/api/state');
  eq(Object.keys(s.feeds), ['abcdef012345']);
  eq([s.feeds.abcdef012345.site, s.feeds.abcdef012345.level, s.posts['0123456789abcdef'].link], ['', 'normal', '']);
  ok(!('evil' in s.user));
  const { html } = await api('GET', '/api/content/0123456789abcdef');
  ok(!html.includes('onerror') && !html.includes('script') && html.includes('<p>ok</p>'), html);
  let refused = false;
  try { await api('POST', '/api/restore', { backup: { format: 'other' } }); } catch { refused = true; }
  ok(refused);
});

test('a backup with malformed filters or settings still opens', async () => {
  const bad = { format: 'mightyfeed-backup', version: 1, state: { feeds: {}, posts: {},
    user: { rules: { a: 1 }, prefs: [], saved: 'x', reads: null } } };
  await api('POST', '/api/restore', { backup: bad });
  let s = await api('GET', '/api/state');
  eq([Array.isArray(s.user.rules), Array.isArray(s.user.prefs), typeof s.user.saved, typeof s.user.reads], [true, false, 'object', 'object']);
  bad.state.user = { rules: [null, 3, 'x', { kind: 'title' }, { kind: 'title', feed: '*', value: { toLowerCase: 1 } }, { id: 'ok', kind: 'title', feed: '*', value: 'Open thread' }] };
  await api('POST', '/api/restore', { backup: bad });
  s = await api('GET', '/api/state');
  eq(s.user.rules.map(r => r.id), ['ok']);
  // Tags and categories that aren't text would crash the start-up.
  bad.state = { feeds: { abcdef012345: { url: 'https://x.example/', categories: [1, 'Art', null] } },
    posts: { '0123456789abcdef': { feed: 'abcdef012345', title: 't', date: 1, tags: 7 }, '1123456789abcdef': { feed: 'abcdef012345', title: 'u', date: 2, tags: ['A', { x: 1 }] } }, user: {} };
  await api('POST', '/api/restore', { backup: bad });
  s = await api('GET', '/api/state');
  eq([s.feeds.abcdef012345.categories, s.posts['0123456789abcdef'].tags, s.posts['1123456789abcdef'].tags], [['Art'], [], ['A']]);
});

test('a backup made by the computer version (reader.py) restores', async () => {
  const fromPython = { format: 'mightyfeed-backup', version: 1, exported: '2026-12-15T10:00:00+00:00', app: 'MightyFeed (computer)',
    state: { feeds: { '53777b2fb2eb': { id: '53777b2fb2eb', url: 'https://dynomight.net/feed.xml', title: 'DYNOMIGHT', site: 'https://dynomight.net/', level: 'normal', added: 1 } },
      posts: { '1111111111111111': { id: '1111111111111111', feed: '53777b2fb2eb', title: 'Feed readers', link: 'https://dynomight.net/feed-readers/', date: 1765790000, words: 3000 } },
      user: { prefs: { perBlog: 2, slider: 0.5, refreshMinutes: 60, layout: 'cards', accent: 'green' }, rules: [], ratings: {}, reads: {}, buckets: {}, dismissed: {}, saved: {}, later: {} } },
    content: { '1111111111111111': '<p>Hello</p>' } };
  await api('POST', '/api/restore', { backup: fromPython });
  const s = await api('GET', '/api/state');
  eq([s.feeds['53777b2fb2eb'].title, s.user.prefs.accent, s.user.prefs.perBlog], ['DYNOMIGHT', 'green', 2]);
});

test('sync file: adds blogs and saved posts, changes and removes nothing', async () => {
  const sync = JSON.parse(JSON.stringify(await api('GET', '/api/sync')));
  eq(sync.kind, 'sync');
  eq(Object.keys(sync.state.user).sort(), ['later', 'saved']);
  sync.state.feeds['cccccc012345'] = { url: 'https://c.example/feed', title: 'C', level: 'pin' };
  sync.state.posts['3123456789abcdef'] = { feed: 'cccccc012345', title: 'From the computer', link: 'https://c.example/3', date: 2 };
  sync.state.user.saved['3123456789abcdef'] = { at: 3 };
  sync.state.user.saved['__proto__'] = { at: 4 };
  sync.content['3123456789abcdef'] = '<p>text<script>x()</script></p>';
  const before = await api('GET', '/api/state');
  const r = await api('POST', '/api/merge', { backup: sync });
  eq([r.blogs, r.posts], [1, 1]);
  const s = await api('GET', '/api/state');
  eq(Object.keys(s.feeds).length, Object.keys(before.feeds).length + 1);
  eq([s.feeds.cccccc012345.level, s.user.saved['3123456789abcdef'].at], ['pin', 3]);
  eq(Object.getPrototypeOf(s.user.saved), Object.prototype);
  const { html } = await api('GET', '/api/content/3123456789abcdef');
  ok(html.includes('text') && !html.includes('script'), html);
  eq((await api('POST', '/api/merge', { backup: sync })).posts, 0, 'second time adds nothing');
  let refused = false;
  try { await api('POST', '/api/restore', { backup: sync }); } catch { refused = true; }
  ok(refused, 'a sync file never replaces everything');
});

const opml = ids => `<?xml version="1.0"?><opml version="2.0"><head><title>t</title></head><body>${ids.map(i =>
  `<outline type="rss" text="Blog ${i}" xmlUrl="https://n${i}.example/feed.xml" htmlUrl="https://n${i}.example/"/>`).join('')}</body></opml>`;
const importDone = async () => {
  for (let t = 0; t < 600; t++) { const st = await api('GET', '/api/import'); if (!st.running) return st; await new Promise(r => setTimeout(r, 50)); }
  throw new Error('import did not finish');
};

test('big import: network lost after 13 blogs → stops early, says so, retry adds the rest once', async () => {
  const ids = Array.from({ length: 123 }, (_, i) => i + 1);
  Object.assign(net, { downAfter: 13, fetched: 0, down: false });
  eq((await api('POST', '/api/opml', { text: opml(ids) })).queued, 123);
  let st = await importDone();
  eq([st.added.length, st.failed.length, st.stopped], [13, 110, true]);
  ok(st.failed.every(f => f.kind === 'network'), 'every failure is marked as a network problem');
  const triedAfterDown = log.filter(u => /n\d+\.example/.test(u)).length;
  ok(triedAfterDown < 13 + 4 * 3 * 3 + 10, `stopped trying soon after the network went (${triedAfterDown} requests)`);
  Object.assign(net, { downAfter: Infinity, down: false });
  eq((await api('POST', '/api/import/retry', {})).queued, 110);
  st = await importDone();
  eq([st.added.length, st.failed.length, st.stopped], [110, 0, false]);
  const s = await api('GET', '/api/state');
  const ours = Object.values(s.feeds).filter(f => /n\d+\.example/.test(f.url));
  eq(ours.length, 123, 'each blog once, none doubled');
  ok(Object.values(s.posts).some(p => p.title === 'Hello from Blog 10'), 'Atom feeds import too');
  eq((await api('POST', '/api/import/retry', {})).queued, 0, 'nothing left to retry');
});

test('import: blogs pointing into a private network are refused, not taken for an outage', async () => {
  const before = log.length;
  const many = Array.from({ length: 5 }, (_, i) => `<outline text="Evil ${i}" xmlUrl="https://evil.example/"/>`).join('');
  await api('POST', '/api/opml', { text: `<opml version="2.0"><body>${many}<outline text="Blog 7" xmlUrl="https://n7.example/feed.xml"/></body></opml>` });
  const st = await importDone();
  eq([st.stopped, st.failed.length, st.failed.every(f => f.kind === 'feed')], [false, 5, true]);
  ok(log.slice(before).filter(u => u === 'https://evil.example/').length <= 5, 'not retried as a network hiccup');
});

test('import: a missing feed is "no feed", not a network problem', async () => {
  await api('POST', '/api/opml', { text: '<opml version="2.0"><body><outline text="Gone" xmlUrl="https://gone.example/feed"/></body></opml>' });
  const st = await importDone();
  eq([st.failed.length, st.failed[0].kind], [1, 'feed']);
});

test('import pauses while the app is in the background', async () => {
  for (let i = 1; i <= 3; i++) await api('POST', '/api/feeds/' + Object.values((await api('GET', '/api/state')).feeds).find(f => f.url === `https://n${i}.example/feed.xml`).id, { delete: true });
  let state = 'hidden';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  await api('POST', '/api/opml', { text: opml([1, 2, 3]) });
  await new Promise(r => setTimeout(r, 200));
  let st = await api('GET', '/api/import');
  eq([st.running, st.paused, st.done], [true, true, 0]);
  state = 'visible'; document.dispatchEvent(new Event('visibilitychange'));
  st = await importDone();
  eq([st.added.length, st.failed.length, st.failed[0]?.error], [3, 0, undefined]);
  delete document.visibilityState;
});

run();

test('automatic backup: choose a folder once, then backups land there', async () => {
  const mk = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  };
  const box = mk('div', {}, B.dataExtras(mk));
  const button = text => [...box.querySelectorAll('button')].find(b => b.textContent === text);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  ok(box.textContent.includes('Automatic backup') && box.textContent.includes('Off.'), 'starts off');
  button('Choose a folder').click(); await wait(300);
  eq(folderFiles.length, 1, 'first backup saved right away');
  ok(/^mighty_feed-auto-backup-\d{4}-\d\d-\d\d-\d{4}\.json$/.test(folderFiles[0].name), folderFiles[0].name);
  const b = JSON.parse(folderFiles[0].text);
  eq(b.format, 'mightyfeed-backup');
  ok(Object.keys(b.state.feeds).length > 0, 'the backup holds the blogs');
  ok(box.textContent.includes('Backups') && box.textContent.includes('Last backup'), box.textContent);
  fakeNative.fail = true;
  button('Back up now').click(); await wait(300);
  ok(box.textContent.includes('The last backup failed: the folder is gone'), 'a failure is shown');
  ok(fakeNative.aborted >= 1 && openFiles.size === 0, 'the half-written file is given up');
  fakeNative.fail = false;
  button('Back up now').click(); await wait(300);
  ok(!box.textContent.includes('failed'), 'and cleared once it works again');
  const ok1 = window.confirm; window.confirm = () => true;
  button('Turn off').click(); await wait(50);
  window.confirm = ok1;
  ok(fakeNative.forgotten && box.textContent.includes('Off.'), 'turned off');
});

test('backups are written in pieces and match the one-piece backup', async () => {
  // Make the backup big enough to need several pieces: many posts with long titles.
  // Their article texts are stored on the device but stay out of the backup.
  const st = await api('GET', '/api/state');
  const fid = Object.keys(st.feeds)[0];
  const posts = {}, content = {}, saved = {};
  for (let i = 0; i < 3000; i++) {
    const pid = (0xa000 + i).toString(16).padStart(16, '0');
    posts[pid] = { feed: fid, title: 'Big 🌱 ' + i + ' ' + 'lorem ipsum '.repeat(30), link: 'https://a.example/big' + i, date: 1000 + i };
    saved[pid] = { at: 1 };
    if (i < 20) content[pid] = '<p>text ' + i + '</p>';
  }
  await api('POST', '/api/merge', { backup: { format: 'mightyfeed-backup', version: 1, kind: 'sync',
    state: { feeds: {}, posts, user: { saved, later: {} } }, content } });
  fakeNative.pieces = 0;
  eq(await B.saveBackup('mightyfeed-backup-test.json'), true);
  ok(fakeNative.pieces > 3, 'written in ' + fakeNative.pieces + ' pieces');
  const streamed = JSON.parse(fakeNative.picked.text);
  const whole = JSON.parse(JSON.stringify(await api('GET', '/api/backup')));
  delete streamed.exported; delete whole.exported;
  eq(JSON.stringify(streamed.state), JSON.stringify(whole.state), 'same state');
  eq([Object.keys(streamed.content).length, Object.keys(whole.content).length], [0, 0], 'no article texts');
  eq((await api('GET', '/api/content/' + (0xa000).toString(16).padStart(16, '0'))).html, '<p>text 0</p>', 'texts stay on the device');
  eq([streamed.format, streamed.version], ['mightyfeed-backup', 1]);
});

test('big backups restore in pieces: same data, extra posts removed, bad files change nothing', async () => {
  const text = fakeNative.picked.text;            // the big backup from the test above
  const before = JSON.parse(JSON.stringify(await api('GET', '/api/backup')));
  const head = await B.peekBackup(new Blob([text]));
  eq([head.format, head.blogs > 0, typeof head.exported], ['mightyfeed-backup', true, 'string']);

  // Change things after the backup: one extra post that the restore must remove.
  const fid = Object.keys(before.state.feeds)[0];
  await api('POST', '/api/merge', { backup: { format: 'mightyfeed-backup', version: 1, kind: 'sync',
    state: { feeds: {}, posts: { ffff000000000001: { feed: fid, title: 'After', link: 'https://a.example/after', date: 5 } }, user: { saved: { ffff000000000001: { at: 2 } }, later: {} } },
    content: { ffff000000000001: '<p>after</p>' } } });

  const r = await B.restoreFile(new Blob([text]));
  eq(r.blogs, Object.keys(before.state.feeds).length);
  const after = JSON.parse(JSON.stringify(await api('GET', '/api/backup')));
  const plain = st => JSON.stringify({ ...st, feeds: Object.fromEntries(Object.entries(st.feeds).map(([k, f]) => [k, { ...f, etag: null, modified: null }])) });
  eq(plain(after.state), plain(before.state), 'same state as the backup');
  const pid0 = (0xa000).toString(16).padStart(16, '0');
  eq((await api('GET', '/api/content/' + pid0)).html, '<p>text 0</p>', 'texts already here stay');
  let gone = false;
  try { await api('GET', '/api/content/ffff000000000001'); } catch { gone = true; }
  ok(gone, 'the extra post\'s text is removed');
  ok(Object.values(after.state.feeds).every(f => !f.etag && !f.modified), 'each feed is fetched in full next time');

  // An older backup that does carry texts still restores them.
  const old = JSON.parse(text);
  old.content = { [pid0]: '<p>from an old backup</p>' };
  await B.restoreFile(new Blob([JSON.stringify(old)]));
  eq((await api('GET', '/api/content/' + pid0)).html, '<p>from an old backup</p>');

  // Broken, cut-off and sync files are refused and leave everything as it was.
  for (const bad of [text.slice(0, text.length / 2), '{"format":"mightyfeed-backup","version":1}', 'not json',
                     JSON.stringify({ ...JSON.parse(text), kind: 'sync' })]) {
    let threw = false;
    try { await B.restoreFile(new Blob([bad])); } catch { threw = true; }
    ok(threw, 'refused');
    const still = JSON.parse(JSON.stringify(await api('GET', '/api/backup')));
    eq(JSON.stringify(still.state), JSON.stringify(after.state), 'unchanged after a refused file');
  }
});
