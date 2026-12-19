// SPDX-License-Identifier: MIT
// mighty_feed — client. See DESIGN.md for the reasoning behind each choice.
// No build step, no dependencies. All state comes from the local server.

const DAY = 86400e3;
const main = document.getElementById('fr-main');
let S = null;               // {feeds, posts, user}
let byFeed = new Map();     // feedId -> posts sorted newest first
let model = null;           // trained preference model (rebuilt on change)
const contentCache = new Map();

// ---------- tiny DOM helper (text is always set as text, never as HTML) ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
const qs = (s, el = document) => el.querySelector(s);
// replaceChildren() would turn null into the text "null"; skip empty values instead.
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false && k !== ''));

// Hand the user a text file. A host page can replace this (the demo shows a
// copy box instead, because its sandbox blocks downloads).
function offerFile(name, text, type = 'text/plain') {
  if (window.MF_OFFER_FILE) return window.MF_OFFER_FILE(name, text);
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- data layer ----------
// Every /api/* request goes through `backend`. Two implementations answer the
// same requests:
//  - server mode (below): HTTP to reader.py, for the computer version (and the
//    demo, whose shim stands in for fetch);
//  - device mode: the Android app sets window.MF_BACKEND (android-app/src/device.js)
//    before this file runs, and answers on the phone itself.
const backend = window.MF_BACKEND || {
  device: false,
  async request(method, path, body) {
    // Only ever our own server's API (ids in paths come from the page address).
    if (!/^\/api\/[\w-]+(\/[0-9a-f]+)?$/.test(path)) throw new Error('bad request path');
    const r = await fetch(path, {
      method, headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = r.headers.get('Content-Type')?.includes('json') ? await r.json() : await r.text();
    if (!r.ok) throw new Error(data?.error || r.statusText);
    return data;
  },
  // Last changes when the page is closing; fetch may not finish then.
  beacon(path, body) {
    if (!navigator.sendBeacon) return false;
    return navigator.sendBeacon(path, new Blob([JSON.stringify(body)], { type: 'application/json' }));
  },
};
const api = (method, path, body) => backend.request(method, path, body);
let pendingOps = [], opTimer = null;
// Keys that would reach JavaScript's built-in objects instead of our data.
const UNSAFE_KEY = k => k === '__proto__' || k === 'constructor' || k === 'prototype';
function patchUser(path, value, { now = false } = {}) {
  // apply locally, send to the server (batched)
  if (path.some(k => UNSAFE_KEY(String(k)))) return;
  let cur = S.user;
  for (const p of path.slice(0, -1)) {
    if (UNSAFE_KEY(p)) return;
    if (!Object.hasOwn(cur, p)) cur[p] = {};
    cur = cur[p];
  }
  const last = path.at(-1);
  if (UNSAFE_KEY(last)) return;
  if (value === null) delete cur[last]; else cur[last] = value;
  pendingOps.push({ path, value });
  clearTimeout(opTimer);
  opTimer = setTimeout(flushOps, now ? 0 : 800);
}
function flushOps(useBeacon) {
  if (!pendingOps.length) return;
  const ops = pendingOps; pendingOps = [];
  if (useBeacon === true && backend.beacon('/api/user', { ops })) return;
  api('POST', '/api/user', { ops }).catch(e => toast('Could not save: ' + e.message));
}
addEventListener('pagehide', () => { saveProgress(); flushOps(true); });

// Accent colour: one hue for buttons, links and highlights. Stored in prefs.
const ACCENTS = { purple: '#c58af9', green: '#a5e181', blue: '#668ae0', pink: '#f987cf', yellow: '#f3ce7e', grey: '#b4afbc' };
// The same colours for the light theme: chosen by hand (darkening the bright ones with black turned them
// greyish): muted, and readable on the page (contrast 4.6).
const LIGHT_ACCENTS = { purple: '#805db4', green: '#507938', blue: '#4f6cb3', pink: '#a8457f', yellow: '#876a2d', grey: '#726c7c' };
// Light mode's filled shapes (selected tab, main buttons) are soft pale tones with black text on them;
// the darker, muted LIGHT_ACCENTS are for accent text and the read circle, so those stay readable (4.6:1).
const LIGHT_FILLS = { purple: '#c8b0de', green: '#c3d6b7', blue: '#b6c0d8', pink: '#deb0cd', yellow: '#dccfb2', grey: '#c6c2cc' };
// Theme: dark (default), light, or whatever the system uses.
const systemLight = matchMedia('(prefers-color-scheme: light)');
function isLight() {
  const t = S?.user?.prefs?.theme || 'dark';
  return t === 'light' || (t === 'system' && systemLight.matches);
}
systemLight.addEventListener('change', () => applyAccent());
// Views: how much each post shows. Labels live only here, so renaming a view is a one-line change.
// (The stored keys stay cards / titles / minimal, so saved settings and backups keep working.)
// "dynomight mode" after dynomight, whose request it was, and whose post this reader is built on.
const VIEWS = [
  ['cards', 'Magazine', 'Each blog’s newest post large, with summary and picture.'],
  ['titles', 'List', 'One line per post, with date, length and buttons.'],
  ['minimal', 'dynomight', 'One line per post: title, age and reading time, no colours. Its buttons show when you point at it (on a phone, tap its date).'],
];
const CUSTOM_VIEW = ['custom', 'Custom', 'Your own mix, set under Advanced settings at the bottom of this page.'];
// What each view shows. A custom profile starts from one of these and is kept in prefs.custom,
// so it travels with backups and sync files like every other setting.
const PRESETS = {
  cards:   { base: 'cards',   date: true,  length: true, read: true,  heart: true,  later: true,  votes: true,  pictures: true,  lines: null, peek: false, print: true,  logos: true,  updated: true, colors: true },
  titles:  { base: 'titles',  date: true,  length: true, read: true,  heart: true,  later: true,  votes: true,  pictures: true,  lines: null, peek: false, print: true,  logos: true,  updated: true, colors: true },
  minimal: { base: 'minimal', date: false, length: true, read: false, heart: false, later: false, votes: false, pictures: false, lines: 0,    peek: true,  print: false, logos: false, updated: true, colors: false },
};
// "Mark all as read" moved under Advanced: whoever had it on keeps seeing Advanced.
const advancedOn = () => S?.user?.prefs?.advanced ?? !!S?.user?.prefs?.markAll;
// Settings → View offers Magazine and dynomight; List joins them under Advanced settings
// (or while it is the current view, so nobody is left without their choice shown).
const viewsNow = () => advancedOn() ? [...VIEWS, CUSTOM_VIEW]
  : VIEWS.filter(([k]) => k !== 'titles' || S?.user?.prefs?.layout === 'titles');
const viewOf = () => viewsNow().some(([k]) => k === S?.user?.prefs?.layout) ? S.user.prefs.layout : 'cards';
const customLook = () => {
  const c = S?.user?.prefs?.custom || {};
  return { ...PRESETS[PRESETS[c.base] ? c.base : 'cards'], ...c };
};
const look = () => viewOf() === 'custom' ? customLook() : PRESETS[viewOf()];
const isMinimal = () => look().base === 'minimal';
function setView(k) {
  patchUser(['prefs', 'layout'], k);
  patchUser(['prefs', 'viewChosen'], true, { now: true });
  applyAccent();
}
function applyLook() {
  const L = look(), root = document.documentElement, custom = viewOf() === 'custom';
  root.classList.toggle('mf-minimal', L.base === 'minimal');
  root.classList.toggle('mf-list', L.base === 'titles');
  root.classList.toggle('mf-noprint', !L.print);
  root.classList.toggle('mf-lines', custom && L.lines != null);
  root.classList.toggle('mf-nosum', L.lines === 0);
  root.classList.toggle('mf-nologo', !L.logos);
  root.classList.toggle('mf-noupdated', !L.updated);
  root.classList.toggle('mf-mono', !L.colors);
  root.style.setProperty('--sum-lines', String(Math.max(1, +L.lines || 1)));
  const nav = document.querySelector('a[data-view="chef"]');
  if (nav) nav.textContent = pickName();
}
// dynomight mode calls Muse's Pick "Chef's Choice" (the name in dynomight's post), with a chef's voice.
const chefMode = () => viewOf() === 'minimal';
const pickName = () => chefMode() ? 'Chef’s Choice' : 'Muse’s Pick';
function applyAccent() {
  const light = isLight(), root = document.documentElement;
  root.dataset.theme = light ? 'light' : 'dark';
  applyLook();
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#f6f4ef' : '#111015');
  const name = ACCENTS[S?.user?.prefs?.accent] ? S.user.prefs.accent : 'purple', st = root.style;
  const c = (light ? LIGHT_ACCENTS : ACCENTS)[name];
  // The logo keeps its purple whatever the accent, except grey (for people who want no colour).
  // Dark: white dot, purple ». Light: purple dot, grey ».
  const grey = name === 'grey';
  root.classList.toggle('mf-grey', grey);   // List view drops its colours with the grey scheme
  st.setProperty('--logo-dot', light && !grey ? '#9139df' : 'currentColor');   // grey + light: the dot is the wordmark's ink
  st.setProperty('--logo-chev', light ? '#9a94a3' : (grey ? ACCENTS.grey : '#c58afa'));
  st.setProperty('--accent-ink', light ? '#2e2b35' : '#0d0714');
  st.setProperty('--accent-fill', light ? LIGHT_FILLS[name] : c);
  st.setProperty('--accent', c);
  st.setProperty('--accent-2', `color-mix(in srgb, ${c} 80%, black)`);
  st.setProperty('--accent-soft', `color-mix(in srgb, ${c} 15%, transparent)`);
}
async function load() {
  S = await api('GET', '/api/state');
  const v = document.getElementById('fr-version');
  if (v && S.version) v.textContent = ` · Version ${S.version}`;
  applyAccent();
  reindex();
}
function reindex() {
  byFeed = new Map(Object.keys(S.feeds).map(f => [f, []]));
  for (const p of Object.values(S.posts)) byFeed.get(p.feed)?.push(p);
  for (const arr of byFeed.values()) arr.sort((a, b) => b.date - a.date);
  model = train();
  updateBuckets();
}

// ---------- formatting ----------
function ago(ts) {
  if (!ts) return 'never';
  const s = (Date.now() - ts * 1000) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  if (s < 86400 * 30) return Math.round(s / 86400) + 'd ago';
  if (s < 86400 * 365) return Math.round(s / 86400 / 30) + 'mo ago';
  return (s / 86400 / 365).toFixed(1).replace(/\.0$/, '') + 'y ago';
}
// A post's or blog's age as just "3d" (less text; "ago" goes without saying). The full date is in the tooltip.
function agoEl(ts, attrs = {}) {
  const full = ts ? new Date(ts * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
  return h('span', { ...attrs, title: full || null }, ago(ts).replace(/ ago$/, ''));
}
const minutes = w => w < 120 ? 'short' : Math.max(1, Math.round(w / 230)) + ' min';
const mins = w => Math.max(1, Math.round(w / 230)) + 'm';   // "7m": the short form on post lines; a very short post reads "1m"
const feedTitle = (fid, pid) => S.feeds[fid]?.title || (pid && S.user.saved?.[pid]?.feedTitle) || '(blog no longer followed)';
// What a blog is about, best source first: your own note, then how the site
// describes itself, then the feed's tagline.
function aboutOf(fid) {
  const f = S.feeds[fid] || {};
  if (f.note) return f.note;
  const site = f.siteDescription || '', tag = f.subtitle || '';
  if (!site) return tag;
  if (!tag || site.toLowerCase().includes(tag.toLowerCase().slice(0, 40))) return site;
  return tag.length >= site.length ? tag : site;
}
const catChips = fid => (S.feeds[fid]?.categories || []).map(c => h('span', { class: 'fr-chip cat' }, c));
const levelOf = fid => S.feeds[fid]?.level || 'normal';

// ---------- preference model ----------
// A tiny naive-Bayes-style scorer over simple features. It is deliberately
// boring: it only needs to say "you probably won't read this Open Thread".
const STOP = new Set('a an the and or of to in on for with is are was be by at from as it its this that your you my i we our how why what when not no new vs'.split(' '));
function tokens(title) {
  return (title || '').toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/)
    .filter(t => t.length > 1 && !STOP.has(t) && !/^\d+$/.test(t));
}
const wbucket = w => w < 300 ? 'xs' : w < 1000 ? 's' : w < 2500 ? 'm' : w < 5000 ? 'l' : 'xl';
function features(p) {
  const t = tokens(p.title), f = [];
  f.push('f:' + p.feed, 'w:' + wbucket(p.words), 'fw:' + p.feed + ':' + wbucket(p.words));
  for (const x of t) f.push('t:' + x, 'ft:' + p.feed + ':' + x);
  for (let i = 0; i + 1 < t.length; i++) f.push('fb:' + p.feed + ':' + t[i] + ' ' + t[i + 1]);
  for (const c of p.tags || []) f.push('c:' + c.toLowerCase());
  return f;
}
function fit(labels) {
  const pos = Object.create(null), neg = Object.create(null);
  for (const [p, y] of labels) for (const f of features(p)) {
    if (y > 0) pos[f] = (pos[f] || 0) + y; else neg[f] = (neg[f] || 0) - y;
  }
  return { pos, neg, n: labels.length };
}
function predictWith(m, p) {
  if (!m.n) return null;
  let s = 0, ev = 0;
  for (const f of features(p)) {
    const a = m.pos[f] || 0, b = m.neg[f] || 0;
    if (a + b === 0) continue;
    s += Math.log((a + 0.5) / (b + 0.5)); ev += a + b;
  }
  if (ev === 0) return null;
  return { p: 1 / (1 + Math.exp(-s / 3)), ev };
}
function train() {
  const u = S.user, now = Date.now();
  const explicit = [], implicit = [];
  for (const [pid, y] of Object.entries(u.ratings || {})) if (S.posts[pid]) explicit.push([S.posts[pid], y]);
  const engagedFeeds = new Set();
  for (const [pid, r] of Object.entries(u.reads || {})) {
    const p = S.posts[pid]; if (!p || r.manual) continue;   // "mark as read" without opening says nothing about taste
    engagedFeeds.add(p.feed);
    if ((r.max || 0) >= 0.6) implicit.push([p, 1]);
    else if ((r.max || 0) < 0.15 && now - (r.last || 0) > 3600e3) implicit.push([p, -0.5]);
    else implicit.push([p, 0.3]);
  }
  // Saving a post says you value it, even if you haven't read it yet.
  for (const pid of Object.keys(u.saved || {})) if (S.posts[pid] && !u.reads[pid]) implicit.push([S.posts[pid], 1]);
  // Posts from blogs you do read, left unopened for 3+ weeks: weak "not for me".
  for (const fid of engagedFeeds) for (const p of byFeed.get(fid) || []) {
    if (!u.reads[p.id] && now - p.date * 1000 > 21 * DAY && now - p.date * 1000 < 120 * DAY) implicit.push([p, -0.15]);
  }
  return { E: fit(explicit), I: fit(implicit) };
}
// Combined score in [0,1], or null if we know nothing. Slider: 0 = what you
// actually read (more "engaging"), 1 = what you say you want (ratings).
function score(p) {
  const w = S.user.prefs.slider ?? 0.5;
  const e = predictWith(model.E, p), i = predictWith(model.I, p);
  if (!e && !i) return null;
  if (!e) return { p: i.p, ev: i.ev };
  if (!i) return { p: e.p, ev: e.ev };
  return { p: w * e.p + (1 - w) * i.p, ev: e.ev + i.ev };
}

// ---------- buckets (how much you actually read each blog; updated slowly) ----------
const BUCKETS = ['Read often', 'Read sometimes', 'Rarely read'];
function engagement(fid) {
  let e = 0; const now = Date.now();
  for (const p of byFeed.get(fid) || []) {
    const r = S.user.reads[p.id];
    if (r?.opened && !r.manual) e += Math.max(r.max || 0, 0.2) * Math.exp(-(now - r.opened) / (30 * DAY));
  }
  return e;
}
function updateBuckets() {
  const now = Date.now();
  for (const fid of Object.keys(S.feeds)) {
    const e = engagement(fid);
    let target = e >= 1.5 ? 0 : e >= 0.3 ? 1 : 2;
    if (target === 2 && now - (S.feeds[fid].added || 0) * 1000 < 14 * DAY) target = 1; // new blogs get a fair chance
    const cur = S.user.buckets[fid];
    if (!cur) { patchUser(['buckets', fid], { b: target }); continue; }
    if (target === cur.b) { if (cur.pending != null) patchUser(['buckets', fid], { b: cur.b }); continue; }
    if (cur.pending === target) {
      if (now - cur.since > 7 * DAY) patchUser(['buckets', fid], { b: target }); // a week of consistent change
    } else patchUser(['buckets', fid], { b: cur.b, pending: target, since: now });
  }
}
const bucketOf = fid => S.user.buckets[fid]?.b ?? 1;

// ---------- visibility: rules, levels, model ----------
function ruleText(r) {
  const v = r.value;
  return { title: `title contains “${v}”`, minWords: `fewer than ${v} words`, maxWords: `more than ${v} words`,
           tag: `tagged “${v}”` }[r.kind] || '?';
}
function ruleMatch(r, p) {
  const v = String(r.value).toLowerCase();
  switch (r.kind) {
    case 'title': return p.title.toLowerCase().includes(v);
    case 'minWords': return p.words < +r.value;
    case 'maxWords': return p.words > +r.value;
    case 'tag': return (p.tags || []).some(t => t.toLowerCase() === v);
  }
  return false;
}
const rulesFor = fid => (S.user.rules || []).filter(r => r.feed === fid || r.feed === '*');
// Returns null if visible, else a short human reason.
function hiddenWhy(p, { ignoreLevel = false } = {}) {
  for (const r of rulesFor(p.feed)) if (ruleMatch(r, p)) return 'filter: ' + ruleText(r) + (r.feed === '*' ? ' (all blogs)' : '');
  if (S.user.ratings[p.id] === 1 || S.user.reads[p.id] || isSaved(p) || isLater(p)) return null; // never hide something you engaged with
  const lvl = levelOf(p.feed);
  if (!ignoreLevel && lvl === 'bookmark') return 'blog is set to Bookmark';
  const picky = lvl === 'picky' || (lvl === 'normal' && bucketOf(p.feed) === 2);
  if (picky) {
    const s = score(p);
    if (s && s.ev >= 3 && s.p < (lvl === 'picky' ? 0.45 : 0.3))
      return `predicted not for you (${Math.round(s.p * 100)}%)` + (lvl === 'normal' ? ' — rarely-read blog' : '');
  }
  return null;
}
const visible = p => !hiddenWhy(p);
const unfinished = p => { const r = S.user.reads[p.id]; return !r || (r.max || 0) < 1; };

// ---------- visual building blocks ----------
function hue(str) { let x = 7; for (const c of str) x = (x * 31 + c.codePointAt(0)) >>> 0; return x % 360; }
// Blog avatar: the feed's own icon if it has one, otherwise a coloured initial.
function avatar(fid, size = '') {
  const f = S.feeds[fid], t = f?.title || '?';
  const letter = (t.replace(/^(the|a|an)\s+/i, '').match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  const el = h('span', { class: 'fr-av ' + size, style: `--h:${hue(t)}`, 'aria-hidden': 'true' }, letter);
  if (f?.icon) {
    const img = h('img', { src: f.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
      onload: () => { if (img.naturalWidth >= 24) el.classList.add('has-img'); else img.remove(); }, onerror: () => img.remove() });
    el.append(img);
  }
  return el;
}
function thumb(p, size) {
  if (!p.image) return null;
  const a = h('a', { class: 'fr-thumb ' + size, href: '#/post/' + p.id, tabindex: '-1', 'aria-hidden': 'true' });
  a.append(h('img', { src: p.image, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
    onerror: () => {
      // The picture is gone (broken link, blocked site): lay the post out as one
      // without a picture, with the heart and vote buttons back in the date line.
      const item = a.closest('.fr-item'), media = a.parentElement?.classList.contains('fr-media') ? a.parentElement : null;
      item?.classList.remove('has-img');
      const rates = media?.querySelector('.fr-rates'), meta = item?.querySelector('.fr-meta');
      if (rates && meta) meta.append(rates);
      (media || a).remove();
    } }));
  return a;
}
// Post action icons (inline SVG, so they look the same on every system). All share a
// 22 x 22 box with rounded strokes in currentColor; the heart sits a little smaller inside it.
// Upvote: two chevrons with a dot underneath; downvote: two chevrons, no dot.
const ICONS = {
  heart: { d: 'M11 17.1C9.8 16.1 4.5 12.15 4.5 8.6A3.57 3.57 0 0 1 11 6.55A3.57 3.57 0 0 1 17.5 8.6C17.5 12.15 12.2 16.1 11 17.1Z' },
  up: { d: 'M5.7 9.25L11 4.5L16.3 9.25M5.7 14.85L11 10.1L16.3 14.85', dot: [11, 16.75, 1.45] },
  down: { d: 'M5.7 5.85L11 10.6L16.3 5.85M5.7 11.45L11 16.2L16.3 11.45' },
};
function actionIcon(name) {
  const NS = 'http://www.w3.org/2000/svg', { d, dot } = ICONS[name];
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 22 22', width: '1.375em', height: '1.375em', class: 'fr-ic', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  if (dot) {
    const c = document.createElementNS(NS, 'circle');
    for (const [k, v] of Object.entries({ cx: dot[0], cy: dot[1], r: dot[2], class: 'fr-ic-dot' })) c.setAttribute(k, v);
    svg.append(c);
  }
  return svg;
}
const arrow = dir => actionIcon(dir);
const heartIcon = () => actionIcon('heart');
const isSaved = p => !!S.user.saved?.[p.id];
const isLater = p => !!S.user.later?.[p.id];
function laterIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '1em'); svg.setAttribute('height', '1em');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', 'M4 2.2h8v11.6L8 10.9 4 13.8Z');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
function toggleLater(p) {
  if (isLater(p)) patchUser(['later', p.id], null, { now: true });
  else patchUser(['later', p.id], { at: Date.now(), feedTitle: feedTitle(p.feed) }, { now: true });
}
function laterButton(p, onchange) {
  const on = isLater(p), label = 'Read later';
  return h('button', { class: 'fr-rate later' + (on ? ' on' : ''), title: label, 'aria-label': label, 'aria-pressed': String(on),
    onclick: (ev) => { ev.preventDefault(); toggleLater(p); toast(isLater(p) ? 'Added to Read later, under Saved.' : 'Removed from Read later.'); onchange?.(); } }, laterIcon());
}
function toggleSave(p) {
  if (isSaved(p)) patchUser(['saved', p.id], null, { now: true });
  else patchUser(['saved', p.id], { at: Date.now(), feedTitle: feedTitle(p.feed) }, { now: true });
  model = train();
}
function saveButton(p, onchange) {
  const on = isSaved(p), label = 'Favourite';
  return h('button', { class: 'fr-rate star' + (on ? ' on' : ''), title: label, 'aria-label': label, 'aria-pressed': String(on),
    onclick: (ev) => { ev.preventDefault(); toggleSave(p); toast(isSaved(p) ? 'Added to Favourites. Find it under Saved.' : 'Removed from Favourites.'); onchange?.(); } }, heartIcon());
}
function rateButtons(p, onchange) {
  const cur = S.user.ratings[p.id];
  const mk = (y, dir, label) => h('button', {
    class: 'fr-rate ' + dir + (cur === y ? ' on' : ''), title: label, 'aria-label': label, 'aria-pressed': String(cur === y),
    onclick: (ev) => { ev.preventDefault(); rate(p, cur === y ? 0 : y); onchange?.(); },
  }, arrow(dir));
  return [mk(1, 'up', 'Vote up'), mk(-1, 'down', 'Vote down')];
}
// Plain text of a post's opening paragraphs, for longer previews (footnotes, tables and editor's notes left out).
function bodyText(html) {
  if (!html) return '';
  const d = new DOMParser().parseFromString(html, 'text/html');
  d.querySelectorAll('.footnotes, sup, table, details, figure, pre, script, style').forEach(e => e.remove());
  return [...d.querySelectorAll('p, li')]
    .filter(el => !(el.children.length === 1 && el.firstElementChild.tagName === 'EM' && el.textContent.trim() === el.firstElementChild.textContent.trim()))
    .map(el => el.textContent.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 700);
}

// The raw error from the last fetch (Android's or Python's wording) turned
// into what happened and what, if anything, to do about it.
function fetchHelp(raw) {
  const e = String(raw || ''), code = +(e.match(/\b(?:answered|HTTP Error) (\d{3})\b/) || [])[1];
  if (/switched off its feed/.test(e)) return { short: 'feed switched off', text: e };
  if (/resolve host|No address associated|Name or service not known|name resolution|getaddrinfo|nodename|connection abort|Connection reset|Connection refused|Failed to connect|unreachable|timed out|timeout|ECONN|EHOSTUNREACH|ENETUNREACH|socket|Remote end closed|EOF occurred/i.test(e))
    return { short: 'couldn’t reach the site', text: 'Couldn’t reach the site last time. Usually that’s your connection, or the app was in the background while it checked. mighty_feed tries again on the next refresh. To try right away, tap “Check all blogs now” at the bottom of Blogs and keep the app open until it’s done. If it keeps happening for days, open the blog’s website to see whether it still exists.' };
  if (/certificate|SSL|TLS|handshake/i.test(e))
    return { short: 'security check failed', text: 'The site’s security certificate wasn’t accepted, so mighty_feed didn’t load it. This is usually a problem on the site’s side and often fixes itself. It tries again on the next refresh.' };
  if (code === 404 || code === 410)
    return { short: 'feed address gone', text: `The feed address no longer works (the site answered ${code}). The blog may have moved or closed. Try adding the blog’s home page again under Blogs; if mighty_feed finds a feed there, unsubscribe from this old one.` };
  if (code === 401 || code === 403)
    return { short: 'site refused', text: `The site refused the request (it answered ${code}). Some sites block feed readers. Open the website to check that it still exists; if this keeps happening, the site probably doesn’t want to be read this way.` };
  if (code === 429)
    return { short: 'asked to slow down', text: 'The site asked mighty_feed to check less often (it answered 429). mighty_feed waits and tries again later by itself. You can still read the blog on its website in the meantime.' };
  if (code >= 500)
    return { short: 'site having problems', text: `The site had a problem of its own (it answered ${code}). That’s on their side; mighty_feed tries again on the next refresh.` };
  if (/no longer returns a feed/.test(e))
    return { short: 'no feed any more', text: 'The address now gives an ordinary web page instead of a feed. The blog may have moved its feed. Try adding the blog’s home page again under Blogs; if mighty_feed finds a feed there, unsubscribe from this old one.' };
  if (/too large/.test(e))
    return { short: 'feed too large', text: 'The feed was larger than mighty_feed accepts (it protects your phone’s memory). If it keeps happening, look on the blog’s website for another feed link (for example a summary-only feed) and subscribe to that instead.' };
  if (/own network|private/i.test(e))
    return { short: 'address refused', text: e };
  return { short: 'fetch failing', text: 'Couldn’t fetch the latest posts last time. It tries again on the next refresh.' };
}
// Read = 100%: you reached the end (the last 3% counts, see saveProgress) or marked it read.
const isRead = p => (S.user.reads[p.id]?.max || 0) >= 1;
// The read mark is a small progress circle: empty until you've read some of a post, a slice
// for how far you got (shown at most 85% full), and full once the post counts as read
// (you reached the end, or marked it). It replaces the old tick and the words
// "Read" and "Resume · 40%", which took room the buttons need on phones.
function readShare(p) {
  const r = S.user.reads[p.id];
  if (isRead(p)) return 1;
  return Math.min(0.85, Math.max(r?.max || 0, r?.pos || 0));
}
function readIcon(share) {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const svg = mk('svg', { viewBox: '0 0 16 16', width: '1em', height: '1em', 'aria-hidden': 'true', class: 'fr-pie' });
  svg.append(mk('circle', { cx: 8, cy: 8, r: 6.2, class: 'fr-pie-ring' }));
  if (share >= 1) svg.append(mk('circle', { cx: 8, cy: 8, r: 6.2, class: 'fr-pie-fill' }));
  else if (share >= 0.03) {
    const a = share * 2 * Math.PI, x = 8 + 6.2 * Math.sin(a), y = 8 - 6.2 * Math.cos(a);
    svg.append(mk('path', { class: 'fr-pie-fill', d: `M8 8V1.8A6.2 6.2 0 ${share > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}Z` }));
  }
  return svg;
}
// Mark as read / unread. A manual mark is remembered as such, so it never
// teaches the reader that you liked the post.
function toggleRead(p) {
  if (isRead(p)) {
    if (reading?.pid === p.id) reading = null;   // stop the open post from re-marking itself
    patchUser(['reads', p.id], null, { now: true });
  } else {
    const prev = S.user.reads[p.id];
    patchUser(['reads', p.id], prev?.opened ? { ...prev, max: 1, pos: 0, last: Date.now() }
      : { opened: Date.now(), last: Date.now(), max: 1, pos: 0, manual: true }, { now: true });
  }
  model = train();
}
function readButton(p, onchange) {
  const on = isRead(p), share = readShare(p), pct = Math.round(Math.min(0.99, S.user.reads[p.id]?.max || 0) * 100);
  const label = on ? 'Read. Click to mark unread' : share >= 0.03 ? `${pct}% read, reopens where you stopped. Click to mark read` : 'Not read yet. Click to mark read';
  return h('button', { class: 'fr-rate read' + (on ? ' on' : share >= 0.03 ? ' part' : ''), title: label,
    'aria-label': label, 'aria-pressed': String(on),
    onclick: (ev) => { ev.preventDefault(); toggleRead(p); toast(isRead(p) ? 'Marked as read.' : 'Marked as unread.'); onchange?.(); } }, readIcon(share));
}
// "Mark all as read" for a list, with a few seconds to undo. Bulk marks are
// remembered as manual, so they say nothing to the Muse about your taste.
function markAllBar(posts) {
  const b = markAllButton(posts);
  return b ? h('div', { class: 'fr-toolbar fr-markall-bar' }, b) : null;
}
function markAllButton(posts) {
  if (!S.user.prefs.markAll) return null;   // off unless turned on in Settings
  const todo = posts.filter(p => !isRead(p));
  if (todo.length < 2) return null;
  return h('button', { class: 'fr-btn link fr-markall', onclick: () => {
    if (confirm(`Mark ${todo.length} post${todo.length === 1 ? '' : 's'} as read?`)) markAllRead(todo);
  } }, 'Mark all as read');
}
function markAllRead(todo) {
  const before = todo.map(p => [p.id, S.user.reads[p.id] ?? null]);
  const now = Date.now();
  for (const p of todo) {
    const prev = S.user.reads[p.id];
    patchUser(['reads', p.id], { ...(prev || {}), opened: prev?.opened || now, last: now, max: 1, pos: 0, manual: true });
  }
  model = train();
  route();
  toast(`Marked ${todo.length} posts as read.`, [['Undo', () => {
    for (const [pid, prev] of before) patchUser(['reads', pid], prev, { now: true });
    model = train();
  }]], 8000, { countdown: true });
}

const narrowScreen = matchMedia('(max-width: 640px)');
narrowScreen.addEventListener('change', () => { if (!location.hash.startsWith('#/post/')) route(); });

// One post. Variants: 'lead' (big, with summary and image), 'row' (Substack-
// archive style: title, summary, small image), 'mini' (title + one summary line),
// 'compact' (title only, for the titles-only layout).
// In the Minimal view every list is titles only and a title shows just its length; pointing at
// a post (or tapping its length) opens a preview with the rest. Custom profiles choose which
// pieces show on the post itself.
function postItem(p, opts = {}) {
  const { showBlog = false, fade = false, explain = false } = opts;
  const L = look(), minimal = L.base === 'minimal';
  // List view is one line per post everywhere, Everything and Saved included; dynomight is titles only.
  const variant = minimal || (L.base === 'titles' && ['row', 'mini'].includes(opts.variant || 'row')) ? 'compact' : (opts.variant || 'row');
  const why = explain ? hiddenWhy(p, { ignoreLevel: true }) : null;
  const r = S.user.reads[p.id];
  const cls = ['fr-item', 'fr-' + variant];
  if (opts.first) cls.push('first');
  if (r?.opened) cls.push('seen');
  if (fade) cls.push('old');
  if (why) cls.push('fr-hidden');
  const img = (variant === 'compact' || variant === 'stack' || !L.pictures) ? null : thumb(p, variant === 'lead' ? 'lg' : variant === 'mini' ? 'sm' : 'md');
  if (img) cls.push('has-img');
  const el = h(opts.variant === 'compact' ? 'li' : 'article', { class: cls.join(' ') });
  const rerender = () => el.replaceWith(postItem(p, opts));
  const title = h('a', { class: 'fr-t', href: '#/post/' + p.id, onmouseenter: () => prefetch(p.id), onfocus: () => prefetch(p.id) }, p.title);
  const blogLine = showBlog ? h('a', { class: 'fr-meta-blog', href: '#/feed/' + p.feed }, avatar(p.feed, 'xs'), feedTitle(p.feed, p.id)) : null;
  const buttons = [L.later ? laterButton(p, rerender) : null, L.heart ? saveButton(p, rerender) : null];
  const rates = buttons.some(Boolean) || L.votes ? h('span', { class: 'fr-rates' }, ...buttons,
    buttons.some(Boolean) && L.votes ? h('i', { class: 'fr-vsep', 'aria-hidden': 'true' }) : null, L.votes ? rateButtons(p, rerender) : null) : null;
  // Computers put the buttons under the picture; phones keep them on the date line, one row for everything.
  const underImg = img && rates && !narrowScreen.matches && (variant === 'mini' || variant === 'row' || variant === 'lead');
  const meta = h('div', { class: 'fr-meta' },
    showBlog && variant !== 'lead' && !minimal ? h('a', { class: 'fr-meta-blog', href: '#/feed/' + p.feed }, avatar(p.feed, 'xs'), feedTitle(p.feed, p.id)) : null,
    // List view writes it out like dynomight's preview: "6d ago  (7 min)  ●"; Magazine keeps the short "6d · 7m".
    L.date ? (L.base === 'titles' ? h('span', { title: new Date(p.date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) }, ago(p.date)) : agoEl(p.date)) : null,
    L.length && !minimal ? h('span', { title: minutes(p.words) + (p.words >= 120 ? ' read' : '') }, L.base === 'titles' ? '(' + Math.max(1, Math.round(p.words / 230)) + ' min)' : mins(p.words)) : null,
    L.read ? h('span', { class: 'fr-readstate' }, readButton(p, rerender)) : null,
    why ? h('span', { class: 'fr-why' }, why) : null,
    underImg ? null : rates);
  const hasMeta = meta.childElementCount > 0;
  if (viewOf() === 'minimal') return dynoLine(el, p, title, rerender);
  if (minimal) {
    el.classList.add('fr-min');
    const len = L.length ? '(' + Math.max(1, Math.round(p.words / 230)) + ' min)' : '⋯';   // dynomight: "(7 min)" on its own line
    const toggle = L.peek ? h('button', { class: 'fr-len', type: 'button', 'aria-expanded': 'false',
      'aria-label': `${minutes(p.words)}${p.words >= 120 ? ' read' : ''}. Show details`, title: 'Details' }, len)
      : L.length ? h('span', { class: 'fr-len', title: minutes(p.words) + (p.words >= 120 ? ' read' : '') }, len) : null;
    el.append(h('span', { class: 'fr-min-line' }, title, toggle));
    if (hasMeta) el.append(meta);
    if (L.peek) attachPeek(el, p, toggle);
    return el;
  }
  if (variant === 'compact') { el.append(title, hasMeta ? meta : null); if (L.peek) attachPeek(el, p, null); return el; }
  const sum = p.summary || p.excerpt || '';
  // Big and small cards show more of the post itself when the stored text is longer than the summary.
  const wantMore = variant === 'lead' || variant === 'mini';
  const sumEl = sum || wantMore ? h('p', { class: 'fr-sum', hidden: sum ? null : true }, sum) : null;
  if (wantMore) prefetch(p.id).then(html => {
    const t = bodyText(html);
    if (t.length > sum.length + 20) { sumEl.textContent = t; sumEl.hidden = false; }
  });
  // Phones: beside a small picture the text column is too narrow for the date line and buttons, so
  // that line goes under both, at full width.
  const metaBelow = hasMeta && img && narrowScreen.matches && variant !== 'lead';
  el.append(h('div', { class: 'fr-item-text' }, variant === 'lead' ? blogLine : null, title, sumEl, hasMeta && !metaBelow ? meta : null));
  if (img) el.append(underImg ? h('div', { class: 'fr-media' }, img, rates) : img);
  if (metaBelow) { meta.classList.add('fr-meta-below'); el.classList.add('meta-below'); el.append(meta); }
  return el;
}

// dynomight: one line per post, the same on every page. The title on the left; at the right
// "5d ago (26 min)", and before it the read circle, bookmark, heart and votes, which show while
// the pointer is on the line. Touch screens have no pointer: tapping "5d ago (26 min)" shows them.
// The title opens the post; there's no preview pop-up.
let openActsId = null;   // the post whose buttons a tap showed (phones), kept across redraws
function dynoLine(el, p, title, rerender) {
  el.classList.add('fr-min', 'fr-dyno');
  const len = p.words ? ' (' + Math.max(1, Math.round(p.words / 230)) + ' min)' : '';
  const when = h('button', { class: 'fr-len fr-dyno-when', type: 'button', 'aria-expanded': String(openActsId === p.id),
    title: (p.date ? new Date(p.date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '') + (p.words ? ' · ' + minutes(p.words) : ''),
    'aria-label': `${ago(p.date)}${p.words ? ', ' + minutes(p.words) : ''}. Show buttons`,
    onclick: (ev) => {
      ev.preventDefault();
      const on = !el.classList.contains('acts-on');
      for (const o of document.querySelectorAll('.fr-dyno.acts-on')) if (o !== el) { o.classList.remove('acts-on'); o.querySelector('.fr-dyno-when')?.setAttribute('aria-expanded', 'false'); }
      el.classList.toggle('acts-on', on); when.setAttribute('aria-expanded', String(on));
      openActsId = on ? p.id : null;
    } }, ago(p.date).replace(/ ago$/, '') + len);
  const acts = h('span', { class: 'fr-rates fr-dyno-acts' }, readButton(p, rerender), laterButton(p, rerender), saveButton(p, rerender),
    h('i', { class: 'fr-vsep', 'aria-hidden': 'true' }), ...rateButtons(p, rerender));
  if (openActsId === p.id) el.classList.add('acts-on');
  el.append(title, h('span', { class: 'fr-dyno-end' }, acts, when));
  return el;
}

// The preview: the post opens downwards under its title, with the blog, date, length, the opening
// of the post and every button, but no picture; the posts below move down. On a computer it opens
// after a short pause on the title, so running the pointer down a list doesn't open everything; on
// touch screens tapping the (5m) opens it, and tapping it again closes it.
// It's built on first use, and lives inside the post's row so Tab reaches its buttons in order.
function peekCard(p, row) {
  const card = h('div', { class: 'fr-peek', role: 'group', 'aria-label': 'About this post' });
  // The opening lines are a link to the post: on phones that's how you open it (a tap on the title
  // opens and closes this preview instead).
  const sumEl = h('a', { class: 'fr-peek-sum', href: '#/post/' + p.id }, p.summary || p.excerpt || '');
  const refresh = () => { draw(); row.classList.toggle('seen', !!S.user.reads[p.id]?.opened); };
  const draw = () => fill(card,
    h('div', { class: 'fr-meta' },
      h('a', { class: 'fr-meta-blog', href: '#/feed/' + p.feed }, avatar(p.feed, 'xs'), feedTitle(p.feed, p.id)),
      // In the opened post there's room for the words: "2d ago" and "(9 min)".
      h('span', { title: p.date ? new Date(p.date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null }, ago(p.date)),
      h('span', {}, '(' + Math.max(1, Math.round(p.words / 230)) + ' min)'),
      h('span', { class: 'fr-readstate' }, readButton(p, refresh))),
    sumEl.textContent ? sumEl : null,
    h('div', { class: 'fr-rates fr-peek-actions' }, h('a', { class: 'fr-peek-open', href: '#/post/' + p.id }, 'Open →'), laterButton(p, refresh), saveButton(p, refresh),
      h('i', { class: 'fr-vsep', 'aria-hidden': 'true' }), ...rateButtons(p, refresh)));
  draw();
  prefetch(p.id).then(html => {
    const t = bodyText(html);
    if (t.length > sumEl.textContent.length + 20) { const had = !!sumEl.textContent; sumEl.textContent = t; if (!had) draw(); }
  });
  return card;
}
function attachPeek(row, p, toggle) {
  let card = null, timer = 0;
  const title = row.querySelector('.fr-t');
  const ensure = () => {
    if (!card) {
      card = peekCard(p, row); row.append(card);
      card.addEventListener('mouseleave', (ev) => {
        if (ev.relatedTarget === title || title?.contains(ev.relatedTarget)) return;
        clearTimeout(timer); timer = setTimeout(() => row.classList.remove('peek-on'), 180);
      });
    }
  };
  row.classList.add('has-peek');
  // Computers: resting the pointer on the title for a moment pops the preview up; it stays while
  // the pointer is on the title or the pop-up, and fades a moment after it leaves both.
  title?.addEventListener('mouseenter', () => {
    if (!hoverable.matches) return;
    ensure(); clearTimeout(timer);
    timer = setTimeout(() => {
      // near the bottom of the window, pop up above the title instead
      row.classList.toggle('peek-up', row.getBoundingClientRect().bottom > innerHeight - 260);
      row.classList.add('peek-on');
    }, 300);
  });
  title?.addEventListener('mouseleave', (ev) => {
    if (card?.contains(ev.relatedTarget)) return;
    clearTimeout(timer); timer = setTimeout(() => row.classList.remove('peek-on'), 180);
  });
  row.addEventListener('mouseover', (ev) => { if (card?.contains(ev.target) && row.classList.contains('peek-on')) clearTimeout(timer); });
  row.addEventListener('mouseleave', () => { clearTimeout(timer); timer = setTimeout(() => row.classList.remove('peek-on'), 180); });
  row.addEventListener('focusin', ensure);
  const flip = (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    ensure();
    const open = !row.classList.contains('open');
    for (const o of document.querySelectorAll('.fr-item.open')) if (o !== row) closePeek(o);
    row.classList.toggle('open', open);
    toggle?.setAttribute('aria-expanded', String(open));
    openPeekId = open ? p.id : null;
  };
  toggle?.addEventListener('click', flip);
  // Phones: tapping the title opens and closes the preview; the post opens from the preview's text.
  // (With a mouse or keyboard the title still opens the post straight away.)
  row.querySelector('.fr-t')?.addEventListener('click', (ev) => { if (noHover.matches) flip(ev); });
  // A vote or heart redraws the list: keep the preview that was open open.
  if (openPeekId === p.id) { ensure(); row.classList.add('open'); toggle?.setAttribute('aria-expanded', 'true'); }
}
let openPeekId = null;   // the post whose preview is open (phones), kept across redraws of the list
const noHover = matchMedia('(hover: none)'), hoverable = matchMedia('(hover: hover)');
function closePeek(row) {
  if (row.classList.contains('open')) openPeekId = null;
  row.classList.remove('open');
  row.querySelector('.fr-len')?.setAttribute('aria-expanded', 'false');
}
// A tap or click anywhere else, or Esc, closes an opened preview.
document.addEventListener('click', (ev) => {
  if (!ev.target.isConnected) return;   // a button inside the preview redrew itself (a vote, a heart): not "elsewhere"
  for (const o of document.querySelectorAll('.fr-item.open')) if (!o.contains(ev.target)) closePeek(o);
  for (const o of document.querySelectorAll('.fr-dyno.acts-on')) if (!o.contains(ev.target)) {
    o.classList.remove('acts-on'); o.querySelector('.fr-dyno-when')?.setAttribute('aria-expanded', 'false'); openActsId = null;
  }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') for (const o of document.querySelectorAll('.fr-item.open')) { closePeek(o); o.querySelector('.fr-len')?.focus(); }
});

// ---------- views ----------
// When the tabs don't all fit, the row scrolls sideways: fade the edge that has more tabs behind it.
const navEl = document.querySelector('.fr-nav');
function navEdges() {
  if (!navEl) return;
  const max = navEl.scrollWidth - navEl.clientWidth;
  navEl.classList.toggle('more-l', max > 1 && navEl.scrollLeft > 1);
  navEl.classList.toggle('more-r', max > 1 && navEl.scrollLeft < max - 1);
}
navEl?.addEventListener('scroll', navEdges, { passive: true });
addEventListener('resize', navEdges);
document.fonts?.ready.then(navEdges);
function setNav(view) {
  for (const a of document.querySelectorAll('a[data-view]')) a.classList.toggle('on', a.dataset.view === view);
  // On phones the tabs scroll sideways: bring the current one into view.
  const on = document.querySelector('.fr-nav a.on'), nav = on?.parentElement;
  if (on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2 - nav.offsetLeft, behavior: 'smooth' });
  navEdges();
}
function emptyState() {
  return h('div', { class: 'fr-empty' }, h('div', { class: 'fr-empty-mark', 'aria-hidden': 'true' }, '❦'),
    h('p', {}, 'Nothing here yet.'), h('a', { class: 'fr-btn primary', href: '#/subs' }, 'Add a blog'));
}
function pageHead(title, sub) {
  return h('header', { class: 'fr-pagehead' }, h('h1', {}, title), sub ? h('p', { class: 'fr-sub' }, sub) : null);
}

// Home: the "hybrid" from the post. Blogs sorted by their latest *visible*
// post, last N posts each. No counts. Pinned blogs with unfinished posts on top.
// Home's subtitle: a different slogan each visit (never the same twice in a row).
const SLOGANS = [
  'A feed of your own, filled with things you’ve chosen to follow.',
  'A little corner of the web, curated by you.',
  'The independent web, one subscription at a time.',
  'New writing from the people you’ve chosen to follow.',
  'Your own selection of what the web has to offer.',
  'A feed shaped by your interests, on your terms.',
  'Follow writers. Discover ideas. Make the web your own.',
  'A collection of good things from your corner of the internet.',
  'A place for the parts of the internet you actually want to read.',
  'Your subscriptions, your selection, your reading space.',
  'The web as you’ve chosen to read it.',
  'A feed that reflects your curiosity.',
];
let sloganNow = null;
function slogan() {
  if (sloganNow === null) {
    let last = -1; try { last = +sessionStorage.getItem('mf-slogan'); } catch {}
    sloganNow = Math.floor(Math.random() * (SLOGANS.length - 1));
    if (sloganNow >= last && last >= 0) sloganNow++;
    try { sessionStorage.setItem('mf-slogan', sloganNow); } catch {}
  }
  return SLOGANS[sloganNow];
}
addEventListener('hashchange', () => { if (!/^#\/?(home)?$/.test(location.hash)) sloganNow = null; });
function viewHome() {
  setNav('home');
  const n = S.user.prefs.perBlog || 3, now = Date.now();
  const view = look().base, cards = view === 'cards';
  let rows = keepSteady && steady?.view === 'home'
    ? steady.rows.filter(r => S.feeds[r.fid]).map(r => ({ ...r, vis: r.ids.map(id => S.posts[id]).filter(Boolean) })).filter(r => r.vis.length)
    : null;
  if (!rows) {
    rows = [];
    for (const [fid, posts] of byFeed) {
      const lvl = levelOf(fid);
      if (lvl === 'bookmark') continue;
      const vis = posts.filter(visible).slice(0, n);
      if (!vis.length) continue;
      const pinnedTop = lvl === 'pin' && vis.some(p => unfinished(p) && now - p.date * 1000 < 60 * DAY);
      rows.push({ fid, vis, key: vis[0].date, pinnedTop });
    }
    rows.sort((a, b) => (b.pinnedTop - a.pinnedTop) || (b.key - a.key));
  }
  steady = { view: 'home', rows: rows.map(({ fid, vis, key, pinnedTop }) => ({ fid, key, pinnedTop, ids: vis.map(p => p.id) })) };
  const checked = Math.max(0, ...Object.values(S.feeds).map(f => f.lastFetch || 0));
  const isOld = (p) => levelOf(p.feed) !== 'pin' && now - p.date * 1000 > 14 * DAY;
  fill(main, 
    h('header', { class: 'fr-masthead' },
      h('div', { class: 'fr-date' }, new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })),
      h('h1', {}, 'On the menu'),
      h('p', { class: 'fr-sub fr-slogan' }, slogan(),
        checked ? h('span', { class: 'fr-checked', title: new Date(checked * 1000).toLocaleString() }, ` Last updated ${view === 'minimal' ? ago(checked).replace(/ ago$/, '') : ago(checked)}`) : null)),
    S.user.prefs.viewChosen ? null : viewChooser(),
    rows.length ? markAllBar(rows.flatMap(r => r.vis)) : emptyState(),
    ...rows.map(({ fid, vis, pinnedTop }) => {
      const f = S.feeds[fid];
      return h('section', { class: 'fr-card fr-blog' + (cards ? '' : ' slim') + (view === 'minimal' ? ' min' : '') },
        h('header', { class: 'fr-blog-head' },
          avatar(fid),
          h('div', { class: 'fr-blog-id' },
            h('a', { class: 'fr-blog-name', href: '#/feed/' + fid }, feedTitle(fid)),
            cards ? (aboutOf(fid) ? h('span', { class: 'fr-about' }, aboutOf(fid)) : null)
                  : (f.subtitle && view === 'titles' ? h('span', { class: 'fr-blog-sub' }, f.subtitle) : null)),
          pinnedTop ? h('span', { class: 'fr-chip accent', title: 'Pinned: stays on top until you finish its recent posts' }, 'Pinned') : null,
          agoEl(vis[0].date, { class: 'fr-when' })),
        cards
          ? [postItem(vis[0], { variant: 'lead', fade: isOld(vis[0]) }),
             vis.length > 1 ? h('div', { class: 'fr-more' }, vis.slice(1).map(p => postItem(p, { variant: 'mini', fade: isOld(p) }))) : null]
          : h('ul', { class: 'fr-compact-list' }, vis.map(p => postItem(p, { variant: 'compact', fade: isOld(p) }))));
    }),
  );
}

// Shown once on Today, until a view is picked here or in Settings. Each choice
// carries a small drawing of what it looks like.
function viewSample(k) {
  const line = (w, extra = '') => h('span', { class: 'fr-vs-line' + extra, style: `width:${w}%` });
  const rows = k === 'cards'
    ? [h('span', { class: 'fr-vs-img' }), line(90, ' big'), line(70), line(80), line(55)]
    : [0, 1, 2, 3].map(i => h('span', { class: 'fr-vs-row' }, line([72, 58, 66, 50][i], ' big'),
        k === 'titles' ? h('span', { class: 'fr-vs-meta' }, '•••  ♡ ↑↓') : h('span', { class: 'fr-vs-len' }, '(5m)')));
  return h('span', { class: 'fr-vs fr-vs-' + k, 'aria-hidden': 'true' }, ...rows);
}
function viewChooser() {
  return h('section', { class: 'fr-card fr-chooser', 'aria-labelledby': 'fr-chooser-h' },
    h('h2', { id: 'fr-chooser-h' }, 'How much should each post show?'),
    h('div', { class: 'fr-chooser-opts' }, ...VIEWS.filter(([k]) => k !== 'titles').map(([k, label, desc]) => h('button', {   // first run: two clear choices; List is in Settings
      class: 'fr-chooser-opt' + (viewOf() === k ? ' on' : ''), 'aria-pressed': String(viewOf() === k),
      onclick: () => { setView(k); route(); } }, viewSample(k), h('strong', {}, label), h('span', {}, desc)))),
    h('p', { class: 'fr-sub' }, 'You can change this any time in Settings.'));
}

// Blogs: bucketed by how much you read them, alphabetical inside, plus search.
let blogsEdit = false;   // "Adjust priorities" switched on (kept while the app runs)
function viewBlogs(query = '', params = null) {
  setNav('blogs');
  const input = h('input', { class: 'fr-search', type: 'search', placeholder: 'Search your blogs…', value: query,
    'aria-label': 'Search your blogs', autocomplete: 'off' });
  const list = h('div');
  // "Adjust priorities": every blog with its four levels (Pin, Normal, Picky, Bookmark), sortable.
  const renderPriorities = () => {
    const q = input.value.trim().toLowerCase();
    const sortBy = SUB_SORTS[S.user.prefs.subsSort] ? S.user.prefs.subsSort : 'az';
    const feeds = sortSubs(Object.values(S.feeds), sortBy)
      .filter(f => !q || f.title.toLowerCase().includes(q) || (f.site || f.url).toLowerCase().includes(q));
    const sortPick = h('select', { 'aria-label': 'Sort blogs', onchange: e => { patchUser(['prefs', 'subsSort'], e.target.value); render(); } },
      Object.entries(SUB_SORTS).map(([k, v]) => h('option', { value: k, selected: k === sortBy ? '' : null }, v)));
    fill(list,
      h('dl', { class: 'fr-levels fr-card' }, Object.entries(LEVEL_NAMES).flatMap(([k, v]) => [h('dt', {}, v), h('dd', {}, LEVEL_HELP[k])])),
      feeds.length > 1 ? h('div', { class: 'fr-list-head fr-sort' }, h('label', {}, 'Sort: ', sortPick)) : null,
      feeds.length ? h('div', { class: 'fr-card fr-list' }, feeds.map(f => h('div', { class: 'fr-subrow' },
        avatar(f.id, 'sm'),
        h('a', { class: 'fr-grow', href: '#/feed/' + f.id }, f.title, f.lastError ? h('span', { class: 'fr-err', title: fetchHelp(f.lastError).text }, ' · ' + fetchHelp(f.lastError).short) : null),
        levelSeg(f.id)))) : h('p', { class: 'fr-sub' }, 'Nothing matches'));
  };
  const editBtn = h('button', { class: 'fr-btn' + (blogsEdit ? ' on' : ''), type: 'button', 'aria-pressed': String(blogsEdit),
    onclick: () => { blogsEdit = !blogsEdit; editBtn.classList.toggle('on', blogsEdit); editBtn.setAttribute('aria-pressed', String(blogsEdit)); render(); } }, 'Adjust priorities');
  const render = () => {
    if (blogsEdit) return renderPriorities();
    const q = input.value.trim().toLowerCase();
    const feeds = Object.values(S.feeds);
    let groups;
    if (q) {
      const scored = feeds.map(f => {
        const t = f.title.toLowerCase(), site = (f.site || f.url).toLowerCase();
        const words = t.split(/[^\p{L}\p{N}]+/u);
        const rank = t.startsWith(q) ? 0 : words.some(w => w.startsWith(q)) ? 1 : t.includes(q) ? 2 : site.includes(q) ? 3 : 9;
        return { f, rank };
      }).filter(x => x.rank < 9);
      scored.sort((a, b) => a.rank - b.rank || bucketOf(a.f.id) - bucketOf(b.f.id) || a.f.title.localeCompare(b.f.title));
      groups = [[scored.length ? null : 'Nothing matches', scored.map(x => x.f)]];
    } else {
      groups = BUCKETS.map((name, i) => [name, feeds.filter(f => bucketOf(f.id) === i)
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }))]);
    }
    fill(list, ...groups.filter(([, fs]) => fs.length || q).map(([name, fs]) => h('section', { class: 'fr-group' },
      name ? h('h2', {}, name) : null,
      fs.length ? h('div', { class: 'fr-card fr-list' }, fs.map(f => {
        const latest = (byFeed.get(f.id) || []).find(visible) || (byFeed.get(f.id) || [])[0];
        const tip = (byFeed.get(f.id) || []).slice(0, 5).find(p => !S.user.reads[p.id] && visible(p) && (score(p)?.p ?? 0) > 0.7
          && Date.now() - p.date * 1000 < 21 * DAY);
        return h('a', { class: 'fr-blogrow', href: '#/feed/' + f.id },
          avatar(f.id),
          h('span', { class: 'fr-blog-id' }, h('span', { class: 'fr-blog-name' }, f.title),
            aboutOf(f.id) ? h('span', { class: 'fr-about' }, aboutOf(f.id)) : null,
            h('span', { class: 'fr-blog-latest' }, latest ? 'Latest: ' + latest.title : 'No posts yet'),
            f.categories?.length ? h('span', { class: 'fr-cats' }, catChips(f.id)) : null),
          tip ? h('span', { class: 'fr-chip accent', title: '“' + tip.title + '” looks like your kind of thing' }, 'Maybe this') : null,
          levelOf(f.id) !== 'normal' ? h('span', { class: 'fr-chip' }, LEVEL_NAMES[levelOf(f.id)]) : null,
          (latest ? agoEl(latest.date, { class: 'fr-when' }) : h('span', { class: 'fr-when' })));
      })) : null)));
  };
  input.addEventListener('input', render);
  const tools = blogTools(params);
  const has = Object.keys(S.feeds).length > 0;
  const head = pageHead('Blogs', 'Grouped by how much you actually read them. Groups change slowly, so things stay where you left them.');
  head.classList.add('fr-blogs-head');
  head.append(tools.addBtn);
  fill(main, head, tools.addPanel,
    has ? h('div', { class: 'fr-blogs-search' }, input, editBtn) : null, has ? list : null,
    ...tools.nodes);
  if (has) render();
  // Opened as "add a blog" (the old Subscriptions address, a blog shared to the app), or no blogs yet: the panel is open.
  if (!has || params?.has('add') || location.hash.startsWith('#/subs')) tools.openAdd(true);
  else if (!narrowScreen.matches) input.focus();
  tools.after();
}

// Muse’s Pick (called Chef's choice in the design notes): not comprehensive. A few recent things the model thinks you
// shouldn't miss, at most two per blog.
function viewChef() {
  setNav('chef');
  const now = Date.now();
  const trained = model.E.n + model.I.n;
  const cands = Object.values(S.posts).filter(p => levelOf(p.feed) !== 'bookmark' && !S.user.reads[p.id]
    && now - p.date * 1000 < 21 * DAY && visible(p))
    .map(p => ({ p, s: score(p) })).filter(x => x.s && x.s.p >= 0.55)
    .sort((a, b) => b.s.p - a.s.p);
  let picks = keepSteady && steady?.view === 'chef' ? steady.ids.map(id => S.posts[id]).filter(Boolean).map(p => ({ p })) : null;
  if (!picks) {
    const perFeed = {};
    picks = [];
    for (const x of cands) { if ((perFeed[x.p.feed] = (perFeed[x.p.feed] || 0) + 1) <= 2) picks.push(x); if (picks.length >= 7) break; }
  }
  steady = { view: 'chef', ids: picks.map(x => x.p.id) };
  fill(main, 
    chefMode() ? pageHead('Chef’s Choice', 'Fresh today. I’d start with these.') : pageHead('Muse’s Pick', 'I wonder what you’ll make of these ⋆｡°✩'),
    markAllBar(picks.map(x => x.p)),
    trained < 5 ? h('div', { class: 'fr-banner' }, (chefMode() ? 'The chef doesn’t know your taste yet.' : 'The Muse doesn’t know you yet.') + ' Read a few posts, or vote with the ↑ / ↓ arrows next to titles, and suggestions will show up here.') : null,
    picks.length && isMinimal() ? h('div', { class: 'fr-card fr-list' }, picks.map(({ p }) => postItem(p, { showBlog: true })))
      : picks.length ? h('div', { class: 'fr-grid' }, picks.map(({ p }) => h('div', { class: 'fr-card' }, postItem(p, { variant: 'lead', showBlog: true }))))
      : trained >= 5 ? h('p', { class: 'fr-empty' }, 'Nothing stands out right now. That’s fine.') : null,
  );
}

// Saved: your favourites, most recently saved first. Kept forever (even if you
// unsubscribe from the blog) and exportable as Markdown.
let savedQuery = '';   // kept while you open a result and come back
function viewSaved(params) {
  setNav('saved');
  const later = params?.get('tab') === 'later';
  const saved = (later ? S.user.later : S.user.saved) || {};
  const posts = Object.keys(saved).map(pid => S.posts[pid]).filter(Boolean)
    .sort((a, b) => (saved[b.id].at || 0) - (saved[a.id].at || 0));
  const count = o => Object.keys(o || {}).filter(pid => S.posts[pid]).length;
  const tabs = h('div', { class: 'fr-seg', role: 'group', 'aria-label': 'Which list' },
    ...[[false, 'Favourites', count(S.user.saved)], [true, 'Read later', count(S.user.later)]].map(([k, label, n]) => h('button', {
      class: later === k ? 'on' : '', 'aria-pressed': String(later === k),
      onclick: () => { location.hash = k ? '#/saved?tab=later' : '#/saved'; } }, `${label} · ${n}`)));
  const exportMd = () => {
    const lines = [later ? '# Read later' : '# Saved posts', '', `Exported from mighty_feed on ${new Date().toISOString().slice(0, 10)}.`, ''];
    for (const p of posts) {
      lines.push(`- [${p.title.replace(/[[\]]/g, '')}](${p.link || ''}) — ${feedTitle(p.feed, p.id)}, ${new Date(p.date * 1000).toISOString().slice(0, 10)}`);
      if (p.summary) lines.push(`  ${p.summary}`);
    }
    offerFile(later ? 'read-later.md' : 'saved-posts.md', lines.join('\n') + '\n', 'text/markdown');
  };
  const input = h('input', { class: 'fr-search', type: 'search', value: savedQuery,
    placeholder: later ? 'Search read later…' : 'Search favourites…', 'aria-label': later ? 'Search read later' : 'Search favourites', autocomplete: 'off' });
  const listBox = h('div');
  const renderList = () => {
    savedQuery = input.value;
    const q = savedQuery.trim(), shown = q ? searchPosts(q, posts) : posts;
    fill(listBox, shown.length ? h('div', { class: 'fr-card fr-list' }, shown.map(p => postItem(p, { variant: 'row', showBlog: true })))
      : h('p', { class: 'fr-sub', role: 'status' }, `Nothing ${later ? 'in Read later' : 'in Favourites'} matches “${q}”.`));
  };
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderList, 150); });
  fill(main,
    pageHead('Saved', later ? 'Posts you put aside with the bookmark. They stay here until you remove the bookmark.'
      : 'Posts you saved with the heart. They stay here, and stay stored, until you take the heart off.'),
    h('div', { class: 'fr-toolbar' }, tabs, posts.length ? h('button', { class: 'fr-btn', onclick: exportMd }, 'Export as Markdown') : null, markAllButton(posts)),
    posts.length ? [h('div', { class: 'fr-searchbar' }, input), listBox]
      : h('div', { class: 'fr-empty' }, h('div', { class: 'fr-empty-mark', 'aria-hidden': 'true' }, later ? laterIcon() : heartIcon()),
          h('p', {}, later ? 'Nothing to read later. Tap the bookmark next to any post to put it here.' : 'Nothing saved yet. Tap the heart next to any post to keep it here.')));
  if (posts.length) renderList();
}

// Everything: the firehose, plus a search over every stored post.
let allQuery = '';   // kept while you open a result and come back
const fold = t => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function searchPosts(q, pool = Object.values(S.posts)) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return pool;
  return pool.filter(p => {
    const hay = fold([p.title, p.summary, p.excerpt, feedTitle(p.feed), ...(p.tags || [])].join(' '));
    return words.every(w => hay.includes(w));
  }).sort((a, b) => b.date - a.date);
}
function viewAll() {
  setNav('all');
  const input = h('input', { class: 'fr-search', type: 'search', placeholder: 'Search all posts…', value: allQuery,
    'aria-label': 'Search all posts', autocomplete: 'off' });
  const body = h('div');
  const render = () => {
    allQuery = input.value;
    const q = allQuery.trim();
    if (!q) {
      const now = Date.now();
      const posts = Object.values(S.posts).filter(p => now - p.date * 1000 < 30 * DAY && visible(p))
        .sort((a, b) => b.date - a.date).slice(0, 300);
      fill(body, markAllBar(posts),
        posts.length ? h('div', { class: 'fr-card fr-list' }, posts.map(p => postItem(p, { variant: 'row', showBlog: true }))) : emptyState());
      return;
    }
    const found = searchPosts(q), shown = found.slice(0, 200);
    fill(body,
      h('p', { class: 'fr-sub', role: 'status' }, found.length
        ? (found.length > shown.length ? `Showing the newest ${shown.length} matches. Add a word to narrow it down.` : '')
        : `Nothing matches “${q}”. The search looks at titles, summaries, blog names and tags, not the full text.`),
      shown.length ? h('div', { class: 'fr-card fr-list' }, shown.map(p => postItem(p, { variant: 'row', showBlog: true, explain: true }))) : null);
  };
  let t;
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 150); });
  fill(main,
    pageHead('Everything', 'Every visible post from the last 30 days, newest first. Filters and blog settings still apply; for a calmer view, use the Menu. The search covers every stored post, hidden ones too.'),
    h('div', { class: 'fr-searchbar' }, input),
    body,
  );
  render();
}

// One blog: ALL posts, including filtered ones, with the reason. Filters are
// built and removed right here, and the list updates instantly.
function viewFeed(fid) {
  setNav('');
  const f = Object.hasOwn(S.feeds, fid) ? S.feeds[fid] : null;
  if (!f) { fill(main, h('p', { class: 'fr-empty' }, 'That blog is not in your subscriptions.')); return; }
  const listEl = h('div', { class: 'fr-card fr-list' });
  const rulesEl = h('div');
  const renderList = () => {
    const posts = byFeed.get(fid) || [];
    fill(listEl, ...posts.map(p => postItem(p, { variant: 'row', explain: true })));
    if (!posts.length) fill(listEl, h('p', { class: 'fr-empty' }, 'No posts fetched yet.'));
  };
  const renderRules = () => {
    const rs = rulesFor(fid);
    const nHidden = (byFeed.get(fid) || []).filter(p => hiddenWhy(p, { ignoreLevel: true })).length;
    fill(rulesEl, 
      rs.length ? h('div', { class: 'fr-rules' }, rs.map(r => h('span', { class: 'fr-rule' }, 'Hide if ' + ruleText(r) + (r.feed === '*' ? ' (all blogs)' : ''),
        h('button', { title: 'Remove this filter', 'aria-label': 'Remove filter', onclick: () => { removeRule(r.id); refresh(); } }, '×')))) : null,
      h('p', { class: 'fr-sub small' }, nHidden ? `${nHidden} post${nHidden > 1 ? 's are' : ' is'} hidden from Home; they stay listed below, greyed, with the reason.` : 'Nothing from this blog is hidden.'),
    );
  };
  const refresh = () => { renderRules(); renderList(); };
  const kind = h('select', { 'aria-label': 'Filter type' },
    h('option', { value: 'title' }, 'title contains'), h('option', { value: 'minWords' }, 'has fewer words than'),
    h('option', { value: 'maxWords' }, 'has more words than'), h('option', { value: 'tag' }, 'is tagged'));
  const val = h('input', { type: 'text', placeholder: 'e.g. Open Thread', 'aria-label': 'Filter value' });
  kind.addEventListener('change', () => { val.type = kind.value.endsWith('Words') ? 'number' : 'text'; val.placeholder = kind.value.endsWith('Words') ? '1000' : kind.value === 'tag' ? 'e.g. podcast' : 'e.g. Open Thread'; });
  const add = (ev) => { ev.preventDefault(); const v = val.value.trim(); if (!v) return; addRule({ feed: fid, kind: kind.value, value: v }); val.value = ''; refresh(); };
  fill(main, 
    h('header', { class: 'fr-feedhead' },
      avatar(fid, 'lg'),
      h('div', {},
        h('h1', {}, f.title),
        f.subtitle ? h('p', { class: 'fr-blog-sub big' }, f.subtitle) : null,
        f.siteDescription && !(f.subtitle || '').toLowerCase().includes(f.siteDescription.toLowerCase().slice(0, 40))
          && !f.siteDescription.toLowerCase().includes((f.subtitle || '~~').toLowerCase().slice(0, 40))
          ? h('p', { class: 'fr-about big' }, f.siteDescription) : (!f.subtitle && f.siteDescription ? h('p', { class: 'fr-about big' }, f.siteDescription) : null),
        noteBox(fid),
        f.categories?.length ? h('p', { class: 'fr-cats' }, catChips(fid)) : null,
        h('p', { class: 'fr-sub small' }, f.site ? h('a', { href: f.site, target: '_blank', rel: 'noopener noreferrer' }, f.site.replace(/^https?:\/\//, '').replace(/\/$/, '') + ' ↗') : f.url,
          f.lastError ? h('span', { class: 'fr-err' }, ' · ' + fetchHelp(f.lastError).short) : null),
        f.lastError ? h('div', { class: 'fr-fetchhelp' }, h('p', {}, fetchHelp(f.lastError).text),
          fetchHelp(f.lastError).text === f.lastError ? null : h('details', {}, h('summary', {}, 'Technical details'), h('code', {}, f.lastError))) : null)),
    h('div', { class: 'fr-toolbar' }, levelSeg(fid, refresh),
      h('button', { class: 'fr-btn link', onclick: () => unsubscribe(fid) }, 'Unsubscribe')),
    h('details', { class: 'fr-card fr-filters', open: rulesFor(fid).length ? true : null },
      h('summary', {}, 'Filters', rulesFor(fid).length ? h('span', { class: 'fr-chip' }, String(rulesFor(fid).length)) : null),
      h('form', { class: 'fr-form', onsubmit: add }, 'Hide posts whose', kind, val, h('button', { class: 'fr-btn' }, 'Add')),
      rulesEl),
    h('div', { class: 'fr-list-head' }, h('h2', {}, 'All posts'), markAllButton(byFeed.get(fid) || [])),
    listEl,
  );
  refresh();
}

// Your own description of a blog: shown first everywhere, editable here.
function noteBox(fid) {
  if (!Object.hasOwn(S.feeds, fid)) return h('div');
  const f = S.feeds[fid];
  const box = h('div', { class: 'fr-note' });
  const show = () => fill(box,
    f.note ? h('p', {}, h('span', { class: 'fr-note-label' }, 'Your note '), f.note) : null,
    h('button', { class: 'fr-btn link', onclick: edit }, f.note ? 'Edit note' : 'Add your own note about this blog'));
  const edit = () => {
    const ta = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'What is this blog about, for you? Shown on Home and in Blogs, before the site’s own description.' });
    ta.value = f.note || '';
    const save = async () => {
      f.note = ta.value.trim();
      try { await api('POST', '/api/feeds/' + fid, { note: f.note }); } catch (e) { toast(e.message); }
      show();
    };
    fill(box, ta, h('div', { class: 'fr-form' }, h('button', { class: 'fr-btn primary', onclick: save }, 'Save'),
      h('button', { class: 'fr-btn', onclick: show }, 'Cancel')));
    ta.focus();
  };
  show();
  return box;
}

// ---------- sorting the subscription list ----------
const SUB_SORTS = { az: 'A–Z', added: 'Recently added', first: 'First added', latest: 'Latest post', level: 'Level', taste: 'Your taste' };
const byName = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
const latestDate = f => (byFeed.get(f.id) || [])[0]?.date || 0;
// How much you seem to like a blog: the average predicted score (from your
// ↑/↓ votes and what you read, weighed by the slider in Settings) of its
// latest 20 posts. null when there is nothing to go on yet.
function blogTaste(f) {
  const ss = (byFeed.get(f.id) || []).slice(0, 20).map(score).filter(Boolean);
  return ss.length ? ss.reduce((t, x) => t + x.p, 0) / ss.length : null;
}
function sortSubs(feeds, how) {
  const order = { pin: 0, normal: 1, picky: 2, bookmark: 3 };
  const cmp = {
    az: byName,
    added: (a, b) => (b.added || 0) - (a.added || 0) || byName(a, b),
    first: (a, b) => (a.added || 0) - (b.added || 0) || byName(a, b),
    latest: (a, b) => latestDate(b) - latestDate(a) || byName(a, b),
    level: (a, b) => (order[levelOf(a.id)] ?? 1) - (order[levelOf(b.id)] ?? 1) || byName(a, b),
  }[how];
  if (cmp) return feeds.sort(cmp);
  // Your taste: best first; blogs with nothing to go on yet go last, A–Z.
  const t = new Map(feeds.map(f => [f.id, blogTaste(f)]));
  return feeds.sort((a, b) => {
    const x = t.get(a.id), y = t.get(b.id);
    if (x == null || y == null) return (x == null) - (y == null) || byName(a, b);
    return y - x || byName(a, b);
  });
}

const LEVEL_NAMES = { pin: 'Pin', normal: 'Normal', picky: 'Picky', bookmark: 'Bookmark' };
const LEVEL_HELP = {
  pin: 'Show everything, and keep the blog at the top of the Menu until you’ve finished its recent posts.',
  normal: 'Show new posts; they gently fade with age. If you stop reading the blog, the reader starts quietly skipping posts it’s confident you won’t want.',
  picky: 'Only show posts the reader thinks you’ll like. Everything is still listed on the blog’s own page.',
  bookmark: 'Never put posts anywhere. The blog stays in your list and search, one click away.',
};
function levelSeg(fid, after) {
  if (!Object.hasOwn(S.feeds, fid)) return h('div');
  const seg = h('div', { class: 'fr-seg', role: 'group', 'aria-label': 'How much of this blog to show' });
  for (const lv of Object.keys(LEVEL_NAMES)) seg.append(h('button', {
    class: levelOf(fid) === lv ? 'on' : '', title: LEVEL_HELP[lv], 'aria-pressed': String(levelOf(fid) === lv),
    onclick: async () => {
      S.feeds[fid].level = lv;
      for (const b of seg.children) { b.classList.toggle('on', b.textContent === LEVEL_NAMES[lv]); b.setAttribute('aria-pressed', String(b.textContent === LEVEL_NAMES[lv])); }
      after?.();
      await api('POST', '/api/feeds/' + fid, { level: lv }).catch(e => toast(e.message));
    },
  }, LEVEL_NAMES[lv]));
  return seg;
}

// Under the Blogs list: add a blog, import / export, check all blogs. (This was the Subscriptions tab.)
function blogTools(params) {
  const input = h('input', { type: 'text', placeholder: 'A blog’s address, e.g. dynomight.net', 'aria-label': 'Blog address' });
  const status = h('span', { class: 'fr-sub' });
  const doAdd = async (url) => {
    if (!url) return;
    status.textContent = 'Looking for a feed…';
    try {
      const r = await api('POST', '/api/subscribe', { url });
      await load();
      status.textContent = '';
      toast(r.existed ? `You already follow ${r.feed.title}.` : `Subscribed to ${r.feed.title}.`);
      location.hash = '#/feed/' + r.feed.id;
    } catch (e) { status.textContent = ''; toast('Couldn’t subscribe: ' + e.message); }
  };
  const bm = `javascript:location.href='${location.origin}/add?url='+encodeURIComponent(location.href)`;
  // Android's file picker filters by file type, and OPML files rarely have one it knows: allow any file there.
  const file = h('input', { type: 'file', accept: backend.device ? null : '.opml,.xml,text/xml', 'aria-label': 'OPML file', onchange: async () => {
    if (!file.files[0]) return;
    const text = await file.files[0].text();
    file.value = '';
    try {
      const r = await api('POST', '/api/opml', { text });
      toast(r.queued ? `Importing ${r.queued} blog${r.queued === 1 ? '' : 's'}… Progress is shown above.` : 'No blogs found in that file.');
      watchImport();
    } catch (e) { toast('Import failed: ' + e.message); watchImport(); }
  } });
  const importBox = h('div', { class: 'fr-import', id: 'fr-import' });
  // Shows progress while an import runs, then which blogs couldn't be added and why.
  // "Add a blog" opens this panel right under the button at the top of Blogs.
  const addPanel = h('section', { class: 'fr-addpanel', id: 'fr-add', 'aria-label': 'Add a blog', hidden: true },
    backend.device
      ? h('div', { class: 'fr-banner' }, 'Easiest way: while reading a blog in your browser, tap ', h('strong', {}, 'Share'), ', then ', h('strong', {}, 'mighty_feed'), '. It subscribes to that blog, no feed addresses needed.')
      : h('div', { class: 'fr-banner' }, 'Easiest way: drag ', h('a', { href: bm, class: 'fr-btn', onclick: e => { e.preventDefault(); toast('Drag this button to your bookmarks bar, then click it while you’re on any blog.'); } }, '+ mighty_feed'),
        ' to your bookmarks bar. Then, on any blog, click it to subscribe — no feed addresses needed.'),
    h('form', { class: 'fr-form', onsubmit: e => { e.preventDefault(); doAdd(input.value.trim()); } },
      input, h('button', { class: 'fr-btn primary' }, 'Subscribe'), status),
    h('p', { class: 'fr-sub' }, 'Paste the blog’s normal web address; the reader finds the feed itself.'));
  const addBtn = h('button', { class: 'fr-btn primary fr-addbtn', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'fr-add',
    onclick: () => openAdd(addPanel.hidden) }, '+ Add a blog');
  const openAdd = (open = true) => {
    addPanel.hidden = !open; addBtn.setAttribute('aria-expanded', String(open)); addBtn.classList.toggle('on', open);
    if (open) input.focus();
  };
  const nodes = [
    h('h2', {}, 'Import / export'),
    importBox,
    h('div', { class: 'fr-form' }, h('label', {}, 'Import OPML from another reader: ', file),
      backend.device
        ? h('button', { class: 'fr-btn', onclick: async () => { try { offerFile('subscriptions.opml', await api('GET', '/api/opml'), 'text/x-opml'); } catch (e) { toast(e.message); } } }, 'Export OPML')
        : h('a', { class: 'fr-btn', href: '/api/opml', download: 'subscriptions.opml' }, 'Export OPML')),
    h('div', { class: 'fr-form' }, h('button', { class: 'fr-btn', onclick: async (e) => {
      e.target.disabled = true; e.target.textContent = 'Checking all blogs…';
      try { const r = await api('POST', '/api/refresh', {}); await load(); toast(r.new ? `${r.new} new post${r.new > 1 ? 's' : ''}.` : 'Nothing new.'); route(); }
      catch (err) { toast(err.message); e.target.disabled = false; }
    } }, 'Check all blogs now')),
  ];
  const after = () => {
    watchImport();
    const pre = params?.get('add');
    if (pre) { input.value = pre; history.replaceState(null, '', '#/subs'); doAdd(pre); }
  };
  return { nodes, after, addPanel, addBtn, openAdd };
}

function viewSettings() {
  setNav('settings');
  const p = S.user.prefs;
  const slider = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: p.slider ?? 0.5, 'aria-label': 'Balance between reading behaviour and ratings' });
  slider.addEventListener('change', () => { patchUser(['prefs', 'slider'], +slider.value); model = train(); });
  const per = h('input', { type: 'number', min: 1, max: 10, value: p.perBlog || 3 });
  per.addEventListener('change', () => patchUser(['prefs', 'perBlog'], Math.min(10, Math.max(1, +per.value || 3))));
  const nr = Object.keys(S.user.ratings).length, nread = Object.keys(S.user.reads).length;
  const layout = h('div', { class: 'fr-seg', role: 'group', 'aria-label': 'View' },
    ...viewsNow().map(([k, label, desc]) => h('button', {
      class: viewOf() === k ? 'on' : '', 'aria-pressed': String(viewOf() === k), title: desc,
      onclick: () => { setView(k); viewSettings(); } }, label)));
  fill(main, 
    pageHead('Settings'),
    h('div', { class: 'fr-field' }, h('strong', {}, 'View '), layout,
      h('p', { class: 'fr-sub' }, viewsNow().find(([k]) => k === viewOf())[2])),
    h('div', { class: 'fr-field' }, h('strong', {}, 'Theme '),
      h('div', { class: 'fr-seg', role: 'group', 'aria-label': 'Theme' },
        ...[['dark', 'Dark'], ['light', 'Light'], ['system', 'Match my device']].map(([k, label]) => h('button', {
          class: (p.theme || 'dark') === k ? 'on' : '', 'aria-pressed': String((p.theme || 'dark') === k),
          onclick: () => { patchUser(['prefs', 'theme'], k, { now: true }); applyAccent(); viewSettings(); } }, label)))),
    h('div', { class: 'fr-field' }, h('strong', {}, 'Colour '),
      h('div', { class: 'fr-swatches', role: 'group', 'aria-label': 'Accent colour' },
        ...Object.entries(ACCENTS).map(([k, c]) => {
          const on = (ACCENTS[p.accent] ? p.accent : 'purple') === k;
          return h('button', { class: 'fr-swatch' + (on ? ' on' : ''), style: `--c:${isLight() ? LIGHT_FILLS[k] : c}`, title: k[0].toUpperCase() + k.slice(1), 'aria-label': k[0].toUpperCase() + k.slice(1) + ' accent', 'aria-pressed': String(on),
            onclick: () => { patchUser(['prefs', 'accent'], k, { now: true }); applyAccent(); viewSettings(); } });
        }))),
    h('label', { class: 'fr-field' }, h('strong', {}, 'What should “you’ll probably like this” mean?'),
      h('p', { class: 'fr-sub' }, 'This only affects Picky blogs, rarely-read Normal blogs, Muse’s Pick and the “maybe this” hints. Nothing is ever reordered on Home by it.'),
      slider, h('div', { class: 'fr-ends' }, h('span', {}, '← What I actually read'), h('span', {}, 'What I say I want (my votes) →'))),
    h('p', { class: 'fr-sub' }, `The reader has learned from ${nread} post${nread === 1 ? '' : 's'} you opened and ${nr} vote${nr === 1 ? '' : 's'}.`,
      nr ? h('button', { class: 'fr-btn link', onclick: () => { if (confirm('Forget all your up/down votes?')) { for (const k of Object.keys(S.user.ratings)) patchUser(['ratings', k], null); model = train(); viewSettings(); } } }, ' Forget votes') : null),
    h('label', { class: 'fr-field' }, h('strong', {}, 'Posts per blog on Home '), per),
    h('h2', {}, 'Global filters'),
    h('p', { class: 'fr-sub' }, 'Filters for a single blog live on that blog’s page. These apply everywhere:'),
    globalRules(),
    backend.device ? null : foldSection('Shortcut keys', h('p', { class: 'fr-sub' }, h('kbd', {}, '/'), ' search blogs · ', h('kbd', {}, 'g'), ' then ', h('kbd', {}, 'h'), '/', h('kbd', {}, 'b'), '/', h('kbd', {}, 'c'), ' go to Home/Blogs/' + pickName() + ' · ',
      h('kbd', {}, 'Esc'), ' back · in a post: ', h('kbd', {}, '+'), ' vote up, ', h('kbd', {}, '-'), ' vote down, ', h('kbd', {}, 's'), ' favourite, ', h('kbd', {}, 'l'), ' read later, ', h('kbd', {}, 'm'), ' read / unread, ', h('kbd', {}, 'o'), ' open original')),
    foldSection('Your data',
      backend.device
        ? h('p', { class: 'fr-sub' }, 'Everything is stored inside the app, on this phone only. Uninstalling the app deletes it, so keep a backup somewhere safe: let the app save one every week, or make a backup file yourself. Backups hold your blogs, settings, votes, read marks, favourites and a link to every post, but not the articles’ texts: after a restore those are fetched again from the blogs, and older posts open on the blog itself. That keeps backups small.')
        : h('p', { class: 'fr-sub' }, 'Everything is in one folder' + (S.dataDir ? ': ' : '.'), S.dataDir ? h('code', {}, S.dataDir) : null, '. It holds state.json (subscriptions, ratings, reading positions, filters) and one HTML file per post. Copy that folder to move or back it up with the texts included. Backup files hold everything but the articles’ texts, which are fetched again from the blogs after a restore.')),
    foldSection('Create backups',
      backend.dataExtras ? backend.dataExtras(h) : null,
      backupBox()),
    foldSection('Sync with another device',
      h('p', { class: 'fr-sub' }, 'Moves your blogs, favourites and read-later list between your phone and computer, by hand: make a sync file here, move it to the other device (email it to yourself, a cloud folder, a USB cable), and add it there. It only adds what is missing: nothing on the other device is changed or removed. Votes, read marks, filters and settings stay where they are.'),
      syncBox()),
    foldSection('App info and updates',
      backend.settingsExtras ? backend.settingsExtras(h)
        : h('p', { class: 'fr-sub' }, `mighty_feed${S.version ? ', version ' + S.version : ''}. New versions are on `,
          h('a', { href: 'https://github.com/daijal/mighty_feed/releases', target: '_blank', rel: 'noopener noreferrer' }, 'the Releases page'),
          ': download the new copy and use it instead of this one. Your blogs and reading history stay where they are.'),
      S.canQuit ? quitBox() : null),
    advancedSettings(),   // last, small: for people with strong preferences
  );
}
// A Settings section that opens when you click its title. Which ones are open is remembered
// while the app is open, since Settings redraws itself after every change.
const foldsOpen = new Set();
function foldSection(title, ...kids) {
  const d = h('details', { class: 'fr-fold', open: foldsOpen.has(title) ? true : null },
    h('summary', {}, h('h2', {}, title)), h('div', { class: 'fr-fold-body' }, ...kids));
  d.addEventListener('toggle', () => { if (d.open) foldsOpen.add(title); else foldsOpen.delete(title); });
  return d;
}
// "Mark all as read" is off by default: it pulls toward treating the reader
// as an inbox to empty (see DESIGN.md). Turning it on asks first.
const MARK_ALL_WARNING = 'Only turn this on if you’re really sure it makes reading more enjoyable for you. It shouldn’t feel like a backlog 🩷';
// Advanced settings: off by default, so most people only ever see the three views. Turned on,
// they add a fourth view, Custom, built from these switches, and "Mark all as read".
function advancedSettings() {
  const p = S.user.prefs, on = advancedOn();
  const sw = h('input', { type: 'checkbox', checked: on ? true : null });
  sw.addEventListener('change', () => {
    patchUser(['prefs', 'advanced'], sw.checked, { now: true });
    if (!sw.checked && p.layout === 'custom') patchUser(['prefs', 'layout'], customLook().base, { now: true });
    applyAccent(); viewSettings();
  });
  const head = h('label', { class: 'fr-field fr-adv-toggle' }, sw, h('span', {}, ' Advanced settings'),
    h('span', { class: 'fr-sub small' }, ' for users with strong preferences ;)'));
  if (!on) return head;
  const c = customLook();
  const save = (next) => {
    patchUser(['prefs', 'custom'], next);
    setView('custom'); viewSettings();
  };
  const box = (k, label) => {
    const b = h('input', { type: 'checkbox', checked: c[k] ? true : null });
    b.addEventListener('change', () => save({ ...c, [k]: b.checked }));
    return h('label', { class: 'fr-check' }, b, ' ' + label);
  };
  const lines = h('select', { 'aria-label': 'Lines of summary' },
    ...[['', 'As the view has it'], ['0', 'None'], ...[1, 2, 3, 4, 5, 6].map(n => [String(n), n + (n === 1 ? ' line' : ' lines')])]
      .map(([v, t]) => h('option', { value: v, selected: String(c.lines ?? '') === v ? true : null }, t)));
  lines.addEventListener('change', () => save({ ...c, lines: lines.value === '' ? null : +lines.value }));
  return h('div', {}, head,
    h('section', { class: 'fr-advanced', 'aria-label': 'Advanced settings' },
      h('h2', {}, 'Custom view'),
      h('p', { class: 'fr-sub' }, 'Changing anything here switches you to the Custom view. It’s kept with your other settings, also in backups and sync files.'),
      h('div', { class: 'fr-field' }, h('strong', {}, 'Start from '),
        h('div', { class: 'fr-seg', role: 'group', 'aria-label': 'Start from' },
          ...VIEWS.map(([k, label]) => h('button', { class: c.base === k ? 'on' : '', 'aria-pressed': String(c.base === k),
            onclick: () => save({ ...PRESETS[k] }) }, label)))),
      h('div', { class: 'fr-field' }, h('strong', {}, 'On each post'),
        h('div', { class: 'fr-checks' }, box('date', 'Date'), box('length', 'Reading time'), box('read', 'Read mark'),
          box('heart', 'Heart'), box('later', 'Read later'), box('votes', 'Votes ↑ / ↓'))),
      h('div', { class: 'fr-field' }, h('strong', {}, 'Around the posts'),
        h('div', { class: 'fr-checks' }, box('logos', 'Blog logos'), box('pictures', 'Pictures'),
          box('peek', 'Preview card when pointing at a title (List and dynomight)'),
          box('colors', 'Coloured symbols (pink heart, green up-vote…)'), box('updated', '“Last updated” on the Menu'),
          box('print', 'Printer’s marks'))),
      h('label', { class: 'fr-field' }, h('strong', {}, 'Lines of summary '), lines),
      markAllSetting()),
    h('label', { class: 'fr-field' }, h('strong', {}, 'Check blogs every '), refreshEvery(), ' minutes'),
    h('p', { class: 'fr-sub' }, 'Missing a setting? ',
      h('a', { href: 'https://github.com/daijal/mighty_feed/issues', target: '_blank', rel: 'noopener noreferrer' }, 'Request settings and features here'), '.'));
}
function refreshEvery() {
  const every = h('input', { type: 'number', min: 5, max: 1440, value: S.user.prefs.refreshMinutes || 60 });
  every.addEventListener('change', () => patchUser(['prefs', 'refreshMinutes'], Math.max(5, +every.value || 60)));
  return every;
}
function markAllSetting() {
  const box = h('input', { type: 'checkbox', checked: S.user.prefs.markAll ? true : null });
  box.addEventListener('change', () => {
    if (box.checked && !confirm(MARK_ALL_WARNING)) { box.checked = false; return; }
    patchUser(['prefs', 'markAll'], box.checked, { now: true });
  });
  return h('label', { class: 'fr-field' }, box, ' Show “Mark all as read” above lists ',
    h('span', { class: 'fr-sub small' }, '(off by default)'));
}
// The computer version runs quietly in the background (no window): this stops it.
function quitBox() {
  const quit = async () => {
    saveProgress(true);
    clearTimeout(opTimer);
    if (pendingOps.length) { const ops = pendingOps; pendingOps = []; await api('POST', '/api/user', { ops }).catch(() => {}); }
    try { await api('POST', '/api/quit', {}); } catch (e) { toast('Could not stop it: ' + e.message); return; }
    fill(main, h('div', { class: 'fr-empty' }, h('p', {}, 'mighty_feed has stopped. You can close this tab.'),
      h('p', { class: 'fr-sub' }, 'To read again, start mighty_feed the way you usually do.')));
  };
  return h('div', {},
    h('h3', {}, 'Stop mighty_feed'),
    h('p', { class: 'fr-sub' }, `mighty_feed ${S.version || ''} runs in the background on this computer, also when this tab is closed, and keeps fetching new posts. Stop it here; starting it again opens this page.`),
    h('button', { class: 'fr-btn', onclick: quit }, 'Quit mighty_feed'));
}
function syncBox() {
  const status = h('span', { class: 'fr-sub', role: 'status' });
  const make = async (e) => {
    e.target.disabled = true; status.textContent = 'Preparing…';
    try {
      const data = await api('GET', '/api/sync');
      offerFile(`mighty_feed-sync-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
      status.textContent = '';
    } catch (err) { status.textContent = ''; toast('Could not make the sync file: ' + err.message); }
    e.target.disabled = false;
  };
  const file = h('input', { type: 'file', accept: backend.device ? null : '.json,application/json', 'aria-label': 'Sync or backup file', onchange: async () => {
    const f = file.files[0]; if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { toast('That file isn’t a mighty_feed sync file.'); file.value = ''; return; }
    status.textContent = 'Adding…';
    try {
      const r = await api('POST', '/api/merge', { backup: data });
      await load();
      status.textContent = '';
      toast(r.blogs || r.posts
        ? `Added ${r.blogs} blog${r.blogs === 1 ? '' : 's'} and ${r.posts} saved post${r.posts === 1 ? '' : 's'}.${r.blogs ? ' Their posts arrive in a moment.' : ''}`
        : 'Nothing new: this device already has everything in that file.');
    } catch (err) { status.textContent = ''; toast('Could not add it: ' + err.message); }
    file.value = '';
  } });
  return h('div', { class: 'fr-form' },
    h('button', { class: 'fr-btn', onclick: make }, 'Make a sync file'),
    h('label', {}, 'Add from another device: ', file), status);
}
// OPML import progress. It always writes into the box on the page as it is now:
// on the phone, choosing a file hides the app, and coming back redraws the page.
let importPoll = null;
async function watchImport() {
  clearTimeout(importPoll);
  let st;
  try { st = await api('GET', '/api/import'); } catch { return; }
  const box = document.getElementById('fr-import');
  if (!st.total || !box) return;   // nothing to show, or not on Blogs (it starts again there)
  const net = st.failed.filter(x => x.kind === 'network'), nofeed = st.failed.filter(x => x.kind !== 'network');
  const list = xs => h('ul', { class: 'fr-failed' }, xs.map(x => h('li', {},
    h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, x.title), h('span', { class: 'fr-err' }, ' — ' + x.error))));
  const retry = async (ev) => {
    ev.target.disabled = true;
    try { await api('POST', '/api/import/retry', {}); box.dataset.loaded = ''; watchImport(); }
    catch (e) { toast(e.message); ev.target.disabled = false; }
  };
  fill(box, h('div', { class: 'fr-card fr-import-card' },
    h('strong', {}, st.running
      ? (st.paused ? `Paused at ${st.done} of ${st.total}: it continues when mighty_feed is back in front.` : `Importing… ${st.done} of ${st.total}`)
      : `Import finished: ${st.added.length} of ${st.total} blogs added.`),
    st.running ? h('p', { class: 'fr-sub small' }, 'Keep mighty_feed open until it’s done: phones cut the network of apps in the background.') : null,
    net.length ? [
      h('p', { class: 'fr-sub small' }, st.stopped
        ? `The network stopped answering, so ${net.length} blog${net.length === 1 ? ' was' : 's were'} not added. Check the connection, then retry: blogs already added aren’t doubled.`
        : `${net.length} blog${net.length === 1 ? '' : 's'} couldn’t be reached (a network problem, not the blog). Retry when the connection is good: blogs already added aren’t doubled.`),
      st.running ? null : h('button', { class: 'fr-btn primary', onclick: retry }, `Retry ${net.length === st.failed.length ? 'these' : 'all that failed'} (${st.failed.length})`),
      h('details', {}, h('summary', {}, 'Which ones'), list(net))] : null,
    nofeed.length ? [h('p', { class: 'fr-sub small' }, 'No feed found for these. Try pasting their address above, or tell whoever made the list:'), list(nofeed)] : null));
  if (st.running) importPoll = setTimeout(watchImport, 2000);
  else if (!box.dataset.loaded) { box.dataset.loaded = '1'; await load(); }
}
// Backup / restore: one file with everything (blogs, notes, levels, filters, votes,
// stars, read later, read state, reading positions, settings and stored posts).
// The same file works in the computer version and the Android app.
function backupBox() {
  const status = h('span', { class: 'fr-sub', role: 'status' });
  const backup = async (e) => {
    e.target.disabled = true; status.textContent = 'Preparing…';
    try {
      const name = `mightyfeed-backup-${new Date().toISOString().slice(0, 10)}.json`;
      // The phone app writes big backups in pieces (see device.js saveBackup).
      if (backend.saveBackup) {
        status.textContent = 'Saving…';
        const done = await backend.saveBackup(name);
        if (done !== null) { status.textContent = ''; e.target.disabled = false; return; }
      }
      const data = await api('GET', '/api/backup');
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      offerFile(`mightyfeed-backup-${new Date().toISOString().slice(0, 10)}.json`, text, 'application/json');
      status.textContent = '';
    } catch (err) { status.textContent = ''; toast('Backup failed: ' + err.message); }
    e.target.disabled = false;
  };
  const file = h('input', { type: 'file', accept: backend.device ? null : '.json,application/json', 'aria-label': 'Backup file', onchange: async () => {
    let f = file.files[0]; if (!f) return;
    // The phone reads big backups in pieces (device.js restoreFile); the computer
    // version gets the whole file in one request.
    let data = null, head;
    try {
      // Read a normal-sized backup from Android's file once, into memory: reading a
      // picked file a second time can fail on Android. Older backups with article
      // texts can be much bigger; those are read straight from the file, in one pass.
      if (backend.restoreFile && f.size <= 32e6) f = new Blob([await f.arrayBuffer()]);
      if (backend.restoreFile) head = await backend.peekBackup(f);
      else { data = JSON.parse(await f.text()); head = { format: data?.format, exported: data?.exported, blogs: Object.keys(data?.state?.feeds || {}).length }; }
    } catch { head = null; }
    if (head?.format !== 'mightyfeed-backup') { toast('That file isn’t a mighty_feed backup.'); file.value = ''; return; }
    const n = head.blogs || 0;
    if (!confirm(`Replace everything here with this backup from ${String(head.exported || '').slice(0, 10) || 'an unknown date'} (${n} blog${n === 1 ? '' : 's'})? What is here now will be lost.`)) { file.value = ''; return; }
    status.textContent = 'Restoring…';
    try {
      pendingOps = []; clearTimeout(opTimer);   // unsaved clicks would land on top of the backup
      if (backend.restoreFile) await backend.restoreFile(f);
      else await api('POST', '/api/restore', { backup: data });
      contentCache.clear();
      await load();
      toast('Restored. Fetching article texts from the blogs…');
      viewSettings();
      // Backups hold links, not texts: fetch every feed once so its posts' texts come back.
      api('POST', '/api/refresh', {}).then(() => { contentCache.clear(); return load(); }).catch(() => {});
    } catch (err) { status.textContent = ''; toast('Restore failed: ' + err.message); }
    file.value = '';
  } });
  return [
    backend.dataExtras ? h('h3', {}, 'Backup file') : null,
    h('div', { class: 'fr-form' }, h('button', { class: 'fr-btn', onclick: backup }, 'Make a backup file')),
    h('h3', {}, 'Restore'),
    h('p', { class: 'fr-sub' }, 'Replaces everything here with a backup file' + (backend.dataExtras ? ', for example the newest automatic one.' : '.')),
    h('div', { class: 'fr-form' }, h('label', {}, 'Restore from a backup: ', file)),
    status];
}
function globalRules() {
  const box = h('div');
  const kind = h('select', { 'aria-label': 'Filter type' }, h('option', { value: 'title' }, 'title contains'), h('option', { value: 'minWords' }, 'has fewer words than'),
    h('option', { value: 'maxWords' }, 'has more words than'), h('option', { value: 'tag' }, 'is tagged'));
  const val = h('input', { type: 'text', 'aria-label': 'Filter value' });
  const render = () => fill(box, 
    ...(S.user.rules || []).filter(r => r.feed === '*').map(r => h('span', { class: 'fr-rule' }, 'Hide if ' + ruleText(r),
      h('button', { 'aria-label': 'Remove filter', onclick: () => { removeRule(r.id); render(); } }, '×'))),
    h('form', { class: 'fr-form', onsubmit: e => { e.preventDefault(); if (!val.value.trim()) return; addRule({ feed: '*', kind: kind.value, value: val.value.trim() }); val.value = ''; render(); } },
      'Hide posts whose', kind, val, h('button', { class: 'fr-btn' }, 'Add')));
  render();
  return box;
}

// ---------- reader ----------
let reading = null; // {pid, el, max}
function prefetch(pid) {
  if (!contentCache.has(pid)) contentCache.set(pid, api('GET', '/api/content/' + pid).then(r => r.html).catch(() => null));
  return contentCache.get(pid);
}
function scrollFraction() {
  const el = reading?.el; if (!el) return 0;
  const top = el.getBoundingClientRect().top + scrollY, height = el.offsetHeight;
  if (scrollY + innerHeight >= top + height - 40) return 1;          // the end is on screen
  return Math.min(1, Math.max(0, (scrollY + innerHeight * 0.3 - top) / height));
}
let lastSave = 0;
function saveProgress(force) {
  if (!reading) return;
  const f = scrollFraction();
  reading.max = Math.max(reading.max, f >= 0.97 ? 1 : f);
  if (!force && Date.now() - lastSave < 2500) return;
  lastSave = Date.now();
  const prev = S.user.reads[reading.pid] || {};
  patchUser(['reads', reading.pid], { ...prev, pos: f >= 0.97 ? 0 : f, max: reading.max, last: Date.now() });
}
addEventListener('scroll', () => {
  saveProgress();
  const bar = document.getElementById('fr-progress');
  if (bar && reading) bar.style.transform = `scaleX(${scrollFraction()})`;
}, { passive: true });

async function viewPost(pid) {
  setNav('');
  const p = Object.hasOwn(S.posts, pid) ? S.posts[pid] : null;
  if (!p) { fill(main, h('p', { class: 'fr-empty' }, 'That post is no longer stored.')); return; }
  const prev = S.user.reads[pid] || {};
  patchUser(['reads', pid], { ...prev, opened: prev.opened || Date.now(), last: Date.now(), max: prev.max || 0, pos: prev.pos || 0 });
  const article = h('article', { class: 'fr-article' });
  const dek = p.summary ? h('p', { class: 'fr-dek' }, p.summary) : null;
  // A vote, heart or read mark redraws only the two button rows (top and bottom), never the page:
  // redrawing the page would empty the article for a moment and make it jump.
  const redraw = () => { fill(actions, ...actionButtons()); fill(endRate, ...endButtons()); };
  const actionButtons = () => [readButton(p, redraw), laterButton(p, redraw), saveButton(p, redraw), ...rateButtons(p, redraw)];
  const endButtons = () => ['More like this, or less?', ...rateButtons(p, redraw), h('span', { class: 'fr-end-sep' }), laterButton(p, redraw), saveButton(p, redraw)];
  const actions = h('span', {}, ...actionButtons());
  const endRate = h('div', { class: 'fr-end-rate' }, ...endButtons());
  fill(main, 
    h('div', { id: 'fr-progress', 'aria-hidden': 'true' }),
    h('header', { class: 'fr-reader-head' },
      h('a', { class: 'fr-crumb', href: '#/feed/' + p.feed }, avatar(p.feed, 'xs'), feedTitle(p.feed, p.id)),
      h('h1', {}, p.title),
      dek,
      h('div', { class: 'fr-byline' },
        h('span', {}, [p.author, new Date(p.date * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), minutes(p.words) + (p.words >= 120 ? ' read' : '')].filter(Boolean).join(' · ')),
        h('span', { class: 'fr-actions' }, actions,
          p.link ? h('a', { class: 'fr-btn', href: p.link, target: '_blank', rel: 'noopener noreferrer', id: 'fr-orig' }, 'Original ↗') : null))),
    article,
    h('footer', { class: 'fr-end' },
      endRate,
      h('a', { class: 'fr-end-blog', href: '#/feed/' + p.feed }, avatar(p.feed), h('span', {}, 'More from ', h('strong', {}, feedTitle(p.feed)))),
      h('a', { class: 'fr-btn', href: '#/home' }, '← Home')),
  );
  const html = await prefetch(pid);
  if (location.hash !== '#/post/' + pid) return;
  // sanitised by the server; CSP blocks scripts
  article.innerHTML = html ?? (p.link
    ? '<p class="fr-notext">The full text of this post isn’t stored on this device. Backups keep only the link, and the blog’s feed no longer carries this post, so it can’t be fetched again. Tap “Original ↗” above to read it on the blog.</p>'
    : '<p class="fr-notext">The full text of this post isn’t stored on this device, and the blog gave no link to it.</p>');
  enhanceArticle(article, p);
  // The dek repeats the opening when the summary was taken from the first paragraph: drop it then.
  if (dek && article.textContent.replace(/\s+/g, ' ').slice(0, 600).includes(p.summary.replace(/…$/, '').slice(0, 80))) dek.remove();
  reading = { pid, el: article, max: prev.max || 0 };
  const restore = () => {
    if (!(prev.pos > 0.02)) return;
    const top = article.getBoundingClientRect().top + scrollY;
    scrollTo(0, top + prev.pos * article.offsetHeight - innerHeight * 0.3);
  };
  restore();
  // images change the layout as they load: restore again once they have
  if (prev.pos > 0.02) Promise.all([...article.querySelectorAll('img')].slice(0, 30).map(img => img.complete ? 0 : new Promise(r => { img.onload = img.onerror = r; setTimeout(r, 2500); }))).then(() => {
    if (reading?.pid === pid && Math.abs(scrollFraction() - prev.pos) > 0.03 && Date.now() - lastSave > 2000) restore();
  });
  else scrollTo(0, 0);
}

// Footnotes: any in-article link to "#something" whose target exists in the
// article gets a popover (click or hover), regardless of the blog's markup.
function enhanceArticle(article, post) {
  // Wide tables scroll sideways on their own instead of widening the page.
  for (const t of article.querySelectorAll('table')) {
    if (t.parentElement?.classList.contains('fr-table')) continue;
    const wrap = h('div', { class: 'fr-table' }); t.replaceWith(wrap); wrap.append(t);
  }
  for (const a of article.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) {
      const id = decodeURIComponent(href.slice(1));
      const target = id && (article.querySelector(`[id="${CSS.escape(id)}"]`) || article.querySelector(`[name="${CSS.escape(id)}"]`));
      if (target) {
        a.dataset.frFn = '1';
        a.addEventListener('click', e => { e.preventDefault(); showFootnote(a, target); });
        a.addEventListener('mouseenter', () => { if (matchMedia('(hover: hover)').matches) showFootnote(a, target); });
      } else {
        a.addEventListener('click', e => { e.preventDefault(); if (post.link) open(post.link + href, '_blank', 'noopener'); });
      }
    } else {
      a.target = '_blank';
    }
  }
}
const pop = document.getElementById('fr-pop');
function showFootnote(anchor, target) {
  const node = (target.closest('li') && target.closest('li').contains(target) && target.tagName !== 'LI' && target.closest('li').closest('article') ? target.closest('li') : target).cloneNode(true);
  // drop the "↩" back-links and the anchor itself if it's empty
  for (const b of node.querySelectorAll('a')) if (/^#/.test(b.getAttribute('href') || '') && /[↩⤴↑^]|back/i.test(b.textContent)) b.remove();
  if (!node.textContent.trim()) {
    // the anchor might be an empty <a name> just before the text: use its parent block
    const blk = target.parentElement?.cloneNode(true); if (blk) fill(node, ...blk.childNodes);
  }
  node.removeAttribute?.('id');
  for (const el of node.querySelectorAll('[id]')) el.removeAttribute('id');
  fill(pop, ...(node.tagName === 'LI' ? node.childNodes : [node]));
  for (const a of pop.querySelectorAll('a[href]')) if (!a.getAttribute('href').startsWith('#')) a.target = '_blank';
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(scrollX + r.left - w / 2, scrollX + innerWidth - w - 8)) + 'px';
  const below = r.bottom + 8 + pop.offsetHeight < innerHeight;
  pop.style.top = (below ? scrollY + r.bottom + 8 : scrollY + r.top - pop.offsetHeight - 8) + 'px';
  pop.dataset.anchor = '1';
  anchor.addEventListener('mouseleave', () => setTimeout(() => { if (!pop.matches(':hover')) pop.hidden = true; }, 350), { once: true });
}
pop.addEventListener('mouseleave', () => { pop.hidden = true; });
document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('a[data-fr-fn]')) pop.hidden = true; });

// ---------- ratings, rules, rule suggestions ----------
function rate(p, y) {
  patchUser(['ratings', p.id], y || null, { now: true });
  model = train();
  if (y === -1) suggestRule(p.feed);
}
function addRule(r) {
  const rules = [...(S.user.rules || []), { id: Math.random().toString(36).slice(2, 10), ...r }];
  patchUser(['rules'], rules, { now: true });
}
function removeRule(id) { patchUser(['rules'], (S.user.rules || []).filter(r => r.id !== id), { now: true }); }

// "You've voted down 3 posts from Alice with 'Open Thread' in the title. Filter those?"
function suggestRule(fid) {
  const posts = byFeed.get(fid) || [];
  const bad = posts.filter(p => S.user.ratings[p.id] === -1), good = posts.filter(p => S.user.ratings[p.id] === 1);
  if (bad.length < 3) return;
  const grams = new Map();
  for (const p of bad) {
    const words = p.title.toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter(Boolean);
    const seen = new Set();
    for (let i = 0; i < words.length; i++) {
      for (const g of [words[i], words[i] + ' ' + (words[i + 1] || '')]) {
        const gg = g.trim();
        if (!gg || seen.has(gg) || STOP.has(gg) || gg.length < 3 || /^[\divxlcdm]+$/.test(gg)) continue;
        seen.add(gg); grams.set(gg, (grams.get(gg) || 0) + 1);
      }
    }
  }
  const existing = new Set(rulesFor(fid).filter(r => r.kind === 'title').map(r => r.value.toLowerCase()));
  const best = [...grams].filter(([g, c]) => c >= 3 && !good.some(p => p.title.toLowerCase().includes(g))
      && !existing.has(g) && !S.user.dismissed[fid + '|' + g])
    .sort((a, b) => b[1] - a[1] || b[0].split(' ').length - a[0].split(' ').length || b[0].length - a[0].length)[0];
  if (best) {
    const [g, c] = best;
    const show = bad.map(p => { const i = p.title.toLowerCase().indexOf(g); return i >= 0 ? p.title.slice(i, i + g.length) : null; }).find(Boolean) || g;
    toast(`You’ve voted down ${c} posts from ${feedTitle(fid)} with “${show}” in the title. Hide those?`, [
      ['Hide them', () => { addRule({ feed: fid, kind: 'title', value: show }); toast(`Done. They’re still listed (greyed) on ${feedTitle(fid)}’s page.`); }],
      ['No thanks', () => patchUser(['dismissed', fid + '|' + g], 1)],
    ]);
    return;
  }
  // length-based suggestion, e.g. paywalled stubs that are always short
  if (bad.length >= 4 && good.length + (posts.filter(p => (S.user.reads[p.id]?.max || 0) > 0.6).length) >= 2) {
    const liked = posts.filter(p => S.user.ratings[p.id] === 1 || (S.user.reads[p.id]?.max || 0) > 0.6);
    const maxBad = Math.max(...bad.map(p => p.words)), minLiked = Math.min(...liked.map(p => p.words));
    const key = fid + '|minWords';
    if (maxBad < minLiked && maxBad < 800 && !S.user.dismissed[key]) {
      const n = Math.ceil((maxBad + 1) / 50) * 50;
      toast(`The ${bad.length} posts you voted down from ${feedTitle(fid)} were all under ${n} words. Hide short posts from this blog?`, [
        ['Hide them', () => addRule({ feed: fid, kind: 'minWords', value: String(n) })],
        ['No thanks', () => patchUser(['dismissed', key], 1)],
      ]);
    }
  }
}

// ---------- toast ----------
const toastEl = document.getElementById('fr-toast');
let toastTimer;
// With `countdown`, the seconds left are shown next to the buttons: "Undo 7".
let toastTick = null;
function toast(msg, buttons = [], ms = buttons.length ? 15000 : 4000, { countdown = false } = {}) {
  clearInterval(toastTick);
  const btns = buttons.map(([label, fn]) => h('button', { onclick: () => { hideToast(); fn(); route(); } }, label));
  const left = countdown && btns.length ? h('span', { class: 'fr-toast-count', 'aria-hidden': 'true' }) : null;
  fill(toastEl, msg, ...btns, left);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
  if (left) {
    const end = Date.now() + ms;
    const show = () => { left.textContent = String(Math.max(0, Math.ceil((end - Date.now()) / 1000))); };
    show();
    toastTick = setInterval(show, 250);
  }
}
function hideToast() { clearInterval(toastTick); toastEl.classList.remove('show'); }

async function unsubscribe(fid) {
  if (!confirm(`Unsubscribe from ${feedTitle(fid)}? Its stored posts, filters and reading history go too. (Consider “Bookmark” instead: it keeps the blog but never shows posts.)`)) return;
  await api('POST', '/api/feeds/' + fid, { delete: true });
  await load();
  location.hash = '#/blogs';
}

// ---------- routing & keys ----------
let lastRoute = '', lastFull = '';
// The list a post was opened from, and how far down it was scrolled, so that
// going back from the post returns to the same spot.
let listMemo = null;
// Today and Muse's Pick keep showing the same posts while you read one and come
// back, or while new posts arrive in the background: things never move or
// vanish under you. They update when you open them again from the menu.
let steady = null, keepSteady = false;
function route() {
  if (reading) { saveProgress(true); reading = null; }
  pop.hidden = true;
  openPeekId = null;
  const [path, query] = (location.hash.slice(1) || '/home').split('?');
  const params = new URLSearchParams(query || '');
  const [, view, rawArg] = path.split('/');
  // Post and blog IDs are short hex codes. Anything else in the address is
  // ignored, so a crafted link can't name JavaScript's built-in properties.
  const arg = /^[0-9a-f]{1,64}$/.test(rawArg || '') ? rawArg : '';
  const full = '#' + (path || '/home') + (query ? '?' + query : '');
  const fromPost = lastRoute.startsWith('/post/');
  // Remember where the list was, and where the opened post's link sat on the
  // screen: posts far off screen aren't laid out (content-visibility), so going
  // back lines that post up again instead of trusting the pixel position alone.
  const postLink = id => main.querySelector(`a[href="#/post/${id}"]`);
  if (path.startsWith('/post/') && !fromPost && lastFull) listMemo = { full: lastFull, y: scrollY, id: arg, top: arg ? postLink(arg)?.getBoundingClientRect().top : null };
  const memo = fromPost && listMemo?.full === full && !window.MF_TOP ? listMemo : null;
  const restoreY = memo ? memo.y : null;
  keepSteady = !window.MF_TOP && (fromPost || path === lastRoute);
  window.MF_TOP = false;
  if (path !== lastRoute && !path.startsWith('/post/')) scrollTo(0, 0);
  lastRoute = path; lastFull = full;
  const shown = (() => {
    switch (view) {
      case 'blogs': return viewBlogs(params.get('q') || '', params);
      case 'chef': return viewChef();
      case 'all': return viewAll();
      case 'saved': return viewSaved(params);
      case 'subs': setNav('blogs'); return viewBlogs('', params);   // the old Subscriptions tab: now part of Blogs
      case 'settings': return viewSettings();
      case 'feed': return viewFeed(arg);
      case 'post': return viewPost(arg);
      default: return viewHome();
    }
  })();
  if (restoreY != null) Promise.resolve(shown).then(() => requestAnimationFrame(() => {
    scrollTo(0, restoreY);
    // Posts near the screen get laid out as it moves, which can shift things a
    // little: line the opened post up again for a few frames.
    let tries = 4;
    const align = () => {
      const el = memo.id && memo.top != null ? postLink(memo.id) : null;
      if (!el) return;
      const off = el.getBoundingClientRect().top - memo.top;
      if (Math.abs(off) > 1) scrollBy(0, off);
      if (--tries > 0) requestAnimationFrame(align);
    };
    align();
  }));
  return shown;
}
addEventListener('hashchange', route);
document.getElementById('fr-skip')?.addEventListener('click', e => { e.preventDefault(); main.focus(); });
let gPending = false;
addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  const inPost = location.hash.startsWith('#/post/');
  if (gPending) {
    gPending = false;
    const to = { h: '#/home', m: '#/home', b: '#/blogs', c: '#/chef', e: '#/all', s: '#/subs', f: '#/saved' }[e.key];
    if (to) { location.hash = to; e.preventDefault(); }
    return;
  }
  if (e.key === 'g') { gPending = true; setTimeout(() => gPending = false, 1200); return; }
  if (e.key === '/') { e.preventDefault(); location.hash = '#/blogs'; }
  else if (e.key === 'Escape') { if (!pop.hidden) pop.hidden = true; else if (inPost) history.back(); }
  else if (inPost && (e.key === '+' || e.key === '=' || e.key === '-')) {
    qs('.fr-actions .fr-rate.' + (e.key === '-' ? 'down' : 'up'))?.click();   // redraws the buttons only, the page stays put
  } else if (inPost && e.key === 'o') qs('#fr-orig')?.click();
  else if (inPost && e.key === 'm') qs('.fr-actions .fr-rate.read')?.click();
  else if (inPost && e.key === 'l') qs('.fr-actions .fr-rate.later')?.click();
  else if (inPost && e.key === 's') qs('.fr-actions .fr-rate.star')?.click();
});

// Refresh what's shown when you come back to the tab (no reload needed).
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && !location.hash.startsWith('#/post/')) {
    try { await load(); route(); } catch { /* server not running; keep what we have */ }
  }
});
// Device mode fetches feeds in the page itself; when that finishes, take the new
// posts in, but only redraw if that won't move things under the reader's finger.
addEventListener('mf-updated', async () => {
  try { await load(); } catch { return; }
  const busy = document.activeElement?.closest?.('input, textarea, select');
  if (!busy && scrollY < 80 && !location.hash.startsWith('#/post/') && !location.hash.startsWith('#/subs') && !location.hash.startsWith('#/blogs')) route();
});

// Pull to refresh on Today, as in phone apps: at the top of the page, pull further down and let go,
// and a reload symbol spins while the blogs are checked; then the page redraws. No message.
// On a computer, scrolling up past the top with the wheel or touchpad does the same.
const onToday = () => ['', '#', '#/', '#/home'].includes(location.hash);
const PULL_AT = 70;
const ptr = h('div', { class: 'fr-ptr', 'aria-hidden': 'true' });
ptr.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v4.5h-4.5"/></svg>';
document.body.append(ptr);
let ptrBusy = false;
const ptrShow = (d) => { ptr.style.setProperty('--pull', Math.min(d, PULL_AT * 1.3) + 'px'); ptr.style.setProperty('--turn', (d / PULL_AT * 270) + 'deg'); ptr.classList.toggle('ready', d >= PULL_AT); ptr.classList.toggle('on', d > 4); };
const ptrHide = () => { ptr.classList.remove('on', 'ready', 'spin'); ptr.style.setProperty('--pull', '0px'); };
async function refreshFromTop() {
  if (ptrBusy || !onToday()) { ptrHide(); return; }
  ptrBusy = true;
  ptr.classList.add('on', 'spin'); ptr.style.setProperty('--pull', PULL_AT + 'px');
  const started = Date.now();
  try { await api('POST', '/api/refresh', {}); } catch { /* offline or not supported: still reload what we have */ }
  try { await load(); } catch { /* keep what we have */ }
  await new Promise(r => setTimeout(r, Math.max(0, 600 - (Date.now() - started))));   // spin long enough to be seen
  if (onToday()) route();
  ptrHide(); ptrBusy = false;
}
let pullFrom = null, pullDist = 0;
addEventListener('touchstart', (e) => { pullFrom = scrollY <= 0 && onToday() && !ptrBusy ? e.touches[0].clientY : null; pullDist = 0; }, { passive: true });
addEventListener('touchmove', (e) => {
  if (pullFrom == null) return;
  if (scrollY > 0) { pullFrom = null; ptrHide(); return; }
  pullDist = Math.max(0, (e.touches[0].clientY - pullFrom) * .5);   // resistance, like the apps
  ptrShow(pullDist);
}, { passive: true });
addEventListener('touchend', () => {
  if (pullFrom == null) return;
  pullFrom = null;
  if (pullDist >= PULL_AT) refreshFromTop(); else ptrHide();
}, { passive: true });
let wheelPull = 0, wheelTimer = 0;
addEventListener('wheel', (e) => {
  if (!onToday() || ptrBusy || scrollY > 0 || e.deltaY >= 0) { wheelPull = 0; return; }
  wheelPull += -e.deltaY * .25; ptrShow(wheelPull);
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { if (wheelPull >= PULL_AT) refreshFromTop(); else ptrHide(); wheelPull = 0; }, 180);   // "let go": the wheel stops
}, { passive: true });

load().then(route).catch(e => fill(main, h('p', { class: 'fr-err' }, 'Could not reach mighty_feed (is it still running? Start it again, then reload this page): ' + e.message)));
