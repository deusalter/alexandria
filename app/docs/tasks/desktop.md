# desktop

1. **Packaging** with electron-builder: a Windows installer (per-user, no administrator) and a portable build; a macOS dmg for Apple silicon and Intel built by a GitHub workflow that runs only on a version tag or by hand (macOS minutes are expensive). Nothing is signed yet: write in `app/docs/RELEASE.md` exactly what the owner must buy and paste in to sign and notarise, and what people will see until then.
2. **A real app**: one instance; window size and place remembered across monitors; menus with the platform's own shortcuts; open an EPUB or PDF from Explorer or Finder, by drag, and from recent files; full screen for the graph and for writing; spelling with the person's language; dark title bar that follows the theme; crash recovery that loses nothing.
3. **First run**: choose or create an archive folder (default `Documents/Alexandria`), with the starter books offered, not forced. More than one archive, switchable.
4. **Harden Electron**: sandbox on, isolation on, narrow preload, no remote content, permission requests refused, external links in the browser.
5. **Updates**: the repository is private, so no automatic updates yet; make "Check for updates" ready to be switched on, and say what it needs.
6. **Icon** for the app and documents at every size: take the drawing from the **design: frame** thread.

Prove it: install the build on this machine into a temporary location, use it for a while with a copy of the archive, uninstall it, and confirm the archive is untouched. Report installer size, start time and memory, and bring them down.
