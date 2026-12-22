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
git tag v0.1.0
git push origin v0.1.0
```

## Unsigned builds (what you will see right now)

Builds are not code-signed yet.

- **Windows:** Windows SmartScreen shows *"Windows protected your PC"*. Click **More info → Run anyway**.
- **macOS:** Gatekeeper shows *"Alexandria cannot be opened because the developer cannot be verified"* (or on Apple silicon, *"Alexandria is damaged and can't be opened"*). Open **System Settings → Privacy & Security → Open Anyway**, or run `xattr -cr /Applications/Alexandria.app`.

## Adding code signing and notarisation later

The release workflow already reads these optional GitHub Actions secrets when present:

- **Windows** (OV/EV certificate or Azure Trusted Signing, ~$200–400/yr): set `WIN_CSC_LINK` (base64-encoded `.pfx`) and `WIN_CSC_KEY_PASSWORD`.
- **macOS** (Apple Developer Program, $99/yr + Developer ID Application certificate): set `MAC_CSC_LINK` (base64-encoded `.p12`), `MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`.

## Turning on "Check for Updates"

Alexandria never phones home on startup. **Help → Check for Updates…** (macOS: **Alexandria → Check for Updates…**) only checks when clicked.

To switch it on once releases are published:

1. In `app/desktop/update-config.json`, set `"enabled": true` (or set `"feedUrl"` to a custom HTTPS JSON / `latest.yml` URL; `ALEXANDRIA_UPDATE_URL` also overrides it for testing).
2. Publish a GitHub Release tagged `v<version>` with the built installers attached.
3. For unattended in-app downloads later, sign builds first so the updater can verify signatures.

## Measured Windows build metrics

Measured on Windows x64 with a temporary per-user install (`/S /NOASSOC`), a 10-book copy of the starter archive (760 files), and a clean uninstall:

- **NSIS per-user installer (`Alexandria-Setup-0.1.0-x64.exe`):** 139.42 MB
- **Portable build (`Alexandria-Portable-0.1.0-x64.exe`):** ~125 MB
- **`resources/app.asar`:** 42.42 MB (25.2 MB is bundled offline theme fonts; includes `pdfjs-dist` extraction + PDF page viewer runtime/WASM; trimmed 47.7 MB of unused Chromium locale packs, 34.2 MB of dev/starter/macOS icon files, ~27 MB of unused `pdfjs-dist` web viewer/unminified/source-map files, and 8.3 MB of unused hyphenation languages)
- **Start time (installed `Alexandria.exe`, 10-book archive):** warm 0.58–0.76 s to window / 0.85 s live (packaged app overlaps config, window bounds, recovery store, and local server startup with Electron initialization)
- **Memory (all 5 Electron processes combined, 10-book archive):** 182–185 MB unique physical RAM (`WorkingSetPrivate`, matching Windows Task Manager; main+server 61 MB, GPU 69 MB, renderer 42 MB, network utility 9.5 MB, crashpad 2.2 MB — well under the 300 MB budget). Summing each process's total `WorkingSetSize` gives 475 MB only because shared read-only executable and system DLL pages are counted once per process.
- **Uninstall & archive safety:** all 760 archive files kept identical SHA-256 hashes after uninstall; zero leftover shortcuts, processes, or Uninstall registry entries.
