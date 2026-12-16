# MightyFeed

[![Build](https://github.com/daijal/mighty_feed/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/daijal/mighty_feed/actions/workflows/build.yml)
[![CodeQL](https://github.com/daijal/mighty_feed/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/daijal/mighty_feed/actions/workflows/codeql.yml)

A small, local feed reader that tries to follow the six "laws" in dynomight's
[*Feed readers have colossal screaming design issues*](https://dynomight.net/feed-readers/)
(Dec 2026). It has no unread counts, no default firehose, and no ranking you
didn't ask for.

- **One Python file** (`reader.py`). It uses only the standard library, with no `pip install`.
- **Your data stays with you**: `state.json` (subscriptions, filters, ratings,
  reading positions) plus one sanitised HTML file per post. It's plain JSON you can read,
  back up or move.
- **OPML import/export**, so you can leave whenever you like.

![Today: one card per blog, newest post large with its picture, older posts below](screenshots/1-today.png)

**On Android:** there is an app. See [Android](#android) below.

**Try it without installing:** [open the demo](https://claude.ai/artifact/S2qVYGrPxdLk6EihxsnBDg). It uses invented sample blogs and keeps your clicks in your own browser.

## Install

### Android

The app keeps everything on your phone and fetches the blogs itself. It has no account,
no ads and no tracking. It asks only for internet access.

1. On your phone, open **[Releases](https://github.com/daijal/mighty_feed/releases)** and download
   the newest **`mighty_feed-….apk`**.
2. Open the downloaded file. The first time, Android asks whether your browser may install apps:
   tap **Settings**, switch on **Allow from this source**, go back, and tap **Install**.
3. Open MightyFeed. It starts with one blog (dynomight.net). To add a blog you're reading in your
   browser, tap **Share → mighty_feed**.

**Updates:** the app tells you when a new version is out (you can switch that off in Settings).
Download and install it the same way; your data stays. To get updates automatically, you can add
`https://github.com/daijal/mighty_feed` to [Obtainium](https://obtainium.imranr.dev/).

**Is my copy genuine?** Official copies come only from this repository's Releases page. Every
release is signed with the same key, whose certificate fingerprint (SHA-256) is:

```
BD:F9:6F:DB:7A:69:D7:46:43:E4:7A:27:28:B5:41:21:40:09:C3:56:EF:03:A6:2E:03:68:74:41:D3:DE:A4:9B
```

Apps such as [AppVerifier](https://github.com/soupslurpr/AppVerifier) can check it. Android also
refuses to install an update signed with a different key.

**Your data on the phone** stays inside the app. It isn't copied to Google Drive. Uninstalling deletes it, so use
**Settings → Make a backup file** now and then. A backup file from the computer version can be
restored on the phone and the other way round (Settings → Restore from a backup).

### Windows (no Python needed)

1. Open **[Releases](https://github.com/daijal/mighty_feed/releases)** and download the newest
   **`mighty_feed-…-windows.exe`**. Put it wherever you like, e.g. your Desktop.
2. Double-click it. Because the program isn't signed with a paid certificate, Windows may show
   **"Windows protected your PC"**: click **More info**, then **Run anyway**. Your browser may also
   warn about an uncommon download; choose **Keep**.
3. A small black window opens, and then MightyFeed in your browser. Keep that window open while you read;
   closing it stops MightyFeed.

Your data is kept in the `MightyFeed` folder in your home folder, the same as the version below. To
update, download the new `.exe` and use it instead of the old one.

### Computer (Windows, Mac, Linux, with Python)

MightyFeed runs on your own computer and opens in your browser. It needs Python 3.9 or newer (free).

1. **Download:** click the green **Code** button above, then **Download ZIP**, and unzip it.
2. **Start:**
   - **Windows:** double-click **`start-windows.bat`**. If Python is missing, it opens the download
     page: install it, tick **"Add python.exe to PATH"**, then double-click again.
   - **Mac:** double-click **`start-mac.command`**. The first time, macOS may refuse: right-click it,
     choose **Open**, then **Open** again. If it asks to install developer tools, click Install and wait.
   - **Linux / command line:** `python3 reader.py`
3. Your browser opens **http://127.0.0.1:8765**. Keep the small black window open while you read;
   closing it stops MightyFeed.

It starts with one blog (dynomight.net). Add more under **Subscriptions**, or import an OPML file
from another reader.

**Your data** (blogs, votes, stars, reading positions) lives in a folder called **`MightyFeed`** in your
home folder, as plain JSON, so you can read it, back it up or move it. **Settings → Make a backup file**
puts everything in one file, which the Android app can restore too. (Older copies that already have a
`data` folder next to `reader.py` keep using that.)

**Updating:** download the ZIP again and start the new copy. Your data isn't in the program folder, so
nothing is lost. You can delete the old folder.

**On your phone:** MightyFeed has no logins, so it only listens to the computer it runs on. To read on a
phone, run it on an always-on computer and reach it through something private like
[Tailscale](https://tailscale.com/) (`python3 reader.py --host 0.0.0.0`). Don't expose it to the open internet.

Options: `--port 8765`, `--data <folder>`, `--host 127.0.0.1`, `--no-browser`, `--no-refresh`, `--no-seed`.
How releases are made: [RELEASING.md](RELEASING.md). Security problems: [SECURITY.md](SECURITY.md).
For programmers: see [For developers](#for-developers) below.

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
| **Settings** | Theme (dark, light, or match your device), accent colour, the "engagement slider", posts per blog, refresh interval, global filters, backup and restore. |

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

## For developers

**Layout.** `reader.py` is the whole computer version (standard library only). `static/` is the one UI,
shared by everything. `android-app/` wraps it with [Capacitor](https://capacitorjs.com/):
`src/engine.js` ports the feed parsing and sanitising from `reader.py`, and `src/device.js`
answers the same `/api/*` requests on the phone (IndexedDB + native HTTP). `app.js` talks to
whichever is present through one `backend` object. `demo/` builds the browser-only demo.
Design reasoning: [DESIGN.md](DESIGN.md); plan and status: [BUILD_PLAN.md](BUILD_PLAN.md).

**What runs on every change** ([Build](.github/workflows/build.yml), [CodeQL](.github/workflows/codeql.yml)).
Each check can also be run locally:

| Check | What it looks for | Run it yourself |
|---|---|---|
| Tests: computer version | feed parsing, sanitiser, summaries, backups, hostile input | `python3 -m unittest test_reader` |
| Tests: Android app | the same in JavaScript, plus storage, in Chrome | `cd android-app && npm ci && npm test` |
| ruff | Python errors, undefined names, likely bugs | `ruff check .` |
| ESLint | JavaScript errors and dead code | `cd android-app && npm run lint` |
| npm audit, pip-audit | dependencies with known vulnerabilities | `npm audit` · `pip-audit -r packaging/windows/requirements.txt` |
| bandit | risky Python (shell, unsafe parsing, open schemes) | `bandit -r reader.py --severity-level medium` |
| zizmor | unsafe GitHub workflow patterns | `zizmor .github/workflows` |
| CodeQL | security bugs in JavaScript, Python, Java and workflows | GitHub only |
| Android Lint | Android-specific mistakes: the app's settings file, icons, old-phone support | `cd android-app/android && ./gradlew :app:lintDebug` (needs the Android SDK) |

Feed content is untrusted: anything that parses or shows it should come with a hostile-input test.

## Accessibility

Keyboard-usable throughout, with a "Skip to content" link, labelled buttons that announce
whether they're on, larger tap areas on touch screens, and a light theme. Checked with
axe-core in both themes; not yet tested with a real screen reader. Reports welcome.

## Licence

MightyFeed is free software under the [MIT License](LICENSE). You may use, copy, change
and share it, including in other projects, as long as you keep the copyright and licence notice.
