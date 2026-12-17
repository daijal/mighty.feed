// SPDX-License-Identifier: MIT
// Engine tests: the cases from test_reader.py, plus hostile input for the sanitiser.
// Hostile strings are only ever handed to the sanitiser or parsed into inert
// documents; nothing here inserts them into the live page.
import * as E from '../src/engine.js';
import { test, eq, ok, run } from './harness.js';
import { scanBackup, STOP } from '../src/backupstream.js';

// ---------------------------------------------------------------- parsing (ported)
test('RSS with HTML entities and content:encoded', () => {
  const p = E.parseFeed(`<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
    <channel><title>A&nbsp;Blog</title><link>https://a.example/</link>
    <item><title>Hello</title><link>https://a.example/1</link><guid>1</guid>
    <pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate><category>x</category>
    <description>short</description><content:encoded><![CDATA[<p>full</p>]]></content:encoded></item>
    </channel></rss>`);
  eq(p.title, 'A Blog');
  const it = p.items[0];
  eq([it.title, it.link, it.tags, it.html], ['Hello', 'https://a.example/1', ['x'], '<p>full</p>']);
  eq(it.date, Date.UTC(2026, 11, 14, 10) / 1000);
});

test('Atom with xhtml content and html titles', () => {
  const p = E.parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>B</title>
    <link rel="alternate" href="https://b.example/"/><link rel="self" href="https://b.example/feed"/>
    <entry><id>e1</id><title type="html">A &lt;em&gt;b&lt;/em&gt;</title><link href="https://b.example/e1"/>
    <updated>2026-12-01T00:00:00Z</updated>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hi <b>there</b></p></div></content></entry></feed>`);
  eq(p.site, 'https://b.example/');
  eq(p.items[0].title, 'A b');
  ok(E.sanitize(p.items[0].html, 'https://b.example/e1').html.includes('<b>there</b>'), 'xhtml body kept');
});

test('RDF (RSS 1.0)', () => {
  const p = E.parseFeed(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <channel><title>R</title><link>https://r.example/</link></channel>
    <item><title>One</title><link>https://r.example/1</link><dc:date>2026-11-02</dc:date><description>d</description></item></rdf:RDF>`);
  eq([p.title, p.items[0].title, p.items[0].date], ['R', 'One', Date.UTC(2026, 10, 2) / 1000]);
});

test('JSON Feed', () => {
  const p = E.parseFeed('{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[{"id":"1","url":"https://j/1","title":"T","content_html":"<p>x</p>"}]}');
  eq(p.items[0].link, 'https://j/1');
});

test('an HTML page is not a feed', () => {
  eq(E.parseFeed('<!DOCTYPE html><html><body>hi</body></html>'), null);
  eq(E.parseFeed('not xml at all'), null);
});

// ---------------------------------------------------------------- summaries (ported)
test('Substack-style subtitle, icon and cover', () => {
  const p = E.parseFeed(`<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
    <title>S</title><link>https://s.substack.com</link><description>A newsletter about things</description>
    <image><url>https://cdn/s/logo.png</url></image>
    <item><title>T</title><link>https://s.substack.com/p/t</link><guid>t</guid>
    <description>The subtitle the author wrote for this post.</description>
    <enclosure url="https://cdn/s/cover.jpg" length="0" type="image/jpeg"/>
    <content:encoded><![CDATA[<p>Body text.</p>]]></content:encoded></item></channel></rss>`);
  const it = p.items[0];
  eq([p.subtitle, p.icon, it.image], ['A newsletter about things', 'https://cdn/s/logo.png', 'https://cdn/s/cover.jpg']);
  eq(E.makeSummary(it.summary, ['Body text.'], 'T'), 'The subtitle the author wrote for this post.');
});

test('summary from the first real paragraph, first real image', () => {
  const body = '<p>Subscribe now</p><figure><img src="/px.gif" width="1" height="1"><figcaption>A caption that is long enough to be mistaken for text.</figcaption></figure>'
    + '<p><img src="/hero.png">We, as a civilization, have issues. Tiny snippets of text can’t deal, because stuff is complicated. '
    + 'Formal papers can deal, but they’re slow and kind of boring. So blogs are good. ' + 'More words here. '.repeat(30) + '</p>';
  const r = E.sanitize(body, 'https://d.example/post/');
  eq(r.image, 'https://d.example/hero.png');
  const s = E.makeSummary('', r.blocks, 'Title');
  ok(s.startsWith('We, as a civilization'), s);
  ok(s.length <= 261 && /[.…]$/.test(s), s);
});

test('trailing WordPress junk removed', () => {
  eq(E.clip('A fine opening sentence that says something. [&hellip;]'), 'A fine opening sentence that says something.');
  eq(E.clip('A fine opening sentence. The post X appeared first on Y.'), 'A fine opening sentence.');
});

test('crafted summaries cannot make the cleaner hang', () => {
  const t = performance.now();
  for (const junk of ['continue reading '.repeat(40), 'read more'.repeat(40) + '!', 'the post  appeared first on '.repeat(40) + 'x']) E.clip('A sentence. ' + junk);
  ok(performance.now() - t < 1000, 'took ' + (performance.now() - t) + 'ms');
  eq(E.clip('A fine opening sentence. [&hellip;] Continue reading →'), 'A fine opening sentence.');
});

test('blog description: longest meta, placeholders dropped', () => {
  eq(E.pageDescription('<html><head><meta name="description" content="Short one here."><meta property="og:description" content="A longer description of what this blog is about, with detail."></head></html>'),
    'A longer description of what this blog is about, with detail.');
  eq(E.pageDescription('<meta name="description" content="Just another WordPress site">'), '');
  eq(E.pageDescription('<html><body>no meta</body></html>'), '');
});

// ---------------------------------------------------------------- sanitiser (ported)
test('removes scripts, handlers, javascript: URLs, styles and SVG', () => {
  const r = E.sanitize('<p onclick="x()">a<script>bad()</script><a href="javascript:x">l</a><style>p{}</style><svg><script>y</script></svg></p>', 'https://s/');
  for (const bad of ['script', 'onclick', 'javascript', 'svg', 'style']) ok(!r.html.includes(bad), `${bad} in ${r.html}`);
  eq(r.text, 'al');
});

test('keeps footnotes, tables, details and math', () => {
  const { html } = E.sanitize('<sup><a href="#fn1">1</a></sup><table><tr><td>1</td></tr></table><details><summary>s</summary>d</details><math><mi>x</mi></math><li id="fn1">note</li>', 'https://s/post');
  for (const piece of ['href="#fn1"', '<div class="fr-table"><table>', '<details>', '<math><mi>x</mi></math>', 'id="fn1"']) ok(html.includes(piece), `${piece} missing from ${html}`);
});

test('resolves relative and lazy images; self links become footnote links', () => {
  const { html } = E.sanitize('<img data-src="/a.png" src="data:image/gif;base64,R0"><a href="b">b</a><a href="https://s/post#x">self</a>', 'https://s/post');
  ok(html.includes('src="https://s/a.png"'), html);
  ok(html.includes('href="https://s/b"'), html);
  ok(html.includes('href="#x"'), html);
});

test('iframe becomes a link', () => {
  const { html } = E.sanitize('<iframe src="https://video.example/e/1"></iframe>', 'https://s/');
  ok(html.includes('href="https://video.example/e/1"') && !html.includes('<iframe'), html);
});

// ---------------------------------------------------------------- sanitiser: hostile input
// Every output is parsed (inertly) and checked: no dangerous elements, no event
// handlers or style attributes, only safe URLs, and sanitising again changes nothing.
const FORBIDDEN = new Set(['script', 'style', 'iframe', 'frame', 'object', 'embed', 'form', 'input', 'button', 'textarea',
  'select', 'svg', 'base', 'meta', 'link', 'template', 'noscript', 'xmp', 'plaintext', 'title', 'mglyph', 'malignmark', 'foreignobject', 'dialog']);
function checkSafe(html) {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html');
  for (const el of doc.body.querySelectorAll('*')) {
    const tag = el.localName.toLowerCase();
    if (FORBIDDEN.has(tag)) throw new Error(`<${tag}> survived: ${html}`);
    for (const a of el.attributes) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on') || n === 'style' || n === 'formaction' || n === 'action' || n === 'srcdoc' || n.includes(':'))
        throw new Error(`attribute ${n} survived: ${html}`);
      if (['href', 'src', 'poster', 'cite'].includes(n) && !/^(https?:|mailto:|#|data:image\/(?!svg))/i.test(a.value.trim()))
        throw new Error(`unsafe URL ${n}="${a.value}": ${html}`);
      if (n === 'srcset' && /javascript|data:(?!image)/i.test(a.value)) throw new Error(`unsafe srcset: ${html}`);
      if ((n === 'id' || n === 'name') && (a.value in window || a.value in document)) throw new Error(`clobbering ${n}="${a.value}"`);
      if (n === 'name' && tag !== 'a') throw new Error(`name on <${tag}>`);
    }
  }
  return doc;
}
const HOSTILE = [
  '<img src=x onerror=alert(1)>',
  '<IMG SRC="javascript:alert(1)">',
  '<a href=" jav&#x09;ascript:alert(1)">x</a>',
  '<a href="&#106;avascript:alert(1)">x</a>',
  '<a href="vbscript:msgbox(1)">x</a>',
  '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
  '<img src="data:image/svg+xml,<svg onload=alert(1)>">',
  '<img srcset="javascript:alert(1) 1x, https://ok/1.png 2x">',
  '<SCRIPT>alert(1)</SCRIPT><scr<script>ipt>alert(1)</script>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>',
  '<math><mi><mglyph><svg><mtext><textarea><path id="</textarea><img onerror=alert(1) src=1>">',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
  '<svg><foreignObject><p>hi</p><img src=x onerror=alert(1)></foreignObject></svg>',
  '<form action="https://evil/"><button formaction="javascript:alert(1)">go</button><input name="q"></form>',
  '<iframe src="javascript:alert(1)"></iframe><iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<object data="https://evil/x.swf"></object><embed src="https://evil/x">',
  '<base href="https://evil/"><meta http-equiv="refresh" content="0;url=https://evil/"><link rel=stylesheet href="https://evil/x.css">',
  '<p style="background:url(javascript:alert(1))">x</p><style>@import "https://evil/x.css";</style>',
  '<template><script>alert(1)</script></template>',
  '<details open ontoggle=alert(1)><summary>s</summary></details>',
  '<video poster="javascript:alert(1)" onloadstart=alert(1)><source src="javascript:x"></video>',
  '<!--<img src=x onerror=alert(1)>--><p>after comment</p>',
  '<textarea><img src=x onerror=alert(1)></textarea>',
  '<xmp><img src=x onerror=alert(1)></xmp><plaintext><img src=x onerror=alert(1)>',
  '<p id="addEventListener">x</p><img name="querySelector" src="https://ok/1.png"><a name="getElementById">y</a><p id="cookie">z</p>',
  '<a href="https://ok/" xlink:href="javascript:alert(1)" target="_top">x</a>',
  '<math href="javascript:alert(1)"><mi xlink:href="javascript:alert(1)">x</mi></math>',
  '<table><td>a<style>x</style><script>y</script></td></table>',
  '<div><p>unclosed <b>bold <i>italic</div><a href="https://ok/">',
  '<img src=x:alert(1) onerror=eval(src)><img src="//evil.example/x.png">',
  '"><script>alert(1)</script>',
  '</p></div></body></html><script>alert(1)</script>',
];
test('hostile input: nothing dangerous survives, and sanitising is stable', () => {
  for (const input of HOSTILE) {
    const { html } = E.sanitize(input, 'https://blog.example/post/1');
    checkSafe(html);
    const again = E.sanitize(html, 'https://blog.example/post/1').html;
    eq(again, html, `not stable for ${input}:`);
  }
});

test('hostile input: protocol-relative and odd URLs resolve against the post', () => {
  const { html } = E.sanitize('<img src="//cdn.example/x.png"><a href="?page=2">p</a><a href="mailto:a@b.example">m</a>', 'https://blog.example/post/1');
  ok(html.includes('src="https://cdn.example/x.png"'), html);
  ok(html.includes('href="https://blog.example/post/1?page=2"'), html);
  ok(html.includes('href="mailto:a@b.example"'), html);
});

test('hostile feed: script in titles stays text, links are not trusted', () => {
  const p = E.parseFeed(`<rss version="2.0"><channel><title>&lt;script&gt;x&lt;/script&gt;Blog</title><link>javascript:alert(1)</link>
    <item><title>&lt;img src=x onerror=alert(1)&gt;Hi</title><link>javascript:alert(2)</link><description>&lt;script&gt;alert(3)&lt;/script&gt;ok</description></item></channel></rss>`);
  eq(p.items[0].title, 'Hi');
  eq(E.safeUrl(p.items[0].link, 'https://x/'), null);
  ok(!E.sanitize(p.items[0].html, 'https://x/').html.includes('script'));
});

test('XML bombs and huge input do not hang', () => {
  const bomb = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">'
    + '<!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;"><!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">'
    + '<!ENTITY lol5 "&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;&lol4;">]><rss version="2.0"><channel><title>&lol5;</title></channel></rss>';
  const t = performance.now();
  E.parseFeed(bomb);
  ok(performance.now() - t < 5000, 'took too long');
  const big = E.sanitize('<p>' + 'word '.repeat(200000) + '</p>' + '<div>'.repeat(3000), 'https://x/');
  ok(big.text.length > 900000);
});

// ---------------------------------------------------------------- OPML, discovery, ids
test('OPML round trip keeps level, description and categories', () => {
  const text = E.toOpml([{ title: 'A & B', url: 'https://a.example/feed', site: 'https://a.example/', note: 'My "note"', categories: ['x', 'y'], level: 'pin' }]);
  const [e] = E.parseOpml(text);
  eq([e.title, e.url, e.site, e.note, e.categories, e.level], ['A & B', 'https://a.example/feed', 'https://a.example/', 'My "note"', ['x', 'y'], 'pin']);
});

test('discovery: <link rel=alternate>, then common paths', async () => {
  const FEED = '<rss version="2.0"><channel><title>F</title><item><title>t</title><link>https://f.example/1</link></item></channel></rss>';
  const pages = {
    'https://f.example/': '<html><head><link rel="alternate" type="application/rss+xml" title="Comments" href="/comments.xml"><link rel="Alternate" type="application/rss+xml" href="/posts.rss"></head></html>',
    'https://f.example/posts.rss': FEED,
    'https://g.example/blog/': '<html><head><meta name="description" content="A blog about gardens and patience."></head></html>',
    'https://g.example/feed.xml': FEED,
  };
  const fetchText = async url => { if (!(url in pages)) throw new Error('404'); return { status: 200, body: pages[url], url }; };
  eq((await E.discover('f.example/', fetchText)).feedUrl, 'https://f.example/posts.rss');
  const g = await E.discover('https://g.example/blog/', fetchText);
  eq([g.feedUrl, g.about], ['https://g.example/feed.xml', 'A blog about gardens and patience.']);
  let msg = '';
  try { await E.discover('https://none.example/', async u => ({ status: 200, body: '<html></html>', url: u })); } catch (e) { msg = e.message; }
  ok(msg.startsWith('Couldn’t find a feed'), msg);
});

test('ids match reader.py (sha1, hex, cut)', async () => {
  eq(await E.sha('https://dynomight.net/feed.xml', 12), '53777b2fb2eb');  // reader.sha(…, 12)
  eq(await E.sha('abc', 16), 'a9993e364706816a');   // sha1("abc") = a9993e36…
});

test('dates: RFC 822, ISO with and without zone, plain dates', () => {
  eq(E.parseDate('Tue, 15 Dec 2026 08:30:00 +0100'), Date.UTC(2026, 11, 15, 7, 30) / 1000);
  eq(E.parseDate('2026-12-15T08:30:00Z'), Date.UTC(2026, 11, 15, 8, 30) / 1000);
  eq(E.parseDate('2026-12-15T08:30:00'), Date.UTC(2026, 11, 15, 8, 30) / 1000);
  eq(E.parseDate('2026-12-15'), Date.UTC(2026, 11, 15) / 1000);
  eq(E.parseDate('sometime'), null);
});

test('private network addresses are recognised', () => {
  for (const h of ['localhost', 'printer.local', '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.100.1.1', '[::1]', 'fd00::1', 'fe80::1'])
    ok(E.isPrivateHost(h), h);
  for (const h of ['dynomight.net', '8.8.8.8', '172.32.0.1', '2606:4700::1111'])
    ok(!E.isPrivateHost(h), h);
});

run();

// ---------- reading backups in pieces ----------
async function scanAll(text, chunkBytes) {
  const fields = {}, content = {};
  await scanBackup(new Blob([text]), { chunkBytes, onField(k, v) { fields[k] = v; }, onContent(k, v) { content[k] = v; } });
  return { fields, content };
}
test('backup reader: same result as JSON.parse, whatever the chunk size', async () => {
  const backup = {
    format: 'mightyfeed-backup', version: 1, exported: '2026-12-16T22:00:00Z', app: 'x',
    state: { feeds: { aaaaaaaaaaaa: { url: 'https://a.example/feed', title: 'Café "quotes" \\ back\\slash' } },
             posts: { '0123456789abcdef': { title: 'Emoji 🌱🎉 and ü', tags: ['a', 'b'], n: -1.5e3, x: null, y: true } }, user: { prefs: {} } },
    content: { '0123456789abcdef': '<p>' + 'line\n\t"q" \\ 🌱 é '.repeat(500) + '</p>', '1123456789abcdef': '', '2123456789abcdef': '}{][,:"' },
  };
  for (const text of [JSON.stringify(backup), JSON.stringify(backup, null, 1), JSON.stringify(backup).replaceAll(',', ', ').replaceAll(':', ': ')]) {
    for (const chunk of [1, 2, 3, 7, 64, 4096, 1 << 20]) {
      const { fields, content } = await scanAll(text, chunk);
      const { content: want, ...rest } = JSON.parse(text);
      eq(JSON.stringify(fields), JSON.stringify(rest), 'fields, chunk ' + chunk);
      eq(JSON.stringify(content), JSON.stringify(want), 'content, chunk ' + chunk);
    }
  }
});
test('backup reader: stops early when asked, and refuses broken files', async () => {
  let seen = [];
  await scanBackup(new Blob(['{"format":"mightyfeed-backup","state":{"feeds":{}},"content":{"a":"b"}}']), {
    onField(k) { seen.push(k); if (k === 'state') throw STOP; }, onContent() { seen.push('content!'); } });
  eq(seen, ['format', 'state']);
  for (const bad of ['', '[1,2]', '{"format":"x"', '{"content":{"a":"unterminated', '{"a":1 "b":2}', '{"content":{"a":"b",}}']) {
    let threw = false;
    try { await scanAll(bad, 3); } catch { threw = true; }
    ok(threw, 'refused: ' + JSON.stringify(bad));
  }
  eq((await scanAll('{}', 1)).fields, {});
});
