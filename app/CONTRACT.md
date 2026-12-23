# Alexandria app: the contract between the server and the interface

The interface in `app/ui/` reads one global, `window.ALEXANDRIA`, whose shape is in `app/docs/CORPUS.md`. The server builds it from an archive kept as plain files on disk. If the server has to differ from what is written here, change this file in the same pull request.

## Run

```
node app/server/index.mjs [--archive <dir>] [--port 4180]
```

- Listens on 127.0.0.1 only. Default port 4180. Default archive: `app/dev-archive/` (not committed). A person's real archive would be `%USERPROFILE%/Alexandria`.
- `GET /` redirects to `/ui/index.html`, which opens where you left off, in your theme. `GET /ui/**` serves `app/ui/`. Nothing is served from `design/`.
- **Local access & security:** Every server run generates a 256-bit per-run secret (`token`). Opening `/?token=<token>` (printed at CLI startup and used automatically by the desktop app) redirects to `/ui/index.html` handing the token over via the URL fragment, where `/ui/_boot.js` stores it in origin-scoped `localStorage` (never in cookies, so other loopback ports never receive it and multiple Alexandria copies on different ports stay isolated) and strips it from the URL. Authenticated HTML pages fetch `/ui/_session.js`, which attaches `X-Alexandria-Token` to same-origin `/api/**` `fetch()` calls, and use short-lived same-origin tickets (`POST /api/session/ticket`) for `<script src="/api/start.js">`, `<script src="/api/corpus.js">`, `EventSource("/api/events")` and the frame that shows an export (`GET /api/export/preview/:msId`). Every request checks `Host` (loopback + listening port only, blocking DNS rebinding), `Origin`, and `Sec-Fetch-Site`. All `/api/**` endpoints require `X-Alexandria-Token` (or `Authorization: Bearer`), except same-origin `GET /api/start.js`, `GET /api/corpus.js`, `GET /api/events` and `GET /api/export/preview/:msId` with a valid short-lived ticket. Responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, and a strict `Content-Security-Policy` (on HTML, JS/worker scripts, and API responses; no `unsafe-eval`, no external origins, ES modules supported).

## The archive on disk

Plain files a person or a coding agent can read without the app. Every write is atomic (write a temp file, then rename).

```
<archive>/
  books/<work-id>/source.epub        the file as imported
  books/<work-id>/cover.<ext>        extracted cover image, when present
  books/<work-id>/assets/<name>      extracted book illustrations (SVG sanitized), when present
  books/<work-id>/meta.json          title, author, year, language, acquired (the day it was added to this archive), spine colour and size, state, tags, collections, note
  books/<work-id>/text/<nnn>.json    one per chapter: { id, title, blocks: [{ id, kind, text, ... }], footnotes }
  notes/<work-id>.jsonl              your marks and notes, one JSON object per line; `uids` says which note it is across removals and syncs
  manuscripts/<ms-id>/manuscript.json     title, kind, targets, parts (`[{ n, title }]`), and chapters in reading order
  manuscripts/<ms-id>/<nn>-<slug>.md      the words of one chapter, exactly as typed
  manuscripts/<ms-id>/versions/<time>.json        a version (`<time>` like `2026-12-21T14-05-09Z`, no colons): its name if it has one, and the chapters as they stood
  manuscripts/<ms-id>/versions/text/<nn>-<hash>.md    their words, each text kept once
  manuscripts/<ms-id>/pictures/<name>.png|jpg|gif  the pictures; a chapter names one on a line of its own: `![Caption](pictures/<name>.png)`
  manuscripts/<ms-id>/suggestions.json    what agents would change: for each the agent, the date, what was asked, the chapter, the exact `words` with what stood `before` and `after` them, what would stand there `instead`, `kind`, `why`, and `state` (`open`, `taken`, `left`, `replaced`). The chapters never hold any of it
  manuscripts/<ms-id>/days/<year>.jsonl   what was written on each day, one line for a day on one computer: numbers only, no words (see Writing days below). Deleting it loses only what versions cannot tell
  .alexandria/undo/<ms-id>.json           undo cache (not backed up); deleting it loses only the undo history
  .trash/<timestamp>-<unique>-<relative-path>   removed or superseded archive files moved here instead of deleted
  manuscripts/<ms-id>/manuscript.json, <nn>-<slug>.md  chapters follow the order of the `chapters` array in `manuscript.json` (undeclared `.md` files, whatever their name except `README.md`, append in natural order)
  memory/yours/<yyyy-mm-dd>-<slug>.md  front matter + body
  memory/notes/<folder>/<name>.md      free linked notes, plain text files, and attachments in nested folders
  templates/<kind>/<name>.md           user-authored Markdown templates for a note, a day, a book, or a chapter (`for`, `default` front matter)
  memory/agents/<agent>/*.jsonl        what each agent keeps ({ id, agent, kind, claim, about, sure, confidence, evidence, history, status, reply, replies })
  dictionaries/<language>/             your own dictionaries, read where you put them and never written: StarDict or tab-separated (see app/docs/DICTIONARY.md)
  imports/obsidian.json                Obsidian vault import state (content hashes for incremental sync) and saved import reports
  privacy/exclusions.json              refs, scopes, and note folders (`note-folder:<path>`, `note:<path>`) marked never to be sent to agents, plus explicit allow overrides
  privacy/outbound.jsonl               append-only ledger of exact passages sent to agents (full text + sha256)
  proposals/notes.jsonl                notes proposed by agents (never written into notes/)
  scholar/sources/<id>.json            bibliographic sources stored as readable CSL-JSON
  scholar/files/<id>/<file>            attached files imported from Zotero exports
  scholar/quotations/<id>.json         saved quotations copied from the Reader with source provenance
  scholar/projects/<id>/               research projects (project.json + notes/<id>.md with YAML front matter)
  discoveries/d-<nnn>.json             one readable JSON file per discovery (claim, thesis, wrongIf, exact quoted nodes, status, answers)
  discoveries/settings.json            discovery schedule mode (`off` by default), per-day target, daily agent-call ceiling, battery and idle guards, and your yes or no to "While you write" with its own daily ceiling
  discoveries/feedback.jsonl           append-only verdict history (`kept`, `contested` with verbatim reason, `dismissed`, `new` undo)
  discoveries/judged.jsonl             append-only log of judged candidate pairs so refused pairs are not repeated
  discoveries/usage.jsonl              append-only log of agent calls enforcing the daily ceiling
  summons/<id>.json                    each time an agent was asked: anchor, your prompt, the reply, the residue
  errands/e-<nnn>.json                 an agent sent off with a question: the books and the parts they are cut into, the calls made, what it found with the exact words, and its answer
  trash/                               deleted books (`trash/books/<trash-id>/`, with `notes/<work-id>.jsonl` kept intact), deleted agent memory, archived reader replies, deleted proposals, trashed free notes (`trash/notes/manifest.jsonl`), and deleted scholar records (`trash/scholar/<category>/`)
  history/days/<id>.json               plain-file day snapshots (`<YYYY-MM-DD>-<machine>.json`) and named checkpoints (`<YYYY-MM-DD>T<HH-MM-SS>Z-<machine>.json`); bounded by GFS retention and byte cap. Book source files (`books/*/source.*`) are recorded by path and hash only (never copied). Emptying the trash does not purge history; use `POST /api/history/forget` to remove a page from every earlier day for good.
  history/objects/<hh>/<sha256><ext>   content-addressed plain files shared across days and synced computers (each version stored once)
  history/restores/<id>.json           plain-file records of completed whole-archive restores so synced computers know what was restored
  state.json                         interface state (theme, last place, reading positions, how the last sixty morning pages stood)
  .alexandria/index.db                 rebuildable SQLite cache (metadata, FTS5 search index, linked notes); delete it and it comes back
  .alexandria/notes.db                 disposable notes link/backlink/tag/task cache (rebuilt from plain files; unified search wires into index.db in the routes PR)
  .alexandria/connections-cache.json   rebuildable local embedding cache (safe to delete anytime)
  .alexandria/connections-notes-cache.json  rebuildable linked-notes paragraph & link cache (safe to delete anytime)
  .alexandria/discoveries-index.json   rebuildable discovery listing/search cache (safe to delete anytime)
  .alexandria/check.json               what the archive check last saw (size and time of each file) and its list; safe to delete
  .alexandria/*.aside                  a broken cache set aside; removed once its successor is whole
  .alexandria/models/<name>.json       optional local static embedding tables fetched only on explicit request
  .alexandria/starters-left.json       starter books still to be added, kept while they are copied in; if a copy is cut short they are offered again (safe to delete)
```

Ids follow `app/docs/CORPUS.md`: works `w-<slug>`, texts `t-<slug>-<n>`, annotations `a-<n>`, manuscripts `ms-<slug>` and chapters `ms-<slug>/<nn>`, your memory `h-<yyyy-mm-dd>`, summons `s-<n>`.

## Endpoints

All JSON unless noted. Errors: `{ error: "plain sentence" }` with a 4xx or 5xx status. Write faults return `507` (disk full), `403` (read-only or permission denied), or `503` (file locked by another program) without partial writes. Chapter revision conflicts (`409`) return `{ error, conflict: true, currentRevision, currentText }`. Replaced or deleted files are moved or backed up into `<archive>/.trash/` instead of being permanently deleted.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/health` | | `{ ok, archive, counts: { works, texts, annotations, manuscripts, memory, summons } }` |
| `GET /api/history/days` | | Lists all captured days and named checkpoints (newest first): `{ days: [{ id, day, at, name, auto, machineTag, source, counts, totalBytes, changed }], stats: { totalDays, objectBytes, maxBytes } }`. `changed` is how many pages of words were added, changed or taken away since the newest copy of an earlier day (not settings, privacy, book files or the order of a draft's chapters); `null` when there is no earlier copy, or the copy is from before this was counted. |
| `POST /api/history/snapshot` | `{ name?, auto?, day? }` | Captures an incremental plain-file snapshot (reusing unchanged files by `size` + `mtimeMs`, recording `books/*/source.*` by hash only, and enforcing retention/byte bounds); returns `201 { snapshot }` with `captureStats`. |
| `GET /api/history/days/:id` | `?q=&domain=` | Inspects the archive as it stood on that day/checkpoint: `{ snapshot, files: [{ path, domain, title, openRoute, size, words, sha256, referenceOnly, status }], diffSummary }`. |
| `GET /api/history/days/:id/file` | `?path=<relPath>` | Reads one page verbatim as it stood on that day in the same `{ current, other, diff }` two-version shape used for sync conflicts. |
| `GET /api/history/page` | `?path=<relPath>` or `?ref=<id>` | Unified history of one page across daily snapshots, manuscript versions, and `.trash/`: `{ path, domain, title, openRoute, currentExists, currentWords, currentRev, versions }`. |
| `GET /api/history/page/version` | `?path=&versionId=` (or `?ref=&versionId=`) | Reads one historical version of a page alongside the current file in the same `{ current, other, diff }` two-version shape used for sync conflicts. |
| `POST /api/history/page/restore` | `{ path?\|ref?, versionId, mode?: 'replace'\|'keep-both', expectedCurrentRev?, keepBothName? }` | Brings back one page from any snapshot, manuscript version, or `.trash/` copy (`409` on stale `expectedCurrentRev`). `replace` always keeps the current page in `.trash/`, manuscript versions, and a pre-restore checkpoint first; `keep-both` writes the earlier version beside it. |
| `POST /api/history/forget` | `{ path?\|ref?, paths?: [...] }` | Removes the named page(s) from every day snapshot manifest and deletes any unreferenced blobs from `history/objects/`, and the copies of the page in `.trash/` that its history lists (`{ ok, paths, updatedSnapshots, removedEntries, removedObjects, removedCopies, freedBytes, unreadableDays }`). The only place where a person's words are removed for good, and only when they ask for it. Days whose manifest cannot be read are counted in `unreadableDays`: they may still name the page, and while there is one, unrelated orphans are kept, and copies in `.trash/` go only if a readable day has the same words of this page. Emptying trash does not purge history by itself. |
| `POST /api/history/days/:id/restore` | `{ keepNewerFiles?: boolean, createCheckpoint?: boolean, undo?: boolean }` | Crash-safe whole-archive restore to day `:id`. Verifies all object hashes first, captures a pre-restore checkpoint, updates only differing/missing files in place (never deleting top-level directories), and keeps newer files added since that day by default (`keepNewerFiles: true`) so synced computers never see a mass deletion. Settings, privacy choices, the agents' schedule and logs (`state.json`, `privacy/`, `discoveries/settings.json`, `discoveries/usage.jsonl`) stay as they are now. A free note that agents could then read although you kept notes out since (a rule belongs to a path, and an old path has none) gets a rule of its own first: `madePrivate: [path]`. Every file is looked at again just before it is replaced or removed; one that another program changed meanwhile keeps its newer words: `changedMeanwhile: [path]`. A book deleted since stays in the trash, whole: `booksNotBroughtBack: [{ id, title }]`; its margin notes are untouched, and `keepNewerFiles: false` never removes anything under `books/`. The answer's `checkpointId` is the undo: restoring that checkpoint puts back what was there and moves the files this restore brought back to `.trash/`, unless they were changed since, together with the rules it added. Send `undo: true` with it to take back only what that restore did: whatever you changed or deleted since stays as it is and is named in `leftFiles: [path]` (new pages just stay; a draft's `manuscript.json` is not named when only its counts and times changed). A draft whose name, titles or order you changed since, or that got or lost a chapter, or where you wrote in a chapter that has another file name before the restore, stays whole, and all its files that would have gone back are named, `keepNewerFiles` is not heeded, and a checkpoint no restore was made from answers `409`. `checkpointId` is `null` when nothing had to change. Saves wait until the restore is done. A write that fails puts everything back at once. Uses `.trash/.history-restore-in-progress-<whose>.json` so a mid-restore crash ends cleanly in either the old or new state when Alexandria next starts on the same computer. `409` while a restore begun here or on another computer has not ended. |
| `GET /api/history/restore-status` | | Reports whether an interrupted restore is pending (`pendingRecovery`), the last restore or recovery report (`lastReport` with `endedIn: 'old'\|'new'`, or `ok: false`, `endedIn: null` and `notPutBack: [path]` when some files could not be put back yet), restores another computer has not ended (`elsewhere: [{ day, startedAt, phase }]`), and recent synced `history/restores/` records. |
| `POST /api/history/recover` | `{ here?: boolean }` | Explicitly runs crash recovery for an interrupted whole-archive restore (also runs automatically at server startup) and returns which state (`endedIn: 'old'\|'new'`) the archive ended in. If a file cannot be put back, the others still are and it can be called again. A restore another computer began is left to that computer; `here: true` ends it on this one, for when that computer is gone. |
| `GET /api/sync/status` | | Live multi-computer sync status: `{ machineId, multipleOpen, peers, conflictsCount, placeholders, incomplete, nameIssues, autoMerged, cacheCleaned, lastReconcileAt }`. Runs safe auto-merges on append-only `.jsonl` files and `state.json` (honoring `_rev` tombstones and never resurrecting stepped-back arrangements). |
| `POST /api/sync/scan` | | Runs an immediate sync reconciliation pass (including cleaning disposable `.alexandria/` cache conflict copies) and returns `{ status, conflicts }`. |
| `GET /api/sync/conflicts` | | Unresolved sync conflicts (`file-copy`, `git-markers`, `name-collision`, `jsonl-record`) across Syncthing, Dropbox, OneDrive, iCloud, git, and Alexandria copies: `{ conflicts, count }`. |
| `GET /api/sync/conflicts/:id` | | Full side-by-side detail for one conflict (`{ conflict }` with `rev: { current, other }`, `current`/`other` carrying `{ by, relPath, mtime, rev, words, text }` where `by` is only set when genuinely known and `mtime` is `null` for git markers, line `diff`, optional `recordConflicts`, and `actions`). |
| `POST /api/sync/conflicts/:id/resolve` | `{ choice: 'keep-current'\|'keep-other'\|'keep-both'\|'save-merged', rev?: { current, other }, mergedText?, keepBothName? }` | Safely resolves one conflict, moving every replaced or retired copy to `.trash/` (and capturing a manuscript version first). Returns `409` `{ error, conflict }` if either file changed since `rev`, else `{ ok, id, choice, keptPath, trashedPaths, createdPath?, remainingCount }`. |
| `POST /api/sync/keep-copy` | `{ relPath, text, label? }` | Saves an unsaved draft beside `relPath` as an Alexandria `.conflict-*` copy without overwriting the primary file (`201 { conflict, relPath, otherRelPath }`). |
| `GET /api/archive/check` | | What needs you: `{ items, checkedAt, checking }`. Each item is `{ id, code, file, target?, name, day?, href, problem, detail?, since, fix: { kind, label, href? } }` (`target`: the file an unfinished save was for), what may be lost first. `day` (`2026-03-04`) is the day a `name` is of, written after it. `code` is `restore`, `alone` (only an unfinished save is left), `unreadable`, `part`, `empty`, `blank` or `differs` (an unfinished save that is not the same as its file). A `differs` item for a page of words has `fix.href` `#versions/chk-…`: `GET` and `POST …/resolve` of `/api/sync/conflicts/chk-…` treat the two as any two versions. `problem` is plain English (`many` is the same for several at once); `detail` is for a tooltip at most. |
| `POST /api/archive/check` | `{ full? }` | Reads now (`full`: every file, and asks the caches whether they are whole) and answers like `GET`. |
| `POST /api/archive/check/resolve` | `{ id }`, `{ ids }` or `{ undo }` | Does the one thing of an item (or of each of several) whose `fix.kind` is `restore` (a file that cannot be read gets the copy of the last day in the history that was whole, and the broken one goes to `.trash/`. Nothing readable is traded for it: a `.jsonl` file with whole lines keeps them all and has only its broken lines replaced by the same records of that day, `fix.mend`; a page of words that still has words is not offered), `bring` (give the unfinished save its name) or `keep` (move the unfinished save to `unfinished/<the file's path>`, leaving the file as it is), writing over nothing: `{ items, done, undo }`. `{ undo }` takes it back. `409` `{ error, items }` if anything changed since it was listed, `404` if there is nothing to do. |
| `GET /api/events` | | Server-Sent Events stream (`text/event-stream`). Emits `ready { seq, revision, watching }` on connect and `change { seq, revision, timestamp, clientId?, changes: [{ kind, action, id, workId?, textId?, relPath? }] }` whenever archive files change (via HTTP writes or direct edits on disk). Echoes `X-Alexandria-Client` as `clientId` and replays missed events on `Last-Event-ID`. |
| `GET /api/search` | | Full-text ranked search (`?q=&limit=60&offset=0&kind=&workId=&work=&manuscript=&author=&order=relevance\|reading`) across books (`passage`), notes (`note`), manuscripts (`manuscript`), memories and linked notes (`memory`), agent memory (`agent`), and agent replies (`answer`). Returns `{ query, total, tookMs, counts, hits }` with `snippet: [[text, isMatch], ...]`, exact `block`/`blockId`, and UTF-16 `start`/`end`. |
| `GET /api/dictionary/lookup` | | A word or short phrase (at most 80 characters) looked up offline. `?word=&workId=&textId=&blockId=` (or `&manuscript=`, or `&lang=`) says which passage it is from; `&places=0` leaves the archive out. Answers `{ word, language: { code, name }, dictionary, found, entries, places }`. `language` is the passage’s: its block, chapter, then book or manuscript; a passage that says nothing is English. Where `dictionary` is `false` no dictionary covers that language and `entries` is empty. English has the built-in ones; any language has yours from `dictionaries/` (a Greek `el` passage with no `el` dictionary is answered from `grc` ones). `skipped: [{ file, reason }]` is there when a file of yours could not be read. Each entry is `{ word, source, form? }` with `groups: [{ pos, ipa: [{ value, variety? }], senses: [{ definition, examples, synonyms }] }]` (Open English WordNet) or `texts: [plain text]` (Webster 1913 and your own dictionaries; paragraphs split by a blank line, lines by a newline). `form` is set where the entry is for the word that yours is a form of (`went` → `go`; a Latin form is also looked up in your dictionaries under the headwords `latin-forms.bin` names for it, so one word may give several: `virum` → `vir`, `virus`). `found: false` means nothing is kept: nothing is guessed. `places` is at most five search hits (`GET /api/search` shape) from your books, notes, manuscripts and memory, outside `textId` (send the chapter’s id, a manuscript’s too, or it is listed); `null` if the index could not be read. |
| `GET /api/dictionary/list` | | `{ dictionaries: [{ name, licence, url?, language, builtIn, words, file?, author? }], skipped: [{ file, reason }] }`. The built-in ones and their licences are in `app/server/dictionary/LICENSES.md`. |
| `GET /api/corpus.js` | | JavaScript that defines `window.ALEXANDRIA` from the archive: every collection and helper in CORPUS.md present (collections may be empty), plus `A.meta.live = true`, `A.meta.defaults = { work, text, manuscript, chapter }` (the last opened, else the first), and `A.meta.indexing = { active, indexedWorks, totalWorks }` while a cold archive is still indexing in the background. Pass `?mode=lean` for ultra-lean startup (works with `chapterCount` and `annotationCount`, essential chapter records for first/default/referenced chapters in `A.texts`, no embedded graph; load chapters per book via `A.loadWorkTexts(workId)`, text via `A.loadText(id)`, graph via `A.loadGraph()`, and call `A.reindex()` after local mutations). Pass `?mode=graph` for the five graph pages (lean archive + cached thinned graph + ~400-char chapter openings and full marked blocks for every graph node). Full mode (without `mode=lean` or `mode=graph`) returns `413` above 2,000 chapters unless `?force=1`. Supports `gzip` when requested. Never cached. |
| `GET /api/corpus.json` | | JSON archive payload (`?mode=lean` by default keeping only essential chapter records, `?include=texts` for full chapter metadata, or `?mode=full`). Never cached. |
| `GET /api/texts/:id` | | One chapter in full: metadata, `blocks`, `footnotes`, `annotations` on that chapter, and `prevId`/`nextId`. |
| `GET /api/texts?ids=a,b` | | Batch fetch of up to 20 chapters (`{ texts: [...] }`) for neighbour prefetching, OR `?q=<words>&limit=40` for accent-insensitive chapter lookup by book/chapter title (`{ texts: [{ id, workId, title, short }] }`). |
| `GET /api/works/:id/texts` | | Ordered chapter list for a work (`{ workId, texts: [...] }`), without chapter text unless `?include=blocks`. |
| `GET /api/graph` | | Cached real-archive graph (<= 36 groups, <= 6,000 nodes, <= 20,000 edges, `rule`, `left: { chapters, notes }`). Includes linked notes (`note:<relPath>`) in pure `kind: 'folder'` clusters (at most 12, laid out first around the center, never mixed with books), `kind: 'links'` edges for `[[wikilinks]]`, and rare-term `echoes` ties to chapters and manuscripts. Pass `?group=<id>` for full unthinned contents of one group (book or folder), `?notesOffset=<n>&notesLimit=<m>` to page additional linked notes (ranked most-linked then most-recent), or `?seed=<n>` for a deterministic rotation. |
| `GET /api/graph/timeline` | | The graph of `GET /api/graph` (same `?seed=` and `?group=`) with `day: "YYYY-MM-DD" \| null` on every node and edge, and `timeline: { days, firstDay, lastDay, datedNodes, unknownNodes, datedEdges, unknownEdges }` (`days` sorted, only days on which something came). `null` means the day is not known: show it from the start. A node's day is its own record's date (a book's `acquired`; a linked note's `created` or `date`, else a file name that begins with a day), else the first daily copy in `history/days/` that holds its file (a chapter of a draft always goes by the copies: by its number, which stays its own under a new title; in a draft from Obsidian, where every import numbers the chapters again, it is followed by its words and title, and has no day where that cannot be told). What the oldest copy already holds was there before, so it stays `null`, and so does a date still to come. A date the app only filled in because none was written is never given, nor the day something was last changed. A tie made by a mark, an entry, an agent or a discovery has that record's day, any other the later day of its two ends; it is never earlier than an end with a known day. |
| `GET /api/links?ref=<id>` | | Up to 50 non-`"chapter of"` links touching `ref` (chapters, blocks, notes, manuscripts, or linked notes `note:<relPath>`), best first: `[{ id, kind, why, provenance, discovery?, here: { ref, start, end, quote }, there: { ref, start, end, quote } }]`. |
| `GET /api/starters` | — | `{ books: [{ name, title, short, author, year, yearLabel, heightMm, spineMm, spineColor, workId }] }`: the ten classics that ship with the app; `workId` is null until one is added |
| `POST /api/starters/:name` | — | `{ work, texts }`, with the corrections in `starter-library/library.json`; one that is there already is not added again |
| `GET /api/import` | | Current import queue (persisted across reloads, newest last): `{ items: [{ id, filename, state, work?, same?, error? }] }` (`state = waiting\|reading\|done\|same\|failed\|cancelled`) |
| `GET /api/import/events` | | `text/event-stream`: `snapshot { items }` on connect (and after bulk dismiss/cancel), plus `item { item }` and `removed { id }` as the import queue changes |
| `POST /api/import` | raw file bytes (EPUB, PDF, DOCX, MD, HTML, TXT) with `x-filename`, or `{ path }` for synchronous import; pass `?queue=1` or `{ folder }` / `{ paths }` / `{ queue: true }` to enqueue non-blocking | `{ work, texts: [ids] }` (200 sync) or `{ item, items }` / `{ collection, total, items }` (202 queued) |
| `POST /api/import/queue` | raw file bytes with `?name=` and optional `?in=` (a collection), or the headers `x-filename` and `x-collections`; or `{ path }` / `{ paths }` / `{ folder, collections?, recursive? }` | `202` with queued `{ item, items }` (or `{ collection, total, items }` for a folder) |
| `POST /api/import/cancel-all` | optional `{ includeReading?, dismiss? }` | Cancels all waiting queue items (and drops cancelled entries in one write when `dismiss: true`); `{ cancelled, dismissed, items }` |
| `POST /api/import/:id` | `{ action: 'cancel'\|'retry'\|'replace'\|'keep-both'\|'dismiss' }` | Acts on one queue item (`{ item }`, or `{ ok, id }` on dismiss) |
| `GET /api/works/:id/cover` | | Cover image bytes for the work |
| `PUT /api/works/:id/cover` | raw PNG, JPEG, or WebP bytes | Replaces work cover (moving any previous cover to `trash/covers/`), updates `{ file, width, height }` and `spineColor`; `{ work }` |
| `DELETE /api/works/:id/cover` | | Moves work cover to `trash/covers/` and clears `cover`; `{ work }` |
| `GET /api/works/:id/assets/:name` | | Illustration asset bytes for the work |
| `GET /api/works/:id/source` | | Original imported source file (`source.pdf`, `source.epub`, etc.) with HTTP `Range` support |
| `PATCH /api/works/:id` | partial metadata (`title`, `short`, `subtitle`, `author`, `authorSort`, `translator`, `translationYear`, `year`, `yearLabel`, `language`, `originalLanguage`, `kind`, `edition`, `note`, `status`, `subjects`, `tags`, `collections`, `spineColor`, `binding`, `format`, `rights`, `quotable`) | `{ work }` |
| `DELETE /api/works/:id` | | Moves book folder to `trash/books/<id>/`, leaves `notes/<workId>.jsonl` untouched; `{ ok, id, workId, title, notesPreserved }` |
| `GET /api/collections` | | `{ collections: [{ name, count }], tags: [{ name, count }] }` |
| `GET /api/trash` | | `{ items: [{ id, originalId, title, author, trashedAt, notesPreserved }] }` (newest first) |
| `POST /api/trash/:id/restore` | | Moves book back into `books/` (reconnecting notes); `{ ok, work }` |
| `POST /api/annotations` | `{ textId, block, start, end, quote, kind: 'mark'|'note', note?, key? }` | `{ annotation }` (includes `rev` hash). `key` is any name the sender gives this one: sent again with the same key, the annotation already made is returned as it is, and no second one is made. |
| `PATCH /api/annotations/:id` | `{ note?, kind?, rev? }` | `{ annotation }` (with new `rev`), or `409` `{ error, conflict: true, currentRev, annotation }` on stale `rev`; unconfirmed edits without `rev` back up the replaced line to `.trash/` first |
| `DELETE /api/annotations/:id` | optional `?rev=<rev>` or `{ rev }` | `{ ok }`, or `409` `{ error, conflict: true, currentRev, annotation }` on stale `rev`; unconfirmed deletes without `rev` back up the removed line to `.trash/` first |
| `POST /api/manuscripts` | `{ title, kind: 'novel'|'essay' }` | `{ manuscript }` |
| `PATCH /api/manuscripts/:id` | `{ title?, byline?, targetWords?, dayTarget?, targetDate?, style?, beside? }` (`targetDate`: a day like `2027-03-01`, or `null`) | `{ manuscript }` |
| `GET /api/manuscripts/:id/draft` | | `{ manuscript, texts: { "<nn>": { text, rev } }, nextN, undo: { revs, state } or null }` |
| `PUT /api/manuscripts/:id/draft` | `{ base: { "<nn>": rev }, order: [{ part, title } or { n, title, summary?, target? }], texts: { "<nn>": text } }` (`texts` carries only changed chapters; at most 64 MB). Optional `came: [{ how: 'pasted'\|'quoted'\|'suggested'\|'restored', words, kept?: true }]`: words that came in whole since the last save, `kept` when from a version | `{ manuscript, revs, words, version? }`, or 409 `{ error, changed: { "<nn>": { text, rev } } }` and nothing written |
| `GET /api/manuscripts/:id/days` | `?from=&to=` (days) | `{ today, words, before, days: [{ day, written, out, came?, elsewhere?, untold?, began? }], target }`, oldest first, only days with something to tell (see Writing days below) |
| `PUT /api/manuscripts/:id/undo` | `{ revs, state }` (at most 4 MB) | `{ ok }` |
| `GET /api/manuscripts/:id/versions` | | `[{ id, at, name, auto, words, chapters }]`, newest first |
| `POST /api/manuscripts/:id/versions` | `{ name? }` | `{ version }` |
| `GET /api/manuscripts/:id/versions/:v` | | `{ version, order, texts }` |
| `POST /api/manuscripts/:id/versions/:v/restore` | `{ n? }` | as `GET draft`; the present is kept as a version first |
| `POST /api/manuscripts/:id/pictures?name=` | the bytes of a PNG, JPEG or GIF (40 MB at most) | `201` `{ src, name, width, height }`; the same picture twice is kept once, and what a camera wrote about a photograph is left out. `415` for anything else |
| `GET /api/manuscripts/:id/pictures` | | `{ pictures: [{ name, width, height }] }` |
| `GET /api/manuscripts/:id/pictures/:name` | | the picture |
| `GET /api/manuscripts/:id/suggestions` | | `{ suggestions }`, the open ones |
| `POST /api/manuscripts/:id/suggestions/ask` | `{ agent, ask, where }` (`where`: `null` for the whole draft, or `[{ n, part?: { words, before, after, at } }]`) | Server-sent events: `started` `{ pieces, held }`, `suggestion` `{ suggestion, gone }` for each as it comes, `read` `{ n, done }`, then `done` `{ added, dropped }` or `error`. Writes only `suggestions.json` |
| `PATCH /api/manuscripts/:id/suggestions` | `{ states: { "<id>": "taken", "left" or "open" } }` | `{ settled }`. The words themselves change by `PUT draft` |
| `PUT /api/manuscripts/:msId/chapters/:n` | `{ title?, text, baseRevision?, expectedRevision? }` (Markdown) | `{ chapter, words, revision }` (or `409` `{ error, conflict: true, currentRevision, currentText }` on stale revision or destination collision) |
| `POST /api/memory` | `{ date?, title, body }` | `{ entry }` |
| `GET /api/memory/:id`, `PUT /api/memory/:id` | `{ body, was?, beside? }` | `{ id, body }`: an entry of yours exactly as its file has it. `was` is the text you started from, or several it may be; `409` when the file has changed since, `404` when it is gone, or, with `beside: <date>`, your words become an entry of the same day |
| `GET /api/agents` | | `[{ id: 'claude'|'codex'|'antigravity', installed, version, isolated, canReadLocalFiles, isolationNote, allowedOnPrivateArchive, blockedOnArchive, blockedReason }]` |
| `GET /api/mcp/commands` | | `{ archiveDir, entrypoint, claude, codex, antigravity }`: one copyable CLI command (`command`) and `stdio` descriptor per coding agent to register Alexandria's read-only MCP server. |
| `GET /api/mcp/external`, `PUT /api/mcp/external` | `{ enabled?, scope?: 'projects'\|'all', projects?: string[] }` | Read or update per-archive external terminal MCP access (`privacy/external.json`, strictly `enabled: false` and `scope: 'projects'` by default), including one-line `readable.summary`, stable `launcher` path (the installed app points it at itself each time it starts, so what the CLIs were told survives an update and works while the app is closed), `available` (`false` in the portable app), and per-CLI status/commands. `scope` changed here holds for every connected agent from that moment. `projects` alone is the new list for those kept to projects: it never changes a `scope`, so nobody is let out of it. An agent that is just being connected takes the change too. A CLI whose entries now belong in other folders is told again. Setting `enabled: false` cuts off external calls immediately and runs `mcp remove` for every connected CLI; one that refuses reads nothing more and keeps `leftBehind: true` until it is switched off again. A reason is in `warnings` (`[{ agent, text }]`) and stays in that agent's row as `problem`; a project folder that is no longer there is named in `warnings` too. Each agent has at most 20 seconds, apart from the others; Claude Code, which is told once for each folder, 6 more for every further folder. The launcher goes with the last of them. |
| `POST /api/mcp/external/connect`, `POST /api/mcp/external/disconnect` | `{ agent, scope?, projects? }` / `{ agent }` | Register or remove `alexandria` in the chosen CLI using only that CLI's own `mcp add` / `mcp remove` command (`-s local` per project for Claude Code; project-folder access also enforced in `mcp/server.mjs`). `scope` and `projects` are the limits of that agent alone: connecting one never changes what another may read, and `projects` without a `scope` means those projects. Every folder is written down (`agents.<id>.places`) before the CLI is told, so a connection that broke off can still be taken back. |
| `POST /api/summon` | `{ agent, prompt, anchor?, place, threadId?, graph?, state?, allowRearrange?, useMcp?, blind?, replyToTurnId?, retry? }` | `text/event-stream`: `started { threadId, turnId, agent, outboundId }`, `delta { text }` repeated, optional `arrangement { id, agent, scope, graph, say, do, refused }`, then `done { summon, thread, turn, do, refused, arrangement, memoryUpdates, outbound, ms }` or `error { message, code }`. Saved under `summons/`. Returns HTTP 403 JSON if the anchor is excluded. |
| `GET /api/conversations`, `POST /api/conversations` | `?anchorRef=&limit=` / same body as `/api/summon` | `{ conversations }` / SSE conversation stream. |
| `GET /api/conversations/:id`, `DELETE /api/conversations/:id`, `POST /api/conversations/restore` | `{ id }` | Get a conversation, move it from `summons/` to `trash/summons/` (`{ trashed: { id } }`, 409 while streaming), or restore it (`{ conversation }`). |
| `POST /api/conversations/:id/turns`, `/invite`, `/retry`, `/stop`, `/crux` | `{ agent, prompt?, blind?, replyToTurnId? }` | Follow-up turn, second-agent invite (with optional blind mode + crux), retry, abort stream (`{ stopped }`), or compute `{ crux, conversation }`. |
| `GET /api/arrangements`, `GET /api/arrangements/kept`, `POST /api/arrangements/kept`, `GET/DELETE /api/arrangements/kept/:name` | `{ name, agent, scope?, graph?, say?, do }` | List past and kept arrangements, save a validated arrangement by name under `arrangements/kept/`, read or move it to archive trash. |
| `GET /api/agent-memory`, `POST /api/agent-memory`, `GET/PATCH/DELETE /api/agent-memory/:id` | `?agent=&kind=&includeWithdrawn=` / entry body | Read (withdrawn omitted by default; evidence titles enriched), add, revise/withdraw (enforcing agent ownership), or trash-delete (`{ trashed: { id } }`). |
| `POST /api/agent-memory/:id/reply` | `{ stance: 'right'|'not-so'|'confirmed'|'contested'|'rejected', text? }` | `{ item }`: `"right"` confirms, `"not-so"` contests; your words in `text` are kept verbatim. |
| `POST /api/agent-memory/restore`, `POST /api/agent-memory/:id/restore` | `{ id, clearReply?, note? }` | `{ item }`: restores a trashed (Undo), withdrawn, or contested entry. |
| `POST /api/agent-memory/read` | `{ agent }` | `text/event-stream`: `reading { title }`, `claim { item }` for each grounded claim kept, then `done { added }` or `none { reason }`. Enforces privacy exclusions and logs outbound. |
| `GET/POST/DELETE /api/privacy/exclusions` | `{ ref, kind?, label?, allow? }` / `?ref=` | Read or update `privacy/exclusions.json` (exclusions and explicit allow overrides). |
| `POST /api/privacy/agents` | `{ agent, allow: true\|false }` | `{ exclusions, agents }`: explicitly allow or disallow an unisolated agent (one that can read other files on this computer) on archives with exclusions or Obsidian imports. Off by default. |
| `POST /api/privacy/preview` | `{ agent, prompt?, anchor?, threadId?, place? }` | `{ allowed, blockedReason?, willSend, excluded, summary }` before any agent call. |
| `GET /api/privacy/outbound` | `?agent=&source=&limit=` | `{ records }` from `privacy/outbound.jsonl` (exact passages sent + sha256; external MCP calls carry `source: 'external-mcp'`, `tool`, `query?`, `project?`). |
| `GET /api/errands` | | `{ errands }`, newest first: `{ id, agent, question, asked, at, endedAt, state: 'waiting'\|'running'\|'stopped'\|'done', elsewhere?, problem, books: [{ id, title, author, chapters }], chapters: [{ workId, chapters: ['read'\|'part'\|'todo'\|'private'\|'gone'\|'failed'] }], calls: { planned, made, ceiling, leftToMake }, reading: { workId, title, chapter, chapters } \| null, writing, found, claims, isNew }` |
| `POST /api/errands/plan` | `{ agent, works: [id], ceiling? }` | What sending it would mean; no agent is called: `{ agent, books, calls: { planned, ceiling, willMake }, keptBack, unread, blockedReason }` |
| `POST /api/errands` | `{ agent, question, works: [id], ceiling? }` | `202 { errand }`. One runs at a time, the others wait their turn. `ceiling` is the most calls it may make (40 if you do not say, from 2 to 1,000) |
| `GET /api/errands/:id` | | `{ errand }`: the above with `findings`, `answer: { at, answered: 'yes'\|'partly'\|'no', claims: [{ id, text, evidence: [{ ref, workId, textId, chapter, title, quote, start, end }], supported, state: 'open'\|'taken'\|'left' }], findingsLeftOut? }`, `earlier` answers, and `unread: [{ workId, title, from, to, why: 'ceiling'\|'stopped'\|'private'\|'gone'\|'failed' }]` in chapters |
| `POST /api/errands/:id/stop`, `POST /api/errands/:id/go-on` | / `{ ceiling? }` | `{ errand }`. Stop ends the agent's process; what was found stays. Going on reads only the parts that have not been read, and then answers. Claims you took or left go on into the new answer with their `id` and state; the answer before it is kept in `earlier` without them |
| `PUT /api/errands/:id/claims/:claim` | `{ state: 'taken'\|'left'\|'open', passage? }` | `{ errand }`. A claim that is taken is kept in `proposals/notes.jsonl` in the agent's name, at its passage number `passage` (from 0, the first unless you say); opening it again takes that back |
| `POST /api/errands/:id/seen`, `DELETE /api/errands/:id`, `POST /api/errands/restore` | / / `{ id }` | You have looked at what it brought; move it to `trash/errands/`; bring it back |
| `POST /api/two/plan` | `{ agents: [two of them], prompt, anchor? }` | What asking two agents would mean; none is called: `{ agents, calls: 4, passages: [{ ref, title }], blockedReason }`. |
| `POST /api/two` | `{ agents, prompt, anchor?, place? }` | `202 { conversation }`, answered in the background. The conversation has `two: [agent, agent]`, `running`, `callsLeft`, and for each question one turn of each agent: `{ id, by, status: 'streaming'\|'done'\|'failed'\|'stopped', error?, text, claims: [{ id, text, evidence, state, said?: { by, stance: 'agree'\|'disagree'\|'cannot-say', why, evidence, state } }], read?: { status, error? } }`. `said` is the other agent's word on that claim; a claim it said nothing of has none. `read` is this agent's reading of the other's answer. `evidence` is as in an errand. |
| `GET /api/two/:id` | | `{ conversation }` as it is now. `/api/events` tells of each change with `{ kind: 'two', id }`. |
| `POST /api/two/:id/go-on` | `{ prompt? }` | `202 { conversation }`. With a `prompt` your words go to both, with what was said before (four more calls). Without, only what is missing of the last round is asked for (`callsLeft`). `409` while they are answering. |
| `POST /api/two/:id/stop` | `{ agent? }` | `{ conversation }`. Stops both, or one of them; the other's answer stands. |
| `PUT /api/two/:id/claims/:turn/:claim` | `{ state: 'taken'\|'left'\|'open', said? }` | `{ conversation }`. As with an errand; with `said: true` it is the other agent's word on the claim that is taken, in its name. |
| `GET /api/proposals`, `PATCH/DELETE /api/proposals/:id` | `{ status }` | List, update status, or trash-delete agent-proposed notes in `proposals/notes.jsonl`. |
| `GET /api/state`, `PUT /api/state` | `{ key, value, seq? }` | `{ state }` (`state.json` keeps per-key `_rev: { [key]: { seq, at, deleted? } }` on disk, omitted from `{ state }`; a `PUT` with a `seq` lower than `_rev[key].seq` is ignored so a late write never overwrites a newer one) |
| `GET /api/start.js` | | a script for the page's head: sets `window.ALEXANDRIA_STATE` (merging any newer unconfirmed keys kept in `localStorage`) and `window.ALEXANDRIA_STATE_META`, and puts your theme on before the first paint |
| `GET /api/notes/tree` | `?folder=&includeAttachments=true&sync=0` | One-level folder listing: `{ root, folder, allowAgents, trail, folders: [{ path, name, notes, folders, attachments, words, updated, allowAgents }], files, counts }` |
| `GET /api/notes/list` | `?folder=&recursive=true&tag=&kind=&q=&sort=&limit=&offset=` | `{ total, limit, offset, notes: [{ id, path, folder, title, opening, words, updated, mtimeMs, allowAgents, match? }] }`; `q=` searches titles first then body words |
| `GET /api/notes/file` | `?path=<relPath>` | `{ note }` (verbatim Markdown/text with `rev` SHA-256 content hash, or binary metadata, outgoing links with the `title` and `opening` of the note each leads to, sentence backlinks, tags, tasks, front matter, `allowAgents`) |
| `POST /api/notes/file` | `{ path?, folder?, title?, content? }` | `201 { note }`; calling with only `{ folder }` creates `Untitled.md` (or `Untitled 2.md` …) with `title: ""` |
| `PUT /api/notes/file` | `{ path, content, expectedRev?, expectedMtimeMs? }` | `{ note }` saved verbatim (`409` `{ error, conflict: true, currentRev, currentContent, diskMtimeMs }` on hash or mtime conflict, `422` on non-UTF-8 file; unconfirmed replacements without `expectedRev` copy the prior file to `.trash/` first) |
| `DELETE /api/notes/file`, `POST /api/notes/trash` | `?path=` / `{ path }` | `{ trashed: { id, originalPath, trashRelPath, isDir, trashedAt } }` |
| `GET /api/notes/trash`, `POST /api/notes/trash/restore` | `{ id, targetPath? }` | `{ items }` / `{ restored }` |
| `POST /api/notes/folder`, `POST /api/notes/move` | `{ path }` / `{ from, to, updateLinks? }` | `{ folder, ref }` / `{ moved, updatedFiles, skippedFiles? }` |
| `GET /api/notes/backlinks`, `/links`, `/resolve`, `/tags`, `/tasks`, `/search` | query params | Sentence backlinks (`{ path, title, folder, text, start, end }`), outgoing links, resolution, tags, tasks, full-text search |
| `GET /api/notes/raw`, `POST /api/notes/attachment` | `?path=<relPath>` (+ raw bytes for POST) | Serves raw attachment (`nosniff`, sandboxed CSP on SVG/HTML) / saves attachment |
| `GET /api/notes/privacy`, `PUT /api/notes/privacy` | `{ folder, allowAgents }` or `{ folders }` | Folder-level agent exclusion rules synced with `privacy/exclusions.json` |
| `POST /api/notes/import/obsidian/dry-run` | `{ vaultPath }` | Strictly read-only Obsidian vault preview: folder list (`path`, `depth`, `notes`, `words`, `attachments`, `new`, `changed`, `same`, `conflict`, `suggest`, `allowAgents: false`, optional `chapters`), totals, and `skipped[]` |
| `POST /api/notes/import/obsidian/run` | `{ vaultPath, folders?: [{ path, action, allowAgents?, title?, chapterOrder? }] }` (`?stream=1` or `Accept: text/event-stream` for SSE) | Copies from the vault strictly read-only into `notes`, `daybook`, `manuscript`, `sources`, or `exclude` with incremental hash tracking, keep-both conflicts, and default `allowAgents: false`; disconnecting the stream leaves the import running; returns `{ report }` (or SSE `progress` events followed by `done { report }`, including `stopped` and `remaining`) |
| `POST /api/notes/import/obsidian/stop` | | Stops an in-flight or queued Obsidian import cleanly between files, keeping everything already copied in place with privacy rules and manifest intact so a later re-run resumes without duplicates; returns `{ stopping, running, done?, total?, folder? }` (`{ stopping: true, running: false }` when cancelling a queued import while idle) |
| `GET /api/notes/import/obsidian/progress` | | Live status of an in-flight Obsidian import (`{ running, stopping, done?, total?, folder?, startedAt?, lastReport?, lastError? }`) so a reloaded page can show progress and Stop again; after a failed run, `lastReport` is cleared and `lastError` holds the error message |
| `GET /api/notes/import/obsidian/reports` | | `{ reports }` — saved Obsidian import reports, newest first |
| `GET /api/export/options` | | `{ formats, citationStyles, citationFormats, draftImportFormats }` (plain option definitions for Studio) |
| `GET /api/export/preview/:msId?format=…` | the same options as an export, `night=1`, `ticket` | One HTML page for a frame, showing the pages of that export. A frame sends no header: it needs a ticket from `POST /api/session/ticket?target=preview`, good for one look |
| `POST /api/export/manuscript/:msId` | `{ format: 'docx'\|'epub'\|'pdf'\|'markdown', ...options }` | Binary download (`Content-Disposition: attachment`, `X-Export-Word-Count`, `X-Export-Page-Count` for PDF) |
| `POST /api/export/citation` | `{ sourceId?, textId?, blockId?, workId?, start?, quote?, style?, manuscriptId?, page?, chapter?, locator? }` | `{ style, quote, citation, citeTag, text, markdown, html, source }` formatted via `server/scholar` (built-in or added `.csl`, plus `plain`) |
| `POST /api/drafts/preview` | raw file upload (`x-filename`: `.docx`, `.md`, `.txt`, `.scriv.zip`) or `{ path, splitMode?, title?, kind? }` | `{ title, subtitle, byline, kind, parts, chapters: [{ title, part, firstWords, words, text }], warnings }` without writing to disk |
| `POST /api/drafts/import` | raw file upload (`x-filename`), `{ path, ... }`, or edited split `{ title, subtitle?, byline?, kind?, parts?, chapters }` (JSON at most 64 MB) | `201 { manuscript, chapters, warnings }` |
| `POST /api/backup` | `{ save?: boolean, destDir?, includeTrash?, includeHistory?, thin?: boolean }` (optional; `includeHistory` defaults to `true`) | `.zip` binary download, or `{ ok, path, filename, size, fileCount, totalBytes, manifest, thinned? }` when saving to a folder (`manifest.includeHistory` records whether `history/` was included) |
| `GET /api/backup/settings`, `PUT /api/backup/settings` | `{ enabled?, folder?, includeHistory?, keepDaily?, keepWeekly?, keepMonthly?, runNow? }` | `{ settings, interruptedRestore? }` (stored locally in `backup-settings.json`, excluded from backups) |
| `GET /api/backup/list` | optional `?dir=<folder>` | `{ folder, backups }` |
| `GET /api/backup/inspect?file=<filename>` | | `{ counts, createdAt, includeHistory }` of one backup in the chosen folder |
| `POST /api/backup/restore` | raw `.zip` upload or `{ path }` | `{ ok, restoredFiles, preservedAt, manifest }` (verifies checksums first and preserves prior archive under `.trash/pre-restore-.../`) |
| `POST /api/backup/recover` | | `{ recovered, restoredFrom?, movedInterruptedTo?, restoredEntries? }` |
| `GET /api/sources`, `GET /api/styles`, `POST /api/works/:id/source` | optional `?q=` | Studio shortcuts: picker rows `[{ id, key, title, author, year, type, workId }]`, styles `[{ id, name, class, builtin }]`, and `{ source, created }` for a Library book |
| `POST /api/manuscripts/:id/citations` | `{ texts?: { "<nn>": markdown }, style? }` | Live chapter citations across the manuscript (defaults to `manuscript.json` `style`): `{ style, styleClass, chapters: { "<nn>": [{ from, to, text, note?, noteHtml?, noteNumber?, missing? }] }, works: [{ id, text, html, runs }], missing, ms }` |
| `GET /api/scholar/sources`, `POST /api/scholar/sources`, `POST /api/scholar/sources/from-work/:workId` | `?q=&type=&workId=&hasFile=` / CSL-JSON body | `{ sources, picker }` (usefulness-ranked for Studio autocomplete) / `{ source }` / `{ source, created }` (see `app/docs/SCHOLAR.md`) |
| `GET /PATCH /DELETE /api/scholar/sources/:id`, `GET /api/scholar/files/:sourceId/:filename` | patch fields | `{ source }` / trash result / sandboxed Zotero attachment bytes |
| `POST /api/scholar/import`, `GET /api/scholar/export` | `{ content, format?, onDuplicate? }` or `{ dirPath }` or raw Zotero ZIP / `?format=bibtex|ris|csl-json&download=1` | `{ format, imported, skipped, errors, warnings }` / exported bibliography |
| `GET /POST /api/scholar/styles`, `DELETE /api/scholar/styles/:id`, `POST /api/scholar/citations/render` | CSL XML / `{ markdown, style?, manuscriptId?, chapterId?, firstNote? }` | `{ styles }` / `{ style }` / live citations (`start`, `end`, `label`, `noteText`, `runs`), `notes`, `bibliography`, `missing` |
| `POST /api/scholar/quotations/copy`, `GET /DELETE /api/scholar/quotations/:id`, `GET /api/scholar/quotations/resolve`, `POST /api/scholar/quotations/verify` | `{ workId, textId?, blockId, start?, end?, page?, quote?, style? }` / `{ markdown?, manuscriptId?, chapterId? }` | `{ quotation, citation, marker, markdown, html }` / target with `route: "#reader/<textId>?at=<blockId>"` / mismatch report |
| `GET /POST /PATCH /DELETE /api/scholar/projects` & `/api/scholar/projects/:projectId/notes` | project & note JSON (`question`/`claim`/`evidence`, passage `links`, `tags`, `body`, optional `proposedBy`) | Plain-file projects and Markdown notes with lossless front-matter patching |
| `GET /api/scholar/projects/:projectId/table` | `?style=` | Reading table projected from the project's plain-file notes (one store, no copy): `{ project, style, rows, columns, cells, bibliography }` (see Reading Table below) |
| `POST /api/scholar/projects/:projectId/table/sources`, `DELETE .../sources/:rowKey` | `{ sourceId?, workId? }` | Pins or unpins a source/book row in `project.json` `tableSources` without deleting notes |
| `POST /api/scholar/projects/:projectId/table/cells`, `POST .../cells/:noteId/keep`, `DELETE .../checks` | passage & question JSON / `?rowKey=&questionId=` | Verifies verbatim passage against disk and saves an evidence note (`201 { note, entry }`) / keeps an agent-proposed cell (`status: 'verified'`) / clears a signed empty check |
| `POST /api/scholar/projects/:projectId/table/propose/preview`, `POST .../propose`, `POST .../propose/:runId/stop` | `{ agent, cells: [{ rowKey, questionId }], confirm? }` | Previews exact outbound disclosure (`{ allowed, cells, excluded, totalChars, estimatedTokens }`) / streams verified proposals (`text/event-stream` or JSON with `?stream=0`, saving each cell atomically and signing honest empty checks) / stops an active run while keeping what arrived |
| `GET /api/scholar/projects/:projectId/table/export` | `?format=docx\|csv&style=&includeProposed=0\|1` | Downloads a landscape Word table (repeating heading row, short citations with pages, bibliography beneath) or formula-guarded RFC 4180 CSV |
| `GET /api/scholar/lookup/info`, `POST /api/scholar/lookup` | `?doi=` or `?isbn=` / `{ doi?, isbn?, confirm: true, save? }` | Offline service disclosure (`Crossref` / `Open Library`) / opt-in CSL-JSON lookup (400 unless `confirm: true`) |
| `GET /api/scholar/returns`, `GET /api/scholar/returns/let-go` | `?for=today\|chapter&limit=&textId=&manuscriptId=&chapter=&recordShown=0\|1` | Marks and notes returning at good moments for today (morning page) or for an open chapter (Reader margin), in their place in the book; append-only `scholar/returns.jsonl`, never overdue, never modifying `notes/*.jsonl` (see Returning Marks below) |
| `POST /api/scholar/returns/shown`, `POST /api/scholar/returns/:annotationId/action` | `{ surface, contextRef?, items }` / `{ action: 'keep'\|'let-go'\|'answer'\|'restore', text?, title?, projectId?, questionId?, relation? }` | Records shown returns (cooling them down and rotating the lead) or acts on a mark (`keep` rests it, `let-go` stops it returning without deleting it, `answer` writes a verbatim reflection to Your memory or an open question, `restore` brings a let-go mark back) |
| `GET /api/discoveries` | `?status=&q=&limit=&cursor=` | `{ items, nextCursor, total, counts: { new, kept, contested, dismissed } }` backed by plain `discoveries/d-*.json` files and rebuildable `.alexandria/discoveries-index.json` |
| `GET /api/discoveries/settings`, `PUT /api/discoveries/settings` | `{ mode?: 'off'\|'ask'\|'daily', perDay?, ceiling?, agent?, respectBattery?, idleSeconds?, localEmbeddings?, whileWriting?: { allowed?: boolean, agent?, ceiling?: 2-500 } }` | Current discovery limits, `usedToday`, `remainingToday`, `foundToday`, `supportedAgents`, `answerAgents`, `pausedReason`, `onBattery`, and `busy` (strictly `mode: 'off'` by default). `whileWriting: { allowed, agent?, ceiling, usedToday, remainingToday, trouble }` is apart from all of these: `allowed` is `null` until you have said yes or no; a yes is given to the agent chosen then, whose id is kept with it as `agent`, and choosing another makes it `null` again, while a no holds for all; a yes sent with the `agent` the question named is refused with `409` if another has been chosen since; its 60 calls a day and the discoveries' `ceiling` never use each other up, and `trouble` says why your agent last couldn't answer |
| `POST /api/discoveries/activity` | `{}` | Records typing/reading activity to defer unasked daily background checks (`{ ok, lastActivityAt }`) |
| `GET /api/discoveries/candidates` | `?about=&limit=` | Local privacy-filtered candidate pairs (`{ candidates, localOnly, stats }`) across books, manuscripts, memories, and linked notes (`note:<path>`, skipping already-linked note pairs) without calling an agent; `localOnly` holds strong unjudged local leads whose side(s) are excluded from agents (weak excluded-side pairs are dropped) |
| `GET /api/discoveries/graph-links` | | Non-dismissed discovery links (`{ links: [{ discovery, from, to, why, agent, strength, status, kind }] }`) |
| `POST /api/discoveries/look` | `{ between?: [ref]\|[ref, ref], about?, agent?, maxAttempts? }` | `text/event-stream`: `looking { left, right, signal, attempt, total }` as each real pair is judged, then `found { discovery, attempts }` or `none { reason, attempts, blocked?, alreadyLinked?, ceilingReached?, modeOff?, localOnly? }` (passages under `note:` / `note-folder:` exclusions are never sent to any agent, nor their title or folder) |
| `GET /api/discoveries/:id`, `DELETE /api/discoveries/:id` | | Read one discovery (`{ discovery }`) or move it to `trash/discoveries/` (`{ ok, id, trashedTo }`) |
| `POST /api/discoveries/:id/verdict`, `POST /api/discoveries/:id/answer` | `{ verdict: 'kept'\|'contested'\|'dismissed'\|'new', reason?, answer?, agent? }` / `{ agent?, reason?, stream? }` | Saves your verdict and verbatim reason, updates preference learning (undone cleanly by `'new'`), and lets the agent that made a contested discovery answer in place (`answers[]`), streaming `started` / `delta` / `done` / `error` SSE events when `Accept: text/event-stream` or `stream: true` (or returning JSON otherwise) |
| `POST /api/connections/while-writing` | `{ paragraph, manuscriptId?, chapterId?, dismissedRefs? }` | One passage from your books, notes, memories or linked notes that bears on the paragraph you have just finished, or silence, which is the normal state: `{ items, silent, judged, tookMs, asks?, agentSkippedReason? }` with zero or one item. An item has the verbatim archive `quote` with its `start` and `end`, `relation`, `open`, and `sentence: { start, end }`: the sentence it bears on, in UTF-16 offsets inside the exact `paragraph` sent, without white space at either end, or `null` when that can't be told. A passage in nearly the same words is found on this computer, in under 100 ms with 500 books (`judged: false`, `relation` `'earlier'` or `null`). Anything more needs your yes, `whileWriting.allowed` in the discovery settings: until you have answered nothing goes out, and `asks: true` says that this is a paragraph your agent would have been asked about. After a yes your agent is called up to twice and the answer takes 10 to 20 seconds: first with the paragraph alone, to put its idea into plain search lines (a paragraph with no idea ends here); then with the paragraph and up to 40 passages found with those lines on this computer, to pick one (`judged: true`, `relation` `'agrees'` or `'contradicts'`, `fit` 85 to 100) or none. Both calls count toward `whileWriting.ceiling` and are in `privacy/outbound.jsonl`. One question at a time for each archive, and never twice about the same paragraph unless it changed in substance. `agentSkippedReason`: `off`, `not-answered`, `not-installed`, `ceiling`, `busy`, `failed` (then the agent is left alone for five minutes), `malformed`, `aborted`, `excluded` (the draft is private) or `no-draft` (without `manuscriptId`, or with a chapter of another draft, nothing is sent). Closing the request stops the agent. Books, notes and drafts in `privacy/exclusions.json` are never sent. How well it does: `docs/quality-eval/while-writing.md`. |
| `GET /api/templates`, `GET/PUT/DELETE /api/templates/file`, `POST /api/templates`, `POST /api/templates/render` | `?kind=note\|day\|book\|chapter` / `?id=` / `{ name, kind, content, isDefault?, fromPage?, replace? }` / `{ id, page?, name?, isDefault?, expectedRev? }` / `{ id?, kind?, vars }` | Plain-file user templates under `<archive>/templates/` (atomic writes, trash on delete, single-pass safe `{{token}}` expansion keeping unknown tokens verbatim). `fromPage` leaves out what names that one page; `replace` trashes the one of the same name and answers `replaced` |
| `GET /api/templates/trash`, `POST /api/templates/restore` | `{ id }` | Trashed templates, and one put back under its own kind (409 if the name is taken) |

## Reading table (`/api/scholar/projects/:projectId/table`)

Sources stand against your project's questions in one table projected directly from `scholar/projects/<id>/notes/*.md` and `project.json` (`tableSources`, `tableChecks`)—one store, zero duplicate copies.

- **`GET /api/scholar/projects/:projectId/table?style=`** — Example answer:
  ```json
  {
    "project": { "id": "proj-on-memory", "title": "On Memory", "description": "", "manuscriptId": "ms-essay" },
    "style": "chicago-note-bibliography",
    "rows": [{ "rowKey": "plato-phaedrus", "sourceId": "plato-phaedrus", "workId": "w-phaedrus", "title": "Phaedrus", "author": "Plato", "year": "2011", "shortCitation": "Plato, Phaedrus", "readable": true, "pinned": true }],
    "columns": [{ "questionId": "rn-001", "title": "Did they fear writing?", "status": "open", "claims": [{ "id": "rn-002", "title": "Writing weakens memory.", "status": "draft" }] }],
    "cells": {
      "plato-phaedrus::rn-001": {
        "rowKey": "plato-phaedrus",
        "questionId": "rn-001",
        "entries": [{ "noteId": "rn-003", "title": "Thamus warns Theuth", "body": "", "status": "verified", "proposedBy": null, "claimId": "rn-002", "relation": "supports", "quote": "this discovery of yours will create forgetfulness", "workId": "w-phaedrus", "sourceId": "plato-phaedrus", "textId": "t-phaedrus-2", "blockId": "t-phaedrus-2:358", "start": 102, "end": 152, "page": "275a", "shortCitation": "Plato, Phaedrus, 275a", "shortCitationRuns": [{ "text": "Plato, " }, { "text": "Phaedrus", "italic": true }, { "text": ", 275a" }], "updated": "2026-12-22T12:00:00.000Z" }],
        "notFound": null
      }
    },
    "bibliography": [{ "id": "plato-phaedrus", "text": "Plato. Phaedrus...", "html": "Plato. <i>Phaedrus</i>...", "runs": [{ "text": "Plato. " }, { "text": "Phaedrus", "italic": true }] }]
  }
  ```
- **`POST /api/scholar/projects/:projectId/table/sources`** (`{ sourceId?, workId? }`) — Example answer:
  `{ "row": { "rowKey": "plato-phaedrus", "sourceId": "plato-phaedrus", "workId": "w-phaedrus", "title": "Phaedrus", "author": "Plato", "year": "2011", "shortCitation": "Plato, Phaedrus", "readable": true, "pinned": true }, "tableSources": ["plato-phaedrus"] }`
- **`DELETE /api/scholar/projects/:projectId/table/sources/:rowKey`** — Example answer:
  `{ "ok": true, "rowKey": "plato-phaedrus", "tableSources": [] }`
- **`POST /api/scholar/projects/:projectId/table/cells`** (`{ rowKey?, sourceId?, workId?, questionId, claimId?, textId?, blockId?, start?, end?, quote?, page?, title?, body?, relation? }`) — Example answer (`201`):
  `{ "note": { "id": "rn-003", "kind": "evidence", "status": "verified", "proposedBy": null, "parentId": "rn-001", "links": [{ "ref": "rn-001", "relation": "supports", "sourceId": "plato-phaedrus", "workId": "w-phaedrus", "textId": "t-phaedrus-2", "blockId": "t-phaedrus-2:358", "start": 102, "end": 152, "page": "275a", "quote": "this discovery of yours will create forgetfulness" }] }, "entry": { "noteId": "rn-003", "shortCitation": "Plato, Phaedrus, 275a", "status": "verified" } }`
- **`POST /api/scholar/projects/:projectId/table/cells/:noteId/keep`** — Example answer:
  `{ "note": { "id": "rn-004", "kind": "evidence", "status": "verified", "proposedBy": "claude", "title": "Memory aid" } }`
- **`DELETE /api/scholar/projects/:projectId/table/checks?rowKey=&questionId=`** — Example answer:
  `{ "ok": true, "rowKey": "plato-phaedrus", "questionId": "rn-001" }`
- **`POST /api/scholar/projects/:projectId/table/propose/preview`** (`{ agent, cells: [{ rowKey, questionId }] }`) — Example answer:
  `{ "allowed": true, "blockedReason": null, "agent": "claude", "agentName": "Claude", "cellCount": 1, "allowedCount": 1, "cells": [{ "rowKey": "plato-phaedrus", "questionId": "rn-001", "sourceTitle": "Phaedrus", "questionTitle": "Did they fear writing?", "allowed": true, "blockedReason": null, "excerptCount": 1, "promptChars": 920, "willSend": [{ "ref": "t-phaedrus-2:358", "workId": "w-phaedrus", "kind": "passage", "id": "t-phaedrus-2:358", "title": "Phaedrus (275a)", "text": "For this discovery of yours...", "chars": 120 }, { "ref": "rn-001", "kind": "question", "id": "rn-001", "title": "Did they fear writing?", "text": "Did they fear writing?", "chars": 22 }, { "ref": "rn-002", "kind": "claim", "id": "rn-002", "title": "Writing weakens memory.", "text": "Writing weakens memory.", "chars": 23 }] }], "excluded": [], "totalChars": 920, "estimatedTokens": 230 }`
- **`POST /api/scholar/projects/:projectId/table/propose`** (`{ agent, cells: [{ rowKey, questionId }], confirm: true }`) — Streams SSE (`started`, `cell`, `done`, `error`; or JSON with `?stream=0`). Example `cell` events:
  `{ "runId": "tbl-m1a2b3-c4d5e6", "rowKey": "plato-phaedrus", "questionId": "rn-001", "status": "proposed", "agent": "claude", "note": { "id": "rn-004", "status": "proposed", "proposedBy": "claude" } }`
  or when nothing is found (cell stays empty, signed):
  `{ "runId": "tbl-m1a2b3-c4d5e6", "rowKey": "plato-phaedrus", "questionId": "rn-002", "status": "none", "agent": "claude", "notFound": { "rowKey": "plato-phaedrus", "questionId": "rn-002", "agent": "claude", "agentName": "Claude", "reason": "The dialogue does not discuss printing presses.", "checkedAt": "2026-12-22T12:01:00.000Z" } }`
- **`POST /api/scholar/projects/:projectId/table/propose/:runId/stop`** — Example answer:
  `{ "ok": true, "runId": "tbl-m1a2b3-c4d5e6", "stopped": true }`
- **`GET /api/scholar/projects/:projectId/table/export?format=docx|csv&style=&includeProposed=0|1`** — Example response:
  Binary attachment (`application/vnd.openxmlformats-officedocument.wordprocessingml.document` landscape `.docx` with repeating heading row, short citations + pages, and bibliography beneath; or `text/csv; charset=utf-8` with UTF-8 BOM and `'`-prefixed formula guard on cells starting with `=`, `+`, `-`, `@`, tab, or CR).

## What you marked comes back (`/api/scholar/returns`)

Returns a small handful (default 3, max 5) of your marks and notes from `notes/*.jsonl` at good moments—for today (morning page) or for the chapter open in the Reader margin—without scores, streaks, or an overdue queue. State lives in one append-only event log (`scholar/returns.jsonl`, unique non-sequential `id` per line for clean two-computer union merge) and never edits or deletes `notes/*.jsonl`. The same book does not lead twice in a row while another one qualifies. A mark you let go is never returned or used as a reason for anything again; only `restore` brings it back, not a later `keep` or `answer` from a computer that had not heard of it.

Each event names the note it is about by the note's `uids`, and applies to every note that has all of them. A note made in the app gets one `uid` that never changes, while its id can be given again after a removal and can change in a sync. A sync that joins two notes joins their `uids`; "Keep both" gives each version one more, so they share the history from before and nothing after. A note without `uids` is known by its id and passage. After a sync two books can hold the same id: send the item's `work.id` as `workId` with `shown` and `action` (without it such an id answers 409).

- **`GET /api/scholar/returns?for=today&limit=3`** (morning page; also supports `?for=chapter&textId=<id>` for the Reader margin, optional `manuscriptId`, `chapter`, `recordShown=1`) — Example answer:
  ```json
  {
    "surface": "today",
    "generatedAt": "2026-12-22T21:10:00.000Z",
    "context": {
      "reading": { "workId": "w-phaedrus", "textId": "t-phaedrus-2", "title": "Speech of Socrates" },
      "writing": { "manuscriptId": "ms-essay", "chapterId": "ms-essay/01", "title": "External Memory" }
    },
    "items": [
      {
        "annotationId": "a-001",
        "kind": "note",
        "date": "2026-10-12",
        "quote": "this discovery of yours will create forgetfulness",
        "note": "Thamus warns against mistaking reminders for wisdom",
        "motifs": [],
        "work": { "id": "w-phaedrus", "title": "Phaedrus", "author": "Plato", "year": -370 },
        "chapter": { "id": "t-phaedrus-2", "title": "The Myth of Theuth", "n": 2, "page": "275a" },
        "place": {
          "workId": "w-phaedrus",
          "textId": "t-phaedrus-2",
          "blockId": "t-phaedrus-2:358",
          "start": 102,
          "end": 152,
          "page": "275a",
          "route": "#reader/t-phaedrus-2?at=t-phaedrus-2:358",
          "context": {
            "before": "Theuth praised letters as an elixir of memory.",
            "block": "For this discovery of yours will create forgetfulness in the learners' souls.",
            "after": "They will trust to the external written characters."
          }
        },
        "reason": {
          "kind": "writing",
          "label": "Echoes your draft “External Memory”",
          "ref": "ms-essay/01",
          "title": "External Memory",
          "route": "#studio/ms-essay/01",
          "sharedWords": ["forgetfulness", "thamus"]
        },
        "history": { "lastShownAt": null, "lastActedAt": null, "lastAction": null, "answersCount": 0 }
      }
    ]
  }
  ```
- **`POST /api/scholar/returns/shown`** (`{ surface: 'today'|'chapter', contextRef?, items: [{ annotationId, workId?, lead?, reasonKind? }] }`) — Example answer:
  `{ "ok": true, "recorded": 1, "events": [{ "id": "ret-1766437800000-a1b2c3d4", "at": "2026-12-22T21:10:00.000Z", "type": "shown", "annotationId": "a-001", "workId": "w-phaedrus", "uids": ["5b0c7a1e-3f64-4d0e-9a51-7c2f8e6d1b90"], "surface": "today", "lead": true, "reasonKind": "writing", "contextRef": "ms-essay/01", "restUntil": "2026-12-29T21:10:00.000Z" }] }`
- **`POST /api/scholar/returns/:annotationId/action`** (`{ action: 'keep'|'let-go'|'answer'|'restore', workId?, text?, title?, projectId?, questionId?, relation? }`) — Example answer (`action: 'answer'` to Your memory):
  `{ "ok": true, "action": "answer", "annotationId": "a-001", "workId": "w-phaedrus", "answer": { "kind": "memory", "entry": { "id": "h-2026-12-22", "title": "On Phaedrus", "kind": "reflection" } }, "event": { "id": "ret-1766437805000-d4e5f6a7", "at": "2026-12-22T21:10:05.000Z", "type": "answer", "annotationId": "a-001", "workId": "w-phaedrus", "uids": ["5b0c7a1e-3f64-4d0e-9a51-7c2f8e6d1b90"], "answerKind": "memory", "answerRef": "h-2026-12-22", "restUntil": "2027-02-05T21:10:05.000Z" }, "state": { "annotationId": "a-001", "workId": "w-phaedrus", "letGo": false, "lastAction": "answer" } }`
- **`GET /api/scholar/returns/let-go`** — Example answer:
  `{ "items": [{ "annotationId": "a-002", "kind": "mark", "date": "2026-09-01", "quote": "...", "note": "", "work": { "id": "w-walden", "title": "Walden", "author": "Henry David Thoreau" }, "place": { "workId": "w-walden", "textId": "t-walden-1", "blockId": "t-walden-1:10", "route": "#reader/t-walden-1?at=t-walden-1:10" }, "letGoAt": "2026-12-22T21:12:00.000Z" }] }`

## Writing days

What was written on each day, for each manuscript. A line of `days/<year>.jsonl`:

`{"id":"2026-12-22-3f9c01ab","day":"2026-12-22","written":612,"out":140,"came":{"pasted":900},"elsewhere":35,"before":11400,"from":"2026-12-22T08:02:11.000Z","at":"2026-12-22T21:40:03.000Z"}`

- `written` and `out`: words you added and took away, by hand. A sitting is measured against the text as it stood when you sat down: a word typed and mended is one word, and a paragraph or phrase that only moved is none, also between chapters. A sitting ends as for versions, after 30 minutes.
- `came`: words that came in whole. `pasted` and `restored` (a chapter from the trash, an undo) count from more than 250 words at a time; smaller ones are yours. `quoted`, `suggested` (taken from an agent) and what a version brings back count always. What went and comes back in the same sitting (carried, undone, brought back) is not among them: it is as if it had never gone.
- `elsewhere`: how many words longer a chapter was than the app had left it. Another program changed it, and nobody can say whose words they are.
- `before`: only on the first line of a manuscript, the words that stood there when the record began. An imported draft is all `before`.
- `day` is the day where you are. Over midnight a new line begins. `from` and `at` are the first and the last save of the line; by them a version finds its day in any time zone.
- `id` is the day and a mark of the computer. A computer writes only its own lines, so two copies of the file are joined line by line in a sync; of one line with the same `id` and `from`, the later `at` counts. Lines nobody can read are left as they are.
- The file is written after the save has been answered. When it cannot be read or written, writing goes on and nothing is said.
- In the answer, `began: { n, words }` holds the first words of that day and their chapter. They are read from the versions, never kept, and `words` is `null` on a day when words came in whole: nobody can say then that the first ones were yours. A day no line knows is worked out from the versions too, as `untold: { added, out }`: there typing and pasting cannot be told apart.
- `target` is `null` until you set one, else `{ words, by, day, left, days, aDay }`: `days` are those left until `by` with today, and `aDay` the share of each, which stands still while you write. After `by` both are `null`.
- Words saved through `PUT /api/manuscripts/:msId/chapters/:n` are not counted.

## Rules both sides keep

- Your words are never changed by the server or by an agent. An agent run by `/api/summon` gets read-only access to the archive folder.
- Imported book markup is reduced to text blocks; no script or style from an EPUB ever reaches the page.
- Paths from requests are checked so nothing outside the archive is read or written.
- Nothing invented is shown as yours: a collection with nothing in it is empty, not filled with sample content.
- In manuscripts, `n` in `ms-<slug>/<nn>` is a chapter's permanent name, never reused even after the chapter moves to trash; the place is the order of `chapters` in `manuscript.json`. A chapter missing from `order` moves to `.trash/` with its words; putting it back in `order` brings it back under the same name. An automatic version is kept before the first change of a sitting (30 minutes idle or since server start) and before any single save that removes more than 200 words from a chapter.

## The archive checks itself

At start the server reads, in a worker, the files that changed since the last reading; once a week, after five idle minutes, it reads them all and runs SQLite's `quick_check` on its databases. It reports over `/api/events` as `{ kind: 'check', action: 'issues', count }`, only when there is something to report.

- An unfinished save (`.<file>.<process>.<12 hex>.tmp`) is never deleted. After 24 hours one that is empty or the same as its file goes to `.trash/`; any other stays where it is and is listed. Other `.tmp` files are yours and are left alone.
- `unfinished/` (`unfinished saves/` if you have a file of your own called `unfinished`) holds the unfinished saves you set aside, under the paths of the files they were saves of. The app never reads it (beside its file, a copy of marks or of a chapter would be read as more marks or one more chapter), and backups include it.
- A file that is only in the cloud (a size and no blocks; on Windows only above 4 KB, or inside a synced folder) is not opened, and nothing still arriving is listed.
- A file that fails to read is read again a few seconds later before it is listed.
- A broken cache under `.alexandria/` is set aside and built again. `undo/`, `models/`, `peers/`, `locks/`, `import-queue.json` and `import-staging/` are not caches and are never rebuilt or removed by the check.

## Live arrangement (`POST /api/arrange`)

Real agents can arrange the interface and the five standalone WebGL graphs (`celestial`, `cloisonne`, `murmuration`, `pixelfield`, `planet`) within their documented vocabularies (`app/server/vocab/*.json`, checked by `app/server/vocab/validate.mjs`).

- **Archive records:** `<archive>/arrangements/arr-<nn>.json` stores each arrangement request, agent, raw reply, validated directives (`do`), and any refused entries (`refused`). Named kept arrangements are stored under `<archive>/arrangements/kept/<id>.json` (deleted or replaced versions move to `<archive>/trash/arrangements/`).
- **Page & library verbs (`passages.gather`, `thread.follow`, `page.fold`, `library.group`, `desk.set`):** validated against real archive references and verbatim quotes/offsets (`thread.follow` stops and `desk.set` `chapter` also accept book chapter `text` ids); advertised to agents in `POST /api/arrange` and conversation prompts (together with real archive reference context) when the client includes them in `state.supportedVerbs`.
- **Endpoint:** `POST /api/arrange`
  - **Body:** `{ agent: 'claude'|'codex'|'antigravity', request, place, graph?: string|null, state?: object }`
  - **Answer:** `text/event-stream`: `progress { stage, message }`, then `done { id, say, do, refused, scope, graph, agent, ms }` or `error { message }`.
  - Runs the chosen CLI with isolated read-only archive MCP access and a 120 s limit, strips excluded `openText`/`lastOpen` items and logs outbound disclosure to `privacy/outbound.jsonl`, parses JSON strictly (never `eval`), validates against the active vocabulary removing out-of-range or unknown items with reasons, and retries once with the error if JSON parsing fails or nothing survives validation.
  - The interface (`app/ui/js/arrange.js`, `app/ui/js/hand.js`) routes appearance/layout/list/graph requests from Ask (`@`) to `/api/arrange` (including `lastOpen` book/manuscript context when on Graph or Library), applies returned directives through `window.alexandria.direct(...)`, persists active shell and graph arrangements in `store` (`hand.state`) across reloads and `archive:changed` redraws, and keeps every batch signed, logged, one Step back from undone, and comparable with Hold (`U`).

## The real-archive knowledge graph

- `app/server/graph-real.mjs` builds the graph returned by `ALEXANDRIA.makeGraph()` and `ALEXANDRIA.graphToTyped()` in `GET /api/corpus.js`, strictly from real archive items (works, chapters, marked blocks/footnotes, annotations, manuscripts, chapters, characters, human memory, summons, agent memory, discoveries). Zero filler nodes and zero invented dates: works carry their real publication year (or import year when unknown); notes, manuscripts, memories, and summons carry the year they were written.
- Every node's `id` equals its `ref` and resolves via `ALEXANDRIA.get(id)` (including linked notes `note:<relPath>` via `ALEXANDRIA.linkedNotes` in `mode=graph`). Clusters are real groupings: pure `kind: 'folder'` clusters for linked notes (at most 12, laid out first around the center, never mixed with books), one per book (or linked-book groups above the 36-cluster budget), plus `Manuscripts` and `Your memory` when present; your notes pull the passages they touch closer together.
- Cross-work and note-to-book textual edges are computed deterministically from shared distinctive vocabulary (TF-IDF across chapters and linked notes, filtering stopwords and edition boilerplate, requiring at least three shared distinctive words); `[[wikilinks]]` between linked notes carry `kind: 'links'`; every non-`"chapter of"` edge stores its explanation on `edge.why`. Non-dismissed discovery links carry `edge.discovery` pointing to the discovery id.
- The five graph pages in `app/ui/graphs/` load `/api/corpus.js?mode=graph`.
- The Graph place (`app/ui/js/places/graph.js`) offers the five graphs, opens the one its theme names until you choose another, draws it again when the archive changes, and routes `{ type: 'graph.open', id }` from hosted graphs to Reader, Studio, or Your memory.

## Two agents on one question (`app/server/agents/two.mjs`)

- Four calls: each answers alone, then each reads the other's claims. The second two start only when both answers are there; when one fails or is stopped, the other's stands alone.
- Both get the same passages: the place it is asked about with its neighbours, and what else in the books answers the question, 24 at most. Neither has tools. In a second round neither sees the other's new answer.
- What is marked never to be sent stays out by every road: the words it is asked about, words of a private book in the question or in a reply (`403`, and no agent is called), passages, and earlier turns that drew on such a book. It is looked at again before each of the four calls. `privacy/outbound.jsonl` holds the words it is asked about too (`kind: 'anchor'`).
- An answer is a list of claims, and `text` is those claims, unchanged. Nothing is summed up or judged by the server or by a third call. Quotations are checked as in an errand.
- They answer at the same moment. With less than 2.5 GB of memory free the second starts when the first is through.
- In the archive's list (`summons`) such a conversation has `two: [agent, agent]` and `parting: { by, text, against }`, the first claim of the last answers that the other disagrees with, or `null`; it is never shown as the answer of one of them.
- A claim the other disagrees with is proposed with `disputed: { agent, note }`, the other's reason in its name, also when that comes after the claim was taken; no agent can write it itself; a disagreement that is taken carries the claim it is against.
- With a reply go your questions first, then both answers of each round to the same length, the latest first; what is too long ends after a whole claim.
- It is one conversation in `summons/`. `turns`, `invite`, `retry` and `crux` of the ordinary conversation routes refuse it. Nothing goes on by itself: what was running when the app closed is `stopped`.

## Errands (`app/server/agents/errands.mjs`)

- An errand starts only because you send it or let it go on. What was running or waiting when the app closed is `stopped` until you do.
- The agent has no tools and no path. It gets the passages of one part, marked as data, and is asked for findings; each call is counted before it is made and recorded in `privacy/outbound.jsonl` with `purpose: 'errand'`, your question, the passages, and for the last call what the agent had noted. A part is measured with everything that goes with its words. After every part the findings are saved. The last call writes the answer from the findings and nothing else, and one call is always kept for it.
- Each part is taken from the books as they are when its turn comes: what was changed is read as it is now, what was made private or removed is not read and is named in `unread`. A chapter that takes several calls and is edited between them is read on by its words, not by places in it. Before the answer is asked for, findings whose words no longer stand in a book, or are private now, are left out. When there are more findings than one call holds, they are taken evenly from everything that was read, and `findingsLeftOut` says how many stayed out.
- A quotation counts as word for word after folding three things (`app/server/agents/quotes.mjs`): a run of spaces of any kind or line breaks is one space, ‘ ’ ‚ ‛ are ', and “ ” „ ‟ are ". Nothing else is folded: case, dashes, ellipses, hyphens and accents have to be the same. It has at least three words, or sixteen letters, and never cuts a word or a number: “can” out of “can’t”, “well” out of “well-known” and “1” out of “1,000” do not count. The words that are saved are the book's own. A quotation that is not there is thrown away; a claim with none left has `supported: false`.

## Archive MCP server (`app/server/mcp/server.mjs`)

- Speaks MCP JSON-RPC 2.0 over stdio (`node app/server/mcp/server.mjs --archive <dir> --agent <claude|codex|antigravity>`, with `--external` for a CLI the person connected in Settings, where every call is checked against `privacy/external.json` and the folder the CLI runs in, or `--token <hex>` for isolated single-use handoff without passing the archive path in CLI arguments).
- Exposes seven tools: `search_archive`, `read_passage`, `list_notes`, `propose_note`, `list_own_memory`, `add_own_memory`, and `revise_own_memory`.
- Covers books, marginal annotations, linked notes under `memory/notes/**` (`note:<path>`), manuscripts, and personal memory; enforces `privacy/exclusions.json` (including `note:` and `note-folder:` exclusions for text, titles, folder names, counts, and links), records outbound reads to `privacy/outbound.jsonl`, and fences all returned archival material inside `<archive-material>` blocks.
- `GET /api/mcp/commands` returns one copyable registration command each for Claude Code (`claude mcp add`), Codex (`codex mcp add`), and Antigravity (`agy mcp add`).
- `GET /api/agents` includes per-agent isolation fields (`isolated`, `canReadLocalFiles`, `isolationNote`, `allowedOnPrivateArchive`, `blockedOnArchive`, `blockedReason`). Any agent that can read other files on this computer is blocked (`403`) on archives with excluded items or Obsidian imports until allowed via `POST /api/privacy/agents` (`{ agent, allow: true|false }`).

### Calibre library import

- **`GET /api/import/calibre/where`** — Reads only `library_path` from Calibre's `global.py.json` and returns `{ "folder": "/path/to/Calibre Library" }` when that folder exists and contains `metadata.db`, or `{ "folder": null }` otherwise.
- **`POST /api/import/calibre/dry-run`** (`{ folder }`) — Copies `metadata.db` to a temporary folder (never opening or modifying the Calibre library), inspects all books, selects the best readable format (`EPUB > KEPUB > PDF > DOCX > HTML > MD > TXT`), matches books already in the archive (including when one side has an alternative title, edition label, or non-collection paired subtitle and the shorter title is the whole of the other side, with matching author), and returns counts and per-book states (`ready | here | unsupported | missing`). Example answer:
  `{ "folder": "/path/to/Calibre Library", "libraryName": "Calibre Library", "totalBooks": 2, "readyCount": 1, "alreadyInArchiveCount": 1, "unsupportedCount": 0, "missingFileCount": 0, "series": [{ "name": "Sea Tales", "count": 1 }], "tags": [{ "name": "fiction", "count": 2 }], "formats": [{ "name": "EPUB", "count": 2 }], "books": [{ "id": 1, "title": "Moby-Dick", "author": "Herman Melville", "series": "Sea Tales", "seriesIndex": 1, "tags": ["fiction"], "format": "EPUB", "cover": true, "state": "ready", "workId": null }, { "id": 2, "title": "Walden", "author": "Henry David Thoreau", "series": null, "seriesIndex": null, "tags": ["fiction"], "format": "EPUB", "cover": false, "state": "here", "workId": "w-walden" }] }`
- **`GET /api/import/calibre/cover?folder=...&id=...`** — Serves a book's `cover.jpg` read-only from strictly inside the validated Calibre folder (`200 image/jpeg`, or `404 { "error": "Cover not found." }`).
- **`POST /api/import/calibre/run`** (`{ folder, bookIds?, collection?, skipAlreadyHere? }`) — Enqueues selected books into the archive's import queue with Calibre details (`series`, `seriesIndex`, `tags`, `publisher`, `isbn`, `year`, `language`, `description`) and covers (`cover.jpg`). Example `202` answer:
  `{ "folder": "/path/to/Calibre Library", "libraryName": "Calibre Library", "enqueued": 1, "skipped": 1, "items": [{ "id": "imp-1734880000000-1-a1b2", "filename": "Moby-Dick.epub", "state": "waiting" }] }`

### Imported highlights from other readers

- `POST /api/import/queue` and `POST /api/import` accept Kindle `My Clippings.txt`, Kindle HTML notebook exports, Kobo `KoboReader.sqlite` (always read from a temporary copy, never the device's file), and Readwise CSV exports. Example completed queue item:
  `{ "id": "imp-1", "filename": "My Clippings.txt", "state": "done", "highlights": { "format": "kindle-clippings", "source": "kindle", "total": 12, "placed": 9, "waiting": 3, "duplicates": 0, "works": ["w-moby-dick"] } }`
- Highlights are placed into `notes/<workId>.jsonl` by matching their words (never by location numbers) and deduplicated by `importKey`. Highlights whose book or passage cannot yet be placed wait in `highlights/waiting.jsonl` and are placed automatically when a matching book is imported.
- **`GET /api/import/highlights/waiting`** — Example answer:
  `{ "total": 1, "books": [{ "key": "hb-4a9c2e10b7d1", "title": "Middlemarch", "author": "George Eliot", "source": "kindle", "matchedWorkId": null, "items": [{ "id": "wh-001", "quote": "Miss Brooke had that kind of beauty...", "note": "", "date": "2024-06-03", "location": "40-42", "reason": "book-not-in-library", "source": "kindle" }] }], "items": [{ "id": "wh-001", "key": "hb-4a9c2e10b7d1", "bookTitle": "Middlemarch", "bookAuthor": "George Eliot", "source": "kindle", "quote": "Miss Brooke had that kind of beauty...", "note": "", "date": "2024-06-03", "location": "40-42", "reason": "book-not-in-library", "matchedWorkId": null }] }`
- **`POST /api/import/highlights/reconcile`** (`{}` or `{ key, workId }`) — Example answer:
  `{ "placed": 1, "remaining": 0, "works": ["w-middlemarch"] }`
- **`DELETE /api/import/highlights/waiting/:id`** — Moves a waiting highlight to `trash/highlights/`. Example answer:
  `{ "ok": true, "id": "wh-001" }`
- **`POST /api/import/highlights/waiting/:id/restore`** — Brings a trashed waiting highlight back. Example answer:
  `{ "ok": true, "item": { "id": "wh-001", "bookTitle": "Middlemarch", "bookAuthor": "George Eliot", "quote": "Miss Brooke had that kind of beauty..." } }`

### Scanned PDF optical recognition (offline OS OCR)

- **`GET /api/ocr/capabilities`** — Reports built-in OS OCR availability (`windows-ocr` via WinRT on Windows, `apple-vision` via Vision + PDFKit on macOS, optional `tesseract` on Linux) and installed language packs. Example answer:
  `{ "available": true, "engine": "windows-ocr", "platform": "win32", "languages": [{ "tag": "en-US", "name": "English (United States)" }], "unavailableReason": null }`
- **`GET /api/works/:id/ocr`** — Current machine-reading status and per-page progress for a book. Example answer:
  `{ "workId": "w-parish-register", "scanned": true, "hasTextLayer": false, "machineReading": true, "ocr": { "workId": "w-parish-register", "status": "paused", "engine": "windows-ocr", "language": "en-US", "done": 12, "total": 300, "completedPages": [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], "error": null }, "active": false }`
- **`POST /api/works/:id/ocr/start`** (`{ language?, force? }`) — Starts or resumes low-priority, one-page-at-a-time offline recognition for a scanned PDF. Refuses PDFs that already have a text layer (`400`) and refuses languages whose OS pack is not installed (`400`, naming the missing pack, never recognising another language with English). Every recognised block is marked `machineReading: true` with honest `ocr.uncertain` / `ocr.uncertainSpans` flags; `source.pdf` stays untouched so the Reader can show original pages beside the text; early pages become readable while remaining pages run; existing marks and notes stay anchored across re-recognition. Example `202` answer:
  `{ "workId": "w-parish-register", "status": "running", "engine": "windows-ocr", "language": "en-US", "done": 0, "total": 12, "completedPages": [], "error": null }`
- **`POST /api/works/:id/ocr/stop`** — Stops an active recognition run cleanly, terminates its OS helper process, and saves progress so a later `start` resumes where it stopped. Example answer:
  `{ "workId": "w-parish-register", "status": "paused", "engine": "windows-ocr", "language": "en-US", "done": 4, "total": 12, "completedPages": [1, 2, 3, 4], "error": null }`

### Web pages as reading

- **`POST /api/import/url`** (`{ url, collections? }`) — Validates an `http:` or `https:` address (blocking local/private networks, credentials, scripts, cookies, and oversized pages) and queues a single fetch through the import queue. Example `202` answer:
  `{ "item": { "id": "imp-1734880000000-1-a1b2", "filename": "example.org/essays/memory", "state": "waiting", "sourceUrl": "https://example.org/essays/memory" }, "items": [{ "id": "imp-1734880000000-1-a1b2", "filename": "example.org/essays/memory", "state": "waiting", "sourceUrl": "https://example.org/essays/memory" }] }`
- Completed queue item (`GET /api/import` or SSE `item` event):
  `{ "id": "imp-1734880000000-1-a1b2", "filename": "example.org/essays/memory", "state": "done", "sourceUrl": "https://example.org/essays/memory", "work": { "id": "w-on-memory", "title": "On Memory", "author": "Clara Lin", "year": 2025, "sourceFormat": "web", "sourceUrl": "https://example.org/essays/memory", "siteName": "Example Review", "published": "2025-04-12" } }`
- When the same page is fetched again and has changed, the existing book and its marks stay untouched and the item pauses in `state: "same"` so the person chooses `replace`, `keep-both`, or `dismiss` via `POST /api/import/:id`:
  `{ "id": "imp-1734880000000-2-c3d4", "filename": "example.org/essays/memory", "state": "same", "sourceUrl": "https://example.org/essays/memory", "same": "w-on-memory", "sameReason": "changed" }`
