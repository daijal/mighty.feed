#!/usr/bin/env python3
"""
Build a self-contained demo of mighty_feed: one HTML file with the real app
(static/), a stand-in for the server that runs in the browser, and sample
blogs. No installation, no network. Used for the claude.ai preview page.

    python3 demo/build_demo.py      ->  demo/dist/index.html

The first post is real: dynomight's "Feed readers have colossal screaming design issues"
(https://dynomight.net/feed-readers/, 14 Dec 2026), the post this app is built on. The demo
shows only its title, subtitle, picture (a public-domain Munch painting) and opening two
paragraphs, with dynomight's site icon, and links to the original. See demo/assets/README.md.
All other blogs and posts below are invented sample content.
Needs Pillow for the sample pictures (pip install pillow).
"""
import base64
import io
import json
import math
import os
import random
import re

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


def asset(name, mime):
    """A stored picture from demo/assets/ as a data URI (the demo is one file and needs no network)."""
    with open(os.path.join(HERE, "assets", name), "rb") as f:
        return f"data:{mime};base64," + base64.b64encode(f.read()).decode()


def icon(bg, fg, shape):
    img = Image.new("RGB", (96, 96), bg)
    d = ImageDraw.Draw(img)
    if shape == "leaf":
        d.ellipse([22, 18, 74, 78], fill=fg)
        d.line([(48, 20), (48, 82)], fill=bg, width=5)
    elif shape == "snail":
        for r in range(4):
            d.ellipse([18 + r * 9, 18 + r * 9, 78 - r * 9, 78 - r * 9], outline=fg, width=5)
    elif shape == "moon":
        d.ellipse([20, 20, 76, 76], fill=fg)
        d.ellipse([36, 14, 90, 68], fill=bg)
    elif shape == "die":
        d.rounded_rectangle([18, 18, 78, 78], 12, fill=fg)
        for (x, y) in [(34, 34), (62, 34), (48, 48), (34, 62), (62, 62)]:
            d.ellipse([x - 6, y - 6, x + 6, y + 6], fill=bg)
    return png(img)


# ---------------------------------------------------------------- sample blogs
P = lambda *paras: "".join(f"<p>{x}</p>" for x in paras)

FEEDS = [
    dict(id="d1a0000000f7", title="DYNOMIGHT", site="https://dynomight.net/",
         subtitle="science and existential angst", siteDescription="",
         note="The post this reader is built on.",
         categories=["essays"], level="pin", icon=asset("dynomight-icon.png", "image/png")),
    dict(id="a110000000a1", title="Allotment Diaries", site="https://allotment.example/",
         subtitle="Notes from a small vegetable plot",
         siteDescription="Essays on growing food in a rented allotment: what to plant, what to give up on, and how to keep going through a wet summer.",
         note="Slow, careful posts about vegetable growing. Usually worth it.",
         categories=["gardening"], level="normal", icon=icon((44, 95, 79), (236, 226, 200), "leaf")),
    dict(id="5a7000000b02", title="The Saturday Ride", site="https://saturdayride.example/",
         subtitle="Cycling around the city, slowly",
         siteDescription="A weekly roundup of quiet routes, bike-shop finds and café stops, plus the occasional essay about getting around town on two wheels.",
         categories=["cycling"], level="normal", icon=icon((214, 120, 90), (255, 240, 220), "snail")),
    dict(id="0c5000000c03", title="Night Sky Notes", site="https://nightsky.example/",
         subtitle="", siteDescription="An amateur astronomer writes about what you can see from a back garden with binoculars, a small telescope, and patience.",
         categories=["astronomy"], level="normal", icon=icon((40, 46, 90), (240, 236, 250), "moon")),
    dict(id="b7ead0000d04", title="Bread & Patience", site="https://breadpatience.example/",
         subtitle="Home baking, one loaf at a time",
         siteDescription="", categories=["baking"], level="normal", icon=None),
    dict(id="01d000000e05", title="Old Streets", site="https://oldstreets.example/",
         subtitle="", siteDescription="Local history written for walkers: why a street bends where it does, and what the buildings used to be.",
         categories=["local-history"], level="picky", icon=None),
    dict(id="e0b000000f06", title="The Workbench", site="https://workbench.example/",
         subtitle="Beginner woodworking", siteDescription="Practical woodworking for people with a small flat and a few hand tools.",
         categories=["woodworking"], level="bookmark", icon=None),
]

FOOTNOTE_POST = P(
    "Most garden plans are drawn like showrooms: every bed full, every row neat, a photo-ready plot by midsummer. Most of us actually need a pantry, a plot that quietly keeps the kitchen supplied.",
    "That's not a lack of ambition. A showroom needs constant attention, and that kind of attention is something a busy week doesn't leave over.<sup id=\"fnref:1\"><a href=\"#fn:1\">1</a></sup> A pantry plot asks for little except that you sow a bit, often.",
    "So before you order this year's seeds, it's worth asking which one you actually want. Here's how the two compare in practice:",
) + """<table><thead><tr><th>Aspect</th><th>Showroom plot</th><th>Pantry plot</th></tr></thead><tbody>
<tr><td>Main aim</td><td>Look full and tidy</td><td>Keep the kitchen supplied</td></tr>
<tr><td>Weekly time</td><td>Several hours</td><td>An hour or less</td></tr>
<tr><td>Fails when</td><td>You miss a weekend</td><td>You forget to sow again</td></tr>
<tr><td>Best crops</td><td>Big single harvests</td><td>Salad, herbs, beans, chard</td></tr>
</tbody></table>""" + P(
    "Neither is better. The trouble starts when a plot meant for one is judged by the standards of the other.<sup id=\"fnref:2\"><a href=\"#fn:2\">2</a></sup>",
    "My own compromise is boring: a pantry for almost everything, and one small showroom bed of dahlias, because I like looking at them.",
) + """<details><summary>What's in the pantry beds right now</summary><p>Chard that never gives up; a row of winter salad; leeks I keep forgetting about.</p></details>
<div class="footnotes"><ol>
<li id="fn:1"><p>Attention, here, means weeding, watering and thinning on a schedule, not just admiring things. <a href="#fnref:1">↩</a></p></li>
<li id="fn:2"><p>Garden magazines nearly always photograph showrooms, because pantries don't look like much in June. <a href="#fnref:2">↩</a></p></li>
</ol></div>"""

BOARD_POST = P(
    "The first time I pointed a cheap pair of binoculars at the Moon, I expected a blur. Instead I could see craters along the edge of the shadow, sharp enough to count.",
    "That edge, the line between day and night on the Moon, is where the detail is. Sunlight comes in low there, and every crater wall throws a long shadow.",
    "Compare that with a full Moon, which is bright, flat and oddly boring through binoculars. The best night to look is not the night it looks best to the naked eye.",
) + """<details><summary>Three things I now check before going out</summary><ol><li>Where is the Moon's shadow line tonight?</li><li>Is it high enough to clear the rooftops?</li><li>Have I given my eyes ten minutes to adjust?</li></ol></details>""" + P(
    "None of this needs expensive kit. It just needs a clear evening and a little planning.",
)


# The real post: only its opening, quoted, with the way to the rest. Text as published on dynomight.net.
DYNOMIGHT_URL = "https://dynomight.net/feed-readers/"
DYNOMIGHT_POST = P(
    "We, as a civilization, have issues. Tiny snippets of text can’t deal, because stuff is complicated. Formal papers can deal, but they’re slow and kind of boring. So blogs are good.",
    "Also, the things we’re attracted to often aren’t the things we want to be attracted to. (Who among us isn’t tempted by pie and sketchy aspartame studies?) If a company curates your media diet for you, they have incentives to exploit those attractions. So it’s good to curate your own media diet.",
    f'<em>The demo shows the opening only. <a href="{DYNOMIGHT_URL}">Read the whole post on dynomight.net</a>.</em>',
)


def generic(summary, extra):
    return P(summary, extra, "<em>This is a sample post in the mighty_feed demo, shortened to a few paragraphs.</em>")


POSTS = [
    # fid, title, summary, age (days), words, image kind, body
    ("d1a0000000f7", "Feed readers have colossal screaming design issues", "for example being bad", 3, 6000, None, DYNOMIGHT_POST),
    ("a110000000a1", "Your vegetable plot is a pantry, not a showroom",
     "Most of us don't need a picture-perfect garden; we need one that keeps feeding us. That's fine, as long as we stop judging it by the wrong standard.", 0.4, 1180, "garden", FOOTNOTE_POST),
    ("a110000000a1", "Three weeks of sowing a little every Sunday",
     "I sowed one short row every Sunday for three weeks. The surprising part was how much less went to waste.", 6, 1650, "cards", None),
    ("a110000000a1", "What square-foot planting got right",
     "Dividing a bed into small squares let beginners plan a garden without ever being told they were doing crop rotation. Newer methods keep forgetting why that worked.", 13, 2300, "grid", None),
    ("a110000000a1", "Composting, explained without the jargon",
     "Greens, browns, air and time. That one recipe fixes more problems than it sounds like it should.", 24, 1400, None, None),
    ("5a7000000b02", "Ride roundup #142", "This week: a canal path with no traffic lights, a bakery that opens at six, and a very long post about tyre pressure.", 1, 380, None, None),
    ("5a7000000b02", "Why I stopped tracking my rides",
     "Speed and distance numbers made me ride for an imagined leaderboard. Turning them off made cycling feel like mine again.", 2, 1250, "hills", None),
    ("5a7000000b02", "Ride roundup #141", "Seven quiet streets, two puncture tips and a café that still has a bike rack from the eighties.", 8, 420, None, None),
    ("5a7000000b02", "A guided tour of the city's hidden cut-throughs", "Some of the best routes in town are a single alley long. A tour of twelve of them, and what they have in common.", 11, 1900, "web", None),
    ("5a7000000b02", "Ride roundup #140", "Folding bikes, a hand-drawn route map, and a reader-submitted list of favourite hills.", 15, 400, None, None),
    ("5a7000000b02", "Ride roundup #139", "A slow week: three links and a note about winter lights.", 22, 210, None, None),
    ("0c5000000c03", "What cheap binoculars taught me about the Moon",
     "The best night to look at the Moon isn't the full Moon. A pair of binoculars showed me where the detail really is.", 3, 980, "loop", BOARD_POST),
    ("0c5000000c03", "Finding Saturn from a city garden",
     "Light pollution hides most stars, but not the planets. How to find Saturn when you can barely see the Plough.", 9, 1720, None, None),
    ("0c5000000c03", "A short history of the star chart",
     "From carved stones to phone apps, the way we map the sky tells a story about what people needed to find, and when.", 19, 2600, "inventory", None),
    ("b7ead0000d04", "Planning a bake around the dough, not the clock",
     "A recipe says how long things take, not when the dough is ready. I started baking by watching the dough instead.", 2, 1500, "week", None),
    ("b7ead0000d04", "What a sourdough starter actually needs",
     "Flour, water, warmth and a regular feed. Written for anyone about to make their first one.", 10, 2100, None, None),
    ("b7ead0000d04", "Notes from a cold kitchen",
     "Winter slowed every loaf down. A few notes on what changed, and why a cool kitchen isn't a problem once you plan for it.", 20, 900, "room", None),
    ("01d000000e05", "Why the old tram lines still shape the city",
     "The trams stopped running decades ago, but the streets they ran on are still the widest in town. A walk along the old routes.", 5, 1600, "tickets", None),
    ("01d000000e05", "Who looks after the town clock?",
     "Everyone checks it and nobody knows who winds it. The story of three volunteers who have kept it running for twenty years.", 30, 2800, None, None),
    ("e0b000000f06", "The joint is the heart of the build", "If a joint doesn't fit before glue, it won't fit after. Most beginner problems start there.", 4, 1100, None, None),
    ("e0b000000f06", "Sand last, not first", "Why sanding too early wastes an afternoon, and what to do instead.", 16, 1300, None, None),
]

EXTRA = {
    "Three weeks of sowing a little every Sunday": "The rule was simple: one short row, every Sunday, whatever the weather. After a few weeks there was always something ready, and never a glut nobody could eat.",
    "What square-foot planting got right": "A square holds one crop and shows you its space at a glance. That small courtesy, showing the plan first and the theory second, is the whole trick.",
    "Composting, explained without the jargon": "Too wet and it smells; too dry and nothing happens. Turning it once a month is the part most people skip, and the part that matters most.",
    "Why I stopped tracking my rides": "The numbers were small and always would be. But they were enough to make me check them, and checking them was enough to change where I rode.",
    "A guided tour of the city's hidden cut-throughs": "They're quiet, they're short, and they're clearly used by people who live nearby. Most of them haven't changed in years, and don't need to.",
    "Finding Saturn from a city garden": "Look south, find the brightest point that doesn't twinkle, and wait for a still night. Even a small telescope shows the rings.",
    "A short history of the star chart": "Early charts trusted you to know the constellations. Then came grids, coordinates and finally apps that point the way for you.",
    "Planning a bake around the dough, not the clock": "Some doughs rise in three hours, others in eight. Writing down how each one looked, next to the time, was the first schedule I've ever kept to.",
    "What a sourdough starter actually needs": "I fed mine twice a day for a week, then once a day in the fridge. It survived a holiday. I'd spent months working up to making one.",
    "Notes from a cold kitchen": "Loaves took twice as long to rise. Plenty of them were better for it.",
    "Why the old tram lines still shape the city": "The rails are gone, but the gentle curves and wide junctions are still there, if you know where to look.",
    "Who looks after the town clock?": "It takes forty turns of a key every week. None of the three volunteers has ever been paid for it.",
    "The joint is the heart of the build": "Teachers often comment on finish when the problem is the joint. Fix the joint and the finish often fixes itself.",
    "Sand last, not first": "Sanding promises a smooth result. You can only deliver it once every cut and joint is done.",
}


def app_version():
    """The app's version (kept in android-app/package.json), so the demo's footer shows it like the app."""
    with open(os.path.join(ROOT, "android-app", "package.json"), encoding="utf-8") as f:
        return json.load(f)["version"]


def build_state():
    covers = {}
    posts, i = {}, 0
    for fid, title, summary, age, words, kind, body in POSTS:
        i += 1
        pid = f"{i:016x}"
        if kind and kind not in covers:
            covers[kind] = cover(kind, i)
        if body is None:
            body = generic(summary, EXTRA.get(title, "")) if not title.startswith("Ride roundup") else (
                P(summary) + "<ul><li><a href=\"https://example.com/\">A sample link</a>: one line on why it's worth a look.</li>"
                "<li><a href=\"https://example.com/\">Another sample link</a>: a quiet route worth a detour.</li></ul>"
                + P("<em>This is a sample post in the mighty_feed demo.</em>"))
        real = fid == "d1a0000000f7"
        posts[pid] = {"id": pid, "feed": fid, "title": title, "link": DYNOMIGHT_URL if real else f"https://example.com/sample/{pid}",
                      "age": age, "words": words, "summary": summary, "excerpt": summary,
                      "image": asset("dynomight-feed-readers.jpg", "image/jpeg") if real else covers.get(kind),
                      "tags": [], "author": "dynomight" if real else "", "content": body}
    by_title = {p["title"]: p["id"] for p in posts.values()}
    t = by_title.__getitem__
    user = {
        "prefs": {"perBlog": 3, "slider": 0.5, "refreshMinutes": 60, "layout": "cards"},
        "rules": [], "dismissed": {}, "buckets": {},
        "ratings": {t("What square-foot planting got right"): 1, t("Finding Saturn from a city garden"): 1,
                    t("Ride roundup #140"): -1, t("Ride roundup #139"): -1},
        "reads": {t("Three weeks of sowing a little every Sunday"): {"ago": 5, "max": 1, "pos": 0},
                  t("What square-foot planting got right"): {"ago": 12, "max": 1, "pos": 0},
                  t("Finding Saturn from a city garden"): {"ago": 8, "max": 0.95, "pos": 0},
                  t("Planning a bake around the dough, not the clock"): {"ago": 1, "max": 1, "pos": 0},
                  t("What a sourdough starter actually needs"): {"ago": 2, "max": 0.42, "pos": 0.42},
                  t("Why I stopped tracking my rides"): {"ago": 2, "max": 0.8, "pos": 0},
                  t("Ride roundup #140"): {"ago": 14, "max": 0.05, "pos": 0},
                  t("Ride roundup #139"): {"ago": 20, "max": 0.05, "pos": 0}},
        "saved": {t("What square-foot planting got right"): {"ago": 11}, t("What a sourdough starter actually needs"): {"ago": 2}},
    }
    # The app's router only accepts hex IDs in addresses like #/feed/<id>.
    assert all(re.fullmatch(r"[0-9a-f]{1,64}", f["id"]) for f in FEEDS)
    return {"feeds": {f["id"]: {**f, "url": f["site"] + "feed.xml", "added": 0, "lastError": None} for f in FEEDS},
            "posts": posts, "user": user, "version": app_version()}


# ---------------------------------------------------------------- page
SHIM = r"""
(() => {
  const DAY = 86400e3, KEY = 'mightyfeed-demo-v5';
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
  S.version = seed.version;   // the build's version, also for visitors with saved demo data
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
    window.MF_OFFER_FILE('subscriptions.opml', `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0"><head><title>mighty_feed subscriptions</title></head><body>\n${rows.join('\n')}\n</body></opml>\n`);
  }, true);
  window.MF_RESET = () => { try { localStorage.removeItem(KEY); } catch {} location.hash = '#/home'; location.reload(); };
})();
"""

DEMO_CSS = """
#mf-demo { background: var(--accent-fill, var(--accent)); color: var(--accent-ink); font-size: .86rem; padding: .45rem 1rem; display: flex; gap: .4rem 1rem;
  flex-wrap: wrap; align-items: center; justify-content: center; text-align: center; }
#mf-demo button { border: 1px solid currentColor; background: none; color: inherit; border-radius: 999px; padding: .1rem .7rem; font: inherit; cursor: pointer; }
#mf-file { position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 1rem; }
#mf-file[hidden] { display: none; }
#mf-file > div { background: var(--surface); color: var(--ink); border-radius: 16px; padding: 1rem 1.2rem; width: min(40rem, 100%); box-shadow: var(--shadow-hover); }
#mf-file h2 { margin: 0 0 .5rem; text-transform: none; letter-spacing: 0; font-size: 1rem; color: var(--ink); }
#mf-file textarea { width: 100%; height: 16rem; font: 12px/1.45 ui-monospace, Menlo, Consolas, monospace; border: 1px solid var(--line); border-radius: 10px; padding: .6rem; background: var(--surface-2); color: var(--ink); }
#mf-file .row { display: flex; gap: .5rem; justify-content: flex-end; margin-top: .6rem; }
"""

DEMO_BODY_TOP = """<div id="mf-demo" role="region" aria-label="About this demo"><span><strong>mighty_feed demo</strong> with one real post from dynomight.net and invented sample blogs. Votes, stars and notes are kept in this browser only.</span>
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


def read_text(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def main():
    os.makedirs(OUT, exist_ok=True)
    state = build_state()
    page = read_text(os.path.join(STATIC, "index.html"))
    css = read_text(os.path.join(STATIC, "style.css"))
    # The demo is one file: the bundled fonts go into the CSS as data URIs.
    for name in sorted(os.listdir(os.path.join(STATIC, "fonts"))):
        if name.endswith(".woff2"):
            with open(os.path.join(STATIC, "fonts", name), "rb") as f:
                css = css.replace(f'url("/fonts/{name}")', "url(data:font/woff2;base64," + base64.b64encode(f.read()).decode() + ")")
    js = read_text(os.path.join(STATIC, "app.js"))
    svg = read_text(os.path.join(STATIC, "icon.svg"))
    icon_uri = "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()
    data = json.dumps(state, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = page.replace("<title>mighty_feed</title>",
                        "<title>mighty_feed demo</title>\n<meta name=\"claude:search\" content=\"A working demo of mighty_feed, a calm "
                        "feed reader for blogs without unread counts. Browse a real dynomight post and sample blogs as cards with summaries and cover images, "
                        "read posts with footnote pop-ups, vote posts up or down, keep favourites with a heart and filter posts. "
                        "Similar to an RSS reader or newsletter inbox.\">")
    page = page.replace('<link rel="stylesheet" href="/style.css">', f"<style>{css}\n{DEMO_CSS}</style>")
    page = page.replace('<link rel="manifest" href="/manifest.webmanifest">\n', "")
    page = page.replace('href="/icon.svg?v=4"', f'href="{icon_uri}"').replace('src="/icon.svg"', f'src="{icon_uri}"')
    page = page.replace("<body>", "<body>\n" + DEMO_BODY_TOP, 1)
    page = page.replace('<script type="module" src="/app.js"></script>',
                        f'<script type="application/json" id="mf-demo-data">{data}</script>\n'
                        f"<script>{SHIM}</script>\n<script type=\"module\">{js}</script>\n{DEMO_BODY_END}")
    assert "/app.js" not in page and "/style.css" not in page and 'url("/fonts/' not in page
    path = os.path.join(OUT, "index.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(page)
    print(path, round(len(page.encode()) / 1024), "KB")


if __name__ == "__main__":
    main()
