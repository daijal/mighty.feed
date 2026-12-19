# mighty_feed

[![Build](https://github.com/daijal/mighty_feed/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/daijal/mighty_feed/actions/workflows/build.yml)
[![CodeQL](https://github.com/daijal/mighty_feed/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/daijal/mighty_feed/actions/workflows/codeql.yml)

**A calm reader for the blogs you follow.** No unread counts, no endless stream, no account.
Everything you read stays on your own phone or computer.

![The Menu: one card per blog, its newest post large with a picture, older posts below](screenshots/1-today.png)

**Get it:** [Android](#android) · [Windows](#windows) · [Mac and Linux](#mac-and-linux) ·
or [try the demo](https://claude.ai/artifact/S2qVYGrPxdLk6EihxsnBDg) in your browser first (one real dynomight post, otherwise invented sample blogs, nothing to install).

## What makes it different

Most feed readers turn blogs into an inbox: a growing pile with a number that nags you.
mighty_feed follows the ideas in dynomight's post
[*Feed readers have colossal screaming design issues*](https://dynomight.net/feed-readers/):

- **Nothing is counted.** No "247 unread". Posts you've read change colour; old ones quietly fade.
- **Blogs, not a firehose.** the *Menu* shows each blog with its newest few posts, so a blog that posts ten
  times a day can't bury one that posts once a month.
- **You decide how much room each blog gets:** *Pin* it to the top, keep it *Normal*, make it
  *Picky* (only what you'll probably like), or keep it as a *Bookmark* that never shows posts.
- **Muse's Pick** is a short list of posts you probably shouldn't miss. It learns only from what you
  read and from your ↑ / ↓ votes, and that happens on your own device.
- **Your data is yours.** No account, no ads, no tracking. Your blogs export as a standard OPML file,
  and everything else goes into one backup file.

## Get mighty_feed

All versions are free. Downloads come only from this project's
**[Releases page](https://github.com/daijal/mighty_feed/releases)**.

### Android

1. On your phone, open the [Releases page](https://github.com/daijal/mighty_feed/releases) and tap
   the newest **`mighty_feed-….apk`** to download it.
2. Open the downloaded file. The first time, Android asks whether your browser may install apps:
   tap **Settings**, switch on **Allow from this source**, go back, and tap **Install**.
3. Open mighty_feed. It starts with one blog (dynomight.net) so you can look around.

**Adding blogs:** while reading a blog in your phone's browser, tap **Share → mighty_feed**.
You can also paste a blog's address under **Blogs** → *Add a blog*.

The app asks only for internet access. It doesn't need Google Play.

### Windows

1. Download the newest **`mighty_feed-…-windows.exe`** from the
   [Releases page](https://github.com/daijal/mighty_feed/releases) and put it wherever you like,
   for example on your Desktop.
2. Double-click it. Windows may show **"Windows protected your PC"**, because the program isn't
   signed with a paid certificate: click **More info**, then **Run anyway**. Your browser may also
   warn about an uncommon download; choose **Keep**.
3. mighty_feed opens in your browser. It keeps running quietly in the background (no window),
   also when you close the tab, and keeps fetching new posts. To stop it: **Settings → App info and updates → Quit mighty_feed**.
   Double-clicking it again just opens the page.

**If Windows blocks it and there's no "Run anyway"** (also not after *Properties → Unblock* or
*Run as administrator*): some Windows PCs refuse every program without a paid signature, for
example with Smart App Control on Windows 11. Start mighty_feed from its source code instead:

1. On the [Releases page](https://github.com/daijal/mighty_feed/releases), download **Source code (zip)**
   and unzip it (right-click → **Extract All**).
2. In the unzipped folder, right-click **`start-windows.bat`** → **Run as administrator**, and answer
   **Yes** when Windows asks whether to allow it. Double-clicking it normally is blocked the same way as
   the program. The first time, it installs Python (free) if it's missing; that takes a minute.
3. mighty_feed opens in your browser. Keep the black window open while you use it: closing it stops
   mighty_feed. Start it the same way next time.

### Mac and Linux

This version needs Python 3.9 or newer, which is free. (It also works on Windows, if you prefer it.)

1. Click the green **Code** button at the top of this page, then **Download ZIP**, and unzip it.
2. Start it:
   - **Mac:** double-click **`start-mac.command`**. The first time, macOS may refuse: right-click it,
     choose **Open**, then **Open** again. If it offers to install developer tools, click **Install** and wait.
   - **Linux:** run `python3 reader.py` in the unzipped folder.
   - **Windows:** double-click **`start-windows.bat`**. If Python is missing, it opens the download page:
     install Python, tick **"Add python.exe to PATH"**, then double-click again.
3. Your browser opens mighty_feed. Keep the small black window open while you read.

### Updating

- **Android:** the app tells you when a new version is out (you can switch that off in Settings).
  Download the new `.apk` and open it: Android installs it as an update and keeps all your data.
  To get updates automatically, add `https://github.com/daijal/mighty_feed` to
  [Obtainium](https://obtainium.imranr.dev/).
- **Windows:** download the new `.exe` and use it instead of the old one. Close the old one first.
- **Mac and Linux:** download the ZIP again and start the new copy. You can delete the old folder.

Your blogs and reading history are never stored inside the program, so updating never loses them.

## Using mighty_feed

| Page | What it shows |
|---|---|
| **Menu** | One card per blog, newest first, each with its latest few posts. How much each post shows is up to you: you pick a view the first time, and can change it under Settings → View (see below). |
| **Blogs** | All your blogs, grouped by how much you actually read them. Type to search. *Adjust priorities* shows every blog with its level (Pin, Normal, Picky, Bookmark) to change on one screen, sortable (A–Z, recently added, first added, latest post, level, or your taste). Below the list: add a blog, import or export your list (OPML), and check all blogs now. |
| **Muse's Pick** | At most seven recent posts you probably shouldn't miss, no more than two per blog. Deliberately short. |
| **Everything** | Every recent post in one list, for when you do want the firehose. Your filters still apply. The search box at the top finds any stored post by title, summary, blog name or tag. |
| **Saved** | Posts you saved with the heart (*Favourites*) or bookmarked (*Read later*), each with its own search box. Saved posts are kept even if you unsubscribe from the blog. |
| **Settings** | Your view, light or dark theme, accent colour, whether the Muse follows what you actually read or what you vote for; under *Advanced settings* a custom view, how often to check for new posts and an optional *Mark all as read* button; backups (automatic on the phone) and syncing with another device. |

**A blog's own page** (click its name) lists *all* its posts, including hidden ones with the reason
they're hidden. That's also where you add filters ("hide posts with *Open Thread* in the title"),
change the blog's level, or write your own note about it.

**Three views.** The first time you open mighty_feed, the Menu offers two: **Magazine** or **dynomight mode**.
The third, **List**, is under Settings → Advanced settings, which also adds it to Settings → View.

- **Magazine:** each blog's newest post large, with its summary and picture.
- **List:** one line per post, everywhere (Menu, Everything, Saved): the title, then *6d ago (7 min) ●*
  and, at the right end, the bookmark, heart and votes (in colour, unless you picked the grey colour
  scheme).
- **dynomight mode** (named after dynomight, whose request it was): one line per post on every page, no
  colours, a blog's posts hanging from a faint vertical line. The title on the left (regular weight; unread
  ones a shade brighter), *5d (26 min)* at the right. Point at the line and the read circle, bookmark,
  heart and votes appear just before the date; on a phone, tap the date to show them. The title opens the
  post. The Menu's *Last updated* sits at the right, the printer's marks are gone, and Muse's Pick is
  called **Chef's Choice** ("Fresh today. I'd start with these.").

**Pull to refresh:** on the Menu, at the top of the page, pull down further and let go (or, on a computer,
keep scrolling up past the top). A reload symbol spins while your blogs are checked, then the page
shows what's new.

**The read circle** shows how far you got: empty when you haven't started, a slice while you're
partway (at most 85% full), and full only at 100%: you reached the end of the post, or marked it read. Click it to mark a post read or unread; a short message confirms which.

**Advanced settings** (off by default, at the bottom of Settings) add a fourth view, **Custom**: start
from any of the three, then choose what each post shows (date, reading time, read circle, heart, read
later, votes) and what's around the posts (blog logos, pictures, preview cards, coloured symbols,
"Last updated", printer's marks, lines of summary). *Mark all as read* and how often to check blogs
live there too. Your custom view is saved with your other settings, so it's in your backups.

| | | |
|---|---|---|
| ![Choosing a view on first start](screenshots/8-pick-a-view.png) | ![List view](screenshots/9-view-titles.png) | ![dynomight mode with one post opened](screenshots/10-view-minimal.png) |
| ![dynomight mode on a phone: tap (5m) for the preview](screenshots/12-phone-preview.png) | ![Advanced settings: a custom view](screenshots/13-advanced-settings.png) | ![Choosing a view on a phone](screenshots/11-phone-pick-a-view.png) |

**On each post:**

- **The read circle** fills as you read; click it to mark the post read or unread. Posts you read to the end are marked automatically.
- **☆** saves it as a favourite.
- **Bookmark** keeps it for later.
- **↑ / ↓** tell the Muse "more like this" or "less like this". Vote down three posts from one blog
  that share a phrase, and it offers to hide that phrase for you.

**Mark all as read** is off by default, because it pulls toward treating your blogs as a backlog.
If it really makes reading nicer for you, turn it on in **Settings → Advanced settings**. A small link then appears above
each list; it asks before it marks anything, and afterwards you have a few seconds to **Undo**.

**Summaries and pictures** come from the posts themselves, not from an AI.

**Keyboard** (computer): `/` search · `g h` / `g m` Menu · `g b` Blogs · `g c` Muse's Pick · `g e` Everything ·
`g f` Saved · `g s` Add a blog · `Esc` back. In a post: `+` / `-` vote, `s` favourite, `l` read later,
`m` read / unread, `o` open the original.

## Your data and privacy

- **On the phone,** everything stays inside the app. It isn't copied to Google's cloud backup, so
  uninstalling the app deletes it. The easy fix: **Settings → Automatic backup → Choose a folder**.
  Pick a folder once (for example in Downloads, or one a cloud app copies off the phone), and the
  app saves a backup file there every week by itself, keeping the newest 3. Those files stay even if
  the app is uninstalled. You can also make one by hand: **Settings → Make a backup file**.
- **On a computer,** your data is in a folder called **`MightyFeed`** in your home folder, as plain
  files you can read, copy or move.
- **What a backup holds:** your blogs, settings, votes, read marks, favourites, read-later list and
  every post's title, date, summary and link. Not the articles' texts or pictures: after a restore,
  mighty_feed fetches the texts again from the blogs' feeds, and posts too old to be in a feed open on
  the blog itself. That keeps backup files at a few megabytes.
- **Backups move between versions:** a backup file from the computer can be restored on the phone,
  and the other way round (**Settings → Restore from a backup**).
- **Phone and computer side by side:** **Settings → Sync with another device → Make a sync file**, move
  the file over (email it to yourself, a cloud folder, a cable), then **Add from another device** there.
  It only adds blogs and saved posts that are missing; nothing is changed or removed.
- **What blogs can see:** pictures and blog icons load straight from each blog, just as when you visit
  it, so those blogs see your IP address.
- **Nothing else leaves your device.** mighty_feed only fetches your blogs and, on Android, asks GitHub
  once a day whether there's a new version (you can switch that off).

## Questions

**A blog shows no new posts.** Open the blog's page in mighty_feed: it says what went wrong. Some
sites, such as the Red Hand Files, have switched off their feed. Then there's nothing to fetch, and
you can only read them on their website. If you subscribed with a post's address, try the blog's
home page instead.

**Is my copy genuine?** Official copies come only from the
[Releases page](https://github.com/daijal/mighty_feed/releases). Every Android release is signed with
the same key, whose certificate fingerprint (SHA-256) is:

```
BD:F9:6F:DB:7A:69:D7:46:43:E4:7A:27:28:B5:41:21:40:09:C3:56:EF:03:A6:2E:03:68:74:41:D3:DE:A4:9B
```

Apps such as [AppVerifier](https://github.com/soupslurpr/AppVerifier) can check it. Android also refuses
to install an update signed with a different key.

**Can I use the computer version from my phone?** It only listens to the computer it runs on, because
it has no passwords. To read on a phone, run it on an always-on computer and reach it through something
private such as [Tailscale](https://tailscale.com/) (`python3 reader.py --host 0.0.0.0`). Don't expose it
to the open internet. Or simply use the Android app.

**Found a bug or have an idea?** [Open an issue](https://github.com/daijal/mighty_feed/issues).
For security problems, please follow [SECURITY.md](SECURITY.md) instead.

## More pictures

| | |
|---|---|
| ![Light theme](screenshots/2-today-light.png) | ![Reading a post](screenshots/3-reader.png) |
| ![Blogs, grouped by how much you read them](screenshots/4-blogs.png) | ![Saved: favourites and read later, with a search box](screenshots/5-saved.png) |
| ![A blog's page, with its level and filters](screenshots/6-blog-page.png) | ![On a phone](screenshots/7-phone.png) |

## For developers

**Layout.** `reader.py` is the whole computer version: one Python file, standard library only, no
`pip install`. `static/` is the one UI, shared by everything. `android-app/` wraps it with
[Capacitor](https://capacitorjs.com/): `src/engine.js` ports the feed parsing and sanitising from
`reader.py`, and `src/device.js` answers the same `/api/*` requests on the phone (IndexedDB and native
HTTP). `app.js` talks to whichever is present through one `backend` object. `demo/` builds the
browser-only demo and retakes these screenshots (`node demo/screenshots.js`).
Why things are the way they are: [DESIGN.md](DESIGN.md). Plan and status: [BUILD_PLAN.md](BUILD_PLAN.md).
Making a release: [RELEASING.md](RELEASING.md).

**Command-line options** (computer version): `--port 8765`, `--data <folder>`, `--host 127.0.0.1`,
`--no-browser`, `--no-refresh`, `--no-seed`.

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

Usable with the keyboard throughout, with a "Skip to content" link, labelled buttons that announce
whether they're on, larger tap areas on touch screens, and a light theme. Checked with axe-core in
both themes, but not yet with a real screen reader. Reports are welcome.

## Licence

mighty_feed is free software under the [MIT License](LICENSE). You may use, copy, change and share it,
including in other projects, as long as you keep the copyright and licence notice.
