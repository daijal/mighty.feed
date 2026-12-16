// SPDX-License-Identifier: MIT
// mighty_feed feed engine for the Android app: a port of the parsing, sanitising
// and summary code in reader.py. Pure functions; network access is passed in.
// Feed content is untrusted: it is parsed into inert documents (DOMParser runs
// no scripts and loads no images) and rebuilt as text from an allow-list.

// ---------------------------------------------------------------- sanitising
const words = s => new Set(s.split(/\s+/).filter(Boolean));
const ALLOWED = words(`a abbr b bdi blockquote br caption cite code col colgroup dd del details dfn div dl dt
em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q s samp section
aside small source span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr
video audio track math mi mo mn ms mtext mspace mrow mfrac msqrt mroot msub msup msubsup munder mover
munderover mtable mtr mtd mstyle mpadded mphantom semantics annotation menclose`);
const VOID = words('br hr img source wbr col track');
const DROP_WITH_CONTENT = words(`script style object embed template form button select textarea svg noembed
head title canvas iframe frame frameset noscript xmp plaintext noframes applet base link meta input dialog
portal fencedframe mglyph malignmark annotation-xml`);
const ATTRS = words(`href src srcset alt title id name colspan rowspan width height open datetime cite start
reversed type media sizes controls poster class lang dir scope headers span display mathvariant encoding
columnalign stretchy fence separator accent lspace rspace notation kind srclang label`);
const URL_ATTRS = words('href src poster cite');
const TEXT_BREAK = words('p br li div h1 h2 h3 h4 h5 h6 tr blockquote pre');
const ASIDE = words('figure figcaption pre blockquote table h1 h2 h3 h4 h5 h6 aside details');
const BAD_IMG = /(pixel|tracker|\/beacon|feeds\.feedburner|gravatar\.com|\/emoji\/|smilies|\/avatar|badge|button|\.ico(\?|$)|substackcdn\.com\/image\/fetch\/[^ ]*w_32)/i;

export function escapeHtml(s, quote = true) {
  s = String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return quote ? s.replace(/"/g, '&quot;').replace(/'/g, '&#x27;') : s;
}

// A URL that is safe to put in a link or image: http(s), mailto, raster data
// images, or a fragment (#id) inside the post itself.
export function safeUrl(value, base) {
  value = String(value ?? '').trim();
  if (!value) return null;
  if (value.startsWith('#')) return value;
  let u;
  try { u = base ? new URL(value, base) : new URL(value); } catch { return null; }
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') {
    if (base && u.hash.length > 1) {
      try {
        const b = new URL(base); b.hash = '';
        const self = new URL(u.href); self.hash = '';
        if (self.href === b.href) return u.hash;  // absolute link to a fragment of this very post
      } catch { /* base was not absolute */ }
    }
    return u.href;
  }
  if (scheme === 'data' && /^data:image\//i.test(u.href) && !/svg/i.test(u.href.slice(0, 20))) return u.href;
  return null;
}

// Names the page itself uses (document.querySelector, window.addEventListener…):
// an element id or name equal to one of them could shadow it ("DOM clobbering").
function clobbers(v) {
  if (!v) return false;
  try { return v in window || v in document || v in Object.prototype; } catch { return true; }
}

export function sanitize(rawHtml, base) {
  const out = [], text = [], blocks = [];
  let cur = [], aside = 0, image = null;
  const flush = () => { const t = cur.join('').replace(/\s+/g, ' ').trim(); if (t) blocks.push(t); cur = []; };
  const attr = (el, name) => el.getAttribute(name);

  function noteImage(el) {
    if (image) return;
    let src = attr(el, 'src') || '';
    if (!src || src.startsWith('data:')) src = attr(el, 'data-src') || attr(el, 'data-lazy-src') || '';
    if (!src && attr(el, 'srcset')) src = attr(el, 'srcset').split(',')[0].trim().split(/\s+/)[0];
    src = safeUrl(src, base) || '';
    if (!src.startsWith('http') || BAD_IMG.test(src)) return;
    for (const dim of ['width', 'height']) {
      const m = /^\d+/.exec(attr(el, dim) || '');
      if (m && +m[0] < 80) return;  // icons, emoji, tracking pixels
    }
    image = src;
  }

  function attrs(tag, el) {
    const d = new Map();
    for (const a of el.attributes) if (!d.has(a.name.toLowerCase())) d.set(a.name.toLowerCase(), a.value);
    if (tag === 'img') {
      for (const lazy of ['data-src', 'data-lazy-src', 'data-original']) {
        if (d.get(lazy) && (!d.get('src') || d.get('src').startsWith('data:'))) d.set('src', d.get(lazy));
      }
      if (d.get('data-srcset') && !d.get('srcset')) d.set('srcset', d.get('data-srcset'));
    }
    const res = [];
    for (let [k, v] of d) {
      if (!ATTRS.has(k)) continue;
      if (k === 'name' && tag !== 'a') continue;          // <img name=…> can shadow document properties
      if ((k === 'id' || k === 'name') && clobbers(v)) continue;
      if (URL_ATTRS.has(k)) {
        v = safeUrl(v, base);
        if (v == null) continue;
      } else if (k === 'srcset') {
        const parts = [];
        for (const cand of v.split(',')) {
          const bits = cand.trim().split(/\s+/).filter(Boolean);
          if (!bits.length) continue;
          const u = safeUrl(bits[0], base);
          if (u && !u.startsWith('#')) parts.push([u, ...bits.slice(1)].join(' '));
        }
        if (!parts.length) continue;
        v = parts.join(', ');
      }
      res.push(` ${k}="${escapeHtml(v)}"`);
    }
    if (tag === 'img') res.push(' loading="lazy"');
    if (tag === 'a') res.push(' rel="noopener noreferrer"');
    return res.join('');
  }

  function walk(node) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {           // text
        const data = n.data;
        out.push(escapeHtml(data, false));
        text.push(data);
        if (!aside) cur.push(data);
        continue;
      }
      if (n.nodeType !== 1) continue;   // comments, processing instructions
      const tag = n.localName.toLowerCase();
      const breaks = TEXT_BREAK.has(tag) || ASIDE.has(tag);
      if (breaks) flush();
      if (tag === 'img') noteImage(n);
      if (tag === 'iframe') {
        const src = safeUrl(attr(n, 'src'), base);
        if (src && !src.startsWith('#')) {
          out.push(`<p class="fr-embed"><a href="${escapeHtml(src)}" rel="noopener noreferrer">Embedded content (opens on its own site)</a></p>`);
        }
        continue;
      }
      if (DROP_WITH_CONTENT.has(tag)) continue;
      if (ASIDE.has(tag)) aside++;
      if (TEXT_BREAK.has(tag)) text.push(' ');
      // Our own table wrapper (sanitising stored posts again, e.g. on restore): the table adds it back.
      const allowed = ALLOWED.has(tag) && !(tag === 'div' && n.getAttribute('class') === 'fr-table');
      if (allowed) {
        if (tag === 'table') out.push('<div class="fr-table">');
        out.push(`<${tag}${attrs(tag, n)}>`);
      }
      if (!VOID.has(tag)) walk(n);
      if (breaks) flush();
      if (ASIDE.has(tag) && aside > 0) aside--;
      if (allowed && !VOID.has(tag)) {
        out.push(`</${tag}>`);
        if (tag === 'table') out.push('</div>');
      }
    }
  }

  try {
    const doc = new DOMParser().parseFromString(String(rawHtml ?? ''), 'text/html');
    walk(doc.body);
    flush();
  } catch {
    const t = plain(rawHtml);
    return { html: `<p>${escapeHtml(t, false)}</p>`, text: t, blocks: [t], image: null };
  }
  return { html: out.join(''), text: text.join('').replace(/\s+/g, ' ').trim(), blocks, image };
}

// ---------------------------------------------------------------- summaries
const BOILER = /^(subscribe|share|thanks for reading|read more|continue reading|listen now|watch now|leave a comment|this post|the post .{0,200} appeared first|originally published|\[?(audio|video|image)\]?:?|photo:|source:|update:|edit:|cross-?posted)/i;
// Junk at the end of feed summaries. One ending at a time (see clip), without nested
// repetition: a pattern like (….*)+ can take forever on crafted input.
const TRAILING = /\s*(\[(…|\.\.\.|&hellip;)\]|continue reading.*|read more.*|the post .{0,200} appeared first on .*)$/i;

export function plain(s) {
  s = String(s ?? '').replace(/<[^>]+>/g, ' ');
  if (s.includes('&')) s = new DOMParser().parseFromString(`<!doctype html><body>${s.replace(/</g, '&lt;')}`, 'text/html').body.textContent;
  return s.replace(/\s+/g, ' ').trim();
}

export function clip(t, limit = 260) {
  t = t.replace(/\s+/g, ' ');
  for (let i = 0; i < 3 && TRAILING.test(t); i++) t = t.replace(TRAILING, '');  // e.g. "… [&hellip;] Continue reading"
  t = t.trim();
  if (t.length <= limit) return t;
  const cut = t.slice(0, limit);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  if (end > limit * 0.45) return cut.slice(0, end + 1);
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:—–-]+$/, '') + '…';
}

export function makeSummary(given, paragraphs, title = '') {
  const g = clip(plain(given || ''));
  if (g.length >= 25 && g.toLowerCase() !== (title || '').toLowerCase()) return g;
  for (const p of paragraphs) if (p.length >= 60 && !BOILER.test(p)) return clip(p);
  return paragraphs.length ? clip(paragraphs.join(' ')) : '';
}

// ---------------------------------------------------------------- feed parsing
export function parseDate(s) {
  s = String(s ?? '').trim();
  if (!s) return null;
  let t = Date.parse(s);
  if (isNaN(t)) t = Date.parse(s.replace(/^\w{3},?\s+/, ''));    // "Mon, 14 Dec 2026…" with an odd weekday
  if (isNaN(t)) {
    const m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (!m) return null;
    t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  } else if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(s)) {
    t = Date.parse(s.length === 10 ? s + 'T00:00:00Z' : s + 'Z');  // no zone given: UTC, as in reader.py
  }
  return t / 1000;
}

const kids = (el, name) => el ? [...el.children].filter(c => c.localName === name) : [];
const first = (el, name) => kids(el, name)[0] || null;
const txt = el => (el?.textContent || '').trim();
const XML_ENTS = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
const entityCache = new Map();
function htmlEntity(name) {
  if (!entityCache.has(name)) {
    const c = new DOMParser().parseFromString(`<!doctype html><body>&${name};`, 'text/html').body.textContent;
    entityCache.set(name, c === `&${name};` ? null : c);
  }
  return entityCache.get(name);
}
// Feeds often use HTML entities (&nbsp;) that XML doesn't know; make them numeric.
function fixEntities(s) {
  return s.replace(/&([A-Za-z][A-Za-z0-9]*);/g, (m, name) => {
    if (XML_ENTS.has(name)) return m;
    const c = htmlEntity(name);
    return c == null ? m : [...c].map(ch => `&#${ch.codePointAt(0)};`).join('');
  });
}
// The HTML inside an element: either escaped text/CDATA, or (rarely) real child elements.
function innerMarkup(el) {
  if (!el) return '';
  if (![...el.childNodes].some(n => n.nodeType === 1)) return el.textContent || '';
  const ser = new XMLSerializer();
  return [...el.childNodes].map(n => n.nodeType === 1 ? ser.serializeToString(n) : escapeHtml(n.textContent || '', false)).join('');
}
function atomText(el) {
  if (!el) return '';
  const typ = (el.getAttribute('type') || 'text').toLowerCase();
  if (typ === 'xhtml') return innerMarkup(first(el, 'div') || el);
  if (typ === 'html' || typ === 'text/html') return el.textContent || '';
  return escapeHtml(el.textContent || '', false);
}
const IMG_EXT = /\.(jpe?g|png|webp|gif|avif)(\?|$)/i;
// Explicit cover image from media:thumbnail/content, an image enclosure or itunes:image.
function mediaImage(el) {
  for (const m of [el, ...el.getElementsByTagName('*')]) {
    const tag = m.localName, url = m.getAttribute('url') || m.getAttribute('href') || '';
    if (!url.startsWith('http')) continue;
    const typ = (m.getAttribute('type') || '').toLowerCase(), medium = (m.getAttribute('medium') || '').toLowerCase();
    if (tag === 'thumbnail'
      || (tag === 'content' && (medium === 'image' || typ.startsWith('image/') || IMG_EXT.test(url)))
      || (tag === 'enclosure' && typ.startsWith('image/'))
      || (tag === 'image' && m.getAttribute('href'))) return url;
  }
  return '';
}

function parseRss(ch, items) {
  let icon = '';
  const img = first(ch, 'image');
  if (img) icon = first(img, 'url') ? txt(first(img, 'url')) : (img.getAttribute('href') || '');
  const out = { title: ch ? plain(txt(first(ch, 'title'))) : '', site: ch ? txt(first(ch, 'link')) : '',
    subtitle: ch ? clip(plain(txt(first(ch, 'description'))), 160) : '', icon, items: [] };
  for (const it of items) {
    let link = txt(first(it, 'link'));
    const guidEl = first(it, 'guid'), guid = txt(guidEl);
    if (!link && guid.startsWith('http') && (guidEl.getAttribute('isPermaLink') || 'true') !== 'false') link = guid;
    const desc = innerMarkup(first(it, 'description'));
    const encoded = innerMarkup(first(it, 'encoded')).trim();
    out.items.push({
      summary: encoded ? desc : '', image: mediaImage(it),
      guid: guid || link, title: plain(txt(first(it, 'title'))), link,
      date: parseDate(txt(first(it, 'pubDate')) || txt(first(it, 'date')) || txt(first(it, 'published'))),
      html: encoded || desc,
      tags: kids(it, 'category').map(c => plain(c.textContent)).filter(Boolean),
      author: plain(txt(first(it, 'creator')) || txt(first(it, 'author'))),
    });
  }
  return out;
}

function atomLink(el) {
  let best = null;
  for (const l of kids(el, 'link')) {
    const rel = l.getAttribute('rel') || 'alternate';
    if (rel === 'alternate' && (l.getAttribute('type') || 'text/html').startsWith('text/html')) return l.getAttribute('href') || '';
    if (rel === 'alternate' && best == null) best = l.getAttribute('href');
  }
  return best || '';
}

function parseAtom(root) {
  const out = { title: plain(atomText(first(root, 'title'))), site: atomLink(root),
    subtitle: clip(plain(atomText(first(root, 'subtitle'))), 160),
    icon: txt(first(root, 'icon')) || txt(first(root, 'logo')), items: [] };
  for (const e of kids(root, 'entry')) {
    const content = first(e, 'content');
    const hasContent = content && !content.getAttribute('src');
    const author = first(e, 'author');
    out.items.push({
      summary: hasContent ? atomText(first(e, 'summary')) : '', image: mediaImage(e),
      guid: txt(first(e, 'id')) || atomLink(e), title: plain(atomText(first(e, 'title'))),
      link: atomLink(e),
      date: parseDate(txt(first(e, 'published')) || txt(first(e, 'updated')) || txt(first(e, 'issued'))),
      html: hasContent ? atomText(content) : atomText(first(e, 'summary')),
      tags: kids(e, 'category').map(c => c.getAttribute('term') || c.getAttribute('label')).filter(Boolean),
      author: author ? plain(txt(first(author, 'name'))) : '',
    });
  }
  return out;
}

function parseJsonFeed(body) {
  let d;
  try { d = JSON.parse(body); } catch { return null; }
  if (!d || typeof d !== 'object' || !String(d.version ?? '').includes('jsonfeed')) return null;
  const s = v => v == null ? '' : String(v);
  const out = { title: s(d.title), site: s(d.home_page_url), subtitle: clip(s(d.description), 160),
    icon: s(d.icon || d.favicon), items: [] };
  for (const it of Array.isArray(d.items) ? d.items : []) {
    if (!it || typeof it !== 'object') continue;
    const authors = Array.isArray(it.authors) ? it.authors : (it.author ? [it.author] : []);
    out.items.push({
      summary: it.content_html || it.content_text ? s(it.summary) : '',
      image: s(it.image || it.banner_image),
      guid: s(it.id || it.url), title: plain(s(it.title)), link: s(it.url),
      date: parseDate(it.date_published || it.date_modified),
      html: typeof it.content_html === 'string' ? it.content_html : escapeHtml(s(it.content_text || it.summary), false),
      tags: (Array.isArray(it.tags) ? it.tags : []).map(String),
      author: authors.filter(a => a && typeof a === 'object').map(a => s(a.name)).join(', '),
    });
  }
  return out;
}

// Return {title, site, subtitle, icon, items} or null if `body` (a string) is not a feed.
export function parseFeed(body) {
  body = String(body ?? '').replace(/^[\ufeff \t\r\n]+/, '');
  if (body.startsWith('{')) return parseJsonFeed(body);
  if (!body.startsWith('<')) return null;
  const parse = s => {
    const doc = new DOMParser().parseFromString(s, 'application/xml');
    return doc.getElementsByTagName('parsererror').length ? null : doc.documentElement;
  };
  const root = parse(body) || parse(fixEntities(body));
  if (!root) return null;
  if (root.localName === 'rss') {
    const ch = first(root, 'channel');
    return ch ? parseRss(ch, kids(ch, 'item')) : null;
  }
  if (root.localName === 'RDF') return parseRss(first(root, 'channel'), kids(root, 'item'));
  if (root.localName === 'feed') return parseAtom(root);
  return null;
}

// ---------------------------------------------------------------- web pages
const FEED_TYPES = ['application/rss+xml', 'application/atom+xml', 'application/feed+json', 'application/json'];
const htmlDoc = body => new DOMParser().parseFromString(String(body).slice(0, 2_000_000), 'text/html');

export function feedLinks(body) {
  const links = [];
  for (const l of htmlDoc(body).querySelectorAll('link[href]')) {
    const rel = (l.getAttribute('rel') || '').toLowerCase().split(/\s+/);
    const typ = (l.getAttribute('type') || '').toLowerCase();
    if (rel.includes('alternate') && FEED_TYPES.includes(typ) && !(l.getAttribute('title') || '').toLowerCase().includes('comments')) {
      links.push(l.getAttribute('href'));
    }
  }
  return links;
}

const JUNK_ABOUT = /^(just another wordpress site|my (wordpress )?blog|home|blog|welcome|untitled|read more|description|rss feed|latest posts?)\.?$/i;
export function cleanAbout(text, limit = 420) {
  const t = clip(plain(text || ''), limit);
  return t.length < 12 || JUNK_ABOUT.test(t) ? '' : t;
}

// How a page describes itself: <meta name=description>, og:description, twitter:description.
export function pageDescription(body) {
  const found = {};
  try {
    for (const m of htmlDoc(String(body).slice(0, 300_000)).querySelectorAll('meta[content]')) {
      const key = (m.getAttribute('name') || m.getAttribute('property') || '').toLowerCase();
      if (['description', 'og:description', 'twitter:description'].includes(key) && m.getAttribute('content') && !(key in found)) found[key] = m.getAttribute('content');
    }
  } catch { return ''; }
  const cands = ['description', 'og:description', 'twitter:description'].map(k => cleanAbout(found[k]));
  return cands.reduce((a, b) => (b.length > a.length ? b : a), '');
}

const COMMON_PATHS = ['feed.xml', 'feed', 'rss.xml', 'atom.xml', 'index.xml', 'rss', 'feed/', 'blog/feed', 'blog/rss.xml'];

// Given a blog page or feed URL, find its feed. `fetchText(url)` resolves to
// {status, body, url, etag, modified} or throws.
// Some sites (WordPress can do this) switch their feed off and answer with an
// error page saying so. Recognise that, so people get a clear reason.
export const FEED_OFF = 'This site has switched off its feed, so there are no posts to fetch. You can still read it on its website.';
export function feedSwitchedOff(text) {
  return /no feed available/i.test(String(text || '').slice(0, 4000));
}
export function feedOffError() {
  const e = new Error(FEED_OFF); e.feedOff = true; return e;
}

// Addresses inside your own network (router, this phone, a server's metadata
// address). Feeds, pages and redirects may not send us there; only an address you
// typed yourself may be private. The phone can't look names up from here, so this
// checks the address as written: localhost, *.local and private IP numbers.
export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || /\.(localhost|local|internal|home\.arpa)$/.test(h)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(':')) return h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:');
  return false;
}
export const PRIVATE_REFUSED = 'refused: that address is inside a private network. Add it yourself if you really mean to follow it.';

export async function discover(url, fetchText) {
  url = String(url).trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const r = await fetchText(url);
  const parsed = parseFeed(r.body);
  if (parsed) return { feedUrl: r.url, parsed, response: r, about: null };
  const about = pageDescription(r.body);
  const base = r.url, root = new URL('/', base).href;
  const cands = [];
  for (const h of feedLinks(r.body)) { try { cands.push(new URL(h, base).href); } catch { /* bad href */ } }
  for (const p of COMMON_PATHS) {
    cands.push(new URL(p, base.endsWith('/') ? base : base + '/').href, new URL(p, root).href);
  }
  let off = false;
  for (const c of [...new Set(cands)]) {
    if (!/^https?:/i.test(c)) continue;
    let rr;
    try { rr = await fetchText(c); } catch (e) { off ||= !!e?.feedOff; continue; }
    const pp = parseFeed(rr.body || '');
    if (pp) return { feedUrl: rr.url, parsed: pp, response: rr, about };
  }
  if (off) throw feedOffError();
  throw new Error('Couldn’t find a feed at that address. Try the blog’s home page, or its feed link.');
}

// ---------------------------------------------------------------- OPML
export function toOpml(feeds) {
  const e = s => escapeHtml(s ?? '');
  const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0"><head><title>mighty_feed subscriptions</title></head><body>'];
  for (const f of [...feeds].sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))) {
    const about = f.note || f.siteDescription || f.subtitle || '';
    out.push(`<outline type="rss" text="${e(f.title)}" title="${e(f.title)}" xmlUrl="${e(f.url)}" htmlUrl="${e(f.site || '')}" description="${e(about)}" category="${e((f.categories || []).join(','))}" mightyfeedLevel="${e(f.level || 'normal')}"/>`);
  }
  out.push('</body></opml>');
  return out.join('\n');
}

export function parseOpml(text) {
  const doc = new DOMParser().parseFromString(String(text), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('that file isn’t a valid OPML file');
  const entries = [];
  for (const o of doc.getElementsByTagName('outline')) {
    const xmlUrl = o.getAttribute('xmlUrl');
    if (!xmlUrl) continue;
    const cats = (o.getAttribute('category') || '').split(',').map(c => c.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean);
    entries.push({ url: xmlUrl, site: o.getAttribute('htmlUrl'), title: o.getAttribute('title') || o.getAttribute('text'),
      note: o.getAttribute('description'), categories: cats, level: o.getAttribute('mightyfeedLevel') });
  }
  return entries;
}

// ---------------------------------------------------------------- ids
// Same ids as reader.py (sha1, hex, cut), so a backup moves between versions.
export async function sha(s, n) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, n);
}
