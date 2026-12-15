# Design notes

Source: dynomight, *Feed readers have colossal screaming design issues*, Dec 2026,
<https://dynomight.net/feed-readers/>. Quotes below are from that post. Everything
else is my interpretation: first-pass calls made overnight without you, meant to be
argued with.

## The six laws → what the app does

| Law (from the post) | Implementation | Trade-off I accepted |
|---|---|---|
| 1. No unread counts | No counts anywhere, not even per blog. Blogs show "posted 3d ago". Read posts change colour but stay put. | You can't tell at a glance *how many* new things a blog has. The post calls this "removing information", on purpose. |
| 2. No flat list of all recent posts | Home is the post's "hybrid": blogs sorted by latest post, last N posts each. The firehose exists (Everything) but is never the default. | A blog that posts 20 times a day still shows only 3 titles. That's the intent, but you might miss things. |
| 3. Avoid difficult/annoying choices | Four levels instead of subscribe/unsubscribe; unsubscribing nudges toward "Bookmark". Filters are *suggested* ("You've ☹-ed 3 posts … with 'Open Thread' in the title. Hide those?"), never required. | Suggestions only come from ☹ ratings, so people who never rate never see them. |
| 4. As engaging as the user wants | Settings slider: "What I actually read" ↔ "What I say I want (☺/☹)". It starts in the middle, as the post suggests. | The slider only matters once there's data; at first it does nothing visible. |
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
   is low. Anything you've opened or ☺-ed is never hidden. Rule filters, by contrast,
   always apply.
4. **The model is deliberately dumb**: naive-Bayes-style counts over blog, title words,
   blog+title word and blog+title bigrams, length bucket, and tags. Explicit signal =
   ☺/☹. Implicit signal = how far you scrolled (≥60% = liked, <15% = bounced), plus a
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

## Known gaps / not verified

- **Tested only against dynomight.net and synthetic fixture feeds.** The build
  environment's network blocked other sites. Expect odd feeds to need fixes.
- The **phone share-target** (PWA manifest) is untested. It needs the server
  reachable from the phone and the app installed from that origin.
- **Equations**: MathML renders; raw LaTeX (`$…$`) in feeds is shown as text.
  Inline SVG is stripped for safety, so SVG charts embedded inline won't show.
- **Paywalled stubs**: the reader suggests a "fewer than N words" filter after ≥4 ☹
  on short posts, but it doesn't detect paywalls as such.
- Large subscriptions (hundreds of blogs, tens of thousands of posts) haven't been
  load-tested. Everything is loaded into the browser at once, which is fast up to some size.
- No login. Keep it on `127.0.0.1` unless it's behind something that adds auth.

## Open questions (yours to decide)

- Do summaries make Home feel like a "menu of delightful options", or more like a wall of text?
  (Fewer posts per blog, e.g. 2, might help.)
- Is "fade old posts" calming, or just low-contrast?
- Should Chef's choice be at the top of Home instead of a separate tab?
- Should ☺/☹ be visible all the time (currently hover-only on desktop, always on touch)?
