# Building and releasing Alexandria

## Local builds

From `<project>/app`:

```
npm ci
npm run dist:win     # Windows per-user NSIS installer + portable executable in app/dist/
npm run dist:mac     # macOS arm64 + x64 DMGs in app/dist/ (run on a Mac)
```

The Windows installer installs per-user with no administrator prompt, lets you choose an install folder or parent folder (refusing archive folders or non-empty non-Alexandria targets), registers Alexandria in Explorer's "Open with" menu for `.epub` and `.pdf` without hijacking existing default apps, and removes only its own application files and updater cache on uninstall or upgrade so user files and archives are never touched. Passing `/NOASSOC` skips file-association registry entries completely (useful for temporary test installs). If the portable build is opened from a read-only folder, Alexandria explains this plainly and lets you quit or choose a writable folder for your archive.

## GitHub Actions release workflow

`.github/workflows/release.yml` runs only when you push a version tag (`v*.*.*`) or trigger it by hand via **Actions → release → Run workflow** (choosing `windows`, `macos`, or `all`). It never runs on pull requests or ordinary pushes so macOS runner minutes are not spent automatically.

To cut a release:

```
git tag v0.2.0
git push origin v0.2.0
```

A tag whose release exists already builds nothing, here or in `macos-desktop.yml`. So files built and checked by hand can be put in a draft release and published: publishing creates the tag, and no second build starts.

## Unsigned builds (what you will see right now)

No build carries a developer certificate yet.

- **Windows:** Windows SmartScreen shows *"Windows protected your PC"*. Click **More info → Run anyway**.
- **macOS:** the app is signed ad hoc (`desktop/after-pack.cjs`), which needs no certificate and tells macOS nothing about who made it. Apple has not notarised it, so the first opening is refused (on macOS 14 and earlier, Control-click → **Open** is enough):
  1. Open the `.dmg` for your Mac (`arm64` for Apple silicon, `x64` for Intel), drag **Alexandria** into **Applications** and double-click it.
  2. macOS says **“Alexandria” Not Opened**: *Apple could not verify “Alexandria” is free of malware that may harm your Mac or compromise your privacy.* Click **Done**. **Move to Trash** is the highlighted button, so do not press Return.
  3. Open **System Settings → Privacy & Security**, scroll down to **Security**, click **Open Anyway** beside Alexandria, and confirm with your Mac password or Touch ID. Once per downloaded version.
  4. If macOS says instead that the app is *damaged*, clear the download mark once in Terminal and open it normally:
     ```
     xattr -cr /Applications/Alexandria.app
     ```

  `.github/workflows/macos-desktop.yml` checks the signature on both DMGs and writes what Gatekeeper says about a downloaded copy to `gatekeeper.txt` among its screenshots. Steps 1 and 2 were seen there (macOS 26.7 on Apple silicon). Step 3 needs a person at a Mac.

## Adding code signing and notarisation later

The release workflow already reads these optional GitHub Actions secrets when present:

- **Windows** (OV/EV certificate or Azure Trusted Signing, ~$200–400/yr): set `WIN_CSC_LINK` (base64-encoded `.pfx`) and `WIN_CSC_KEY_PASSWORD`.
- **macOS** (Apple Developer Program, $99/yr + a **Developer ID Application** certificate exported as `.p12`, plus an App-Specific Password from appleid.apple.com): set `MAC_CSC_LINK` (base64-encoded `.p12`), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`. With these set, `.github/workflows/release.yml` signs both Apple silicon and Intel builds and notarises them with Apple so Gatekeeper opens them without warnings.

## Checking for new versions

Alexandria never checks the network by itself. It only looks for a new version when you press **Check for a new version** in **Settings → About** (or **Help → Check for Updates…** / macOS **Alexandria → Check for Updates…**).

1. Clicking the check asks the project's GitHub Releases feed configured in `app/desktop/update-config.json` (`https://api.github.com/repos/deusalter/alexandria/releases/latest`, overridable via `updates.feedUrl` in `desktop-config.json` or `ALEXANDRIA_UPDATE_URL` for testing).
2. If a newer version is published with a matching installer and `SHA256SUMS.txt`, pressing **Update to `<version>`** downloads the file into your local updates folder, streams a SHA-256 digest, and compares it against the release's `SHA256SUMS.txt`. Nothing opens until you press **Open installer**, and the file is compared once more then. If the checksum file is missing, does not list the installer, or does not match, Alexandria deletes the partial download and refuses to open it.
3. **What the checksum does and does not protect from while builds are unsigned:**
   - **Protects from:** corrupted or truncated downloads, transit errors, and accidentally opening the wrong file.
   - **Does not protect from:** a compromise of the GitHub repository, release, or CI workflow itself, where an attacker could replace both the installer and `SHA256SUMS.txt` together. End-to-end publisher authenticity requires code signing and notarisation (see above).

## Measured Windows build metrics

Measured on Windows x64 with a temporary per-user install (`/S /NOASSOC`), a 10-book copy of the starter archive (760 files), and a clean uninstall:

- **NSIS per-user installer (`Alexandria-Setup-0.1.0-x64.exe`):** 139.42 MB
- **Portable build (`Alexandria-Portable-0.1.0-x64.exe`):** ~125 MB
- **`resources/app.asar`:** 42.42 MB (25.2 MB is bundled offline theme fonts; includes `pdfjs-dist` extraction + PDF page viewer runtime/WASM; trimmed 47.7 MB of unused Chromium locale packs, 34.2 MB of dev/starter/macOS icon files, ~27 MB of unused `pdfjs-dist` web viewer/unminified/source-map files, and 8.3 MB of unused hyphenation languages)
- **Start time (installed `Alexandria.exe`, 10-book archive):** warm 0.58–0.76 s to window / 0.85 s live (packaged app overlaps config, window bounds, recovery store, and local server startup with Electron initialization)
- **Memory (10-book archive, all 5 Electron processes):** 182–185 MB private working set (`WorkingSetPrivate`, matching Windows Task Manager; main+server 61 MB, GPU 69 MB, renderer 42 MB, network utility 9.5 MB, crashpad 2.2 MB — under the 300 MB budget); 475 MB summed total `WorkingSetSize` (shared executable and system DLL pages counted once per process).
- **Memory (500-book heavy session, 2,254 chapters, 22,000-word chapter, drawn graph, squeezed 30-min tour):** Library 205.6 MB private WS (505.5 MB total WS), 22k-word chapter open 257.0 MB (557.2 MB total), graph drawn 407.6 MB (709.7 MB total), peak after reading 10 books + theme/light/place switches 522.6 MB (830.9 MB total), settled back on chapter 348.6 MB (657.8 MB total) — under the 600 MB budget at every milestone.
- **Uninstall & archive safety:** all 760 archive files kept identical SHA-256 hashes after uninstall; zero leftover shortcuts, processes, or Uninstall registry entries.
