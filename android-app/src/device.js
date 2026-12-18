// SPDX-License-Identifier: MIT
// mighty_feed "device mode": the Android app's data layer. It answers the same
// /api/* requests as reader.py, but on the phone: feeds are fetched with
// Capacitor's native HTTP (no browser CORS limits), and everything is stored in
// IndexedDB inside the app. Loaded before app.js, which picks up window.MF_BACKEND.
import * as E from './engine.js';
import { scanBackup, STOP } from './backupstream.js';
import { VERSION } from './build-info.js';

const KEEP_PER_FEED = 300;
const MAX_BYTES = 15 * 1024 * 1024;
const LEVELS = ['pin', 'normal', 'picky', 'bookmark'];
const REPO = 'daijal/mighty_feed';
const DEFAULT_USER = {
  prefs: { perBlog: 3, slider: 0.5, refreshMinutes: 60, layout: 'cards' },
  rules: [], ratings: {}, reads: {}, buckets: {}, dismissed: {}, saved: {}, later: {},
};
const USER_KEYS = new Set(Object.keys(DEFAULT_USER));
const clone = o => structuredClone(o);
const now = () => Date.now() / 1000;
const isHttp = u => /^https?:\/\//i.test(String(u || ''));

// ---------------------------------------------------------------- native bridge
const cap = window.capacitorExports;
const Native = cap?.registerPlugin ? cap.registerPlugin('MightyFeed') : null;
const NativeHttp = cap?.CapacitorHttp;
export const isApp = !!(window.Capacitor?.isNativePlatform?.());

// ---------------------------------------------------------------- storage (IndexedDB)
let dbp = null;
function db() {
  return dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('mightyfeed', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('state'); req.result.createObjectStore('content'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    let result;
    Promise.resolve(fn(t.objectStore(store), t)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = t.onabort = () => reject(t.error || new Error('storage error'));
  });
}
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const getContent = pid => tx('content', 'readonly', s => req(s.get(pid)));

// The whole state lives in memory (D) and is written back in parts: the user's
// clicks only rewrite "user"; fetching rewrites "feeds" and "posts".
let D = null;
let writing = Promise.resolve();
const dirty = new Set();
let saveTimer = null;
function save(...parts) {
  for (const p of parts) dirty.add(p);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
function flush() {
  clearTimeout(saveTimer);
  if (!dirty.size) return writing;
  const parts = [...dirty]; dirty.clear();
  const snapshot = Object.fromEntries(parts.map(p => [p, D[p]]));
  writing = writing.then(() => tx('state', 'readwrite', s => { for (const [k, v] of Object.entries(snapshot)) s.put(v, k); }))
    .catch(e => console.error('save failed', e));
  return writing;
}
addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });

async function loadState() {
  const [feeds, posts, user, meta] = await tx('state', 'readonly', s =>
    Promise.all(['feeds', 'posts', 'user', 'meta'].map(k => req(s.get(k)))));
  const firstRun = !feeds;
  D = { version: 1, feeds: feeds || {}, posts: posts || {}, user: user || {}, meta: meta || {} };
  for (const [k, v] of Object.entries(DEFAULT_USER)) if (!(k in D.user)) D.user[k] = clone(v);
  for (const [k, v] of Object.entries(DEFAULT_USER.prefs)) if (!(k in D.user.prefs)) D.user.prefs[k] = v;
  if (firstRun) save('feeds', 'posts', 'user', 'meta');
  return firstRun;
}

// ---------------------------------------------------------------- network
function hostOf(url) { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } }
function header(headers, name) {
  for (const [k, v] of Object.entries(headers || {})) if (k && k.toLowerCase() === name) return v;
  return null;
}
function decode(bytes, contentType) {
  let cs = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1];
  if (!cs) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
    cs = /^<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try { return new TextDecoder(cs || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}
function b64bytes(b64) {
  const bin = atob(b64 || '');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// One GET through the phone's own network stack. Redirects are followed here so
// that http→https hops work too.
async function httpGet(url, { etag, modified, accept, trustedHost } = {}) {
  const headers = {
    'User-Agent': `mighty_feed/${VERSION} (Android feed reader; +https://github.com/${REPO})`,
    Accept: accept || 'application/atom+xml, application/rss+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5',
  };
  if (etag) headers['If-None-Match'] = etag;
  if (modified) headers['If-Modified-Since'] = modified;
  for (let hop = 0; hop < 6; hop++) {
    if (!isHttp(url)) throw new Error('only web addresses (http/https) can be fetched');
    const host = new URL(url).hostname.toLowerCase();
    if (host !== trustedHost && E.isPrivateHost(host)) throw new Error(E.PRIVATE_REFUSED);
    const r = window.MF_TEST_HTTP
      ? await window.MF_TEST_HTTP(url, headers)
      : await NativeHttp.request({ url, method: 'GET', headers, responseType: 'arraybuffer', disableRedirects: true,
          connectTimeout: 20000, readTimeout: 25000 });
    const status = r.status;
    if ([301, 302, 303, 307, 308].includes(status) && header(r.headers, 'location')) {
      url = new URL(header(r.headers, 'location'), url).href;
      continue;
    }
    if (status === 304) return { status, url };
    // The native layer hands back error pages and JSON replies as text or parsed
    // JSON, and everything else as base64 bytes (decoded here with the right charset).
    const ct = header(r.headers, 'content-type') || '';
    let body;
    if (typeof r.data !== 'string') body = JSON.stringify(r.data ?? '');
    else if (r.error || ct.includes('application/json')) body = r.data;
    else body = decode(b64bytes(r.data), ct);
    if (body.length > MAX_BYTES) throw new Error('response too large');
    if (status >= 400) throw E.feedSwitchedOff(body) ? E.feedOffError() : new Error(`the site answered ${status}`);
    return { status, body, url, etag: header(r.headers, 'etag'), modified: header(r.headers, 'last-modified') };
  }
  throw new Error('too many redirects');
}

// ---------------------------------------------------------------- feeds
async function siteDescription(site, feedUrl) {
  let target = site;
  if (!target) { try { target = new URL('/', feedUrl).href; } catch { return ''; } }
  if (!isHttp(target)) return '';
  try { return E.pageDescription((await httpGet(target, { accept: 'text/html', trustedHost: hostOf(feedUrl) })).body); } catch { return ''; }
}

async function merge(fid, parsed) {
  const t = now();
  const feed = D.feeds[fid];
  const baseSite = (isHttp(parsed.site) && parsed.site) || feed.site || feed.url;
  const fresh = [], contents = [];
  for (const it of parsed.items) {
    const key = it.guid || it.link || it.title;
    if (!key) continue;
    const pid = await E.sha(fid + '|' + key, 16);
    const link = E.safeUrl(it.link, baseSite);
    const postBase = (isHttp(link) && link) || baseSite;
    const { html, text, blocks, image: firstImg } = E.sanitize(it.html, postBase);
    const image = E.safeUrl(it.image, postBase) || firstImg;
    const old = D.posts[pid];
    const post = {
      id: pid, feed: fid, title: it.title || (text ? text.slice(0, 80) + '…' : '(untitled)'),
      link: isHttp(link) ? link : '', date: it.date || old?.date || t,
      seen: old?.seen || t, words: text ? text.split(/\s+/).length : 0,
      excerpt: text.slice(0, 280), summary: E.makeSummary(it.summary, blocks, it.title),
      image: isHttp(image) ? image : null, tags: it.tags.filter(Boolean).slice(0, 20), author: it.author,
    };
    if (post.date > t + 86400) post.date = t;  // future-dated posts would pin themselves to the top
    D.posts[pid] = post;
    contents.push([pid, html]);
    if (!old) fresh.push(pid);
  }
  if (parsed.title && !feed.customTitle) feed.title = parsed.title;
  if (isHttp(parsed.site)) feed.site = parsed.site;
  if (parsed.subtitle) feed.subtitle = parsed.subtitle;
  const icon = E.safeUrl(parsed.icon, baseSite);
  if (isHttp(icon)) feed.icon = icon;
  const dropped = prune(fid);
  await tx('content', 'readwrite', s => { for (const [pid, html] of contents) s.put(html, pid); for (const pid of dropped) s.delete(pid); });
  const dates = Object.values(D.posts).filter(p => p.feed === fid).map(p => p.date);
  feed.lastPost = dates.length ? Math.max(...dates) : null;
  save('feeds', 'posts');
  return fresh;
}

// Keep the newest 300 posts per blog, plus anything you read, voted on, saved or put aside.
function prune(fid) {
  const u = D.user, dropped = [];
  const mine = Object.values(D.posts).filter(p => p.feed === fid).sort((a, b) => b.date - a.date);
  for (const p of mine.slice(KEEP_PER_FEED)) {
    if (p.id in u.ratings || p.id in u.reads || p.id in u.saved || p.id in (u.later || {})) continue;
    delete D.posts[p.id];
    dropped.push(p.id);
  }
  return dropped;
}

async function removeFeed(fid) {
  delete D.feeds[fid];
  const keep = { ...D.user.saved, ...D.user.later };
  const gone = Object.keys(D.posts).filter(pid => D.posts[pid].feed === fid && !(pid in keep));
  for (const pid of gone) delete D.posts[pid];
  await tx('content', 'readwrite', s => { for (const pid of gone) s.delete(pid); });
  D.user.rules = D.user.rules.filter(r => r.feed !== fid);
  delete D.user.buckets[fid];
  save('feeds', 'posts', 'user');
}

async function subscribe(url, { title, note, categories, level } = {}) {
  const mine = hostOf(/^https?:\/\//i.test(url) ? url : 'https://' + url);
  let { feedUrl, parsed, response: r, about } = await E.discover(url, u => httpGet(u, { trustedHost: mine }));
  if (about == null) about = await siteDescription(isHttp(parsed.site) ? parsed.site : '', feedUrl);
  const fid = await E.sha(feedUrl, 12);
  const existed = fid in D.feeds;
  const f = D.feeds[fid] ??= {
    id: fid, url: feedUrl, title: title || parsed.title || feedUrl,
    site: isHttp(parsed.site) ? parsed.site : '', level: LEVELS.includes(level) ? level : 'normal', added: now(),
  };
  Object.assign(f, { lastFetch: now(), lastError: null, etag: r.etag || null, modified: r.modified || null });
  if (about || !('siteDescription' in f)) f.siteDescription = about || '';
  if (note && !f.note) f.note = E.clip(note, 1000);
  if (categories?.length && !f.categories) f.categories = categories;
  await merge(fid, parsed);
  return { feed: clone(f), existed };
}

async function refreshFeed(fid) {
  const f = D.feeds[fid];
  if (!f) return 0;
  let r, parsed = null;
  try {
    r = await httpGet(f.url, { etag: f.etag, modified: f.modified, trustedHost: hostOf(f.url) });
    if (r.status !== 304) {
      parsed = E.parseFeed(r.body);
      if (!parsed) throw new Error('the address no longer returns a feed');
    }
  } catch (e) {
    if (D.feeds[fid]) Object.assign(D.feeds[fid], { lastFetch: now(), lastError: String(e.message || e).slice(0, 200) });
    save('feeds');
    return 0;
  }
  if (!D.feeds[fid]) return 0;
  Object.assign(D.feeds[fid], { lastFetch: now(), lastError: null });
  save('feeds');
  if (r.status === 304) return 0;
  Object.assign(D.feeds[fid], { etag: r.etag || null, modified: r.modified || null });
  return (await merge(fid, parsed)).length;
}

async function pool(items, n, fn) {
  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; results[k] = await fn(items[k]); }
  }));
  return results;
}

let refreshing = null;
function refreshAll() {
  return refreshing ??= (async () => {
    try {
      const n = (await pool(Object.keys(D.feeds), 6, refreshFeed)).reduce((a, b) => a + b, 0);
      for (const f of Object.values(D.feeds)) {
        if (!('siteDescription' in f)) f.siteDescription = await siteDescription(f.site, f.url);
      }
      D.meta.lastRefresh = Date.now();
      save('feeds', 'meta');
      await flush();
      return n;
    } finally { refreshing = null; }
  })();
}

// ---------------------------------------------------------------- OPML import (runs in the background)
const IMPORT = { running: false, paused: false, stopped: false, total: 0, done: 0, added: [], failed: [] };
function importOpml(text) {
  const entries = E.parseOpml(text);
  if (IMPORT.running) throw new Error('an import is already running; wait for it to finish');
  runImport(entries);
  return entries.length;
}
// Try again with the blogs that failed. Ones already added are recognised, not doubled.
function retryImport() {
  if (IMPORT.running) throw new Error('an import is already running; wait for it to finish');
  const entries = IMPORT.failed.map(f => f.entry).filter(Boolean);
  runImport(entries);
  return entries.length;
}

// Errors that say "couldn't reach the internet / that site", not "no feed there".
// Android's own wording for a blocked or missing network is "Unable to resolve host".
const NETWORK_ERROR = /unable to resolve host|no address associated|failed to connect|timed? ?out|timeout|network|connection (reset|refused|abort|closed)|unreachable|socket|ssl|handshake|ECONN|ENOTFOUND|EAI_AGAIN/i;
// (A refused private address mentions a "network" too, but it's a decision, not an outage.)
const isNetworkError = msg => !/^refused:/.test(String(msg || '')) && NETWORK_ERROR.test(String(msg || ''));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Android cuts an app's network when it goes to the background or the screen turns
// off. Wait for the app to be in front again rather than failing every blog.
function whenVisible() {
  if (document.visibilityState === 'visible') return Promise.resolve();
  IMPORT.paused = true;
  return new Promise(resolve => {
    const on = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', on);
      IMPORT.paused = false;
      setTimeout(resolve, 1500);   // give the network a moment to come back
    };
    document.addEventListener('visibilitychange', on);
  });
}

const IMPORT_WORKERS = 6;   // blogs fetched at the same time during an import
function runImport(entries) {
  Object.assign(IMPORT, { running: true, paused: false, stopped: false, total: entries.length, done: 0, added: [], failed: [] });
  const todo = [...entries];
  let netStreak = 0;   // network failures in a row, across all workers
  const stopped = () => netStreak >= 4;   // the network itself is down: stop, and offer a retry
  const one = async e => {
    let err = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await whenVisible();
      if (stopped()) return 'not tried: the network stopped answering';
      err = null;
      let downHost = null;
      for (const url of [...new Set([e.url, e.site].filter(Boolean))]) {  // feed address, then the blog's page
        const host = hostOf(/^https?:\/\//i.test(url) ? url : 'https://' + url);
        if (host && host === downHost) continue;   // the same site didn't answer a moment ago
        try {
          await subscribe(url, { title: e.title, note: e.note, categories: e.categories, level: e.level });
          err = null; break;
        } catch (ex) {
          err = String(ex.message || ex).slice(0, 200);
          if (isNetworkError(err)) downHost = host;
        }
      }
      if (!err || !isNetworkError(err)) break;
      await sleep((window.MF_IMPORT_WAITS || [2000, 6000])[attempt] || 0);   // a network hiccup: wait, then try again
    }
    return err;
  };
  const worker = async () => {
    while (todo.length && !stopped()) {
      const e = todo.shift();
      const err = await one(e);
      const kind = err ? (isNetworkError(err) ? 'network' : 'feed') : null;
      netStreak = kind === 'network' ? netStreak + 1 : 0;
      IMPORT.done++;
      if (err) IMPORT.failed.push(failure(e, err, kind));
      else IMPORT.added.push({ title: e.title || e.url, url: e.site || e.url });
      if (IMPORT.done % 10 === 0) { await flush(); updated(); }   // new blogs show up as it goes
    }
  };
  (async () => {
    await Promise.all(Array.from({ length: Math.min(IMPORT_WORKERS, entries.length) || 1 }, worker));
    if (todo.length || stopped()) IMPORT.stopped = true;
    for (const rest of todo.splice(0)) IMPORT.failed.push(failure(rest, 'not tried: the network stopped answering', 'network'));
    IMPORT.done = entries.length;
    IMPORT.running = false; IMPORT.paused = false;
    await flush();
    updated();
  })();
}
function failure(e, error, kind) {
  return { title: e.title || e.url, url: e.site || e.url, error, kind, entry: e };
}

// ---------------------------------------------------------------- backup / restore
// Backups hold everything except the article texts: blogs, settings, votes, read
// marks, favourites, and every post's title, date, summary and link back. The
// texts come back from the blogs' feeds after a restore (see forgetFeedVersions),
// and older posts link to the original. That keeps backups at a few megabytes
// instead of tens. (Older backups that do contain texts still restore them.)
async function backup() {
  return { format: 'mightyfeed-backup', version: 1, exported: new Date().toISOString().slice(0, 19) + 'Z',
    app: `mighty_feed for Android ${VERSION}`, state: clone({ feeds: D.feeds, posts: D.posts, user: D.user }), content: {} };
}
// After a restore, fetch every feed in full once (not "only if changed"), so the
// texts of the posts each feed still carries are stored again.
function forgetFeedVersions(feeds) {
  for (const f of Object.values(feeds)) { f.etag = null; f.modified = null; }
}

// The same backup, written in pieces through write(text), so the whole file is
// never one string in memory (building a big one in one go got the page killed
// by Android in v1.0.3, when backups still held every article's text).
const CHUNK = 256 * 1024;
async function streamBackup(write) {
  let buf = '';
  const put = async t => {
    buf += t;
    while (buf.length >= CHUNK) {
      // never cut between the two halves of an emoji or other astral character
      let cut = CHUNK; const c = buf.charCodeAt(cut - 1);
      if (c >= 0xd800 && c <= 0xdbff) cut--;
      const piece = buf.slice(0, cut); buf = buf.slice(cut);
      await write(piece);
    }
  };
  const head = { format: 'mightyfeed-backup', version: 1, exported: new Date().toISOString().slice(0, 19) + 'Z',
    app: `mighty_feed for Android ${VERSION}` };
  await put(JSON.stringify(head).slice(0, -1) + ',"state":');
  const st = JSON.stringify({ feeds: D.feeds, posts: D.posts, user: D.user });
  for (let i = 0; i < st.length; i += CHUNK) await put(st.slice(i, i + CHUNK));
  await put(',"content":{}}');   // no article texts: see backup()
  if (buf) await write(buf);
}
// Write a backup into a file opened natively (a picked file or the backup folder).
async function backupToFile(nat, opened, keep) {
  if (!opened?.id) return false;
  try {
    await streamBackup(text => nat.appendFile({ id: opened.id, text }));
    await nat.closeFile(keep ? { id: opened.id, keep } : { id: opened.id });
    return true;
  } catch (e) {
    nat.abortFile({ id: opened.id }).catch(() => {});
    throw e;
  }
}
// Settings → Make a backup file: asks where, then writes it in pieces.
async function saveBackup(name) {
  const nat = backupNative();
  if (!nat) return null;   // not in the app: app.js falls back to the one-piece download
  const opened = await nat.openPickedFile({ name, mime: 'application/json' });
  if (!opened?.chosen) return false;
  await backupToFile(nat, opened);
  toastText('Saved.');
  return true;
}

// Sync between devices: blogs, favourites and read-later only, merged in.
async function syncExport() {
  const keep = new Set([...Object.keys(D.user.saved || {}), ...Object.keys(D.user.later || {})]);
  const posts = Object.fromEntries(Object.entries(D.posts).filter(([pid]) => keep.has(pid)));
  const content = {};
  await tx('content', 'readonly', s => Promise.all([...keep].filter(pid => pid in posts).map(pid => new Promise(resolve => {
    const r = s.get(pid);
    r.onsuccess = () => { if (typeof r.result === 'string') content[pid] = r.result; resolve(); };
    r.onerror = () => resolve();
  }))));
  return { format: 'mightyfeed-backup', version: 1, kind: 'sync', exported: new Date().toISOString().slice(0, 19) + 'Z',
    app: `mighty_feed for Android ${VERSION}`,
    state: clone({ feeds: D.feeds, posts, user: { saved: D.user.saved || {}, later: D.user.later || {} } }), content };
}

// Add what the file has and this phone hasn't. Nothing here is changed or removed.
async function mergeSync(data) {
  const { feeds, posts, user, content } = checked(data);
  const newFeeds = [], cleaned = [];
  let added = 0;
  for (const [fid, f] of Object.entries(feeds)) {
    if (D.feeds[fid]) continue;
    Object.assign(f, { lastFetch: 0, lastError: null, etag: null, modified: null });
    D.feeds[fid] = f; newFeeds.push(fid);
  }
  for (const kind of ['saved', 'later']) {
    D.user[kind] ??= {};
    for (const [pid, entry] of Object.entries(user[kind] || {})) {
      if (!/^[0-9a-f]{16}$/.test(pid) || pid in D.user[kind] || !entry || typeof entry !== 'object' || (!(pid in posts) && !(pid in D.posts))) continue;
      if (!(pid in D.posts)) {
        D.posts[pid] = posts[pid];
        if (typeof content[pid] === 'string') cleaned.push([pid, E.sanitize(content[pid], posts[pid].link || '').html]);
      }
      D.user[kind][pid] = entry; added++;
    }
  }
  if (cleaned.length) await tx('content', 'readwrite', s => { for (const [pid, html] of cleaned) s.put(html, pid); });
  save('feeds', 'posts', 'user');
  await flush();
  for (const fid of newFeeds) refreshFeed(fid).catch(() => {});   // fetch the new blogs' posts
  return { blogs: newFeeds.length, posts: added };
}

// A backup or sync file may come from anywhere: keep only well-formed parts.
function checked(data) {
  if (!data || typeof data !== 'object' || data.format !== 'mightyfeed-backup') throw new Error('that file isn’t a mighty_feed backup');
  if (+(data.version || 0) > 1) throw new Error('this backup comes from a newer mighty_feed; update the app first');
  const st = data.state, obj = v => v && typeof v === 'object' && !Array.isArray(v);
  if (!obj(st) || !['feeds', 'posts', 'user'].every(k => obj(st[k]))) throw new Error('the backup is incomplete');
  const feeds = {}, posts = {};
  // Lists of words (tags, categories) must be lists of text: the app lowercases them.
  const strings = v => (Array.isArray(v) ? v : []).filter(t => typeof t === 'string').slice(0, 50);
  for (const [fid, f] of Object.entries(st.feeds)) {
    if (!/^[0-9a-f]{12}$/.test(fid) || !obj(f) || !isHttp(f.url)) continue;
    f.id = fid;
    f.level = LEVELS.includes(f.level) ? f.level : 'normal';
    f.title = String(f.title || f.url);
    for (const k of ['site', 'icon']) if (f[k] && !isHttp(f[k])) f[k] = '';
    if (f.categories != null) f.categories = strings(f.categories);
    feeds[fid] = f;
  }
  for (const [pid, p] of Object.entries(st.posts)) {
    if (!/^[0-9a-f]{16}$/.test(pid) || !obj(p)) continue;
    p.id = pid;
    p.title = String(p.title ?? '');
    if (p.link && !isHttp(p.link)) p.link = '';
    if (p.image && !isHttp(p.image)) p.image = null;
    if (typeof p.date !== 'number') p.date = now();
    if (p.tags != null) p.tags = strings(p.tags);
    posts[pid] = p;
  }
  const user = Object.fromEntries(Object.entries(st.user).filter(([k]) => USER_KEYS.has(k)));
  // Each part must have the same shape as the default (a list stays a list):
  // a malformed part would otherwise stop the app from opening.
  for (const [k, v] of Object.entries(DEFAULT_USER)) if (Array.isArray(v) ? !Array.isArray(user[k]) : !obj(user[k])) user[k] = clone(v);
  user.rules = user.rules.filter(r => obj(r) && typeof r.kind === 'string' && typeof r.feed === 'string'
    && ['string', 'number'].includes(typeof r.value));
  for (const [k, v] of Object.entries(DEFAULT_USER.prefs)) if (!(k in user.prefs)) user.prefs[k] = v;
  const content = obj(data.content) ? data.content : {};
  return { feeds, posts, user, content };
}

// Replace everything with a backup; every stored post is sanitised again.
async function restore(data) {
  if (data && data.kind === 'sync') throw new Error('that’s a sync file: use “Add from another device” instead');
  const { feeds, posts, user, content } = checked(data);
  const cleaned = Object.keys(posts).filter(pid => typeof content[pid] === 'string')
    .map(pid => [pid, E.sanitize(content[pid], posts[pid].link || '').html]);
  // Texts already on this device for posts in the backup stay; the rest go.
  const stale = (await tx('content', 'readonly', s => req(s.getAllKeys()))).filter(k => !Object.hasOwn(posts, k));
  await tx('content', 'readwrite', s => { for (const k of stale) s.delete(k); for (const [pid, html] of cleaned) s.put(html, pid); });
  forgetFeedVersions(feeds);
  D.feeds = feeds; D.posts = posts; D.user = user;
  save('feeds', 'posts', 'user');
  await flush();
  return Object.keys(feeds).length;
}

// Restore from a file without holding it all in memory: the file is read in
// pieces (backupstream.js), each stored post is sanitised and written as soon as
// it has been read, and only the much smaller blog/post list is kept whole.
// Until the very end, nothing that is already on the phone is lost: articles are
// written next to the existing ones, and old ones are removed only after the
// new list has been saved. If the app is closed halfway, the old state is intact.
async function peekBackup(blob) {
  const head = {};
  await scanBackup(blob, { onField(k, v) {
    if (k === 'state') {
      head.blogs = Object.keys(v?.feeds || {}).length;
      throw STOP;
    }
    if (['format', 'version', 'kind', 'exported', 'app'].includes(k)) head[k] = v;
  } });
  if (head.format !== 'mightyfeed-backup') throw new Error('that file isn’t a mighty_feed backup');
  return head;
}
async function restoreFile(blob) {
  const fields = {};
  let checkedState = null, written = 0;
  const early = [];                 // content listed before the state (not written by any mighty_feed, but allowed)
  let batch = [];
  const writeBatch = async () => {
    if (!batch.length) return;
    const b = batch; batch = [];
    await tx('content', 'readwrite', s => { for (const [pid, html] of b) s.put(html, pid); });
  };
  const keep = async (pid, html) => {
    if (typeof html !== 'string' || !Object.hasOwn(checkedState.posts, pid)) return;
    batch.push([pid, E.sanitize(html, checkedState.posts[pid].link || '').html]);
    written++;
    if (batch.length >= 25) await writeBatch();
  };
  const ensureState = () => {
    if (checkedState) return;
    if (fields.kind === 'sync') throw new Error('that’s a sync file: use “Add from another device” instead');
    checkedState = checked({ ...fields, content: {} });
  };
  await scanBackup(blob, {
    onField(k, v) { if (k !== 'content') fields[k] = v; if (k === 'state') ensureState(); },
    async onContent(pid, html) {
      if (!checkedState) { early.push([pid, html]); return; }
      await keep(pid, html);
    },
  });
  ensureState();
  if (fields.kind === 'sync') throw new Error('that’s a sync file: use “Add from another device” instead');
  for (const [pid, html] of early) await keep(pid, html);
  await writeBatch();
  const { feeds, posts, user } = checkedState;
  forgetFeedVersions(feeds);
  D.feeds = feeds; D.posts = posts; D.user = user;
  save('feeds', 'posts', 'user');
  await flush();
  // Only now drop articles that belong to posts no longer in the list.
  const stale = (await tx('content', 'readonly', s => req(s.getAllKeys()))).filter(k => !Object.hasOwn(posts, k));
  for (let i = 0; i < stale.length; i += 200) {
    const part = stale.slice(i, i + 200);
    await tx('content', 'readwrite', s => { for (const k of part) s.delete(k); });
  }
  return { blogs: Object.keys(feeds).length, posts: written };
}

// ---------------------------------------------------------------- the /api/* answers
function applyOps(ops) {
  for (const { path, value } of ops || []) {
    if (!Array.isArray(path) || !path.length || path.length > 4 || !USER_KEYS.has(path[0])
      || !path.every(p => typeof p === 'string' || typeof p === 'number')
      || path.some(p => p === '__proto__' || p === 'constructor' || p === 'prototype')) throw new Error('bad path');
    let cur = D.user;
    for (const p of path.slice(0, -1)) cur = (cur[p] ??= {});
    if (value === null) delete cur[path.at(-1)]; else cur[path.at(-1)] = value;
  }
  save('user');
}

let ready;
async function handle(method, path, body = {}) {
  await ready;
  let m;
  if (method === 'GET') {
    if (path === '/api/state') return clone({ version: VERSION, feeds: D.feeds, posts: D.posts, user: D.user });
    if ((m = /^\/api\/content\/([0-9a-f]{16})$/.exec(path))) {
      const html = await getContent(m[1]);
      if (html == null) throw new Error('no content stored for this post');
      return { html };
    }
    if (path === '/api/import') return clone(IMPORT);
    if (path === '/api/opml') return E.toOpml(Object.values(D.feeds));
    if (path === '/api/backup') return backup();
    if (path === '/api/sync') return syncExport();
  } else {
    if (path === '/api/subscribe') { const r = await subscribe(String(body.url || '')); await flush(); return r; }
    if (path === '/api/refresh') return { new: await refreshAll() };
    if (path === '/api/opml') return { queued: importOpml(String(body.text || '')) };
    if (path === '/api/import/retry') return { queued: retryImport() };
    if (path === '/api/restore') return { feeds: await restore(body.backup) };
    if (path === '/api/merge') return mergeSync(body.backup);
    if (path === '/api/user') { applyOps(body.ops); return { ok: true }; }
    if ((m = /^\/api\/feeds\/([0-9a-f]{12})$/.exec(path))) {
      const f = D.feeds[m[1]];
      if (!f) throw new Error('no such feed');
      if (body.delete) await removeFeed(m[1]);
      else {
        if (LEVELS.includes(body.level)) f.level = body.level;
        if (typeof body.note === 'string') f.note = body.note.trim().slice(0, 1000);
        if (typeof body.title === 'string' && body.title.trim()) { f.title = body.title.trim().slice(0, 200); f.customTitle = true; }
        save('feeds');
      }
      await flush();
      return { ok: true };
    }
  }
  throw new Error('not found');
}

const updated = () => window.dispatchEvent(new Event('mf-updated'));

// ---------------------------------------------------------------- background refresh
// Hourly (or as set in Settings) while the app is open, and when you come back to it.
function refreshIfDue(onResume) {
  const every = Math.max(5, +D.user.prefs.refreshMinutes || 60) * 60e3;
  const since = Date.now() - (D.meta.lastRefresh || 0);
  if (since >= (onResume ? Math.min(every, 30 * 60e3) : every)) refreshAll().then(n => { if (n) updated(); }).catch(() => {});
}

// ---------------------------------------------------------------- "new version available"
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number), pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
async function checkForUpdate(force = false) {
  if (!force && (D.user.prefs.updateCheck === false || Date.now() - (D.meta.lastUpdateCheck || 0) < 86400e3)) return null;
  D.meta.lastUpdateCheck = Date.now(); save('meta');
  let r;
  try {
    r = await httpGet(`https://api.github.com/repos/${REPO}/releases/latest`, { accept: 'application/vnd.github+json' });
  } catch (e) {
    // GitHub answers 404 here while every release is still a test version
    // (pre-release): there is simply no finished version to point to yet.
    if (/answered 404\b/.test(String(e && e.message))) { D.meta.latest = null; save('meta'); showUpdate(); return { none: 'no-release' }; }
    throw e;
  }
  const rel = JSON.parse(r.body);
  const tag = String(rel.tag_name || '');
  const page = `https://github.com/${REPO}/releases/latest`;
  const latest = newer(tag, VERSION) ? { version: tag.replace(/^v/, ''), url: page } : null;
  D.meta.latest = latest; save('meta');
  showUpdate();
  return latest;
}
function showUpdate() {
  document.getElementById('mf-update')?.remove();
  const l = D.meta.latest;
  if (!l || !newer(l.version, VERSION) || D.meta.dismissedVersion === l.version || D.user.prefs.updateCheck === false) return;
  const box = document.createElement('div');
  box.id = 'mf-update'; box.className = 'fr-banner mf-update'; box.setAttribute('role', 'status');
  const a = document.createElement('a');
  a.href = l.url; a.textContent = 'Download it'; a.className = 'fr-btn primary'; a.target = '_blank'; a.rel = 'noopener noreferrer';
  const no = document.createElement('button');
  no.className = 'fr-btn'; no.textContent = 'Not now';
  no.onclick = () => { D.meta.dismissedVersion = l.version; save('meta'); box.remove(); };
  box.append(`mighty_feed ${l.version} is available (you have ${VERSION}). `, a, ' ', no);
  document.getElementById('fr-main')?.before(box);
}

// ---------------------------------------------------------------- automatic backups
// The user chooses a folder once (Downloads, or a folder a cloud app syncs). Then a
// full backup file is saved there once a week, and the newest 3 are kept. The
// files stay when the app is uninstalled, so a forgetful reader can always restore.
const AUTO_EVERY = 7 * 86400e3, AUTO_KEEP = 3;
const backupNative = () => window.MF_TEST_NATIVE || (Native && isApp ? Native : null);
function autoName(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `mighty_feed-auto-backup-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.json`;
}
let autoRunning = null;
async function autoBackup(force = false) {
  const a = D.meta.autoBackup, nat = backupNative();
  if (!a?.folder || !nat) return null;
  if (!force && Date.now() - (a.last || 0) < AUTO_EVERY) return null;
  if (autoRunning) return autoRunning;
  autoRunning = (async () => {
    // Remember the attempt before starting, so a backup that crashes the app
    // isn't retried on every start: at most once a day.
    a.tried = Date.now(); save('meta'); await flush();
    try {
      await backupToFile(nat, await nat.openFolderFile({ folder: a.folder, name: autoName() }), AUTO_KEEP);
      a.last = Date.now(); delete a.lastError;
    } catch (e) {
      a.lastError = String(e?.message || e);
    }
    save('meta');
    return a;
  })().finally(() => { autoRunning = null; });
  return autoRunning;
}
// Don't hammer a folder that keeps failing: retry a failed backup after a day.
function autoBackupDue() {
  const a = D.meta.autoBackup;
  return a?.folder && Date.now() - (a.last || 0) >= AUTO_EVERY && Date.now() - (a.tried || 0) >= 86400e3;
}
function autoBackupBox(h) {
  const nat = backupNative();
  if (!nat) return null;
  const wrap = h('div');
  const status = h('p', { class: 'fr-sub', role: 'status' });
  const draw = () => {
    const a = D.meta.autoBackup;
    const when = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    const choose = async () => {
      try {
        const r = await nat.pickBackupFolder();
        if (!r?.chosen) return;
        if (a?.folder && a.folder !== r.folder) nat.forgetBackupFolder({ folder: a.folder }).catch(() => {});
        D.meta.autoBackup = { folder: r.folder, folderName: r.name || 'the chosen folder' };
        save('meta');
        status.textContent = 'Saving the first backup…'; draw();
        const res = await autoBackup(true);
        status.textContent = res?.lastError ? '' : 'First backup saved.';
        draw();
      } catch (e) { status.textContent = 'Couldn’t use that folder: ' + (e?.message || e); }
    };
    const now = async () => {
      status.textContent = 'Saving…';
      const res = await autoBackup(true);
      status.textContent = res?.lastError ? '' : 'Backup saved.';
      draw();
    };
    const off = () => {
      if (!confirm('Stop automatic backups? The backup files already in the folder stay there.')) return;
      nat.forgetBackupFolder({ folder: a.folder }).catch(() => {});
      delete D.meta.autoBackup; save('meta');
      status.textContent = 'Automatic backups are off.'; draw();
    };
    fill(wrap,
      h('h3', {}, 'Automatic backup'),
      a?.folder
        ? h('p', { class: 'fr-sub' }, 'Once a week a backup file is saved in ', h('strong', {}, a.folderName || 'the chosen folder'),
            `, keeping the newest ${AUTO_KEEP}. `,
            a.last ? `Last backup: ${when(a.last)}.` : 'No backup saved yet.')
        : h('p', { class: 'fr-sub' }, 'Off. Choose a folder once, and mighty_feed saves a backup file there every week by itself, keeping the newest ',
            String(AUTO_KEEP), '. The files stay even if the app is uninstalled. Pick a folder inside Downloads or Documents, ',
            'or one that a cloud app (Proton Drive, Google Drive, Nextcloud…) copies off the phone: then the backup survives losing the phone too. ',
            'To restore, use “Restore from a backup” below and pick the newest file.'),
      a?.lastError ? h('p', { class: 'fr-err' }, 'The last backup failed: ' + a.lastError) : null,
      h('div', { class: 'fr-form' },
        a?.folder ? h('button', { class: 'fr-btn', onclick: now }, 'Back up now') : null,
        h('button', { class: 'fr-btn' + (a?.folder ? '' : ' primary'), onclick: choose }, a?.folder ? 'Change folder' : 'Choose a folder'),
        a?.folder ? h('button', { class: 'fr-btn link', onclick: off }, 'Turn off') : null),
      status);
  };
  const fill = (el, ...kids) => { el.replaceChildren(...kids.flat().filter(k => k != null)); };
  draw();
  return wrap;
}

function settingsExtras(h) {
  const p = D.user.prefs;
  const status = h('span', { class: 'fr-sub', role: 'status' });
  const box = h('input', { type: 'checkbox' });
  box.checked = p.updateCheck !== false;
  box.addEventListener('change', () => { D.user.prefs.updateCheck = box.checked; save('user'); showUpdate(); });
  return [   // shown under Settings → "App info and updates" (app.js gives the heading)
    h('p', { class: 'fr-sub' }, `mighty_feed for Android, version ${VERSION}. Official copies come only from `,
      h('a', { href: `https://github.com/${REPO}/releases`, target: '_blank', rel: 'noopener noreferrer' }, `github.com/${REPO}`), '.'),
    h('label', { class: 'fr-field' }, box, ' Tell me when a new version is available ',
      h('span', { class: 'fr-sub small' }, '(asks GitHub once a day; nothing about you is sent)')),
    h('div', { class: 'fr-form' }, h('button', { class: 'fr-btn', onclick: async () => {
      status.textContent = 'Checking…';
      try { const l = await checkForUpdate(true); status.textContent = l?.none ? '404: no finished version on GitHub yet. Pre-releases are not announced here.' : l ? `Version ${l.version} is available.` : 'You have the latest version.'; }
      catch (e) { status.textContent = 'Couldn’t check: ' + e.message; }
    } }, 'Check for a new version now'), status),
  ];
}

// ---------------------------------------------------------------- Android glue
function openExternal(url) {
  if (!/^(https?|mailto):/i.test(url)) return;
  if (Native && isApp) Native.openExternal({ url }).catch(() => {});
  else window.open(url, '_blank', 'noopener');
}
// Links to other sites open in the phone's browser, never inside the app.
document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented) return;
  const href = a.getAttribute('href');
  if (!/^(https?|mailto):/i.test(href)) return;
  let u;
  try { u = new URL(href, location.href); } catch { return; }
  if (u.origin === location.origin) return;
  e.preventDefault();
  openExternal(u.href);
});
window.open = (url) => { if (url) openExternal(new URL(url, location.href).href); return null; };

// Files (OPML, Markdown, backups): Android's "save as" dialog.
window.MF_OFFER_FILE = async (name, text, type) => {
  try {
    const r = await Native.saveFile({ name, text, mime: type || 'text/plain' });
    if (r?.saved) toastText('Saved.');
  } catch (e) { toastText('Couldn’t save the file: ' + (e.message || e)); }
};
function toastText(msg) {
  const t = document.getElementById('fr-toast');
  if (!t) return;
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 4000);
}

// Android's back button (MainActivity asks this first):
// 1. in a post: back to the list you opened it from, scrolled where you were
//    (app.js restores the scroll);
// 2. anywhere else: Today, at the top;
// 3. on Today scrolled down: to the top;  4. on Today at the top: leave the app.
// Returns true when it handled the press, false to let Android close the app.
let backSteps = 0, steppingBack = false;
addEventListener('hashchange', () => {
  if (steppingBack) steppingBack = false;
  else backSteps++;
});
window.MF_BACK = () => {
  const h = location.hash;
  if (h.startsWith('#/post/') && backSteps > 0) {
    backSteps--; steppingBack = true; history.back();
    return true;
  }
  if (!/^#?\/?(home)?$/.test(h)) {
    backSteps = 0; steppingBack = true; window.MF_TOP = true; location.hash = '#/home';
    return true;
  }
  if (scrollY > 0) { scrollTo(0, 0); return true; }
  return false;
};

// "Share → mighty_feed" from a browser: subscribe to that page's blog.
function onShared(text) {
  const url = /https?:\/\/\S+/.exec(String(text || ''))?.[0];
  if (url) location.hash = '#/subs?add=' + encodeURIComponent(url.replace(/[)\].,;]+$/, ''));
  else if (text) toastText('That share didn’t contain a web address.');
}

// ---------------------------------------------------------------- start
window.MF_BACKEND = {
  dataExtras: h => autoBackupBox(h),
  device: true,
  async request(method, path, body) { return clone(await handle(method, path, body)); },
  beacon(path, body) { handle('POST', path, body).then(flush).catch(() => {}); return true; },
  settingsExtras,
  saveBackup,
  peekBackup,
  restoreFile,
};

ready = (async () => {
  const firstRun = await loadState();
  if (firstRun && !window.MF_NO_SEED) {
    subscribe('https://dynomight.net/feed.xml').then(() => { D.meta.lastRefresh = Date.now(); save('meta'); updated(); })
      .catch(e => console.warn('starter subscription failed', e));
  }
})();

ready.then(() => {
  if (!firstRunPending()) refreshIfDue(true);
  setInterval(() => { if (document.visibilityState === 'visible') refreshIfDue(false); }, 60e3);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { refreshIfDue(true); checkForUpdate().catch(() => {}); if (autoBackupDue()) autoBackup(); }
  });
  setTimeout(() => { if (autoBackupDue()) autoBackup(); }, 8000);
  setTimeout(() => { showUpdate(); checkForUpdate().catch(() => {}); }, 3000);
  if (Native && isApp) {
    Native.addListener('shared', d => onShared(d?.text));  // kept by Android until we listen
  }
});
function firstRunPending() { return !Object.keys(D.feeds).length; }
