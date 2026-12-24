# Roadmap to a finished Alexandria

The goal is an app a person can install, move their books and drafts into, and use every day. Not a demo.

"Owns" means other threads ask before changing those files.

## Wave 1: foundation and engines

| Area | Owns | Done when |
| --- | --- | --- |
| **core** | `ui/index.html`, `ui/js/`, `ui/css/` | `ui/live/` is folded into the interface it patches; no function is wrapped after the fact; the invented persona is gone from code and text; "Her" is "Your"; nothing lost |
| **data** | `server/archive.mjs`, `corpus.mjs`, `graph-real.mjs`, search | 500 books open in under a second; text loads chapter by chapter; full-text search across everything; pages hear about changes instead of refetching it all |
| **server** | `server/index.mjs`, `static.mjs`, `tests/`, CI | Routes split by area; other websites and other users of the machine cannot reach the archive; a large test library can be generated |
| **import** | `server/import/`, `epub.mjs` | EPUB with pictures, PDF, Word, Markdown, HTML and text all read well; books open at the first real page; metadata can be edited |
| **export** | `server/export/` | Manuscripts leave as Word, EPUB, PDF and Markdown that look professionally set; whole-archive backup and restore |
| **scholar** | `server/scholar/` | Sources, citations and bibliographies in real styles; BibTeX, RIS and CSL in and out; quotations keep their place in the source |
| **connections** | `server/connections/` | Alexandria finds connections unasked, each with its evidence from both sides, and learns from keep, contest and dismiss |
| **agents** | `server/agents.mjs`, `arrange.mjs`, `server/memory/` | Agents hold a conversation, write their own memory, read the archive through a proper interface, and the app knows an answer from a rearrangement |
| **notes** | `server/notes/`, `server/routes/notes.mjs`, `scripts/generate-vault.mjs` | Free Markdown notes in folders with links, backlinks, attachments and trash; read-only Obsidian vault dry run and incremental import with per-folder agent privacy |
| **team** | `server/team/`, `server/routes/asked.mjs` | You point at a character, a chapter or a passage where you write and say what you want; the work comes back into the novel, signed, and one step takes it back. Later several agents divide the work and question one another |
| **desktop** | `desktop/`, release workflow | A Windows installer and a macOS build; menus, file opening, window memory, choosing an archive folder |
| **design: frame** | `docs/design/frame.md`, later Library, first run, settings, search | |
| **design: page** | `docs/design/page.md`, later Reader and Studio | |
| **design: mind** | `docs/design/mind.md`, later Discoveries, both memories, Ask, Graph | |

## Wave 2: the finished interface

The three design threads build their places on the new core and connect the engines to them. Then every theme gets a pass by eye, the five graphs are tuned on real archives, and the app is profiled and made fast ([speed](tasks/speed.md)).

## Wave 3: proof

Threads that built nothing here use the app for real tasks as a novelist, a scholar and a new user, and file what fails ([proof](tasks/proof.md)). Security, accessibility, long sessions, large archives, a crash in the middle of a save. Then the release.

## Wave 4: deeper

The first 83 steps make the app complete; `first` in [steps.json](steps.json) says how many of an area's steps belong to them. These 35 make it deeper. The first wave of steps comes first: a thread starts here when its area has nothing open there.

What holds for all of them: looks first, few words, the person's words never changed by anyone else, nothing invented shown as real, nothing on the network that the person did not start, plain files a person can read without the app. A step that would make the app harder to use is left out, and the reason written here.

| Step | | Done when |
| --- | --- | --- |
| core 5 | By keyboard and screen reader | Every place can be used without a mouse and without seeing it: names, order and announcements are right in the Windows and Mac screen readers, letters can be twice as large, and the high-contrast setting is respected. |
| frame 10 | The guide is a book | A short, well-written book about Alexandria stands in the Library like any other, with pictures from the app itself. It is the only place that explains. |
| page 8 | Any script and direction | Arabic, Hebrew, Persian, Chinese, Japanese, Greek and Cyrillic books read as they should, with the right direction, turning, letters and breaks at the line’s end. |
| page 9 | Read aloud | The computer’s own voices read from where you are, offline; the line being read is lit, and the page follows. |
| page 10 | A word looked up | A word gives its meaning offline, and every place it stands in your own books. |
| page 11 | An agent edits as suggestions | An agent proposes changes in your draft; each is signed and shown in place, and nothing of yours changes until you take it. One at a time or all, and one Undo. |
| page 12 | People, places and threads | The people, places and threads of a draft are found in your text, with every page they stand on, and what does not agree is pointed out with both places. |
| page 13 | Pictures in a draft | Pictures stand in a chapter with a caption, and leave with it in Word, EPUB and PDF. |
| page 14 | Writing days | What you wrote each day, a target if you want one, and a page with nothing on it but the lines you write. |
| mind 9 | The morning page | The app opens on one page an agent composed for today from your own archive: where you stopped reading, the sentence you stopped writing at, what was found in the night, one question. Signed, never the same twice, and one Step back. |
| mind 10 | Agents compose the graph | An agent makes the graph beautiful as it sees fit: whole compositions of light, colour, form and movement, kept by name, that you leaf through as pictures and wear like a theme. |
| mind 11 | What you marked comes back | Passages you marked return at good moments, a few at a time, in their place in the book; you keep, let go or answer them. |
| mind 12 | The graph through time | The graph plays how your library, notes and thoughts grew, and stops on any day. |
| import 6 | Highlights from other readers | Highlights and notes from Kindle, Kobo and Readwise files come in and lie in the right place of the book, or wait until the book is there. |
| import 7 | A whole Calibre library | A Calibre library comes in with its details, series and covers; a dry run first, nothing changed there. |
| import 8 | Web pages as reading | An address you paste becomes a clean text with its pictures, author, date and address, kept offline. |
| import 9 | Scanned pages | A scanned book can be read, searched and marked: its text is recognised on this computer. |
| notes 4 | Everything Obsidian showed | Callouts, mathematics, diagrams, embeds, tables, tasks, properties and canvases look right in every theme. |
| notes 5 | A note from anywhere | One key, in any program, opens a small sheet; what you write there is a note before you have closed it. |
| notes 6 | Templates and days | Templates you write yourself, for a note, a day, a book or a chapter. |
| scholar 6 | The reading table | Sources stand against your questions in one table; every cell holds a passage with its exact place, filled by you or proposed by an agent, and the table leaves as Word or CSV. |
| connections 6 | While you write | Beside the paragraph you are writing, quietly, what in your books and notes agrees with it, contradicts it or said it first. It never moves the page, and one key puts it away. |
| agents 6 | Errands | You send an agent off with a question to read whole books; it works in the background, says how far it is, can be stopped, and comes back with an answer in which every claim carries its passage. |
| agents 7 | Your archive in your own agents | Claude Code, Codex and Antigravity outside the app can read your archive when you allow it, never the private parts, and you see what they asked for. |
| agents 8 | Two agents on one question | Two agents answer the same question apart, then read each other; you see where they agree and where not, each with its evidence. |
| data 6 | The same archive on two computers | An archive in a synced folder works on two computers; when both changed the same page, both versions are kept and shown. |
| data 7 | Back to any day | Every page of yours, and the whole archive, can be seen as it was on an earlier day and brought back. |
| server 5 | Checks itself | The app finds damaged or missing files by itself, says which, and brings back what a version or a backup still holds. |
| desktop 7 | Mac app | A Mac version, built and opened on GitHub’s Macs, with the menus, keys and windows a Mac expects. |
| desktop 8 | New versions | You press one line to look for a new version and to take it; the app never asks the network by itself. |
| speed 6 | Still when you are still | When you do nothing the app does nothing: no processor, no growth in memory over a whole day, on battery least of all. |
| proof 7 | Known gaps closed | Everything in the “known gaps” and “found in use” issues is mended, or refused with a reason. |
| proof 8 | By keyboard and screen reader | Someone who built nothing here reads, writes and searches for an hour without a mouse, and once without a screen. |
| proof 9 | Next to the best | The Reader, the Studio, Notes and the Graph are laid beside the best apps of their kind, by picture and by use, and mended until they hold. |
| proof 10 | On a Mac | The newcomer’s walk on a Mac. |
