# Making a release

Plain-language steps for the owner. Claude (or anyone helping) can do the technical parts.

## One-time setup

### 1. Make the signing key (about 10 minutes; easier on a computer)

The Android app must be signed with a secret key. Every update must use the **same** key, so
it must never be lost. GitHub creates it; it is locked with a password that only you know.

1. **In 1Password:** create a new *Password* item called "MightyFeed signing key". Let 1Password
   generate the password: 32+ characters, letters and digits only (no symbols, so it pastes cleanly).
2. **On GitHub:** open the repository → **Settings** → **Secrets and variables** → **Actions** →
   **New repository secret**. Name: `ANDROID_KEY_PASSWORD`. Secret: paste the password. **Add secret**.
3. Open the **Actions** tab → **Create signing key** (left side) → **Run workflow** → **Run workflow**.
   Wait about a minute until it has a green tick, then click on that run.
4. At the bottom, under *Artifacts*, download **mightyfeed-signing-key**. It's a .zip with one
   text file inside.
5. **In 1Password:** attach that .zip file to the "MightyFeed signing key" item. That item, password + file,
   is your backup. Also note the *Certificate SHA-256 fingerprint* shown on the run's page there.
6. Open the text file and copy **all** of its text (one long line). On GitHub, add another secret:
   Name `ANDROID_KEYSTORE_BASE64`, Secret: paste the text.
7. Back on the run's page, delete the download (bin icon next to it). Otherwise it disappears by
   itself after a day.

The workflow refuses to run again once `ANDROID_KEYSTORE_BASE64` exists, so a key can't be replaced by accident.

### 2. Switch on two safety features (1 minute)

Repository → **Settings** → **Advanced Security**, then turn on:
- **Private vulnerability reporting** (lets people report security problems privately; SECURITY.md points there)
- **Dependabot alerts** (GitHub warns if a building block we use has a known problem)

## Each release

1. The version number lives in two places, kept equal: `android-app/package.json` → `"version"` (e.g. `1.0.2`) and `VERSION` near the top of `reader.py`. The release build stops if they differ from the tag.
2. On GitHub: **Releases** → **Draft a new release** (on a phone: **Releases**, then the **…**
   or **Draft a new release** button).
   - **Choose a tag** → type `v1.0.1` → tap **Create new tag: v1.0.1 on publish**. Target: `main`.
   - Title: `mighty_feed v1.0.1`. In the description, write a few lines on what's new, if you
     like (e.g. "Back button now goes to Today first"). The build adds the download steps and the
     certificate fingerprint underneath.
   - Tick **Set as a pre-release**, then **Publish release**.

   This starts the **Build** workflow. About 10 minutes later the signed `.apk`, the Windows
   `.exe` and SHA256SUMS.txt appear on the release. If the build fails (for example, the tag
   doesn't match the version in package.json), the release stays without files: delete it
   and its tag, fix the problem, and publish again.
3. Install it on your phone (and try the `.exe` on a Windows computer if you have one). When happy: open the release on GitHub → **Edit** → untick
   **Set as a pre-release**, tick **Set as the latest release** → **Update release**. Only then do
   the app's "new version available" notice and Obtainium see it.

The first time, add the certificate fingerprint to README.md (section *Android*, "Is my copy genuine?").

## Not signed on Windows

The `.exe` isn't code-signed (certificates cost money every year), so Windows shows a
"Windows protected your PC" warning the first time; README explains *More info → Run anyway*.
Some PCs (for example Windows 11 with Smart App Control on) block it outright, with no way past; README
then points to `start-windows.bat` from the source code, run as administrator. Signing would fix both.
SignPath.io offers free code signing to open-source projects that apply. Revisit if many people use it.
