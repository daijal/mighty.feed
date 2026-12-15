# MightyFeed

A small, local feed reader that tries to follow the six "laws" in dynomight's
[*Feed readers have colossal screaming design issues*](https://dynomight.net/feed-readers/)
(Dec 2026). It has no unread counts, no default firehose, and no ranking you
didn't ask for.

- **One Python file** (`reader.py`). It uses only the standard library, with no `pip install`.
- **Your data stays with you**: `data/state.json` (subscriptions, filters, ratings,
  reading positions) plus one sanitised HTML file per post. It's plain JSON you can read,
  back up or move.
- **OPML import/export**, so you can leave whenever you like.

![Today: one card per blog, newest post large with its picture, older posts below](screenshots/1-today.png)

**Try it without installing:** [open the demo](https://claude.ai/artifact/S2qVYGrPxdLk6EihxsnBDg). It uses invented sample blogs and keeps your clicks in your own browser.

## Run it

```sh
git clone https://github.com/daijal/mightyfeed
cd mightyfeed
python3 reader.py            # needs Python 3.9+
# open http://127.0.0.1:8765
```

**On Windows**, step by step:
1. Install Python from python.org (tick "Add python.exe to PATH").
2. On GitHub, click **Code → Download ZIP** and extract it.
3. Open the folder that contains `reader.py`, type `cmd` in the address bar, press Enter.
4. Type `py reader.py` and press Enter. Leave that window open while you read.
5. Open http://127.0.0.1:8765 in your browser.

If `py` says "no installs", run `py install default` once, then try again.

On first run it subscribes to dynomight.net as a starter (use `--no-seed` to skip that).
It checks every blog in the background each hour (adjustable in Settings).

Options: `--port 8765`, `--data ./data`, `--host 127.0.0.1`, `--no-refresh`.

`--host 0.0.0.0` lets your phone reach it over your home network, but there's
**no login**. Only do that on a network you trust, or behind something like
Tailscale or a reverse proxy with auth.

Tests: `python3 -m unittest test_reader`

## What's where

| View | What it is |
|---|---|
| **Today** | A card per blog, sorted by its latest *visible* post. The newest post shows large, with a short summary and cover image, and the next two sit underneath. Viewed posts change colour; old posts fade; nothing is counted. Prefer bare titles? Settings → Home layout → *Titles only*. |
| **Blogs** | Search as you type (`/`). Blogs are grouped by how much you actually read them, alphabetical within each group. A group only changes after a week of consistently different reading. |
| **Muse’s Pick** ("Chef's choice" in DESIGN.md) | At most 7 recent posts the reader thinks you shouldn't miss, no more than 2 per blog. Deliberately incomplete. |
| **Saved** | Posts you starred ☆, most recently saved first. Saved posts are never deleted, even if you unsubscribe from the blog. *Export as Markdown* gives you a plain list of titles, links and summaries. |
| **Everything** | The flat firehose (title, summary, thumbnail, blog), for people who want it. Your filters still apply. |
| **A blog's page** | *All* its posts, including hidden ones, each with the reason it's hidden. Add or remove filters here and the list updates instantly. |
| **Subscriptions** | Add a blog by its normal web address, set every blog's level on one screen, import/export OPML. |
| **Settings** | Theme (dark, light, or match your device), accent colour, the "engagement slider", posts per blog, refresh interval, global filters. |

**Buttons on each post:** tick (mark as read / unread), star (favourite), bookmark (read later), and the ^ / ⌄ arrows, which tell
the reader "more like this" / "less like this". After you vote
down three posts from one blog that share a phrase, it offers to hide that phrase for you.

**What each blog is about:** shown on Home and in Blogs, best source first: your own note (add or
edit it on the blog's page, or bring it in from an OPML file's `description`), then how the site
describes itself on its home page, then the feed's tagline. Categories from an OPML file
(`category="a,b"`) show as small tags in Blogs.

**Importing a list (OPML):** after you pick the file, Subscriptions shows the progress, then which
blogs couldn't be added and why.

**Summaries** are taken from the post itself, not written by an AI. If the feed has a subtitle or
description (Substack posts' subtitles arrive this way), that's used. Otherwise it's the post's first real
paragraph, cut at a sentence. Cover images come from the feed's media/enclosure tags,
or else the first real image in the post. Blogs show their own icon if the feed has one,
otherwise a coloured initial.

**Privacy note:** thumbnails and blog icons load straight from each blog's server, just as
opening the post would. Your browser sends no referrer, but those servers do see your IP address.

**Subscription levels:** Pin (keep at top until finished) · Normal (show; fades;
quietly skips likely-unwanted posts only if you've stopped reading the blog) ·
Picky (only what you'll probably like) · Bookmark (never shows posts; stays in your list).

**Subscribing the easy way:** on the Subscriptions page, drag the *+ MightyFeed*
button to your bookmarks bar, then click it on any blog. If you install the app
as a PWA on a phone that can reach the server, it also registers as a share target.
That part is untested (see DESIGN.md).

**Keys:** `/` search · `g h`/`g b`/`g c`/`g e`/`g s` switch views · `Esc` back ·
in a post: `+` vote up, `-` vote down, `s` favourite, `l` read later, `m` read / unread, `o` open original. `g f` opens Saved.

See [DESIGN.md](DESIGN.md) for why each choice was made and what's still open.

## Screenshots

| | |
|---|---|
| ![Light theme](screenshots/2-today-light.png) | ![Reading a post](screenshots/3-reader.png) |
| ![Blogs, grouped by how much you read them](screenshots/4-blogs.png) | ![Saved: favourites and read later](screenshots/5-saved.png) |
| ![A blog's page with its filters](screenshots/6-blog-page.png) | ![On a phone](screenshots/7-phone.png) |

## Accessibility

Keyboard-usable throughout, with a "Skip to content" link, labelled buttons that announce
whether they're on, larger tap areas on touch screens, and a light theme. Checked with
axe-core in both themes; not yet tested with a real screen reader. Reports welcome.

## Licence

MightyFeed is free software under the [MIT License](LICENSE). You may use, copy, change
and share it, including in other projects, as long as you keep the copyright and licence notice.
