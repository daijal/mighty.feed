#!/usr/bin/env python3
"""
Build a self-contained demo of MightyFeed: one HTML file with the real app
(static/), a stand-in for the server that runs in the browser, and sample
blogs. No installation, no network. Used for the claude.ai preview page.

    python3 demo/build_demo.py      ->  demo/dist/index.html

All blogs and posts below are invented sample content.
Needs Pillow for the sample pictures (pip install pillow).
"""
import base64
import io
import json
import math
import os
import random

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
STATIC = os.path.join(ROOT, "static")
OUT = os.path.join(HERE, "dist")


# ---------------------------------------------------------------- pictures
def jpeg(img, q=78):
    b = io.BytesIO()
    img.convert("RGB").save(b, "JPEG", quality=q, optimize=True, progressive=True)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()


def png(img):
    b = io.BytesIO()
    img.save(b, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(b.getvalue()).decode()


def gradient(w, h, top, bottom):
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        t = y / (h - 1)
        c = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    return img


def cover(kind, seed):
    """Simple flat illustrations, one per post topic."""
    rnd = random.Random(seed)
    W, H = 480, 300
    if kind == "garden":
        img = gradient(W, H, (236, 226, 200), (200, 214, 170))
        d = ImageDraw.Draw(img)
        for i in range(14):
            x = 20 + i * 33 + rnd.randint(-6, 6)
            hgt = rnd.randint(70, 190)
            d.line([(x, H), (x, H - hgt)], fill=(70, 110, 70), width=4)
            d.ellipse([x - 16, H - hgt - 16, x + 16, H - hgt + 16], fill=rnd.choice([(214, 120, 90), (240, 190, 90), (120, 150, 200)]))
    elif kind == "cards":
        img = gradient(W, H, (90, 70, 60), (60, 45, 40))
        d = ImageDraw.Draw(img)
        for i in range(5):
            x, y = 70 + i * 62, 60 + (i % 2) * 22
            d.rounded_rectangle([x, y, x + 150, y + 100], 8, fill=(250, 246, 236), outline=(200, 190, 170), width=2)
            for k in range(4):
                d.line([(x + 14, y + 22 + k * 18), (x + 120 - k * 12, y + 22 + k * 18)], fill=(170, 160, 150), width=3)
    elif kind == "grid":
        img = gradient(W, H, (226, 240, 230), (190, 220, 205))
        d = ImageDraw.Draw(img)
        for c in range(9):
            for r in range(6):
                x, y = 30 + c * 48, 30 + r * 42
                fill = (44, 95, 79) if rnd.random() < 0.18 else (250, 252, 248)
                d.rectangle([x, y, x + 44, y + 38], fill=fill, outline=(160, 190, 175))
    elif kind == "hills":
        img = gradient(W, H, (250, 214, 170), (232, 150, 120))
        d = ImageDraw.Draw(img)
        d.ellipse([300, 40, 380, 120], fill=(255, 240, 200))
        for k, col in enumerate([(160, 90, 90), (120, 70, 80), (80, 50, 70)]):
            pts = [(0, H)] + [(x, 170 + k * 40 + 30 * math.sin(x / 70 + k * 2)) for x in range(0, W + 10, 10)] + [(W, H)]
            d.polygon(pts, fill=col)
    elif kind == "loop":
        img = gradient(W, H, (40, 52, 80), (24, 30, 50))
        d = ImageDraw.Draw(img)
        for r in range(6):
            d.arc([140 - r * 18, 50 - r * 8, 340 + r * 18, 250 + r * 8], 20 + r * 25, 320 + r * 5, fill=(240, 200, 90 + r * 25), width=5)
        d.polygon([(330, 70), (352, 92), (322, 98)], fill=(240, 200, 120))
    elif kind == "week":
        img = gradient(W, H, (246, 238, 226), (236, 224, 206))
        d = ImageDraw.Draw(img)
        for i in range(7):
            x = 34 + i * 60
            level = [0.8, 0.55, 0.35, 0.7, 0.3, 0.9, 1.0][i]
            d.rounded_rectangle([x, 60, x + 44, 250], 10, fill=(255, 252, 246), outline=(210, 200, 185), width=2)
            d.rounded_rectangle([x + 6, 250 - int(180 * level), x + 38, 244], 8, fill=(122, 160, 140))
    elif kind == "tickets":
        img = gradient(W, H, (220, 232, 244), (180, 200, 228))
        d = ImageDraw.Draw(img)
        for i, col in enumerate([(220, 90, 70), (60, 120, 180), (240, 180, 60)]):
            x, y = 60 + i * 120, 70 + i * 30
            d.rounded_rectangle([x, y, x + 200, y + 110], 12, fill=(255, 255, 255), outline=col, width=5)
            d.rectangle([x + 150, y + 10, x + 152, y + 100], fill=col)
    elif kind == "web":
        img = gradient(W, H, (250, 246, 238), (240, 232, 218))
        d = ImageDraw.Draw(img)
        for i in range(6):
            x, y = 40 + (i % 3) * 140, 40 + (i // 3) * 125
            d.rounded_rectangle([x, y, x + 120, y + 100], 8, fill=(255, 255, 255), outline=(200, 190, 175), width=2)
            d.rectangle([x, y, x + 120, y + 16], fill=rnd.choice([(214, 120, 90), (120, 150, 200), (122, 160, 140), (230, 190, 90)]))
            for k in range(3):
                d.line([(x + 10, y + 34 + k * 18), (x + 100 - k * 15, y + 34 + k * 18)], fill=(190, 180, 170), width=3)
    elif kind == "inventory":
        img = gradient(W, H, (54, 44, 64), (34, 28, 44))
        d = ImageDraw.Draw(img)
        for c in range(6):
            for r in range(4):
                x, y = 60 + c * 62, 40 + r * 58
                d.rounded_rectangle([x, y, x + 54, y + 50], 6, fill=(78, 66, 92), outline=(120, 104, 140), width=2)
                if rnd.random() < 0.45:
                    d.ellipse([x + 14, y + 12, x + 40, y + 38], fill=rnd.choice([(240, 200, 90), (120, 200, 170), (230, 120, 110)]))
    else:  # "room"
        img = gradient(W, H, (210, 220, 226), (170, 186, 196))
        d = ImageDraw.Draw(img)
        d.rectangle([0, 210, W, H], fill=(150, 130, 110))
        d.rectangle([300, 50, 420, 170], fill=(240, 246, 250), outline=(120, 130, 140), width=4)
        d.rounded_rectangle([80, 150, 230, 215], 10, fill=(110, 140, 130))
    return jpeg(img)


def icon(bg, fg, shape):
    img = Image.new("RGB", (96, 96), bg)
    d = ImageDraw.Draw(img)
    if shape == "leaf":
        d.ellipse([22, 18, 74, 78], fill=fg)
        d.line([(48, 20), (48, 82)], fill=bg, width=5)
    elif shape == "snail":
        for r in range(4):
            d.ellipse([18 + r * 9, 18 + r * 9, 78 - r * 9, 78 - r * 9], outline=fg, width=5)
    elif shape == "die":
        d.rounded_rectangle([18, 18, 78, 78], 12, fill=fg)
        for (x, y) in [(34, 34), (62, 34), (48, 48), (34, 62), (62, 62)]:
            d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=bg)
    return png(img)


# ---------------------------------------------------------------- sample blogs
P = lambda *paras: "".join(f"<p>{x}</p>" for x in paras)

FEEDS = [
    dict(id="fieldnotes01", title="Field Notes on Tools", site="https://fieldnotes.example/",
         subtitle="Notes on software that helps people think",
         siteDescription="Essays on note-taking, spreadsheets, index cards and other tools for thought, from someone who has tried too many of them.",
         note="Slow, careful posts about note-taking tools. Usually worth it.",
         categories=["tools-for-thought"], level="pin", icon=icon((44, 95, 79), (236, 226, 200), "leaf")),
    dict(id="slowweb00002", title="The Slow Web Gazette", site="https://slowweb.example/",
         subtitle="Small websites, made by hand",
         siteDescription="A weekly link roundup and the occasional essay about the independent web: personal sites, webrings, RSS and the people who keep them going.",
         categories=["independent-web"], level="normal", icon=icon((214, 120, 90), (255, 240, 220), "snail")),
    dict(id="playful00003", title="Playful Systems", site="https://playful.example/",
         subtitle="", siteDescription="A game designer writes about rules, feedback loops and why some games feel fair when you lose.",
         categories=["game-design"], level="normal", icon=icon((60, 70, 120), (240, 236, 250), "die")),
    dict(id="unmasked0004", title="Unmasked Hours", site="https://unmasked.example/",
         subtitle="Autistic life, work and rest, written slowly",
         siteDescription="", categories=["neurodiversity"], level="normal", icon=None),
    dict(id="commons00005", title="Commons Quarterly", site="https://commons.example/",
         subtitle="", siteDescription="Policy writing on digital commons, interoperability and who gets to own the tools we all depend on.",
         categories=["tech-policy"], level="picky", icon=None),
    dict(id="margins00006", title="Margins & Footnotes", site="https://margins.example/",
         subtitle="On academic writing", siteDescription="Practical advice on academic writing, supervision and getting a thesis finished.",
         categories=["academia"], level="bookmark", icon=None),
]

FOOTNOTE_POST = P(
    "Most notes apps are sold as gardens: places where ideas grow, link up and surprise you. Most of us use them as filing cabinets. We put things in, we rarely take them out, and every few months we feel a vague guilt about the mess.",
    "That's not a moral failing. A garden needs tending, and tending takes a kind of attention that a busy week doesn't leave over.<sup id=\"fnref:1\"><a href=\"#fn:1\">1</a></sup> A filing cabinet asks for nothing except that you put things in the right drawer.",
    "So before you migrate to another app, it's worth asking which one you actually want. Here's how the two compare in practice:",
) + """<table><thead><tr><th>Aspect</th><th>Filing cabinet</th><th>Garden</th></tr></thead><tbody>
<tr><td>Main action</td><td>Store and retrieve</td><td>Revisit and connect</td></tr>
<tr><td>Weekly time</td><td>Minutes</td><td>An hour or more</td></tr>
<tr><td>Fails when</td><td>You forget the drawer</td><td>You stop visiting</td></tr>
<tr><td>Best for</td><td>Reference, admin, recipes</td><td>Research, writing, slow questions</td></tr>
</tbody></table>""" + P(
    "Neither is better. The trouble starts when a tool designed for one is judged by the standards of the other.<sup id=\"fnref:2\"><a href=\"#fn:2\">2</a></sup>",
    "My own compromise is boring: a cabinet for almost everything, and one small garden for the three or four questions I'm actually living with this year.",
) + """<details><summary>What's in my small garden right now</summary><p>How people decide what to read; why spreadsheets beat databases for most humans; what "local-first" means for people who don't write code.</p></details>
<div class="footnotes"><ol>
<li id="fn:1"><p>Tending, here, means rereading old notes on purpose and rewriting them in light of what you know now. <a href="#fnref:1">↩</a></p></li>
<li id="fn:2"><p>Tool reviews nearly always test the garden features, because they're the ones that demo well. <a href="#fnref:2">↩</a></p></li>
</ol></div>"""

BOARD_POST = P(
    "The first time I played a particular farming board game, I lost badly, and I understood exactly why. That second part is rarer than it sounds.",
    "Every turn, the game showed me the consequences of the turn before: fields I hadn't planted were empty, animals I hadn't housed wandered off. The feedback loop was short, visible and fair.",
    "Compare that with games where you lose because of a decision made forty minutes earlier and never shown again. You don't learn from those. You just feel unlucky.",
) + """<details><summary>Three questions I now ask of every loop I design</summary><ol><li>Can the player see the cause and the effect on the same screen?</li><li>Does the effect arrive before they've forgotten the cause?</li><li>Can they act on what they learned next turn?</li></ol></details>""" + P(
    "None of this is new; it's what good teachers do. Games simply make it easy to measure.",
)


def generic(summary, extra):
    return P(summary, extra, "<em>This is a sample post in the MightyFeed demo, shortened to a few paragraphs.</em>")


POSTS = [
    # fid, title, summary, age (days), words, image kind, body
    ("fieldnotes01", "Your notes app is a filing cabinet, not a garden",
     "Most of us don't tend our notes; we file them. That's fine, as long as we stop judging our tools by the wrong standard.", 0.4, 1180, "garden", FOOTNOTE_POST),
    ("fieldnotes01", "Three weeks with a paper index card system",
     "I moved my to-do list onto index cards for three weeks. The surprising part was what I stopped writing down.", 6, 1650, "cards", None),
    ("fieldnotes01", "What spreadsheets got right",
     "Spreadsheets let ordinary people build software without ever being told they were programming. Newer tools keep forgetting why that worked.", 13, 2300, "grid", None),
    ("fieldnotes01", "Local-first, explained without the jargon",
     "Your files live on your device first and sync second. That one change in order fixes more problems than it sounds like it should.", 24, 1400, None, None),
    ("slowweb00002", "Link roundup #142", "This week: a webring for bakers, a hand-drawn site map, and a very long page about fonts.", 1, 380, None, None),
    ("slowweb00002", "Why I stopped using analytics on my personal site",
     "Visitor numbers made me write for an imagined crowd. Turning them off made the site feel like mine again.", 2, 1250, "web", None),
    ("slowweb00002", "Link roundup #141", "Seven small sites, two RSS tips and a guestbook that still works after twenty years.", 8, 420, None, None),
    ("slowweb00002", "A guided tour of tiny websites", "Some of the best pages on the web are a single screen long. A tour of twelve of them, and what they have in common.", 11, 1900, "hills", None),
    ("slowweb00002", "Link roundup #140", "Personal wikis, a zine about HTML, and a reader-submitted list of favourite 404 pages.", 15, 400, None, None),
    ("slowweb00002", "Link roundup #139", "A slow week: three links and a note about our server move.", 22, 210, None, None),
    ("playful00003", "The board game that taught me about feedback loops",
     "Losing is fine when you can see why. A farming game showed me what a fair feedback loop looks like.", 3, 980, "loop", BOARD_POST),
    ("playful00003", "Designing failure that feels fair",
     "Players forgive hard games and resent unfair ones. The difference is mostly about what the game lets them see.", 9, 1720, None, None),
    ("playful00003", "A short history of the inventory screen",
     "From text adventures to survival games, the humble inventory grid tells a story about what designers think players can keep in their heads.", 19, 2600, "inventory", None),
    ("unmasked0004", "Planning a week around energy, not time",
     "A calendar shows when things happen, not what they cost. I started planning with a second column: how much each thing takes out of me.", 2, 1500, "week", None),
    ("unmasked0004", "What an accommodation request actually looks like",
     "The email I sent, what I asked for, what I didn't, and what happened next. Written for anyone about to send their first one.", 10, 2100, None, None),
    ("unmasked0004", "Notes from a quiet conference room",
     "A conference added a quiet room this year. A few notes on who used it, and why it should be the norm rather than a kindness.", 20, 900, "room", None),
    ("commons00005", "Interoperability, explained with train tickets",
     "Imagine needing a different ticket for every train company on one journey. That's roughly where messaging apps are today.", 5, 1600, "tickets", None),
    ("commons00005", "Who maintains the maintainers?",
     "Open source infrastructure is used by everyone and funded by almost no one. Three models that are starting to change that.", 30, 2800, None, None),
    ("margins00006", "The paragraph is the unit of thought", "If you can't summarise a paragraph in one sentence, it's probably two paragraphs.", 4, 1100, None, None),
    ("margins00006", "Writing the introduction last", "Why your first chapter is the worst place to start writing, and what to do instead.", 16, 1300, None, None),
]

EXTRA = {
    "Three weeks with a paper index card system": "The rule was simple: one task per card, and the stack had to fit in a pocket. After a week, the stack got shorter, not because I did more, but because I stopped writing down things I was never going to do.",
    "What spreadsheets got right": "A cell shows its value and hides its formula until you ask. That small courtesy, showing results first and mechanics second, is the whole trick.",
    "Local-first, explained without the jargon": "When the network drops, nothing breaks; when a company shuts down, your files are still yours. The hard part, merging changes from two devices, is the part software has only recently got good at.",
    "Why I stopped using analytics on my personal site": "The numbers were small and always would be. But they were enough to make me check them, and checking them was enough to change what I wrote.",
    "A guided tour of tiny websites": "They load instantly, they say one thing, and they're clearly made by a person. Most of them haven't changed in years, and don't need to.",
    "Designing failure that feels fair": "If a player can name the mistake that cost them the game, they'll try again. If they can't, they'll blame the dice.",
    "A short history of the inventory screen": "Text adventures trusted you to remember what you carried. Then came grids, weights, and finally the full-blown spreadsheet of modern survival games.",
    "Planning a week around energy, not time": "Some one-hour meetings cost me an afternoon. Writing that down, next to the time, was the first plan I've ever kept to.",
    "What an accommodation request actually looks like": "I asked for written agendas before meetings and the option to keep my camera off. Both were granted in a day. I'd spent three months working up to asking.",
    "Notes from a quiet conference room": "It was full most of the day. Plenty of the people in it would never have described themselves as needing it.",
    "Interoperability, explained with train tickets": "Railways solved this with shared standards a century ago. The technical problem for messaging is smaller; the business problem is bigger.",
    "Who maintains the maintainers?": "Foundations, public funding and company pledges each help a little. None of them, yet, pays for the unglamorous work of keeping old code safe.",
    "The paragraph is the unit of thought": "Supervisors often comment on sentences when the problem is the paragraph. Fix the paragraph and the sentences often fix themselves.",
    "Writing the introduction last": "An introduction promises what the thesis delivers. You can only write that promise once you know what you delivered.",
}


def build_state():
    covers = {}
    posts, i = {}, 0
    for fid, title, summary, age, words, kind, body in POSTS:
        i += 1
        pid = f"{i:016x}"
        if kind and kind not in covers:
            covers[kind] = cover(kind, i)
        if body is None:
            body = generic(summary, EXTRA.get(title, "")) if not title.startswith("Link roundup") else (
                P(summary) + "<ul><li><a href=\"https://example.com/\">A sample link</a>: one line on why it's worth a look.</li>"
                "<li><a href=\"https://example.com/\">Another sample link</a>: a small site made by hand.</li></ul>"
                + P("<em>This is a sample post in the MightyFeed demo.</em>"))
        posts[pid] = {"id": pid, "feed": fid, "title": title, "link": f"https://example.com/sample/{pid}", "age": age,
                      "words": words, "summary": summary, "excerpt": summary, "image": covers.get(kind),
                      "tags": [], "author": "", "content": body}
    by_title = {p["title"]: p["id"] for p in posts.values()}
    t = by_title.__getitem__
    user = {
        "prefs": {"perBlog": 3, "slider": 0.5, "refreshMinutes": 60, "layout": "cards"},
        "rules": [], "dismissed": {}, "buckets": {},
        "ratings": {t("What spreadsheets got right"): 1, t("Designing failure that feels fair"): 1,
                    t("Link roundup #140"): -1, t("Link roundup #139"): -1},
        "reads": {t("Three weeks with a paper index card system"): {"ago": 5, "max": 1, "pos": 0},
                  t("What spreadsheets got right"): {"ago": 12, "max": 1, "pos": 0},
                  t("Designing failure that feels fair"): {"ago": 8, "max": 0.95, "pos": 0},
                  t("Planning a week around energy, not time"): {"ago": 1, "max": 1, "pos": 0},
                  t("What an accommodation request actually looks like"): {"ago": 2, "max": 0.42, "pos": 0.42},
                  t("Why I stopped using analytics on my personal site"): {"ago": 2, "max": 0.8, "pos": 0},
                  t("Link roundup #140"): {"ago": 14, "max": 0.05, "pos": 0},
                  t("Link roundup #139"): {"ago": 20, "max": 0.05, "pos": 0}},
        "saved": {t("What spreadsheets got right"): {"ago": 11}, t("What an accommodation request actually looks like"): {"ago": 2}},
    }
    return {"feeds": {f["id"]: {**f, "url": f["site"] + "feed.xml", "added": 0, "lastError": None} for f in FEEDS},
            "posts": posts, "user": user}


# ---------------------------------------------------------------- page
SHIM = r"""
(() => {
  const DAY = 86400e3, KEY = 'mightyfeed-demo-v1';
  const seed = JSON.parse(document.getElementById('mf-demo-data').textContent);
  // Ages in the sample data are relative, so the demo always looks current.
  function fresh() {
    const s = structuredClone(seed), now = Date.now();
    for (const p of Object.values(s.posts)) { p.date = p.seen = (now - p.age * DAY) / 1000; }
    for (const f of Object.values(s.feeds)) { f.added = (now - 90 * DAY) / 1000; f.lastFetch = (now - 12 * 60e3) / 1000;
      if (!f.icon) delete f.icon; }
    for (const r of Object.values(s.user.reads)) { r.opened = r.last = now - r.ago * DAY; delete r.ago; }
    for (const [pid, v] of Object.entries(s.user.saved)) s.user.saved[pid] = { at: now - v.ago * DAY };
    return s;
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch { S = null; }
  if (!S || !S.posts) S = fresh();
  const content = {};
  for (const p of Object.values(S.posts)) { if (p.content) { content[p.id] = p.content; delete p.content; } }
  for (const p of Object.values(seed.posts)) content[p.id] ??= p.content;
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
  const NOPE = 'This demo uses sample blogs. Adding real blogs works in the installed version.';
  function applyOps(ops) {
    for (const { path: p, value } of ops || []) {
      let cur = S.user; for (const k of p.slice(0, -1)) cur = cur[k] ??= {};
      if (value === null) delete cur[p.at(-1)]; else cur[p.at(-1)] = value;
    }
    persist();
  }
  const realFetch = window.fetch.bind(window);
  window.fetch = async (path, opts = {}) => {
    if (typeof path !== 'string' || !path.startsWith('/api/')) return realFetch(path, opts);
    const method = (opts.method || 'GET').toUpperCase(), body = opts.body ? JSON.parse(opts.body) : {};
    let m;
    if (path === '/api/state') return json(S);
    if ((m = path.match(/^\/api\/content\/(\w+)$/))) return content[m[1]] ? json({ html: content[m[1]] }) : json({ error: 'not stored' }, 404);
    if (path === '/api/user' && method === 'POST') { applyOps(body.ops); return json({ ok: true }); }
    if ((m = path.match(/^\/api\/feeds\/(\w+)$/))) {
      const f = S.feeds[m[1]]; if (!f) return json({ error: 'no such feed' }, 404);
      if (body.delete) { delete S.feeds[m[1]]; for (const [pid, p] of Object.entries(S.posts)) if (p.feed === m[1] && !S.user.saved[pid]) delete S.posts[pid]; }
      if (body.level) f.level = body.level;
      if (typeof body.note === 'string') f.note = body.note;
      persist(); return json({ ok: true });
    }
    if (path === '/api/refresh') return json({ new: 0 });
    if (path === '/api/import') return json({ running: false, total: 0, done: 0, added: [], failed: [] });
    if (path === '/api/subscribe' || path === '/api/opml') return json({ error: NOPE }, 400);
    return json({ error: 'not available in the demo' }, 404);
  };
  window.confirm = () => true;   // the preview frame blocks dialogs
  // On leaving the page the app sends its last changes with sendBeacon; save them here instead.
  navigator.sendBeacon = (url, blob) => {
    if (url === '/api/user') blob.text().then(t => applyOps(JSON.parse(t).ops)).catch(() => {});
    return true;
  };
  // Exports: the frame blocks downloads, so show the text with a Copy button.
  window.MF_OFFER_FILE = (name, text) => {
    const box = document.getElementById('mf-file');
    box.querySelector('h2').textContent = name;
    box.querySelector('textarea').value = text;
    box.hidden = false;
  };
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href="/api/opml"]');
    if (!a) return;
    e.preventDefault();
    const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const rows = Object.values(S.feeds).map(f => `  <outline type="rss" text="${esc(f.title)}" xmlUrl="${esc(f.url)}" htmlUrl="${esc(f.site)}" category="${esc((f.categories || []).join(','))}"/>`);
    window.MF_OFFER_FILE('subscriptions.opml', `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>MightyFeed subscriptions</title></head><body>\n${rows.join('\n')}\n</body></opml>\n`);
  }, true);
  window.MF_RESET = () => { try { localStorage.removeItem(KEY); } catch {} location.hash = '#/home'; location.reload(); };
})();
"""

DEMO_CSS = """
#mf-demo { background: var(--accent); color: var(--accent-ink); font-size: .86rem; padding: .45rem 1rem; display: flex; gap: .4rem 1rem;
  flex-wrap: wrap; align-items: center; justify-content: center; text-align: center; }
#mf-demo button { border: 1px solid currentColor; background: none; color: inherit; border-radius: 999px; padding: .1rem .7rem; font: inherit; cursor: pointer; }
#mf-file { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 1rem; }
#mf-file[hidden] { display: none; }
#mf-file > div { background: var(--surface); color: var(--ink); border-radius: 16px; padding: 1rem 1.2rem; width: min(40rem, 100%); box-shadow: var(--shadow-hover); }
#mf-file h2 { margin: 0 0 .5rem; text-transform: none; letter-spacing: 0; font-size: 1rem; color: var(--ink); }
#mf-file textarea { width: 100%; height: 16rem; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; border: 1px solid var(--line); border-radius: 10px; padding: .6rem; background: var(--surface-2); color: var(--ink); }
#mf-file .row { display: flex; gap: .5rem; justify-content: flex-end; margin-top: .6rem; }
"""

DEMO_BODY_TOP = """<div id="mf-demo" role="region" aria-label="About this demo"><span><strong>MightyFeed demo</strong> with invented sample blogs. Votes, stars and notes are kept in this browser only.</span>
<button type="button" id="mf-reset">Reset demo</button></div>"""
DEMO_BODY_END = """<div id="mf-file" hidden><div role="dialog" aria-label="Exported file"><h2>file</h2>
<p class="fr-sub small">Downloads are blocked in this preview, so here is the file's text to copy.</p>
<textarea readonly></textarea><div class="row"><button type="button" class="fr-btn" id="mf-copy">Copy</button>
<button type="button" class="fr-btn primary" id="mf-close">Close</button></div></div></div>
<script>{
  document.getElementById('mf-reset').addEventListener('click', () => window.MF_RESET());
  document.getElementById('mf-close').addEventListener('click', () => { document.getElementById('mf-file').hidden = true; });
  document.getElementById('mf-copy').addEventListener('click', async (e) => {
    const t = document.querySelector('#mf-file textarea');
    try { await navigator.clipboard.writeText(t.value); e.target.textContent = 'Copied'; }
    catch { t.select(); e.target.textContent = 'Select all + copy'; }
  });
}</script>"""


def main():
    os.makedirs(OUT, exist_ok=True)
    state = build_state()
    page = open(os.path.join(STATIC, "index.html"), encoding="utf-8").read()
    css = open(os.path.join(STATIC, "style.css"), encoding="utf-8").read()
    js = open(os.path.join(STATIC, "app.js"), encoding="utf-8").read()
    svg = open(os.path.join(STATIC, "icon.svg"), encoding="utf-8").read()
    icon_uri = "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()
    data = json.dumps(state, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = page.replace("<title>MightyFeed</title>",
                        "<title>MightyFeed demo</title>\n<meta name=\"claude:search\" content=\"A working demo of MightyFeed, a calm "
                        "feed reader for blogs without unread counts. Browse sample blogs as cards with summaries and cover images, "
                        "read posts with footnote pop-ups, vote with up and down arrows, star favourites and filter posts. "
                        "Similar to an RSS reader or newsletter inbox.\">")
    page = page.replace('<link rel="stylesheet" href="/style.css">', f"<style>{css}\n{DEMO_CSS}</style>")
    page = page.replace('<link rel="manifest" href="/manifest.webmanifest">\n', "")
    page = page.replace('href="/icon.svg"', f'href="{icon_uri}"').replace('src="/icon.svg"', f'src="{icon_uri}"')
    page = page.replace("<body>", "<body>\n" + DEMO_BODY_TOP, 1)
    page = page.replace('<script type="module" src="/app.js"></script>',
                        f'<script type="application/json" id="mf-demo-data">{data}</script>\n'
                        f"<script>{SHIM}</script>\n<script type=\"module\">{js}</script>\n{DEMO_BODY_END}")
    assert "/app.js" not in page and "/style.css" not in page
    path = os.path.join(OUT, "index.html")
    open(path, "w", encoding="utf-8").write(page)
    print(path, round(len(page.encode()) / 1024), "KB")


if __name__ == "__main__":
    main()
