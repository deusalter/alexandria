# Roadmap to a finished Alexandria

The goal is an app a person can install, move their books and drafts into, and use every day. Not a demo.

"Owns" means other threads ask before changing those files.

## Wave 1: foundation and engines

| Area | Owns | Done when |
| --- | --- | --- |
| **core** | `ui/index.html`, `ui/js/`, `ui/live/` | `ui/live/` is folded into the interface it patches; no function is wrapped after the fact; the invented persona is gone from code and text; "Her" is "Your"; nothing lost |
| **data** | `server/archive.mjs`, `corpus.mjs`, `graph-real.mjs`, search | 500 books open in under a second; text loads chapter by chapter; full-text search across everything; pages hear about changes instead of refetching it all |
| **server** | `server/index.mjs`, `static.mjs`, `tests/`, CI | Routes split by area; other websites and other users of the machine cannot reach the archive; a large test library can be generated |
| **import** | `server/import/`, `epub.mjs` | EPUB with pictures, PDF, Word, Markdown, HTML and text all read well; books open at the first real page; metadata can be edited |
| **export** | `server/export/` | Manuscripts leave as Word, EPUB, PDF and Markdown that look professionally set; whole-archive backup and restore |
| **scholar** | `server/scholar/` | Sources, citations and bibliographies in real styles; BibTeX, RIS and CSL in and out; quotations keep their place in the source |
| **connections** | `server/connections/` | Alexandria finds connections unasked, each with its evidence from both sides, and learns from keep, contest and dismiss |
| **agents** | `server/agents.mjs`, `arrange.mjs`, `server/memory/` | Agents hold a conversation, write their own memory, read the archive through a proper interface, and the app knows an answer from a rearrangement |
| **notes** | `server/notes/`, `server/routes/notes.mjs`, `scripts/generate-vault.mjs` | Free Markdown notes in folders with links, backlinks, attachments and trash; read-only Obsidian vault dry run and incremental import with per-folder agent privacy |
| **desktop** | `desktop/`, release workflow | A Windows installer and a macOS build; menus, file opening, window memory, choosing an archive folder |
| **design: frame** | `docs/design/frame.md`, later Library, first run, settings, search | |
| **design: page** | `docs/design/page.md`, later Reader and Studio | |
| **design: mind** | `docs/design/mind.md`, later Discoveries, both memories, Ask, Graph | |

## Wave 2: the finished interface

The three design threads build their places on the new core and connect the engines to them. Then every theme gets a pass by eye, the five graphs are tuned on real archives, and the app is profiled and made fast ([speed](tasks/speed.md)).

## Wave 3: proof

Threads that built nothing here use the app for real tasks as a novelist, a scholar and a new user, and file what fails ([proof](tasks/proof.md)). Security, accessibility, long sessions, large archives, a crash in the middle of a save. Then the release.
