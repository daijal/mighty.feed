"""Offline tests for parsing and sanitising.  Run:  python3 -m unittest test_reader"""
import json
import os
import socket
import time
import unittest.mock as mock
import tempfile
import unittest
import urllib.error

import reader


class Parse(unittest.TestCase):
    def test_rss_with_html_entities_and_content_encoded(self):
        feed = b"""<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel><title>A&nbsp;Blog</title><link>https://a.example/</link>
        <item><title>Hello</title><link>https://a.example/1</link><guid>1</guid>
        <pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate><category>x</category>
        <description>short</description><content:encoded><![CDATA[<p>full</p>]]></content:encoded></item>
        </channel></rss>"""
        p = reader.parse_feed(feed)
        self.assertEqual(p["title"], "A Blog")  # &nbsp; repaired, then normalised
        it = p["items"][0]
        self.assertEqual((it["title"], it["link"], it["tags"], it["html"]), ("Hello", "https://a.example/1", ["x"], "<p>full</p>"))
        self.assertIsNotNone(it["date"])

    def test_atom_xhtml_and_html_titles(self):
        feed = b"""<feed xmlns="http://www.w3.org/2005/Atom"><title>B</title>
        <link rel="alternate" href="https://b.example/"/><link rel="self" href="https://b.example/feed"/>
        <entry><id>e1</id><title type="html">A &lt;em&gt;b&lt;/em&gt;</title><link href="https://b.example/e1"/>
        <updated>2026-12-01T00:00:00Z</updated>
        <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hi <b>there</b></p></div></content></entry></feed>"""
        p = reader.parse_feed(feed)
        self.assertEqual(p["site"], "https://b.example/")
        it = p["items"][0]
        self.assertEqual(it["title"], "A b")
        self.assertIn("<b>there</b>", it["html"])

    def test_json_feed(self):
        p = reader.parse_feed(b'{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[{"id":"1","url":"https://j/1","title":"T","content_html":"<p>x</p>"}]}')
        self.assertEqual(p["items"][0]["link"], "https://j/1")

    def test_html_is_not_a_feed(self):
        self.assertIsNone(reader.parse_feed(b"<!DOCTYPE html><html><body>hi</body></html>"))


class Summaries(unittest.TestCase):
    def test_substack_style_subtitle_and_cover(self):
        feed = b"""<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
        <title>S</title><link>https://s.substack.com</link><description>A newsletter about things</description>
        <image><url>https://cdn/s/logo.png</url></image>
        <item><title>T</title><link>https://s.substack.com/p/t</link><guid>t</guid>
        <description>The subtitle the author wrote for this post.</description>
        <enclosure url="https://cdn/s/cover.jpg" length="0" type="image/jpeg"/>
        <content:encoded><![CDATA[<p>Body text.</p>]]></content:encoded></item></channel></rss>"""
        p = reader.parse_feed(feed)
        it = p["items"][0]
        self.assertEqual((p["subtitle"], p["icon"]), ("A newsletter about things", "https://cdn/s/logo.png"))
        self.assertEqual(it["image"], "https://cdn/s/cover.jpg")
        self.assertEqual(reader.make_summary(it["summary"], ["Body text."], "T"), "The subtitle the author wrote for this post.")

    def test_summary_from_first_real_paragraph_and_first_real_image(self):
        body = ('<p>Subscribe now</p><figure><img src="/px.gif" width="1" height="1"><figcaption>A caption that is long enough to be mistaken for text.</figcaption></figure>'
                '<p><img src="/hero.png">We, as a civilization, have issues. Tiny snippets of text can’t deal, because stuff is complicated. '
                'Formal papers can deal, but they’re slow and kind of boring. So blogs are good. ' + 'More words here. ' * 30 + '</p>')
        _, _, paras, img = reader.sanitize_details(body, "https://d.example/post/")
        self.assertEqual(img, "https://d.example/hero.png")
        summary = reader.make_summary("", paras, "Title")
        self.assertTrue(summary.startswith("We, as a civilization"))
        self.assertLessEqual(len(summary), 261)
        self.assertTrue(summary.endswith((".", "…")))

    def test_crafted_summary_is_fast(self):
        import time
        t = time.time()
        for junk in ("continue reading " * 40, "read more" * 40 + "!", "the post  appeared first on " * 40 + "x"):
            reader.clip("A sentence. " + junk)
        self.assertLess(time.time() - t, 1.0)

    def test_trailing_wordpress_junk_removed(self):
        self.assertEqual(reader.clip("A fine opening sentence that says something. [&hellip;]"), "A fine opening sentence that says something.")
        self.assertEqual(reader.clip("A fine opening sentence. The post X appeared first on Y."), "A fine opening sentence.")
        self.assertEqual(reader.clip("A fine opening sentence. [&hellip;] Continue reading →"), "A fine opening sentence.")


class BlogDescriptions(unittest.TestCase):
    def test_prefers_longest_meta_description_and_drops_placeholders(self):
        body = (b'<html><head><meta name="description" content="Short one here.">'
                b'<meta property="og:description" content="A longer description of what this blog is about, with detail."></head></html>')
        self.assertEqual(reader.page_description(body), "A longer description of what this blog is about, with detail.")
        self.assertEqual(reader.page_description(b'<meta name="description" content="Just another WordPress site">'), "")
        self.assertEqual(reader.page_description(b"<html><body>no meta</body></html>"), "")


class Sanitize(unittest.TestCase):
    def test_removes_scripts_handlers_and_js_urls(self):
        out, text = reader.sanitize('<p onclick="x()">a<script>bad()</script><a href="javascript:x">l</a>'
                                    '<style>p{}</style><svg><script>y</script></svg></p>', "https://s/")
        self.assertNotIn("script", out)
        self.assertNotIn("onclick", out)
        self.assertNotIn("javascript", out)
        self.assertNotIn("svg", out)
        self.assertEqual(text, "al")

    def test_keeps_footnotes_tables_details_math(self):
        out, _ = reader.sanitize('<sup><a href="#fn1">1</a></sup><table><tr><td>1</td></tr></table>'
                                 '<details><summary>s</summary>d</details><math><mi>x</mi></math>'
                                 '<li id="fn1">note</li>', "https://s/post")
        for piece in ('href="#fn1"', '<div class="fr-table"><table>', "<details>", "<math><mi>x</mi></math>", 'id="fn1"'):
            self.assertIn(piece, out)

    def test_resolves_relative_and_lazy_images(self):
        out, _ = reader.sanitize('<img data-src="/a.png" src="data:image/gif;base64,R0"><a href="b">b</a>'
                                 '<a href="https://s/post#x">self</a>', "https://s/post")
        self.assertIn('src="https://s/a.png"', out)
        self.assertIn('href="https://s/b"', out)
        self.assertIn('href="#x"', out)  # absolute link to this same post becomes a footnote link

    def test_sanitising_twice_changes_nothing(self):
        once, _ = reader.sanitize('<p>a</p><table><tr><td>1</td></tr></table><div class="x">b</div>', "https://s/")
        self.assertEqual(reader.sanitize(once, "https://s/")[0], once)

    def test_img_name_dropped(self):
        out, _ = reader.sanitize('<img name="querySelector" src="https://s/a.png"><a name="fn1">x</a>', "https://s/")
        self.assertNotIn('name="querySelector"', out)
        self.assertIn('name="fn1"', out)

    def test_iframe_becomes_link(self):
        out, _ = reader.sanitize('<iframe src="https://video.example/e/1"></iframe>', "https://s/")
        self.assertIn('href="https://video.example/e/1"', out)
        self.assertNotIn("<iframe", out)


class Opml(unittest.TestCase):
    def test_reads_what_export_writes(self):
        text = ('<?xml version="1.0"?><opml version="2.0"><body><outline text="Group"><outline type="rss" '
                'text="A &amp; B" xmlUrl="https://a.example/feed" htmlUrl="https://a.example/" description="My &quot;note&quot;" '
                'category="x,/y/" mightyfeedLevel="pin"/></outline><outline text="no feed"/></body></opml>')
        [e] = reader.parse_opml(text)
        self.assertEqual((e["title"], e["url"], e["site"], e["note"], e["categories"], e["level"]),
                         ("A & B", "https://a.example/feed", "https://a.example/", 'My "note"', ["x", "y"], "pin"))

    def test_entities_are_not_expanded(self):
        bomb = ('<?xml version="1.0"?><!DOCTYPE o [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]>'
                '<opml><body><outline xmlUrl="https://x/&b;" text="&b;"/></body></opml>')
        [e] = reader.parse_opml(bomb)
        self.assertLess(len(e["url"]), 50)

    def test_not_opml(self):
        with self.assertRaises(ValueError):
            reader.parse_opml("<html><body>hello</body></html>")


class Fetching(unittest.TestCase):
    def test_only_web_addresses(self):
        for url in ("file:///etc/passwd", "ftp://example.com/feed", "data:text/plain,hi"):
            with self.assertRaises(ValueError):
                reader.fetch(url)

    def test_xml_bomb_is_refused(self):
        bomb = (b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa">'
                + b"".join(b'<!ENTITY %c "%s">' % (98 + i, (b"&%c;" % (97 + i)) * 10) for i in range(8))
                + b']><rss version="2.0"><channel><title>&i;</title></channel></rss>')
        self.assertIsNone(reader.parse_feed(bomb))  # expat refuses the expansion

    def test_external_entities_not_loaded(self):
        feed = (b'<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]>'
                b'<rss version="2.0"><channel><title>t&x;</title></channel></rss>')
        p = reader.parse_feed(feed)
        self.assertTrue(p is None or "root:" not in p["title"])


class FeedSwitchedOff(unittest.TestCase):
    WP_ERROR = (b'<error><code>wp_die</code><message><![CDATA[No feed available, please visit the '
                b'&lt;a href=&quot;https://x/&quot;&gt;homepage&lt;/a&gt;!]]></message></error>')

    def test_error_page_is_recognised(self):
        import http.server
        import threading

        body = self.WP_ERROR

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(500)
                self.send_header("Content-Type", "text/xml")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with self.assertRaises(reader.FeedOff) as cm:
                reader.fetch(f"http://127.0.0.1:{srv.server_address[1]}/feed/", trusted_host="127.0.0.1")
            self.assertIn("switched off its feed", str(cm.exception))
        finally:
            srv.shutdown()

    def test_discover_says_why(self):
        page = b'<html><head><link rel="alternate" type="application/rss+xml" href="/feed/"></head></html>'

        def fake_fetch(url, etag=None, modified=None, trusted_host=None):
            if url.rstrip("/").endswith("example"):
                return {"status": 200, "body": page, "url": "https://rhf.example/"}
            if url.endswith("/feed/"):
                raise reader.FeedOff(reader.FEED_OFF)
            raise ValueError("404")

        real = reader.fetch
        reader.fetch = fake_fetch
        try:
            with self.assertRaises(reader.FeedOff):
                reader.discover("https://rhf.example")
        finally:
            reader.fetch = real


class PrivateNetwork(unittest.TestCase):
    """Feeds and redirects can't send us to addresses inside your own network."""

    def setUp(self):
        import http.server
        import threading

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/hop":  # redirect to the same machine under another name
                    self.send_response(302)
                    self.send_header("Location", f"http://localhost:{self.server.server_address[1]}/ok")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"ok")

            def log_message(self, *a):
                pass

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.base = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        self.srv.shutdown()

    def test_private_address_refused_unless_chosen(self):
        with self.assertRaises(urllib.error.URLError):
            reader.fetch(self.base + "/ok")
        self.assertEqual(reader.fetch(self.base + "/ok", trusted_host="127.0.0.1")["body"], b"ok")

    def test_redirect_to_another_private_host_refused(self):
        with self.assertRaises(urllib.error.URLError):
            reader.fetch(self.base + "/hop", trusted_host="127.0.0.1")

    def test_cloud_metadata_and_lan_refused(self):
        for url in ("http://169.254.169.254/latest/meta-data/", "http://192.168.1.1/", "http://[::1]/"):
            with self.assertRaises(urllib.error.URLError):
                reader.fetch(url)


class OutageOrRefusal(unittest.TestCase):
    def test_refused_private_address_is_not_an_outage(self):
        self.assertFalse(reader.is_network_error(urllib.error.URLError(reader.PRIVATE_REFUSED)))
        self.assertTrue(reader.is_network_error(urllib.error.URLError(socket.gaierror(-2, "Name or service not known"))))
        self.assertTrue(reader.is_network_error(TimeoutError()))


class BackupRestore(unittest.TestCase):
    def test_round_trip_and_hostile_backup(self):
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            a = reader.Store(d1)
            a.d["feeds"]["abcdef012345"] = {"id": "abcdef012345", "url": "https://a.example/feed", "title": "A", "level": "pin"}
            a.d["posts"]["0123456789abcdef"] = {"id": "0123456789abcdef", "feed": "abcdef012345", "title": "T",
                                                "link": "https://a.example/1", "date": 1.0, "words": 3}
            a.d["user"]["saved"]["0123456789abcdef"] = {"at": 1}
            with open(a.content_path("0123456789abcdef"), "w") as f:
                f.write("<p>kept</p>")
            a.d["feeds"]["abcdef012345"]["etag"] = "x1"
            backup = json.loads(json.dumps(a.backup()))
            self.assertEqual(backup["content"], {})   # links, not article texts
            b = reader.Store(d2)
            self.assertEqual(b.restore(backup), 1)
            self.assertEqual(b.d["feeds"]["abcdef012345"]["level"], "pin")
            self.assertIsNone(b.d["feeds"]["abcdef012345"].get("etag"))   # fetched in full next time
            self.assertIn("0123456789abcdef", b.d["user"]["saved"])
            self.assertFalse(os.path.exists(b.content_path("0123456789abcdef")))
            # Restoring on the same computer keeps texts it already has; stale ones go.
            with open(a.content_path("fedcba9876543210"), "w") as f:
                f.write("<p>stale</p>")
            self.assertEqual(a.restore(backup), 1)
            with open(a.content_path("0123456789abcdef")) as f:
                self.assertEqual(f.read(), "<p>kept</p>")
            self.assertFalse(os.path.exists(a.content_path("fedcba9876543210")))
            # An older backup that carries texts still restores them.
            old = dict(backup, content={"0123456789abcdef": "<p>old</p>"})
            b.restore(old)
            with open(b.content_path("0123456789abcdef")) as f:
                self.assertIn("old", f.read())
            # A hand-made file: scripts, javascript: links, path tricks, unknown keys.
            evil = {"format": "mightyfeed-backup", "version": 1, "state": {
                "feeds": {"abcdef012345": {"url": "https://x/", "site": "javascript:alert(1)", "level": "root"},
                          "../../etc": {"url": "https://x/"}},
                "posts": {"0123456789abcdef": {"feed": "abcdef012345", "title": "x", "link": "javascript:alert(1)", "date": 1},
                          "../../../passwd0": {"feed": "abcdef012345"}},
                "user": {"prefs": {}, "evil": 1}},
                "content": {"0123456789abcdef": '<img src=x onerror="alert(1)"><script>alert(2)</script><p>ok</p>'}}
            b.restore(evil)
            self.assertEqual(list(b.d["feeds"]), ["abcdef012345"])
            self.assertEqual((b.d["feeds"]["abcdef012345"]["site"], b.d["feeds"]["abcdef012345"]["level"]), ("", "normal"))
            self.assertEqual((list(b.d["posts"]), b.d["posts"]["0123456789abcdef"]["link"]), (["0123456789abcdef"], ""))
            self.assertNotIn("evil", b.d["user"])
            with open(b.content_path("0123456789abcdef")) as f:
                html = f.read()
            self.assertNotIn("onerror", html)
            self.assertNotIn("script", html)
            self.assertEqual(sorted(os.listdir(os.path.join(d2, "content"))), ["0123456789abcdef.html"])
            # Malformed filters or settings would stop the page from opening.
            b.restore({"format": "mightyfeed-backup", "version": 1, "state": {"feeds": {}, "posts": {}, "user": {
                "rules": [None, 3, "x", {"kind": "title"}, {"kind": "title", "feed": "*", "value": {}},
                          {"id": "ok", "kind": "title", "feed": "*", "value": "Open thread"}],
                "prefs": [], "saved": "x"}}})
            self.assertEqual([r["id"] for r in b.d["user"]["rules"]], ["ok"])
            self.assertEqual((b.d["user"]["prefs"]["perBlog"], b.d["user"]["saved"]), (3, {}))
            b.restore({"format": "mightyfeed-backup", "version": 1, "state": {
                "feeds": {"abcdef012345": {"url": "https://x/", "categories": [1, "Art", None]}},
                "posts": {"0123456789abcdef": {"feed": "abcdef012345", "date": 1, "tags": 7}}, "user": {}}})
            self.assertEqual((b.d["feeds"]["abcdef012345"]["categories"], b.d["posts"]["0123456789abcdef"]["tags"]), (["Art"], []))
            with self.assertRaises(ValueError):
                b.restore({"format": "something else"})


class BigImport(unittest.TestCase):
    def test_network_lost_after_13_then_retry(self):
        added, state = set(), {"down_after": 13}

        def fake_subscribe(url, *args):
            if "gone" in url:
                raise ValueError("no feed found at " + url)
            if len(added) >= state["down_after"]:
                raise urllib.error.URLError(socket.gaierror(-5, "No address associated with hostname"))
            added.add(url)

        def wait_done():
            for _ in range(500):
                with reader.STORE.lock:
                    if not reader.IMPORT["running"]:
                        return json.loads(json.dumps(reader.IMPORT))
                time.sleep(0.01)
            raise AssertionError("import did not finish")

        entries = [{"url": f"https://n{i}.example/feed.xml", "site": "", "title": f"Blog {i}", "note": "",
                    "categories": [], "level": None} for i in range(1, 124)]
        with tempfile.TemporaryDirectory() as d, \
                mock.patch.object(reader, "STORE", reader.Store(d)), mock.patch.object(reader, "subscribe", fake_subscribe):
            reader.run_import(entries, waits=(0, 0))
            st = wait_done()
            self.assertEqual((len(st["added"]), len(st["failed"]), st["stopped"]), (13, 110, True))
            self.assertTrue(all(f["kind"] == "network" for f in st["failed"]))
            state["down_after"] = 10**6
            self.assertEqual(reader.retry_import(), 110)
            st = wait_done()
            self.assertEqual((len(st["added"]), len(st["failed"])), (110, 0))
            self.assertEqual(len(added), 123)
            reader.run_import([{**entries[0], "url": "https://gone.example/feed"}], waits=(0, 0))
            self.assertEqual(wait_done()["failed"][0]["kind"], "feed")


class Sync(unittest.TestCase):
    def test_sync_file_only_adds(self):
        with tempfile.TemporaryDirectory() as d1, tempfile.TemporaryDirectory() as d2:
            a = reader.Store(d1)
            a.d["feeds"]["abcdef012345"] = {"id": "abcdef012345", "url": "https://a.example/feed", "title": "A", "level": "pin",
                                            "etag": "x", "lastFetch": 5}
            for pid in ("0123456789abcdef", "1123456789abcdef", "2123456789abcdef"):
                a.d["posts"][pid] = {"id": pid, "feed": "abcdef012345", "title": pid, "link": "https://a.example/" + pid, "date": 1.0}
            a.d["user"]["saved"]["0123456789abcdef"] = {"at": 1}
            a.d["user"]["later"]["1123456789abcdef"] = {"at": 2}
            a.d["user"]["ratings"]["2123456789abcdef"] = 1
            with open(a.content_path("0123456789abcdef"), "w") as f:
                f.write("<p>kept</p>")
            sync = json.loads(json.dumps(a.sync_export()))
            self.assertEqual(sync["kind"], "sync")
            self.assertEqual(sorted(sync["state"]["posts"]), ["0123456789abcdef", "1123456789abcdef"])  # not every post
            self.assertEqual(set(sync["state"]["user"]), {"saved", "later"})  # no votes or read marks
            b = reader.Store(d2)
            b.d["feeds"]["bbbbbb012345"] = {"id": "bbbbbb012345", "url": "https://b.example/feed", "title": "B", "level": "normal"}
            b.d["user"]["saved"]["9123456789abcdef"] = {"at": 9}
            b.d["user"]["prefs"]["accent"] = "green"
            r = b.merge_sync(sync)
            self.assertEqual((r["blogs"], r["posts"], r["newFeeds"]), (1, 2, ["abcdef012345"]))
            self.assertEqual(sorted(b.d["feeds"]), ["abcdef012345", "bbbbbb012345"])  # B kept
            self.assertEqual((b.d["feeds"]["abcdef012345"]["level"], b.d["feeds"]["abcdef012345"]["lastFetch"],
                              b.d["feeds"]["abcdef012345"]["etag"]), ("pin", 0, None))
            self.assertEqual(sorted(b.d["user"]["saved"]), ["0123456789abcdef", "9123456789abcdef"])
            self.assertIn("1123456789abcdef", b.d["user"]["later"])
            self.assertEqual((b.d["user"]["ratings"], b.d["user"]["prefs"]["accent"]), ({}, "green"))
            with open(b.content_path("0123456789abcdef")) as f:
                self.assertEqual(f.read(), "<p>kept</p>")
            self.assertEqual(b.merge_sync(sync)["posts"], 0)  # a second time adds nothing
            with self.assertRaises(ValueError):
                b.restore(sync)  # a sync file never replaces everything
            evil = {"format": "mightyfeed-backup", "version": 1, "kind": "sync", "state": {"feeds": {}, "posts": {},
                    "user": {"saved": {"__proto__": {"at": 1}, "ffffffffffffffff": {"at": 1}}}}}
            self.assertEqual(b.merge_sync(evil)["posts"], 0)


if __name__ == "__main__":
    unittest.main()
