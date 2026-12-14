"""Offline tests for parsing and sanitising.  Run:  python3 -m unittest test_reader"""
import unittest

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

    def test_iframe_becomes_link(self):
        out, _ = reader.sanitize('<iframe src="https://video.example/e/1"></iframe>', "https://s/")
        self.assertIn('href="https://video.example/e/1"', out)
        self.assertNotIn("<iframe", out)


if __name__ == "__main__":
    unittest.main()
