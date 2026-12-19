# Design notes

Source: dynomight, *Feed readers have colossal screaming design issues*, Dec 2026,
<https://dynomight.net/feed-readers/>. Quotes below are from that post. Everything
else is my interpretation: first-pass calls made overnight without you, meant to be
argued with.

## Visual design update (Dec 15)

Dark, terminal-flavoured look from the user's mockup: monospace chrome, serif headlines, one purple accent, logo in the top bar. (A subscriptions sidebar was tried and removed.) Accent colour is a setting: purple by default, six others. Tabs renamed: Home → Today, Chef's choice → Muse's Pick. Home's subtitle rotates through the user's slogans. The mockup's "3 new" per blog was left out on purpose (1st law). Light mode was dropped for now.

## Masthead, fonts and print marks (Dec 17)

The `> mighty_feed` text logo became the dot-and-chevrons wordmark (inline SVG, so the light theme can switch its white ink to dark).
Page headings use Courier Prime Bold, the sentence under them Source Sans 3, and dates, timestamps, reading times and the search
placeholder Courier Prime Regular. All three are bundled in `static/fonts/` with their licences; the rest of the app keeps its system fonts.
Small printer's marks are decoration only: a colour strip beside the logo (shown only where the tabs already fit
beside it) and the same registration target, alone and centred, at the foot of the page. The Android app also shows
printer's crop marks in the four corners of the page (`android-app/src/device.css`).
Tabs, cards, outlines, post actions and header height are unchanged.

## Three views, dynomight mode, Advanced settings (Dec 17)

A reader asked for much less on each post: only "post title (5m)", everything else on hover. The old
*Home layout* setting became **View** with three choices, Magazine, List and dynomight (named after
dynomight, whose request it was; the stored keys stay `cards`, `titles`, `minimal`), offered once on Today
the first time (and to existing users once, after updating) and always under Settings.
dynomight mode: Muse's Pick is renamed **Chef's Choice** (the name dynomight's post uses), with a chef's subtitle "Fresh today. I'd start with these."; only in the named mode, not a Custom view started from it. No colours on symbols; every list is titles only; blog avatars, card boxes and the printer's marks are gone; read posts still
change colour. The rest of a post is in a **preview card** (blog, date, length, opening lines, all buttons, no
picture). On a computer it's a **pop-up**: pointing at the *title* (not the empty part of the row) for 300ms
fades a card in under it, over the list, so nothing moves; near the bottom of the window it opens above the
title instead. It stays while the pointer is on the title or the card (so the buttons can be clicked) and
closes 180ms after it leaves both. History: an in-place version pushed the posts below down, then scrolled
the page to keep the posts under the pointer still when it closed; the user dropped both after weighing where
the reader's eyes are: the page shouldn't change shape because of where a pointer happens to rest. On touch
screens tapping the title (or its *(5m)*) opens and closes it *in place* (a floating card would cover other
posts and need its own way to close), and the post opens from the preview's text or its *Open →* link: two
taps to read, the user's choice, so a title tap is always safe to explore. With a mouse or keyboard the title
still opens the post directly. The card lives inside its row, so Tab reaches its buttons in order.

**Advanced settings** keep the three views as the whole story for most people. Turned on, they add a fourth
view, Custom: a profile in `prefs.custom` (so it's in backups and sync files like every setting) that starts
from one of the three presets and switches pieces on or off: date, reading time, read mark, heart, read later,
votes, blog logos, pictures, preview cards, coloured symbols, "Last updated", lines of summary, printer's marks.
*Mark all as read* and the refresh interval moved there; whoever had Mark all on sees Advanced turned on.

**Less text on post lines**: ages read "3d" (full date in the tooltip) and reading time "7m"; the post page keeps
"7 min read". On phones date, length, read circle and the four buttons share one line at full 44px tap size,
also beside pictures (the date line moves under a small picture, at full width).

**Settings** keeps everyday choices open; *Shortcut keys*, *Your data*, *Create backups* (with Restore),
*Sync with another device* and *App info and updates* are titles that open on click.

**Accent colours in light mode** are picked by hand, not made by mixing the dark-mode colour with black, which
turned the purple a greyish plum. Two tones per colour, both muted: filled shapes (selected tab, main buttons)
use a soft pale one (LIGHT_FILLS) with black text on it (contrast 9–12); accent text (dates, links, labels)
and the read circle use a darker one (LIGHT_ACCENTS) that still reads at 4.6:1 on the page. The pink, green
and red symbols are calmer in light mode than in dark mode.

**Read circle** (replaces the tick and the words "Read" / "Resume · 40%", which crowded the buttons off phone
screens): an empty ring, a slice for how far you got, capped at 85% so "almost" never looks like "done", and a
full disc only at 100% (end reached, where the last 3% counts, or marked read). "Read" itself moved from 90% to
100% to match, so the circle and the read/unread toggle never disagree; pinned blogs and Mark all as read follow it.

## The six laws → what the app does

| Law (from the post) | Implementation | Trade-off I accepted |
|---|---|---|
| 1. No unread counts | No counts anywhere, not even per blog. Blogs show "posted 3d ago". Read posts change colour but stay put. | You can't tell at a glance *how many* new things a blog has. The post calls this "removing information", on purpose. |
| 2. No flat list of all recent posts | Home is the post's "hybrid": blogs sorted by latest post, last N posts each. The firehose exists (Everything) but is never the default. | A blog that posts 20 times a day still shows only 3 titles. That's the intent, but you might miss things. |
| 3. Avoid difficult/annoying choices | Four levels instead of subscribe/unsubscribe; unsubscribing nudges toward "Bookmark". Filters are *suggested* ("You've voted down 3 posts … with 'Open Thread' in the title. Hide those?"), never required. | Suggestions only come from down-votes, so people who never vote never see them. |
| 4. As engaging as the user wants | Settings slider: "What I actually read" ↔ "What I say I want (↑/↓ votes)". It starts in the middle, as the post suggests. | The slider only matters once there's data; at first it does nothing visible. |
| 5. Make good trade-offs | See the per-feature notes below. | — |
| 6. Offer different trade-offs | Home (hybrid), Blogs (buckets + search), Chef's choice (algorithmic, small), Everything (firehose), per-blog pages (complete). | Five views is more surface area than the post may have wanted. |

## Decisions I made that you may want to revisit

1. **Home sorts by the latest *visible* post, not the latest post.** The post's complaint
   was that noisy blogs "are still constantly jumping to the top to show stuff I don't
   care about." Once you filter Alice's Open Threads, a new Open Thread no longer
   bumps Alice up.
2. **The algorithm never reorders Home.** It only (a) hides posts on *Picky* blogs,
   (b) hides posts on *Normal* blogs you've stopped reading (the "Rarely read" bucket),
   (c) fills Chef's choice, and (d) adds a small "● maybe this" hint in Blogs. This
   follows "keep everything in a predictable place" over "promote stuff we'd like".
   Arguably it's too timid, and the post says to "default to having an algorithm
   gently move things around".
3. **Hiding is conservative, like a spam filter.** A post is hidden by the model only
   if there's some evidence (≥3 weighted observations on its features) *and* the score
   is low. Anything you've opened or voted up is never hidden. Rule filters, by contrast,
   always apply.
4. **The model is deliberately dumb**: naive-Bayes-style counts over blog, title words,
   blog+title word and blog+title bigrams, length bucket, and tags. Explicit signal =
   ↑/↓ votes. Implicit signal = how far you scrolled (≥60% = liked, <15% = bounced), plus a
   weak "not for me" for posts left unopened for 3+ weeks on blogs you do read.
   The post argues the problem is "vastly easier" than spam filtering. I haven't
   checked that against real reading data.
5. **Buckets** (Read often / sometimes / rarely) come from recency-weighted reading
   (30-day half-life-ish decay). A blog changes bucket only after the new bucket has
   held for 7 days ("slooooowly update"). New subscriptions can't fall into "rarely"
   for 14 days.
6. **Four levels** (the post says "3-4 options at most"). I dropped "occasionally show me
   everything batched together" and "dusty secondary tab". Those would need a scheduler
   and another view, and I wasn't sure they'd earn their place.
7. **Rules are four simple kinds**: title contains, fewer than N words, more than N
   words, tagged X. Rules can be per blog or global. There's no AND/OR or regex, following
   the post's warning about "ultra-severe constraints … on simplicity".
8. **Reading position** is stored as a fraction of the article's height, restored on
   open and again after images load. Finishing (reaching the end) resets it, so the post
   reopens at the top.
9. **Footnotes**: any in-article link to `#id` whose target exists in the article gets a
   popover on click (and on hover, where hover exists). This doesn't depend on the blog's
   markup conventions. Links to `#id` with no target open the original page at that anchor.
10. **Feed content is sanitised on the server** with an allowlist (no scripts, styles,
    SVG, iframes, or event handlers; iframes become links). The page also sends a strict
    CSP, so even a sanitiser bug can't run feed scripts.
11. **No multi-device sync**, as the post suggests ("Worry about it later"). The data
    folder is the sync unit if you want to copy it somewhere.
12. **Local app, not a hosted service**, per your choice. Browsers can't fetch most feeds
    directly (CORS), so some server is unavoidable. This one is about 850 lines of stdlib Python.

## Visual design (added 15 Dec)

- **Look:** warm paper background, ink-dark serif headlines, sans-serif metadata, one muted green
  accent, rounded cards with soft shadows, and a dark mode. System fonts only, so nothing loads from
  font CDNs and it works offline. The aim was a magazine or newsletter feel without
  attention-grabbing devices: no badges, no red, no motion beyond small hover states.
- **Substack-like posts:** title, a one-to-three-line summary, a cover thumbnail, then quiet metadata
  (date · reading time · resume point). On Home only the newest post per blog gets the large
  treatment, so a blog that publishes a lot still takes up one card.
- **Summaries are extractive, not generated.** Subtitle/description if the feed provides one
  (as Substack's does), else the first paragraph that isn't boilerplate ("Subscribe now", captions,
  quotes, headings). This is cheap, needs no AI, and never puts words in an author's mouth. But
  first paragraphs are often weak summaries: dynomight-style openings work, "Housekeeping
  notes:" openings don't. A real summariser (a local model, say) could be added later as an
  opt-in. I left it out because it would add a dependency and a cost, and the
  summary would no longer be the author's own words.
- **The reader** shows the summary as a subtitle (dek) under the title, but only when it isn't just
  the first paragraph repeated. A thin progress line runs along the top.
- **Titles-only layout** stays available (Settings), for those who find images and summaries noisy.
  That's the 6th law again.

## How Chef's choice works

1. **Candidates:** posts from the last 21 days that you haven't opened, from blogs not set to
   Bookmark, and not hidden by a filter or by Picky.
2. **Score:** each candidate gets a 0–100% "you'll probably like this" estimate from the small
   model described in decision 4. It learns from your votes (↑/↓), from how far you read posts
   (≥60% scrolled counts as liked; opened but closed within the first 15% counts against), from
   favourites (★ counts as liked), and weakly from posts you left unopened for 3+ weeks on blogs
   you otherwise read. The settings slider sets how much your votes count against your reading.
3. **Selection:** keep candidates scoring ≥55%, best first, at most 2 per blog, at most 7 in all.
   With little data it can be empty, which is shown honestly rather than padded.

What the features are: which blog, words in the title, title words *for that blog* (so "Open
Thread" from Alice is learned separately from "Open" elsewhere), word pairs in the title, post
length (short/medium/long), and the post's own tags. Early on the blog itself dominates, so
Chef's choice mostly means "unread recent posts from blogs you actually read". It gets more
specific as you vote. It does **not** read post bodies, know your other subscriptions' popularity,
or use anything outside your own data folder.

## Favourites (added 15 Dec)

A star on every post; a Saved view; Markdown export. Saved posts are exempt from pruning and from
unsubscribe clean-up, and never hidden by filters or Picky. Saving counts as a "liked" signal for
the model, since favouriting something usually means you value it. That's an assumption: if
you mostly save things to read *later*, it slightly over-weights them.

## Known gaps / not verified

- **Tested only against dynomight.net and synthetic fixture feeds.** The build
  environment's network blocked other sites. Expect odd feeds to need fixes.
- The **phone share-target** (PWA manifest) is untested. It needs the server
  reachable from the phone and the app installed from that origin.
- **Equations**: MathML renders; raw LaTeX (`$…$`) in feeds is shown as text.
  Inline SVG is stripped for safety, so SVG charts embedded inline won't show.
- **Paywalled stubs**: the reader suggests a "fewer than N words" filter after ≥4 down-votes
  on short posts, but it doesn't detect paywalls as such.
- Large subscriptions (hundreds of blogs, tens of thousands of posts) haven't been
  load-tested. Everything is loaded into the browser at once, which is fast up to some size.
- No login. Keep it on `127.0.0.1` unless it's behind something that adds auth.

## Open questions (yours to decide)

- Do summaries make Home feel like a "menu of delightful options", or more like a wall of text?
  (Fewer posts per blog, e.g. 2, might help.)
- Is "fade old posts" calming, or just low-contrast?
- Should Chef's choice be at the top of Home instead of a separate tab?
- Should the ↑/↓ arrows be visible all the time (currently hover-only on desktop, always on touch)?
- Should Chef's choice say *why* it picked each post (e.g. "you read 4 of Alice's last 5")?

## Accessibility pass (Dec 15)

- Checked every page with axe-core 4 in both themes: no violations left (the remaining ones were an unlabelled filter dropdown, a logo label that didn't match its visible text, and an empty table header in the demo's sample post).
- Heart (favourite), read-later and vote buttons keep small icons but have a 34px tap area, 44px on touch screens.
- Button names stay constant ("Favourite", "Read later", "Vote up", "Vote down"); `aria-pressed` says whether they are on, which is how screen readers expect toggle buttons to work.
- A "Skip to content" link appears on the first Tab press and moves focus to the page content.
- Dates and reading times are slightly larger and brighter; the quiet icons use `--muted` instead of `--faint`.
- Settings → Theme: Dark (default), Light, or Match my device. In light mode the accent colours are darkened so links and buttons stay readable.
- Not done: testing with a real screen reader (NVDA, VoiceOver, TalkBack). Automated checks catch perhaps a third of real problems.

## Mark as read / unread (Dec 15)

- A tick button on every post and in the reader (key `m`). Read posts turn grey and show "Read"; nothing is counted, so this doesn't bring back unread counts (1st law).
- Marking unread forgets the reading position and stops the open post from marking itself read again.
- A manual "mark as read" on a post you never opened is stored with `manual: true` and ignored by the preference model and the blog buckets: clearing something away isn't the same as liking it.
- Open question: a "mark all from this blog as read" button. Left out for now; it pulls toward inbox-zero thinking.

## Mark all as read is a setting (Dec 16)

- Off by default. Settings → "Show “Mark all as read” above lists". Turning it on first shows a short warning: "Only turn this on if you’re really sure it makes reading more enjoyable for you. It shouldn’t feel like a backlog 🩷" (the post's "marking all of Alice's posts read" cycle). Cancel leaves it off.
- When on: a small, muted link above Today, Muse's Pick, Saved, Everything and each blog's page. It asks "Mark N posts as read?" before acting, and offers Undo for 8 seconds, with the seconds left shown next to the button ("Undo 5"). Bulk marks are `manual: true`, so they teach the model nothing.

## Automatic backups on the phone (Dec 16)

- The problem: the app's data lives only inside the app (Google's cloud backup is off on purpose), and people forget to make backup files. Uninstalling, "Clear storage" or a new phone then loses everything.
- The fix: Settings → Automatic backup. The user picks a folder once with Android's folder picker; the app keeps permission to write there. Once a week (checked when the app opens or comes back to the front) it saves a full backup file named `mighty_feed-auto-backup-YYYY-MM-DD-HHMM.json` and deletes older files with that prefix beyond the newest 3. Nothing else in the folder is touched.
- Files in a user-chosen folder survive uninstalling. A folder synced by a cloud app also survives losing the phone, without the app itself sending anything anywhere.
- A failed backup is shown in Settings and retried a day later. Restoring uses the normal "Restore from a backup".
- v1.0.3 crashed the app right after choosing a folder: the whole backup (tens of MB with 100+ blogs) was built as one string and passed to Android in one go, and Android killed the page for using too much memory. Since 1.0.4 backups (automatic and by hand) are written in pieces of at most 256K characters, and the attempt is saved before it starts, so a backup can never crash the app on every start.
- Not chosen: Android's Google Drive backup (sends reading data to Google; opt-in switch possible later), and reminder nags.
- Since 1.0.5 backups hold links, not article texts (Dec 17). Texts and pictures made backups tens of MB; they belong to the blogs and can be fetched again. A backup keeps every post's title, date, summary and link, plus all the reader's own data. After a restore the app forgets each feed's "unchanged since" marker and refreshes, so texts still in the feeds come back; older posts show a note and the "Original ↗" link. Restoring on the same device keeps texts it already has. Old backups that do contain texts still restore them.

## Today stays put while you read (Dec 17)

- The problem: Today shows the newest few posts per blog, and Muse's Pick leaves out posts you've read. If new posts arrived while you were reading (the app checks in the background), going back showed a different Today, and the post you were reading could be gone.
- The fix: Today and Muse's Pick keep showing the same posts, in the same order, when you come back from a post or when new posts arrive in the background. They update when you open them again from the menu, or when the Android back button takes you to the top of Today.

The logo keeps its purple whatever the accent: in dark mode a white dot and purple », in light mode a purple dot and grey ». With the grey accent the » turns grey, and in light mode the dot takes the wordmark's ink. In light mode the colour picker shows each colour as light mode uses it (the pale tone).

**Dark mode background** is a soft near-black, #111015 (was #07060a), with surfaces #17161c / #201e27; the Android app and browser bar use the same colour.

## Menu, and one Blogs tab (Dec 19)

- Today → **Menu**, heading "On the menu". "Today" promised freshness, but the page is the post's hybrid view: every blog with its last few posts, however old. The post's phrase for what it should feel like is "a delightful menu of options", and dynomight mode already has Chef's Choice. The address stays `#/home`. Muse's Pick keeps its name for now; it should get one that fits the Menu.
- Subscriptions joined **Blogs**: the bucketed list first; *Adjust priorities* turns it into every blog with its four levels (Pin, Normal, Picky, Bookmark), sortable, on one screen (the post: "all the levels for all subscriptions can be seen and adjusted from a single screen"). Add a blog, import/export and *Check all blogs now* sit below the list. `#/subs` still works and lands on *Add a blog*.
