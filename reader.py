#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""
mighty_feed: a small, local feed reader built around the design "laws" in
dynomight's "Feed readers have colossal screaming design issues"
(https://dynomight.net/feed-readers/, Dec 2026).

Python 3.9+ standard library only. Run:   python3 reader.py
then open  http://127.0.0.1:8765

All state lives in ./data (plain JSON + one HTML file per post), so it is
yours to back up, inspect, or move.
"""
import argparse
import webbrowser
import hashlib
import ipaddress
import socket
import html
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
# Python's XML parser (expat 2.4+) refuses external entities and "billion laughs"
# entity expansion, so feeds can be parsed with the standard library.
import xml.etree.ElementTree as ET  # nosec B405
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.entities import name2codepoint
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
FROZEN = getattr(sys, "frozen", False)  # running as mighty_feed.exe (PyInstaller)
VERSION = "1.0.7"  # kept equal to android-app/package.json (the release build checks)
STATIC = os.path.join(getattr(sys, "_MEIPASS", HERE), "static")
UA = "mighty_feed/1.0 (self-hosted feed reader; +https://github.com/daijal/mighty_feed)"
MAX_BYTES = 15 * 1024 * 1024
KEEP_PER_FEED = 300
LEVELS = ("pin", "normal", "picky", "bookmark")


# --------------------------------------------------------------------------
# Fetching
# --------------------------------------------------------------------------

def _inflate(raw, wbits):
    d = zlib.decompressobj(wbits)
    out = d.decompress(raw, MAX_BYTES + 1)
    if len(out) > MAX_BYTES:
        raise ValueError("response too large")
    return out


# Blogs are on the public internet. A feed, a page or a redirect must not be able to
# point us at addresses inside your own network (your router, this program, a cloud
# server's metadata address): those are refused unless you typed that address yourself.
PRIVATE_REFUSED = ("refused: that address is inside a private network. "
                   "Add it yourself if you really mean to follow it.")


def _host(url):
    return (urllib.parse.urlsplit(url).hostname or "").lower()


def _is_public_host(host):
    try:
        infos = socket.getaddrinfo(host, None)
    except (socket.gaierror, UnicodeError, ValueError):
        return True  # unknown name: the request itself will fail with a clear error
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global:
            return False
    return True


def _check_destination(url, trusted_host):
    host = _host(url)
    if host and host != trusted_host and not _is_public_host(host):
        raise urllib.error.URLError(PRIVATE_REFUSED)


class _WebOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """Follow redirects only to public http(s) addresses (urllib would also follow ftp://)."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme.lower() not in ("http", "https"):
            raise urllib.error.URLError("redirected to a non-web address")
        trusted = getattr(req, "mf_trusted_host", None)
        _check_destination(newurl, trusted)
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            new.mf_trusted_host = trusted
        return new


# Only web addresses: a feed or page must never make us open file://, ftp:// and the like.
_OPENER = urllib.request.build_opener(_WebOnlyRedirects)


def fetch(url, etag=None, modified=None, trusted_host=None):
    """GET a web address. trusted_host: the one host you chose yourself, which may be
    on a private network; every other host (including redirects) must be public."""
    if urllib.parse.urlsplit(url).scheme.lower() not in ("http", "https"):
        raise ValueError("only web addresses (http/https) can be fetched")
    _check_destination(url, trusted_host)
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Accept": "application/atom+xml, application/rss+xml, application/feed+json, "
                  "application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5",
        "Accept-Encoding": "gzip, deflate",
    })
    if etag:
        req.add_header("If-None-Match", etag)
    if modified:
        req.add_header("If-Modified-Since", modified)
    req.mf_trusted_host = trusted_host
    try:
        with _OPENER.open(req, timeout=25) as r:  # nosec B310 - scheme checked above and on redirects
            raw = r.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError("response too large")
            enc = (r.headers.get("Content-Encoding") or "").lower()
            if enc == "gzip":
                raw = _inflate(raw, 31)
            elif enc == "deflate":
                try:
                    raw = _inflate(raw, 15)
                except zlib.error:
                    raw = _inflate(raw, -15)
            return {"status": r.status, "body": raw, "url": r.geturl(),
                    "etag": r.headers.get("ETag"), "modified": r.headers.get("Last-Modified")}
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return {"status": 304}
        try:
            page = e.read(4000).decode("utf-8", "replace")
        except Exception:  # noqa: BLE001
            page = ""  # no readable error page: report the plain HTTP error
        if feed_switched_off(page):
            raise FeedOff(FEED_OFF) from None
        raise


# Some sites (WordPress can do this) switch their feed off and answer with an
# error page saying so. Recognise that, so people get a clear reason.
FEED_OFF = "This site has switched off its feed, so there are no posts to fetch. You can still read it on its website."


class FeedOff(ValueError):
    pass


def feed_switched_off(text):
    return bool(re.search(r"no feed available", (text or "")[:4000], re.I))


# --------------------------------------------------------------------------
# HTML sanitising (feed content is untrusted)
# --------------------------------------------------------------------------

ALLOWED = set("""a abbr b bdi blockquote br caption cite code col colgroup dd del details dfn div dl dt
em figcaption figure h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p picture pre q s samp section
aside small source span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr
video audio track math mi mo mn ms mtext mspace mrow mfrac msqrt mroot msub msup msubsup munder mover
munderover mtable mtr mtd mstyle mpadded mphantom semantics annotation menclose""".split())
VOID = {"br", "hr", "img", "source", "wbr", "col", "track"}
DROP_WITH_CONTENT = {"script", "style", "object", "embed", "template", "form", "button",
                     "select", "textarea", "svg", "noembed", "head", "title", "canvas"}
ATTRS = {"href", "src", "srcset", "alt", "title", "id", "name", "colspan", "rowspan", "width",
         "height", "open", "datetime", "cite", "start", "reversed", "type", "media", "sizes",
         "controls", "poster", "class", "lang", "dir", "scope", "headers", "span", "display",
         "mathvariant", "encoding", "columnalign", "stretchy", "fence", "separator", "accent",
         "lspace", "rspace", "notation", "kind", "srclang", "label"}
URL_ATTRS = {"href", "src", "poster", "cite"}
TEXT_BREAK = {"p", "br", "li", "div", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "blockquote", "pre"}
ASIDE = {"figure", "figcaption", "pre", "blockquote", "table", "h1", "h2", "h3", "h4", "h5", "h6", "aside", "details"}


def safe_url(value, base):
    value = (value or "").strip()
    if not value:
        return None
    if value.startswith("#"):
        return value  # keep fragment links (footnotes) as they are
    u = urllib.parse.urljoin(base or "", value)
    scheme = urllib.parse.urlsplit(u).scheme.lower()
    if scheme in ("http", "https", "mailto"):
        if base and u.startswith(base.split("#")[0] + "#"):
            return "#" + u.split("#", 1)[1]  # absolute link to a fragment of this very post
        return u
    if scheme == "data" and u.lower().startswith("data:image/") and "svg" not in u[:20].lower():
        return u
    return None


class Sanitizer(HTMLParser):
    def __init__(self, base):
        super().__init__(convert_charrefs=True)
        self.base = base
        self.out = []
        self.text = []
        self.skip_tag = None
        self.skip_depth = 0
        self.tables = 0
        self.blocks, self.cur = [], []   # paragraph texts, for the summary
        self.aside = 0                   # depth inside figure/pre/blockquote/table/headings
        self.image = None                # first image that looks like real content
        self.divs = []                   # for each open <div>: is it our own table wrapper?

    def _attrs(self, tag, attrs):
        d = {k.lower(): (v if v is not None else "") for k, v in attrs}
        if tag == "img":
            for lazy in ("data-src", "data-lazy-src", "data-original"):
                if d.get(lazy) and (not d.get("src") or d["src"].startswith("data:")):
                    d["src"] = d[lazy]
            if d.get("data-srcset") and not d.get("srcset"):
                d["srcset"] = d["data-srcset"]
        out = []
        for k, v in d.items():
            if k not in ATTRS or (k == "name" and tag != "a"):  # <img name=...> can shadow document properties
                continue
            if k in URL_ATTRS:
                v = safe_url(v, self.base)
                if v is None:
                    continue
            elif k == "srcset":
                parts = []
                for cand in v.split(","):
                    bits = cand.strip().split()
                    if not bits:
                        continue
                    u = safe_url(bits[0], self.base)
                    if u and not u.startswith("#"):
                        parts.append(" ".join([u] + bits[1:]))
                if not parts:
                    continue
                v = ", ".join(parts)
            out.append(f' {k}="{html.escape(v, quote=True)}"')
        if tag == "img":
            out.append(' loading="lazy"')
        if tag == "a":
            out.append(' rel="noopener noreferrer"')
        return "".join(out)

    def _flush(self):
        t = re.sub(r"\s+", " ", "".join(self.cur)).strip()
        if t:
            self.blocks.append(t)
        self.cur = []

    def _note_image(self, attrs):
        if self.image:
            return
        d = {k.lower(): (v or "") for k, v in attrs}
        src = d.get("src", "")
        if not src or src.startswith("data:"):
            src = d.get("data-src") or d.get("data-lazy-src") or ""
        if not src and d.get("srcset"):
            src = d["srcset"].split(",")[0].split()[0]
        src = safe_url(src, self.base) or ""
        if not src.startswith("http") or BAD_IMG.search(src):
            return
        for dim in ("width", "height"):
            v = re.match(r"\d+", d.get(dim, ""))
            if v and int(v.group(0)) < 80:
                return  # icons, emoji, tracking pixels
        self.image = src

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if self.skip_tag:
            if tag == self.skip_tag:
                self.skip_depth += 1
            return
        if tag in TEXT_BREAK or tag in ASIDE:
            self._flush()
        if tag in ASIDE:
            self.aside += 1
        if tag == "img":
            self._note_image(attrs)
        if tag == "iframe":
            src = safe_url(dict(attrs).get("src"), self.base)
            if src and not src.startswith("#"):
                self.out.append(f'<p class="fr-embed"><a href="{html.escape(src, quote=True)}" '
                                f'rel="noopener noreferrer">Embedded content (opens on its own site)</a></p>')
            self.skip_tag, self.skip_depth = "iframe", 1
            return
        if tag in DROP_WITH_CONTENT:
            if tag not in VOID:
                self.skip_tag, self.skip_depth = tag, 1
            return
        if tag in TEXT_BREAK:
            self.text.append(" ")
        if tag == "div":
            # Our own table wrapper (sanitising stored posts again, e.g. on restore): the table adds it back.
            self.divs.append(dict(attrs).get("class") == "fr-table")
            if self.divs[-1]:
                return
        if tag not in ALLOWED:
            return
        if tag == "table":
            self.out.append('<div class="fr-table">')
            self.tables += 1
        self.out.append(f"<{tag}{self._attrs(tag, attrs)}>")

    def handle_startendtag(self, tag, attrs):
        tag = tag.lower()
        if self.skip_tag:
            return
        if tag == "img":
            self._note_image(attrs)
        if tag in ALLOWED and tag in VOID:
            self.out.append(f"<{tag}{self._attrs(tag, attrs)}>")
        elif tag in ALLOWED:
            self.out.append(f"<{tag}{self._attrs(tag, attrs)}></{tag}>")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if self.skip_tag:
            if tag == self.skip_tag:
                self.skip_depth -= 1
                if self.skip_depth <= 0:
                    self.skip_tag = None
            return
        if tag in TEXT_BREAK or tag in ASIDE:
            self._flush()
        if tag in ASIDE and self.aside > 0:
            self.aside -= 1
        if tag == "div" and self.divs and self.divs.pop():
            return
        if tag in ALLOWED and tag not in VOID:
            self.out.append(f"</{tag}>")
            if tag == "table" and self.tables > 0:
                self.out.append("</div>")
                self.tables -= 1

    def handle_data(self, data):
        if self.skip_tag:
            return
        self.out.append(html.escape(data, quote=False))
        self.text.append(data)
        if not self.aside:
            self.cur.append(data)

    def result(self):
        self.close()
        self._flush()
        self.out.append("</div>" * self.tables)
        text = re.sub(r"\s+", " ", "".join(self.text)).strip()
        return "".join(self.out), text


def sanitize(raw_html, base):
    """Clean feed HTML. Returns (html, plain_text)."""
    out, text, _, _ = sanitize_details(raw_html, base)
    return out, text


def sanitize_details(raw_html, base):
    """Like sanitize(), plus the post's paragraphs and its first real image."""
    s = Sanitizer(base)
    try:
        s.feed(raw_html or "")
        out, text = s.result()
        extra = (s.blocks, s.image)
    except Exception:
        text = plain(raw_html)
        out, extra = f"<p>{html.escape(text)}</p>", ([text], None)
    return out, text, extra[0], extra[1]


# A "light summary" is extractive, not generated: the feed's own subtitle or
# description when it has one (Substack's subtitle arrives this way), otherwise
# the first real paragraph of the post, cut at a sentence boundary.
BOILER = re.compile(r"^(subscribe|share|thanks for reading|read more|continue reading|listen now|watch now|"
                    r"leave a comment|this post|the post .{0,200} appeared first|originally published|"
                    r"\[?(audio|video|image)\]?:?|photo:|source:|update:|edit:|cross-?posted)", re.I)
# Junk at the end of feed summaries. One ending at a time (see clip), without nested
# repetition: a pattern like (….*)+ can take forever on crafted input.
TRAILING = re.compile(r"\s*(\[(…|\.\.\.|&hellip;)\]|continue reading.*|read more.*|"
                      r"the post .{0,200} appeared first on .*)$", re.I)


def clip(t, limit=260):
    t = re.sub(r"\s+", " ", t)
    for _ in range(3):  # e.g. "… [&hellip;] Continue reading"
        t, n = TRAILING.subn("", t)
        if not n:
            break
    t = t.strip()
    if len(t) <= limit:
        return t
    cut = t[:limit]
    end = max(cut.rfind(". "), cut.rfind("? "), cut.rfind("! "))
    if end > limit * 0.45:
        return cut[:end + 1]
    return cut[:cut.rfind(" ")].rstrip(",;:—–-") + "…"


def make_summary(given, paragraphs, title=""):
    g = clip(plain(given or ""))
    if len(g) >= 25 and g.lower() != (title or "").lower():
        return g
    for p in paragraphs:
        if len(p) >= 60 and not BOILER.match(p):
            return clip(p)
    return clip(" ".join(paragraphs)) if paragraphs else ""


BAD_IMG = re.compile(r"(pixel|tracker|/beacon|feeds\.feedburner|gravatar\.com|/emoji/|smilies|"
                     r"/avatar|badge|button|\.ico(\?|$)|substackcdn\.com/image/fetch/[^ ]*w_32)", re.I)


def plain(s):
    s = re.sub(r"<[^<>]*>", " ", s or "")
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


# --------------------------------------------------------------------------
# Feed parsing: RSS 0.9x/2.0, RSS 1.0 (RDF), Atom, JSON Feed
# --------------------------------------------------------------------------

def _local(tag):
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def _strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag, str):
            el.tag = _local(el.tag)
        for k in list(el.attrib):
            lk = _local(k)
            if lk != k:
                el.attrib[lk] = el.attrib.pop(k)


def _txt(el):
    return (el.text or "").strip() if el is not None else ""


def _inner(el):
    parts = [html.escape(el.text or "", quote=False)]
    for c in el:
        parts.append(ET.tostring(c, encoding="unicode", method="html"))
    return "".join(parts)


def parse_date(s):
    s = (s or "").strip()
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
    except (TypeError, ValueError, IndexError):
        d = None
    if d is None:
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
            if not m:
                return None
            d = datetime(int(m[1]), int(m[2]), int(m[3]))
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.timestamp()


_XML_ENTS = {"amp", "lt", "gt", "quot", "apos"}


def _fix_entities(data):
    """Feeds often use HTML entities (&nbsp;) that XML doesn't know; make them numeric."""
    def rep(m):
        name = m.group(1).decode("ascii")
        if name in _XML_ENTS or name not in name2codepoint:
            return m.group(0)
        return b"&#%d;" % name2codepoint[name]
    return re.sub(rb"&([A-Za-z][A-Za-z0-9]*);", rep, data)


def _atom_text(el):
    if el is None:
        return ""
    typ = (el.get("type") or "text").lower()
    if typ in ("xhtml",):
        div = el.find("div")
        return _inner(div if div is not None else el)
    if typ in ("html", "text/html"):
        return el.text or ""
    return html.escape(el.text or "", quote=False)


def parse_feed(body):
    """Return {'title','site','items':[...]} or None if body is not a feed."""
    body = body.lstrip(b"\xef\xbb\xbf \t\r\n")
    if body[:1] == b"{":
        return _parse_json_feed(body)
    if body[:1] != b"<":
        return None
    if re.search(rb"<!DOCTYPE[^>\[]*\[", body[:65536], re.I):
        return None  # declares its own entities: real feeds never need that, XML bombs do
    try:
        root = ET.fromstring(body)  # nosec B314 - see the note at the ET import
    except ET.ParseError:
        try:
            root = ET.fromstring(_fix_entities(body))  # nosec B314
        except ET.ParseError:
            return None
    _strip_ns(root)
    if root.tag == "rss":
        ch = root.find("channel")
        return _parse_rss(ch, ch.findall("item") if ch is not None else []) if ch is not None else None
    if root.tag == "RDF":
        return _parse_rss(root.find("channel"), root.findall("item"))
    if root.tag == "feed":
        return _parse_atom(root)
    return None


IMG_EXT = re.compile(r"\.(jpe?g|png|webp|gif|avif)(\?|$)", re.I)


def _media_image(el):
    """Explicit cover image from media:thumbnail/content, an image enclosure or itunes:image."""
    for m in el.iter():
        tag, url = m.tag, m.get("url") or m.get("href") or ""
        if not url.startswith("http"):
            continue
        typ, medium = (m.get("type") or "").lower(), (m.get("medium") or "").lower()
        if (tag == "thumbnail"
                or (tag == "content" and (medium == "image" or typ.startswith("image/") or IMG_EXT.search(url)))
                or (tag == "enclosure" and typ.startswith("image/"))
                or (tag == "image" and m.get("href"))):
            return url
    return ""


def _parse_rss(ch, items):
    icon = ""
    if ch is not None:
        img = ch.find("image")
        icon = _txt(img.find("url")) if img is not None and img.find("url") is not None else (img.get("href") if img is not None else "") or ""
    out = {"title": plain(_txt(ch.find("title"))) if ch is not None else "",
           "site": _txt(ch.find("link")) if ch is not None else "",
           "subtitle": clip(plain(_txt(ch.find("description"))), 160) if ch is not None else "",
           "icon": icon, "items": []}
    for it in items:
        link = _txt(it.find("link"))
        guid_el = it.find("guid")
        guid = _txt(guid_el)
        if not link and guid and guid.startswith("http") and (guid_el.get("isPermaLink") or "true") != "false":
            link = guid
        desc = (it.find("description").text if it.find("description") is not None else "") or ""
        encoded = _txt(it.find("encoded"))
        body = encoded or desc
        out["items"].append({
            "summary": desc if encoded else "", "image": _media_image(it),
            "guid": guid or link, "title": plain(_txt(it.find("title"))), "link": link,
            "date": parse_date(_txt(it.find("pubDate")) or _txt(it.find("date")) or _txt(it.find("published"))),
            "html": body,
            "tags": [plain(c.text) for c in it.findall("category") if c.text and c.text.strip()],
            "author": plain(_txt(it.find("creator")) or _txt(it.find("author"))),
        })
    return out


def _atom_link(el):
    best = None
    for l in el.findall("link"):
        rel = l.get("rel") or "alternate"
        if rel == "alternate" and (l.get("type") or "text/html").startswith("text/html"):
            return l.get("href") or ""
        if rel == "alternate" and best is None:
            best = l.get("href")
    return best or ""


def _parse_atom(root):
    out = {"title": plain(_atom_text(root.find("title"))), "site": _atom_link(root),
           "subtitle": clip(plain(_atom_text(root.find("subtitle"))), 160),
           "icon": _txt(root.find("icon")) or _txt(root.find("logo")), "items": []}
    for e in root.findall("entry"):
        content = e.find("content")
        body = _atom_text(content) if content is not None and not content.get("src") else _atom_text(e.find("summary"))
        author = e.find("author")
        has_content = content is not None and not content.get("src")
        out["items"].append({
            "summary": _atom_text(e.find("summary")) if has_content else "", "image": _media_image(e),
            "guid": _txt(e.find("id")) or _atom_link(e), "title": plain(_atom_text(e.find("title"))),
            "link": _atom_link(e),
            "date": parse_date(_txt(e.find("published")) or _txt(e.find("updated")) or _txt(e.find("issued"))),
            "html": body,
            "tags": [c.get("term") or c.get("label") for c in e.findall("category") if c.get("term") or c.get("label")],
            "author": plain(_txt(author.find("name"))) if author is not None else "",
        })
    return out


def _parse_json_feed(body):
    try:
        d = json.loads(body.decode("utf-8", "replace"))
    except ValueError:
        return None
    if not isinstance(d, dict) or "jsonfeed" not in str(d.get("version", "")):
        return None
    out = {"title": str(d.get("title", "")), "site": str(d.get("home_page_url", "")),
           "subtitle": clip(str(d.get("description") or ""), 160), "icon": str(d.get("icon") or d.get("favicon") or ""), "items": []}
    for it in d.get("items", []) or []:
        if not isinstance(it, dict):
            continue
        body = it.get("content_html") or html.escape(it.get("content_text") or it.get("summary") or "")
        authors = it.get("authors") or ([it["author"]] if it.get("author") else [])
        out["items"].append({
            "summary": str(it.get("summary") or "") if it.get("content_html") or it.get("content_text") else "",
            "image": str(it.get("image") or it.get("banner_image") or ""),
            "guid": str(it.get("id") or it.get("url") or ""), "title": plain(str(it.get("title") or "")),
            "link": str(it.get("url") or ""),
            "date": parse_date(it.get("date_published") or it.get("date_modified")),
            "html": body, "tags": [str(t) for t in (it.get("tags") or [])],
            "author": ", ".join(str(a.get("name", "")) for a in authors if isinstance(a, dict)),
        })
    return out


class _LinkFinder(HTMLParser):
    TYPES = ("application/rss+xml", "application/atom+xml", "application/feed+json", "application/json")

    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag not in ("link", "a"):
            return
        a = {k.lower(): (v or "") for k, v in attrs}
        rel = a.get("rel", "").lower().split()
        typ = a.get("type", "").lower()
        if tag == "link" and "alternate" in rel and typ in self.TYPES and a.get("href"):
            if "comments" not in a.get("title", "").lower():
                self.links.append(a["href"])


class _MetaFinder(HTMLParser):
    """Collect a page's self-description: <meta name=description>, og:description, twitter:description."""
    def __init__(self):
        super().__init__()
        self.found = {}

    def handle_starttag(self, tag, attrs):
        if tag != "meta":
            return
        a = {k.lower(): (v or "") for k, v in attrs}
        key = (a.get("name") or a.get("property") or "").lower()
        if key in ("description", "og:description", "twitter:description") and a.get("content"):
            self.found.setdefault(key, a["content"])


JUNK_ABOUT = re.compile(r"^(just another wordpress site|my (wordpress )?blog|home|blog|welcome|untitled|"
                        r"read more|description|rss feed|latest posts?)\.?$", re.I)


def clean_about(text, limit=420):
    t = clip(plain(text or ""), limit)
    return "" if len(t) < 12 or JUNK_ABOUT.match(t) else t


def page_description(body):
    m = _MetaFinder()
    try:
        m.feed(body.decode("utf-8", "replace")[:300_000])
    except Exception:
        return ""
    cands = [clean_about(m.found.get(k)) for k in ("description", "og:description", "twitter:description")]
    return max(cands, key=len) if any(cands) else ""


def site_description(site, feed_url=""):
    """Fetch a blog's home page and return how it describes itself ('' if it doesn't).
    Without a known site address, fall back to the root of the feed's host."""
    target = site or urllib.parse.urljoin(feed_url, "/")
    if not target.startswith("http"):
        return ""
    try:
        return page_description(fetch(target, trusted_host=_host(feed_url) or None)["body"])
    except Exception:
        return ""


def discover(url):
    """Given a blog page or feed URL, return (feed_url, parsed_feed, fetch_result, page_description)."""
    url = url.strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    mine = _host(url)
    r = fetch(url, trusted_host=mine)
    parsed = parse_feed(r["body"])
    if parsed is not None:
        return r["url"], parsed, r, None
    about = page_description(r["body"])
    finder = _LinkFinder()
    try:
        finder.feed(r["body"].decode("utf-8", "replace"))
    except Exception:
        pass  # a broken page: fall back to the common feed addresses below
    base = r["url"]
    cands = [urllib.parse.urljoin(base, h) for h in finder.links]
    root = urllib.parse.urljoin(base, "/")
    for p in ("feed.xml", "feed", "rss.xml", "atom.xml", "index.xml", "rss", "feed/", "blog/feed", "blog/rss.xml"):
        cands.append(urllib.parse.urljoin(base if base.endswith("/") else base + "/", p))
        cands.append(urllib.parse.urljoin(root, p))
    seen = set()
    off = False
    for c in cands:
        if c in seen:
            continue
        seen.add(c)
        try:
            rr = fetch(c, trusted_host=mine)
        except FeedOff:
            off = True
            continue
        except Exception:  # noqa: BLE001
            continue  # not a feed at this address: try the next one
        pp = parse_feed(rr.get("body") or b"")
        if pp is not None:
            return rr["url"], pp, rr, about
    if off:
        raise FeedOff(FEED_OFF)
    raise ValueError("Couldn't find a feed at that address. Try the blog's home page, or its feed link.")


# --------------------------------------------------------------------------
# Storage
# --------------------------------------------------------------------------

def sha(s, n):
    # Short ids for feeds and posts, not security. Kept as SHA-1 so ids stay stable
    # (and match the Android app's).
    return hashlib.sha1(s.encode("utf-8"), usedforsecurity=False).hexdigest()[:n]


DEFAULT_USER = {
    "prefs": {"perBlog": 3, "slider": 0.5, "refreshMinutes": 60, "layout": "cards"},
    "rules": [], "ratings": {}, "reads": {}, "buckets": {}, "dismissed": {}, "saved": {}, "later": {},
}
USER_KEYS = set(DEFAULT_USER)


class Store:
    def __init__(self, data_dir):
        self.dir = data_dir
        self.cdir = os.path.join(data_dir, "content")
        os.makedirs(self.cdir, exist_ok=True)
        self.path = os.path.join(data_dir, "state.json")
        self.lock = threading.RLock()
        if os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as f:
                self.d = json.load(f)
        else:
            self.d = {"version": 1, "feeds": {}, "posts": {}, "user": {}}
        for k, v in DEFAULT_USER.items():
            self.d["user"].setdefault(k, json.loads(json.dumps(v)))
        for k, v in DEFAULT_USER["prefs"].items():
            self.d["user"]["prefs"].setdefault(k, v)
        self._backfill()

    def _backfill(self):
        """Give posts saved by older versions a summary and image (from stored content)."""
        changed = False
        for p in self.d["posts"].values():
            if "summary" in p:
                continue
            try:
                with open(self.content_path(p["id"]), encoding="utf-8") as f:
                    _, _, paras, img = sanitize_details(f.read(), p.get("link") or "")
            except (OSError, KeyError):
                paras, img = [p.get("excerpt", "")], None
            p["summary"], p["image"] = make_summary("", paras, p.get("title")), img
            changed = True
        for f in self.d["feeds"].values():
            if "subtitle" not in f:  # saved before blog subtitles/icons existed: force one full fetch
                f.update({"subtitle": "", "etag": None, "modified": None})
                changed = True
        if changed:
            self.save()

    def save(self):
        with self.lock:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.d, f, ensure_ascii=False, separators=(",", ":"))
            os.replace(tmp, self.path)

    def content_path(self, pid):
        if not re.fullmatch(r"[0-9a-f]{16}", pid):
            raise KeyError(pid)
        # Belt and braces: the file must be inside the content folder.
        root = os.path.realpath(self.cdir)
        path = os.path.realpath(os.path.join(root, pid + ".html"))
        if not path.startswith(root + os.sep):
            raise KeyError(pid)
        return path

    # -- feeds --
    def merge(self, fid, parsed):
        now = time.time()
        feed = self.d["feeds"][fid]
        base_site = parsed.get("site") or feed.get("site") or feed["url"]
        fresh = []
        for it in parsed["items"]:
            key = it["guid"] or it["link"] or it["title"]
            if not key:
                continue
            pid = sha(fid + "|" + key, 16)
            safe, text, paras, first_img = sanitize_details(it["html"], it["link"] or base_site)
            image = safe_url(it.get("image"), it["link"] or base_site) or first_img
            old = self.d["posts"].get(pid)
            post = {
                "id": pid, "feed": fid, "title": it["title"] or (text[:80] + "…" if text else "(untitled)"),
                "link": it["link"], "date": it["date"] or (old or {}).get("date") or now,
                "seen": (old or {}).get("seen") or now, "words": len(text.split()),
                "excerpt": text[:280], "summary": make_summary(it.get("summary"), paras, it["title"]),
                "image": image if image and image.startswith("http") else None, "tags": [t for t in it["tags"] if t][:20], "author": it["author"],
            }
            if post["date"] > now + 86400:
                post["date"] = now  # future-dated posts would pin themselves to the top
            self.d["posts"][pid] = post
            with open(self.content_path(pid), "w", encoding="utf-8") as f:
                f.write(safe)
            if not old:
                fresh.append(pid)
        if parsed.get("title") and not feed.get("customTitle"):
            feed["title"] = parsed["title"]
        if parsed.get("site"):
            feed["site"] = parsed["site"]
        if parsed.get("subtitle"):
            feed["subtitle"] = parsed["subtitle"]
        icon = safe_url(parsed.get("icon"), base_site)
        if icon and icon.startswith("http"):
            feed["icon"] = icon
        self._prune(fid)
        dates = [p["date"] for p in self.d["posts"].values() if p["feed"] == fid]
        feed["lastPost"] = max(dates) if dates else None
        return fresh

    def _prune(self, fid):
        u = self.d["user"]
        mine = sorted((p for p in self.d["posts"].values() if p["feed"] == fid), key=lambda p: -p["date"])
        for p in mine[KEEP_PER_FEED:]:
            if p["id"] in u["ratings"] or p["id"] in u["reads"] or p["id"] in u["saved"] or p["id"] in u.get("later", {}):
                continue  # keep posts the model learned from, and favourites
            self.d["posts"].pop(p["id"], None)
            try:
                os.remove(self.content_path(p["id"]))
            except OSError:
                pass  # already gone: nothing to clean up

    def remove_feed(self, fid):
        self.d["feeds"].pop(fid, None)
        saved = {**self.d["user"].get("saved", {}), **self.d["user"].get("later", {})}
        for pid in [p for p, v in self.d["posts"].items() if v["feed"] == fid and p not in saved]:
            self.d["posts"].pop(pid, None)
            try:
                os.remove(self.content_path(pid))
            except OSError:
                pass  # already gone: nothing to clean up
        u = self.d["user"]
        u["rules"] = [r for r in u["rules"] if r.get("feed") != fid]
        u["buckets"].pop(fid, None)


    # -- backup / restore: one JSON file with everything, shared with the Android app --
    def backup(self):
        with self.lock:
            state = json.loads(json.dumps({k: self.d[k] for k in ("feeds", "posts", "user")}))
        # No article texts: they come back from the blogs' feeds after a restore,
        # and older posts link to the original. Keeps backups at a few megabytes.
        return {"format": "mightyfeed-backup", "version": 1,
                "exported": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "app": "mighty_feed (computer)", "state": state, "content": {}}

    # -- sync between devices: blogs, favourites and read-later only, merged in --
    def sync_export(self):
        with self.lock:
            u = self.d["user"]
            keep = set(u.get("saved") or {}) | set(u.get("later") or {})
            state = json.loads(json.dumps({
                "feeds": self.d["feeds"],
                "posts": {pid: p for pid, p in self.d["posts"].items() if pid in keep},
                "user": {"saved": u.get("saved") or {}, "later": u.get("later") or {}}}))
        content = {}
        for pid in state["posts"]:
            try:
                with open(self.content_path(pid), encoding="utf-8") as f:
                    content[pid] = f.read()
            except (OSError, KeyError):
                pass  # no stored text for this post: send it without
        return {"format": "mightyfeed-backup", "version": 1, "kind": "sync",
                "exported": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "app": "mighty_feed (computer)", "state": state, "content": content}

    def merge_sync(self, data):
        """Add what a sync (or backup) file has and this copy hasn't: blogs, favourites
        and read-later posts. Nothing here is changed or removed."""
        feeds, posts, user, content = self._checked(data)
        new_feeds, added = [], 0
        with self.lock:
            d = self.d
            for fid, f in feeds.items():
                if fid not in d["feeds"]:
                    f.update({"lastFetch": 0, "lastError": None, "etag": None, "modified": None})
                    d["feeds"][fid] = f
                    new_feeds.append(fid)
            for kind in ("saved", "later"):
                for pid, entry in (user.get(kind) or {}).items():
                    if (not re.fullmatch(r"[0-9a-f]{16}", pid) or pid in d["user"][kind] or not isinstance(entry, dict) or (pid not in posts and pid not in d["posts"])):
                        continue
                    if pid not in d["posts"]:
                        d["posts"][pid] = posts[pid]
                        html_in = content.get(pid)
                        if isinstance(html_in, str):
                            with open(self.content_path(pid), "w", encoding="utf-8") as f:
                                f.write(sanitize(html_in, posts[pid].get("link") or "")[0])
                    d["user"][kind][pid] = entry
                    added += 1
            self.save()
        return {"blogs": len(new_feeds), "posts": added, "newFeeds": new_feeds}

    def _checked(self, data):
        """A backup or sync file may come from anywhere: keep only well-formed parts."""
        if not isinstance(data, dict) or data.get("format") != "mightyfeed-backup":
            raise ValueError("that file isn't a mighty_feed backup")
        if int(data.get("version") or 0) > 1:
            raise ValueError("this backup comes from a newer mighty_feed; update this copy first")
        st = data.get("state")
        if not isinstance(st, dict) or not all(isinstance(st.get(k), dict) for k in ("feeds", "posts", "user")):
            raise ValueError("the backup is incomplete")
        feeds, posts = {}, {}
        for fid, f in st["feeds"].items():
            if re.fullmatch(r"[0-9a-f]{12}", fid) and isinstance(f, dict) and str(f.get("url", "")).startswith(("http://", "https://")):
                f["id"] = fid
                f["level"] = f.get("level") if f.get("level") in LEVELS else "normal"
                for k in ("site", "icon"):
                    if f.get(k) and not str(f[k]).startswith(("http://", "https://")):
                        f[k] = ""
                if f.get("categories") is not None:
                    f["categories"] = _strings(f["categories"])
                feeds[fid] = f
        for pid, p in st["posts"].items():
            if not (re.fullmatch(r"[0-9a-f]{16}", pid) and isinstance(p, dict)):
                continue
            p["id"] = pid
            if p.get("link") and not str(p["link"]).startswith(("http://", "https://")):
                p["link"] = ""
            if p.get("image") and not str(p["image"]).startswith(("http://", "https://")):
                p["image"] = None
            if not isinstance(p.get("date"), (int, float)):
                p["date"] = time.time()
            if p.get("tags") is not None:
                p["tags"] = _strings(p["tags"])
            posts[pid] = p
        user = {k: v for k, v in st["user"].items() if k in USER_KEYS}
        for k, v in DEFAULT_USER.items():
            if not isinstance(user.get(k), type(v)):
                user[k] = json.loads(json.dumps(v))
        for k, v in DEFAULT_USER["prefs"].items():
            user["prefs"].setdefault(k, v)
        # A malformed filter would stop the page from opening.
        user["rules"] = [r for r in user["rules"] if isinstance(r, dict) and isinstance(r.get("kind"), str)
                         and isinstance(r.get("feed"), str) and isinstance(r.get("value"), (str, int, float))]
        content = data.get("content") if isinstance(data.get("content"), dict) else {}
        return feeds, posts, user, content

    def restore(self, data):
        """Replace everything with a backup. Every stored post is sanitised again."""
        if isinstance(data, dict) and data.get("kind") == "sync":
            raise ValueError("that's a sync file: use “Add from another device” instead")
        feeds, posts, user, content = self._checked(data)
        with self.lock:
            # Texts already here for posts in the backup stay; the rest go.
            for name in os.listdir(self.cdir):
                if name.endswith(".html") and name[:-5] not in posts:
                    try:
                        os.remove(os.path.join(self.cdir, name))
                    except OSError:
                        pass  # already gone: nothing to clean up
            for f in feeds.values():   # fetch each feed in full once, so its posts' texts come back
                f["etag"] = f["modified"] = None
            for pid, p in posts.items():
                html_in = content.get(pid)
                if isinstance(html_in, str):
                    with open(self.content_path(pid), "w", encoding="utf-8") as f:
                        f.write(sanitize(html_in, p.get("link") or "")[0])
            self.d = {"version": 1, "feeds": feeds, "posts": posts, "user": user}
            self.save()
        return len(feeds)


STORE = None


def subscribe(url, title=None, note=None, categories=None, level=None, save=True):
    feed_url, parsed, r, about = discover(url)
    if about is None:  # we were given the feed itself: ask the blog's home page how it describes itself
        about = site_description(parsed.get("site"), feed_url)
    fid = sha(feed_url, 12)
    with STORE.lock:
        existed = fid in STORE.d["feeds"]
        f = STORE.d["feeds"].setdefault(fid, {
            "id": fid, "url": feed_url, "title": title or parsed.get("title") or feed_url,
            "site": parsed.get("site") or "", "level": level if level in LEVELS else "normal", "added": time.time(),
        })
        f.update({"lastFetch": time.time(), "lastError": None, "etag": r.get("etag"), "modified": r.get("modified")})
        if about or "siteDescription" not in f:
            f["siteDescription"] = about or ""
        if note and not f.get("note"):
            f["note"] = clip(note, 1000)
        if categories and not f.get("categories"):
            f["categories"] = categories
        STORE.merge(fid, parsed)
        if save:  # an import saves once every few blogs instead: rewriting the whole store each time is slow
            STORE.save()
        return f, existed


def refresh_feed(fid):
    with STORE.lock:
        f = dict(STORE.d["feeds"].get(fid) or {})
    if not f:
        return 0
    try:
        r = fetch(f["url"], f.get("etag"), f.get("modified"), trusted_host=_host(f["url"]))
        parsed = None if r["status"] == 304 else parse_feed(r["body"])
        if r["status"] != 304 and parsed is None:
            raise ValueError("the address no longer returns a feed")
    except Exception as e:  # noqa: BLE001 - report any failure on the feed
        with STORE.lock:
            if fid in STORE.d["feeds"]:
                STORE.d["feeds"][fid].update({"lastFetch": time.time(), "lastError": str(e)[:200]})
        return 0
    with STORE.lock:
        if fid not in STORE.d["feeds"]:
            return 0
        feed = STORE.d["feeds"][fid]
        feed.update({"lastFetch": time.time(), "lastError": None})
        if r["status"] == 304:
            return 0
        feed.update({"etag": r.get("etag"), "modified": r.get("modified")})
        return len(STORE.merge(fid, parsed))


def backfill_descriptions():
    with STORE.lock:
        todo = [(f["id"], f.get("site"), f["url"]) for f in STORE.d["feeds"].values() if "siteDescription" not in f]
    for fid, site, feed_url in todo:
        about = site_description(site, feed_url)
        with STORE.lock:
            if fid in STORE.d["feeds"]:
                STORE.d["feeds"][fid]["siteDescription"] = about
    if todo:
        STORE.save()


def refresh_all():
    with STORE.lock:
        fids = list(STORE.d["feeds"])
    with ThreadPoolExecutor(max_workers=8) as ex:
        n = sum(ex.map(refresh_feed, fids))
    STORE.save()
    return n


def refresher():
    while True:
        try:
            refresh_all()
            backfill_descriptions()
        except Exception as e:  # noqa: BLE001
            print("refresh error:", e)
        with STORE.lock:
            mins = STORE.d["user"]["prefs"].get("refreshMinutes") or 60
        time.sleep(max(5, float(mins)) * 60)


# --------------------------------------------------------------------------
# OPML
# --------------------------------------------------------------------------

def to_opml():
    out = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0"><head><title>mighty_feed subscriptions</title></head><body>']
    with STORE.lock:
        for f in sorted(STORE.d["feeds"].values(), key=lambda f: f["title"].lower()):
            about = f.get("note") or f.get("siteDescription") or f.get("subtitle") or ""
            out.append('<outline type="rss" text="{0}" title="{0}" xmlUrl="{1}" htmlUrl="{2}" description="{3}" category="{4}" mightyfeedLevel="{5}"/>'.format(
                html.escape(f["title"], True), html.escape(f["url"], True), html.escape(f.get("site") or "", True),
                html.escape(about, True), html.escape(",".join(f.get("categories") or []), True), f.get("level", "normal")))
    out.append("</body></opml>")
    return "\n".join(out)


IMPORT = {"running": False, "paused": False, "stopped": False, "total": 0, "done": 0, "added": [], "failed": []}


class _OutlineFinder(HTMLParser):
    """Read the <outline> entries of an OPML file. A plain tag scanner rather than an
    XML parser: OPML needs nothing more, and it has no entities to expand ("XML bombs")."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.outlines = []

    def handle_starttag(self, tag, attrs):
        if tag == "outline":
            self.outlines.append({k: v or "" for k, v in attrs})  # names arrive lower-cased

    handle_startendtag = handle_starttag


def parse_opml(text):
    if "<opml" not in text[:2000].lower():
        raise ValueError("that file isn't an OPML file")
    finder = _OutlineFinder()
    finder.feed(text)
    finder.close()
    entries = []
    for o in finder.outlines:
        if not o.get("xmlurl"):
            continue
        cats = [c.strip().strip("/") for c in (o.get("category") or "").split(",") if c.strip().strip("/")]
        entries.append({"url": o["xmlurl"], "site": o.get("htmlurl"), "title": o.get("title") or o.get("text"),
                        "note": o.get("description"), "categories": cats, "level": o.get("mightyfeedlevel")})
    return entries


def import_opml(text):
    return run_import(parse_opml(text))


def retry_import():
    """Try again with the blogs that failed; ones already added are recognised, not doubled."""
    with STORE.lock:
        entries = [f["entry"] for f in IMPORT["failed"] if f.get("entry")]
    return run_import(entries)


def is_network_error(ex):
    """True for "couldn't reach it" (no internet, unknown host, timeout), not "no feed there"."""
    if isinstance(ex, urllib.error.HTTPError):
        return False
    if str(getattr(ex, "reason", "")).startswith("refused:"):
        return False  # a private address was refused on purpose: not an outage
    return isinstance(ex, (urllib.error.URLError, TimeoutError, ConnectionError, socket.gaierror, socket.timeout))


def _strings(v):
    """A list of words (tags, categories) from a file: only text, at most 50."""
    return [t for t in v if isinstance(t, str)][:50] if isinstance(v, list) else []


def _failure(e, error, kind):
    return {"title": e["title"] or e["url"], "url": e["site"] or e["url"], "error": error, "kind": kind, "entry": e}


IMPORT_WORKERS = 6  # blogs fetched at the same time during an import


def run_import(entries, waits=(2, 6)):
    with STORE.lock:
        if IMPORT["running"]:
            raise ValueError("an import is already running; wait for it to finish")
        IMPORT.update({"running": True, "paused": False, "stopped": False, "total": len(entries), "done": 0,
                       "added": [], "failed": []})
    todo = list(enumerate(entries))
    state = {"streak": 0}  # network failures in a row, across all workers

    def stopped():
        return state["streak"] >= 4  # the network itself is down: stop, and offer a retry

    def one(e):
        err, net = None, False
        for attempt in range(3):
            if stopped():
                return "not tried: the network stopped answering", True
            err, net, down_host = None, False, None
            for url in dict.fromkeys(u for u in (e["url"], e["site"]) if u):  # feed address, then the blog's page
                host = _host(url if "://" in url else "https://" + url)
                if host and host == down_host:
                    continue  # the same site didn't answer a moment ago
                try:
                    subscribe(url, e["title"], e["note"], e["categories"], e["level"], False)
                    err = None
                    break
                except Exception as ex:  # noqa: BLE001
                    err, net = str(getattr(ex, "reason", None) or ex)[:200], is_network_error(ex)
                    if net:
                        down_host = host
            if not err or not net or attempt >= len(waits):
                break
            time.sleep(waits[attempt])  # a network hiccup: wait a little, then try again
        return err, net

    def worker():
        while True:
            with STORE.lock:
                if not todo or stopped():
                    return
                _, e = todo.pop(0)
            err, net = one(e)
            with STORE.lock:
                state["streak"] = state["streak"] + 1 if err and net else 0
                IMPORT["done"] += 1
                if err:
                    IMPORT["failed"].append(_failure(e, err, "network" if net else "feed"))
                else:
                    IMPORT["added"].append({"title": e["title"] or e["url"], "url": e["site"] or e["url"]})
                if IMPORT["done"] % 10 == 0:
                    STORE.save()  # new blogs are kept as it goes

    def work():
        pool = [threading.Thread(target=worker, daemon=True) for _ in range(min(IMPORT_WORKERS, len(entries)) or 1)]
        for t in pool:
            t.start()
        for t in pool:
            t.join()
        with STORE.lock:
            if todo:  # stopped early: the rest were never tried
                IMPORT["stopped"] = True
                IMPORT["failed"] += [_failure(e, "not tried: the network stopped answering", "network") for _, e in todo]
                IMPORT["done"] = len(entries)
                todo.clear()
            elif stopped():
                IMPORT["stopped"] = True
            STORE.save()
            IMPORT["running"] = False
    threading.Thread(target=work, daemon=True).start()
    return len(entries)


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

STATIC_FILES = {"/": ("index.html", "text/html; charset=utf-8"),
                "/app.js": ("app.js", "text/javascript; charset=utf-8"),
                "/style.css": ("style.css", "text/css; charset=utf-8"),
                "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"),
                "/icon.svg": ("icon.svg", "image/svg+xml"),
                "/fonts/CourierPrime-Regular.woff2": ("fonts/CourierPrime-Regular.woff2", "font/woff2"),
                "/fonts/CourierPrime-Bold.woff2": ("fonts/CourierPrime-Bold.woff2", "font/woff2"),
                "/fonts/SourceSans3-Regular.woff2": ("fonts/SourceSans3-Regular.woff2", "font/woff2")}
CSP = ("default-src 'self'; img-src * data:; media-src *; style-src 'self' 'unsafe-inline'; "
       "script-src 'self'; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'")


def apply_patch(user, ops):
    for op in ops:
        path, value = op.get("path"), op.get("value")
        if (not isinstance(path, list) or not path or len(path) > 4 or path[0] not in USER_KEYS
                or not all(isinstance(p, (str, int)) for p in path)):
            raise ValueError("bad path")
        cur = user
        for p in path[:-1]:
            cur = cur.setdefault(p, {}) if isinstance(cur, dict) else cur[p]
        if value is None and isinstance(cur, dict):
            cur.pop(path[-1], None)
        else:
            cur[path[-1]] = value


class Handler(BaseHTTPRequestHandler):
    server_version = "mighty_feed"
    allowed_hosts = set()

    def log_message(self, fmt, *args):
        if os.environ.get("CALM_DEBUG"):
            super().log_message(fmt, *args)

    def _host_ok(self):
        host = (self.headers.get("Host") or "").lower()
        if host not in self.allowed_hosts:
            self._send(403, {"error": "unexpected Host header"})
            return False
        origin = self.headers.get("Origin")
        if self.command != "GET" and origin and urllib.parse.urlsplit(origin).netloc.lower() not in self.allowed_hosts:
            self._send(403, {"error": "cross-origin request refused"})
            return False
        return True

    def _send(self, code, obj=None, ctype="application/json", body=None, headers=None):
        if body is None:
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if ctype.startswith("text/html"):
            self.send_header("Content-Security-Policy", CSP)
        for k, v in (headers or {}).items():
            # A line break in a header value would start a new header: never send one.
            self.send_header(k, str(v).replace("\r", "").replace("\n", ""))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 200 * 1024 * 1024:  # backups with many stored posts can be large
            raise ValueError("body too large")
        raw = self.rfile.read(n) if n else b""
        if "json" not in (self.headers.get("Content-Type") or ""):
            raise ValueError("expected JSON")
        return json.loads(raw or b"{}")

    def do_GET(self):
        if not self._host_ok():
            return None
        u = urllib.parse.urlsplit(self.path)
        p = u.path
        if p in STATIC_FILES:
            name, ctype = STATIC_FILES[p]
            with open(os.path.join(STATIC, name), "rb") as f:
                return self._send(200, ctype=ctype, body=f.read())
        if p == "/add":
            q = urllib.parse.parse_qs(u.query)
            target = (q.get("url") or [""])[0]
            if not target:  # Android's share sheet often puts the link in "text"
                m = re.search(r"https?://\S+", (q.get("text") or [""])[0])
                target = m.group(0) if m else ""
            return self._send(302, {}, headers={"Location": "/#/subs?add=" + urllib.parse.quote(target, safe="")})
        if p == "/api/version":
            return self._send(200, {"app": "mighty_feed", "version": VERSION})
        if p == "/api/state":
            with STORE.lock:
                body = json.dumps({**STORE.d, "dataDir": os.path.abspath(STORE.dir), "version": VERSION,
                                   "canQuit": True}, ensure_ascii=False).encode("utf-8")
            return self._send(200, body=body)
        m = re.fullmatch(r"/api/content/([0-9a-f]{16})", p)
        if m:
            try:
                with open(STORE.content_path(m[1]), encoding="utf-8") as f:
                    return self._send(200, {"html": f.read()})
            except (OSError, KeyError):
                return self._send(404, {"error": "no content stored for this post"})
        if p == "/api/import":
            with STORE.lock:
                return self._send(200, IMPORT)
        if p == "/api/sync":
            return self._send(200, STORE.sync_export())
        if p == "/api/backup":
            body = json.dumps(STORE.backup(), ensure_ascii=False).encode("utf-8")
            return self._send(200, body=body, headers={"Content-Disposition": 'attachment; filename="mightyfeed-backup.json"'})
        if p == "/api/opml":
            return self._send(200, ctype="text/x-opml; charset=utf-8", body=to_opml().encode("utf-8"),
                              headers={"Content-Disposition": 'attachment; filename="subscriptions.opml"'})
        return self._send(404, {"error": "not found"})

    def do_POST(self):
        if not self._host_ok():
            return None
        p = urllib.parse.urlsplit(self.path).path
        if p == "/api/quit":
            # The "Quit" button in Settings, or a newer copy taking over.
            with STORE.lock:
                STORE.save()
            self._send(200, {"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return None
        try:
            body = self._json()
            if p == "/api/subscribe":
                f, existed = subscribe(str(body.get("url", "")))
                return self._send(200, {"feed": f, "existed": existed})
            if p == "/api/refresh":
                n = refresh_all()
                backfill_descriptions()
                return self._send(200, {"new": n})
            if p == "/api/opml":
                return self._send(200, {"queued": import_opml(str(body.get("text", "")))})
            if p == "/api/import/retry":
                return self._send(200, {"queued": retry_import()})
            if p == "/api/restore":
                return self._send(200, {"feeds": STORE.restore(body.get("backup"))})
            if p == "/api/merge":
                r = STORE.merge_sync(body.get("backup"))
                for fid in r.pop("newFeeds"):  # fetch the new blogs' posts right away
                    threading.Thread(target=refresh_feed, args=(fid,), daemon=True).start()
                return self._send(200, r)
            if p == "/api/user":
                with STORE.lock:
                    apply_patch(STORE.d["user"], body.get("ops") or [])
                    STORE.save()
                return self._send(200, {"ok": True})
            m = re.fullmatch(r"/api/feeds/([0-9a-f]{12})", p)
            if m:
                with STORE.lock:
                    f = STORE.d["feeds"].get(m[1])
                    if not f:
                        return self._send(404, {"error": "no such feed"})
                    if body.get("delete"):
                        STORE.remove_feed(m[1])
                    else:
                        if body.get("level") in LEVELS:
                            f["level"] = body["level"]
                        if isinstance(body.get("note"), str):
                            f["note"] = body["note"].strip()[:1000]
                        if isinstance(body.get("title"), str) and body["title"].strip():
                            f["title"], f["customTitle"] = body["title"].strip()[:200], True
                    STORE.save()
                return self._send(200, {"ok": True})
            return self._send(404, {"error": "not found"})
        except (ValueError, KeyError, ET.ParseError, urllib.error.URLError, OSError) as e:
            return self._send(400, {"error": str(getattr(e, "reason", None) or e)[:300]})


def default_data_dir():
    # Older copies kept data next to reader.py; keep using it if it's there.
    # New installs keep it in the home folder, so updating the program never touches it.
    local = os.path.join(HERE, "data")
    return local if os.path.isdir(local) and not FROZEN else os.path.join(os.path.expanduser("~"), "MightyFeed")


def tell(msg):
    """Show a message: a small dialog for the Windows program, else the terminal."""
    print(msg)
    if FROZEN and os.name == "nt":
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, msg, "mighty_feed", 0x40)


def _version_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", v)[:3])


def start_server(a, url):
    """Open the port. If mighty_feed already runs there: an older copy is asked to
    step aside; the same or a newer one is simply shown in the browser."""
    local = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # straight to this computer
    for attempt in range(2):
        try:
            return ThreadingHTTPServer((a.host, a.port), Handler)
        except OSError:
            if attempt:
                break
        base = f"http://127.0.0.1:{a.port}"
        running = None
        try:
            with local.open(base + "/api/version", timeout=3) as r:
                running = json.load(r).get("version")
        except urllib.error.HTTPError:
            running = "0"  # answers, but too old to know its version
        except (OSError, ValueError):
            break  # something else holds the port
        if _version_tuple(running) >= _version_tuple(VERSION):
            print(f"mighty_feed {running} is already running. Opening {url}")
            if not a.no_browser:
                webbrowser.open(url)
            return None
        try:
            req = urllib.request.Request(base + "/api/quit", data=b"{}", method="POST",
                                         headers={"Content-Type": "application/json"})
            local.open(req, timeout=3).close()
        except (OSError, ValueError):
            tell("An older mighty_feed is still running. Close its black window, then start this one again.")
            return None
        time.sleep(1.5)
    tell(f"mighty_feed couldn't start: port {a.port} is in use by another program.")
    return None


def main():
    global STORE
    ap = argparse.ArgumentParser(description="mighty_feed: a local feed reader")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1", help="interface to listen on (default: only this computer)")
    ap.add_argument("--data", default=default_data_dir(), help="where subscriptions and reading state live "
                    "(default: a 'data' folder next to reader.py if there is one, else 'MightyFeed' in your home folder)")
    ap.add_argument("--no-browser", action="store_true", help="don't open the browser on start")
    ap.add_argument("--no-seed", action="store_true", help="on first run, don't subscribe to dynomight.net")
    ap.add_argument("--no-refresh", action="store_true", help="don't fetch feeds in the background")
    a = ap.parse_args()
    listen_all = a.host in ("0.0.0.0", "")  # nosec B104 - only to show a clickable address
    url = f"http://{'127.0.0.1' if listen_all else a.host}:{a.port}"
    os.makedirs(a.data, exist_ok=True)
    for stream in (sys.stdout, sys.stderr):  # a Windows pipe can't show every character: never crash on one
        if stream is not None and hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    if sys.stdout is None:  # the Windows program has no window to print to: keep a log instead
        log = open(os.path.join(a.data, "mighty_feed.log"), "a", encoding="utf-8", buffering=1)  # noqa: SIM115
        sys.stdout = sys.stderr = log
    srv = start_server(a, url)
    if srv is None:
        return
    first_run = not os.path.exists(os.path.join(a.data, "state.json"))
    STORE = Store(a.data)
    if first_run and not a.no_seed:
        def seed():
            try:
                subscribe("https://dynomight.net/feed.xml")
            except Exception as e:  # noqa: BLE001
                print("couldn't add the starter subscription:", e)
        threading.Thread(target=seed, daemon=True).start()
    Handler.allowed_hosts = {f"127.0.0.1:{a.port}", f"localhost:{a.port}", f"{a.host}:{a.port}".lower()}
    if not a.no_refresh:
        threading.Thread(target=refresher, daemon=True).start()
    print(f"mighty_feed {VERSION} on {url}  (data: {a.data})")
    print("To stop it: Settings > Quit mighty_feed" + ("." if FROZEN else ", or press Ctrl+C here."))
    if not a.no_browser:
        threading.Timer(0.8, webbrowser.open, args=(url,)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass  # Ctrl+C: stop quietly
    finally:
        STORE.save()


if __name__ == "__main__":
    main()
