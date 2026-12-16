# Security

mighty_feed shows content from blogs you don't control, so a way for a feed to run
code, read your data or reach other sites would be a real problem. Reports are welcome.

**To report a problem privately**, use GitHub's
[private vulnerability reporting](https://github.com/daijal/mighty_feed/security/advisories/new)
for this repository. Please don't open a public issue for it.

Only releases from <https://github.com/daijal/mighty_feed/releases> are official. The Android app's
signing certificate fingerprint is listed in the [README](README.md#questions).

## What is defended

- Feed content is sanitised with an allow-list in both versions (`reader.py`, `android-app/src/engine.js`):
  no scripts, styles, frames, forms, event handlers or `javascript:` links. A strict
  Content-Security-Policy blocks scripts even if the sanitiser misses something.
- The computer version only listens on `127.0.0.1` by default and refuses requests from other web pages.
- The Android app asks only for internet access, excludes its data from Android's cloud
  backup, and opens links in your browser, not inside the app.
- Backup files are checked and sanitised again when restored, since they could come from anyone.

## Checked automatically

Every change runs tests with hostile feed content, dependency audits (npm audit, pip-audit),
Python and workflow security linters (bandit, zizmor), Android Lint and GitHub's CodeQL scan. See
[For developers](README.md#for-developers) for the list and how to run each one.
