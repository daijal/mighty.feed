# MightyFeed: build plan for the next stage

Written 2026-12-15 at the end of the first build session, as a handover for a fresh session.
Read this together with **README.md** (what exists, how it is used) and **DESIGN.md** (why each
design choice was made). The owner is non-technical and often on an Android phone: explain in
plain language, step by step, and ask before anything outward-facing.

## Progress (updated 2026-12-15, second session)

Stage 1 is built, on the branch `claude/android-app` (pull request):
- `static/app.js` sends every `/api/*` call through one `backend` object; the app supplies
  `window.MF_BACKEND` from `android-app/src/device.js` (IndexedDB + Capacitor native HTTP).
  The feed engine and sanitiser are ported to `android-app/src/engine.js`; tests in
  `android-app/test/` (33 cases, run in Chrome). Same ids as reader.py, so data moves between versions.
- New in both versions: one-file **backup / restore** (Settings), a "Source code on GitHub" footer link.
  The Python sanitiser now drops `name` on non-links and is idempotent (re-sanitising on restore).
- Capacitor 9, no extra plugins; one small native plugin (`MightyFeedPlugin.java`) for links in the
  system browser, "save as", and the share target. App id `io.github.daijal.mightyfeed` (owner approved).
- Stage 2 (Windows) is built too: PyInstaller one-file `mighty_feed.exe` (console window kept), icon
  `packaging/windows/mightyfeed.ico`; reader.py finds `static/` inside the bundle (`sys._MEIPASS`).
- Workflows: `.github/workflows/build.yml` (tests; test .apk and .exe on PRs; signed .apk + .exe as one
  **pre-release** on `v*` tags) and `create-signing-key.yml` (run once by the owner; key locked with a 1Password password).
  Owner's steps: RELEASING.md.
- Not verified yet: the Gradle build itself (no Android SDK in the sandbox; CI is the first build) and
  everything on a real phone.

## Where things stand

- Repo: `github.com/daijal/mighty_feed` (public, MIT licence, copyright "daijal").
- Computer version: `reader.py` (Python 3.9+, standard library only) serves `static/` (vanilla JS,
  no build step) on 127.0.0.1:8765. Data in `~/MightyFeed` (or a legacy `data/` folder next to
  `reader.py`). Double-click starters: `start-windows.bat`, `start-mac.command`.
- Demo: `demo/build_demo.py` inlines `static/` + a fetch shim + invented sample blogs into
  `demo/dist/index.html` (git-ignored). Published as a public claude.ai artifact:
  https://claude.ai/artifact/S2qVYGrPxdLk6EihxsnBDg. Its owner may edit it from inside the page:
  before republishing, read it and carry any in-page edits back into `static/`.
- Tests: `python3 -m unittest test_reader` (feed parsing, sanitising, summaries).
- Design rules (keep them): no unread counts; Today is grouped by blog, never a flat firehose by
  default; Everything is the optional flat list; nothing reorders Today by algorithm; votes and
  "mark as read" without opening never count as liking. Dark terminal look, purple accent by
  default (8 accents, light theme), monospace headings, serif post titles. Tabs: Today, Blogs,
  Muse's Pick (`#/chef`), Everything, Saved, Subscriptions, Settings. Footer: "A feed reader for
  the independent web".

## Decisions already made by the owner

- **Android app as an `.apk` on GitHub Releases.** Google Play only "if this gets popular" ($25
  fee, 12 testers × 14 days for new personal accounts; check current rules then). F-Droid is a
  possible free later channel.
- **No relay server.** The owner doesn't want others depending on them. A native app is exempt
  from browser CORS, so it fetches feeds directly.
- **No sync for now.** Ship a **backup / restore file** (everything: blogs, notes, levels,
  categories, stars, read later, read state, votes, reading positions, filters, settings).
  Possible later: sync with the computer over home Wi-Fi.
- **Windows `.exe`** of the computer version with Python bundled, so users needn't install Python.
- Not Termux. Not a public CORS proxy.

## Stage 1: Android app (Capacitor)

1. **Share the UI.** Keep `static/` as the one UI. Split `app.js` so that all `/api/*` calls go
   through one data layer with two implementations:
   - *server mode* (today: `fetch` to `reader.py`), unchanged for the computer version;
   - *device mode* for the app: feeds fetched with Capacitor's native HTTP (no CORS), state in
     IndexedDB (or Capacitor Preferences + Filesystem for post HTML).
   The demo's fetch shim (`demo/build_demo.py`) is a working example of answering the same API
   in the browser.
2. **Port the feed engine from `reader.py` to JS:** feed discovery from a site URL (`<link
   rel=alternate>` + common paths), RSS/Atom/RDF parsing (DOMParser), summary extraction
   (subtitle → first real paragraph), cover images (media tags → first real image), blog
   description from the site's meta tags, OPML import/export (keep `mightyfeedLevel`,
   `description`, `category`), keep-300-posts pruning that never drops saved/read-later posts,
   hourly refresh while the app is open (and on resume).
3. **Sanitiser in JS, at least as strict as the Python one:** allow-list of tags/attributes;
   no scripts, iframes, forms, event handlers, `javascript:` URLs, inline styles; wrap tables;
   strict Content-Security-Policy in the app's `index.html`; links open in the system browser.
   Port the existing hostile-input cases from `test_reader.py` and add more. The test inputs
   are inert text; never execute them.
4. **Android integration:** share target ("share a blog's URL to MightyFeed" subscribes);
   backup/restore and OPML via the system file picker / share sheet; app icon from
   `static/icon.svg` (purple RSS mark on #07060a); dark status bar.
5. **App settings:** only the INTERNET permission; `android:allowBackup="false"` (our own backup
   file instead of Google Drive auto-backup); no analytics, ads or crash reporting.
6. **Build on GitHub Actions** (the dev sandbox likely can't download the Android SDK):
   - workflow builds a signed release `.apk` on a version tag (`v1.0.0`) and attaches it to a
     GitHub Release; pin actions by commit SHA; minimal `permissions:`.
   - signing keystore generated once, stored as encrypted repo secrets (never committed); the
     owner keeps an offline backup. Publish the certificate's SHA-256 fingerprint in README so
     users / Obtainium / AppVerifier can verify.
   - if pushing `.github/workflows/` is refused from the session, tell the owner what to click.
7. **Updates:** version bump → tag → Release. Add an in-app "new version available" notice
   (checks GitHub's latest release; can be turned off). Mention Obtainium in README.
8. **Docs:** README install section for Android (allow installing from the browser, how to
   verify the fingerprint); `SECURITY.md` pointing to GitHub's private vulnerability reporting
   (no personal email); note that only `github.com/daijal/mighty_feed` releases are official.
9. **Dependencies:** as few as possible, exact versions, lockfile committed, Dependabot alerts on.

Testing: the session can test the UI and data layer in Playwright with a phone viewport and a
mocked native HTTP layer, using local fixture feeds (outbound network is restricted). The owner
is the first real-device tester; expect a round of fixes.

## Stage 2: Windows `.exe` of the computer version

- Bundle `reader.py` + `static/` with an embedded Python (e.g. PyInstaller, or the official
  embeddable Python zip) on a GitHub Actions Windows runner; attach to the same Releases.
- Double-click starts it and opens the browser; keep the console window (closing it stops the
  server) or add a tray icon later.
- Unsigned `.exe` files trigger Windows SmartScreen ("Windows protected your PC" → More info →
  Run anyway). Document this; code-signing certificates cost money, decide later.
- Optionally the same for macOS (unsigned apps need right-click → Open).

## Owner's to-do list (non-technical)

- Keep the signing-key backup safe once it exists.
- Install the first `.apk` and report what looks or works wrong (screenshots welcome).
- Decide later: Play Store, F-Droid, Wi-Fi sync, renaming Today/Everything to clearer names
  (suggested: "By blog" / "All posts"), images-only-on-tap privacy setting.
