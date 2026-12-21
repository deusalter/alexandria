# Alexandria app: the contract between the server and the interface

The interface in `app/ui/` reads one global, `window.ALEXANDRIA`, whose shape is in `app/docs/CORPUS.md`. The server builds it from an archive kept as plain files on disk. If the server has to differ from what is written here, change this file in the same pull request.

## Run

```
node app/server/index.mjs [--archive <dir>] [--port 4180]
```

- Listens on 127.0.0.1 only. Default port 4180. Default archive: `app/dev-archive/` (not committed). A person's real archive would be `%USERPROFILE%/Alexandria`.
- `GET /` redirects to `/ui/index.html`. `GET /ui/**` serves `app/ui/`. Nothing is served from `design/`.

## The archive on disk

Plain files a person or a coding agent can read without the app. Every write is atomic (write a temp file, then rename).

```
<archive>/
  books/<work-id>/source.epub        the file as imported
  books/<work-id>/meta.json          title, author, year, language, acquired (date imported), spine colour and size, state, note
  books/<work-id>/text/<nnn>.json    one per chapter: { id, title, blocks: [{ id, kind: 'p'|'h'|'verse'|'quote', text }], footnotes }
  notes/<work-id>.jsonl              your marks and notes, one JSON object per line
  manuscripts/<ms-id>/manuscript.json     title, kind, targets, parts (`[{ n, title }]`), and chapters in reading order
  manuscripts/<ms-id>/<nn>-<slug>.md      the words of one chapter, exactly as typed
  manuscripts/<ms-id>/versions/<time>.json        a version (`<time>` like `2026-12-21T14-05-09Z`, no colons): its name if it has one, and the chapters as they stood
  manuscripts/<ms-id>/versions/text/<nn>-<hash>.md    their words, each text kept once
  .alexandria/undo/<ms-id>.json           undo cache (not backed up); deleting it loses only the undo history
  .trash/<timestamp>-<unique>-<relative-path>   removed or superseded archive files moved here instead of deleted
  memory/yours/<yyyy-mm-dd>-<slug>.md  front matter + body
  memory/agents/<agent>/*.jsonl      what each agent keeps ({ id, agent, kind, claim, about, sure, confidence, evidence, history, status, reply, replies })
  privacy/exclusions.json            refs and scopes marked never to be sent to agents, plus explicit allow overrides
  privacy/outbound.jsonl             append-only ledger of exact passages sent to agents (full text + sha256)
  proposals/notes.jsonl              notes proposed by agents (never written into notes/)
  summons/<id>.json                  each time an agent was asked: anchor, your prompt, the reply, the residue
  trash/                             deleted agent memory, archived reader replies, deleted proposals
  state.json                         interface state (theme, last place, reading positions)
  .alexandria/index.db               rebuildable SQLite cache (metadata, FTS5 search index, linked notes); delete it and it comes back
```

Ids follow `app/docs/CORPUS.md`: works `w-<slug>`, texts `t-<slug>-<n>`, annotations `a-<n>`, manuscripts `ms-<slug>` and chapters `ms-<slug>/<nn>`, your memory `h-<yyyy-mm-dd>`, summons `s-<n>`.

## Endpoints

All JSON unless noted. Errors: `{ error: "plain sentence" }` with a 4xx or 5xx status. Write faults return `507` (disk full), `403` (read-only or permission denied), or `503` (file locked by another program) without partial writes. Chapter revision conflicts (`409`) return `{ error, conflict: true, currentRevision, currentText }`. Replaced or deleted files are moved or backed up into `<archive>/.trash/` instead of being permanently deleted.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/health` | | `{ ok, archive, counts: { works, texts, annotations, manuscripts, memory, summons } }` |
| `GET /api/corpus.js` | | JavaScript that defines `window.ALEXANDRIA` from the archive: every collection and helper in CORPUS.md present (collections may be empty), plus `A.meta.live = true` and `A.meta.defaults = { work, text, manuscript, chapter }` (the last opened, else the first). Never cached. |
| `POST /api/import` | raw EPUB bytes with header `x-filename`, or `{ path }` to a local file | `{ work, texts: [ids] }` |
| `POST /api/annotations` | `{ textId, block, start, end, quote, kind: 'mark'|'note', note? }` | `{ annotation }` |
| `PATCH /api/annotations/:id` | `{ note?, kind? }` | `{ annotation }` |
| `DELETE /api/annotations/:id` | | `{ ok }` |
| `POST /api/manuscripts` | `{ title, kind: 'novel'|'essay' }` | `{ manuscript }` |
| `PATCH /api/manuscripts/:id` | `{ title?, byline?, targetWords?, dayTarget?, style?, beside? }` | `{ manuscript }` |
| `GET /api/manuscripts/:id/draft` | | `{ manuscript, texts: { "<nn>": { text, rev } }, nextN, undo: { revs, state } or null }` |
| `PUT /api/manuscripts/:id/draft` | `{ base: { "<nn>": rev }, order: [{ part, title } or { n, title, summary?, target? }], texts: { "<nn>": text } }` (`texts` carries only changed chapters) | `{ manuscript, revs, words, version? }`, or 409 `{ error, changed: { "<nn>": { text, rev } } }` and nothing written |
| `PUT /api/manuscripts/:id/undo` | `{ revs, state }` (at most 4 MB) | `{ ok }` |
| `GET /api/manuscripts/:id/versions` | | `[{ id, at, name, auto, words, chapters }]`, newest first |
| `POST /api/manuscripts/:id/versions` | `{ name? }` | `{ version }` |
| `GET /api/manuscripts/:id/versions/:v` | | `{ version, order, texts }` |
| `POST /api/manuscripts/:id/versions/:v/restore` | `{ n? }` | as `GET draft`; the present is kept as a version first |
| `PUT /api/manuscripts/:msId/chapters/:n` | `{ title?, text, baseRevision?, expectedRevision? }` (Markdown) | `{ chapter, words, revision }` (or `409` `{ error, conflict: true, currentRevision, currentText }` on stale revision or destination collision) |
| `POST /api/memory` | `{ date?, title, body }` | `{ entry }` |
| `GET /api/agents` | | `[{ id: 'claude'|'codex'|'antigravity', installed, version }]` |
| `POST /api/summon` | `{ agent, prompt, anchor: { textId, block, quote } | null, place }` | `text/event-stream`: `delta { text }` repeated, then `done { summon }` or `error { message }`. The finished summon is saved under `summons/`. |
| `GET /api/state`, `PUT /api/state` | `{ key, value }` | `{ state }` |

## Rules both sides keep

- Your words are never changed by the server or by an agent. An agent run by `/api/summon` gets read-only access to the archive folder.
- Imported book markup is reduced to text blocks; no script or style from an EPUB ever reaches the page.
- Paths from requests are checked so nothing outside the archive is read or written.
- Nothing invented is shown as yours: a collection with nothing in it is empty, not filled with sample content.
- In manuscripts, `n` in `ms-<slug>/<nn>` is a chapter's permanent name, never reused even after the chapter moves to trash; the place is the order of `chapters` in `manuscript.json`. A chapter missing from `order` moves to `.trash/` with its words; putting it back in `order` brings it back under the same name. An automatic version is kept before the first change of a sitting (30 minutes idle or since server start) and before any single save that removes more than 200 words from a chapter.

## Live arrangement (`POST /api/arrange`)

Real agents can arrange the interface and the five standalone WebGL graphs (`celestial`, `cloisonne`, `murmuration`, `pixelfield`, `planet`) within their documented vocabularies (`app/server/vocab/*.json`, checked by `app/server/vocab/validate.mjs`).

- **Archive records:** `<archive>/arrangements/arr-<nn>.json` stores each arrangement request, agent, raw reply, validated directives (`do`), and any refused entries (`refused`). Named kept arrangements are stored under `<archive>/arrangements/kept/<id>.json` (deleted or replaced versions move to `<archive>/trash/arrangements/`).
- **Page & library verbs (`passages.gather`, `thread.follow`, `page.fold`, `library.group`, `desk.set`):** validated against real archive references and verbatim quotes/offsets; advertised to agents in `POST /api/arrange` prompts (together with real archive reference context) when the client includes them in `state.supportedVerbs`.
- **Endpoint:** `POST /api/arrange`
  - **Body:** `{ agent: 'claude'|'codex'|'antigravity', request, place, graph?: string|null, state?: object }`
  - **Answer:** `text/event-stream`: `progress { stage, message }`, then `done { id, say, do, refused, scope, graph, agent, ms }` or `error { message }`.
  - Runs the chosen CLI read-only with a 120 s limit, parses JSON strictly (never `eval`), validates against the active vocabulary removing out-of-range or unknown items with reasons, and retries once with the error if JSON parsing fails or nothing survives validation.
  - The interface (`app/ui/live/06-arrange.js`) routes appearance/layout/list/graph requests from Ask (`@`) to `/api/arrange` and applies the returned list through `window.alexandria.direct(...)` (as one `graph.direct` directive for a standalone graph), keeping changes signed, logged, one Step back from undone, and comparable with Hold (`U`).

## The real-archive knowledge graph

- `app/server/graph-real.mjs` builds the graph returned by `ALEXANDRIA.makeGraph()` and `ALEXANDRIA.graphToTyped()` in `GET /api/corpus.js`, strictly from real archive items (works, chapters, marked blocks/footnotes, annotations, manuscripts, chapters, characters, human memory, summons, agent memory, discoveries). Zero filler nodes and zero invented dates: works carry their real publication year (or import year when unknown); notes, manuscripts, memories, and summons carry the year they were written.
- Every node's `id` equals its `ref` and resolves via `ALEXANDRIA.get(id)`. Clusters are real groupings (one per work named with its short title, plus `Manuscripts` and `Your memory` when present); your notes pull the passages they touch closer together.
- Cross-work textual edges are computed deterministically from shared distinctive vocabulary (TF-IDF across chapters of different works, filtering stopwords and edition boilerplate, requiring at least three shared distinctive words); every cross-work edge stores its explanation on `edge.why`.
- The five graph pages in `app/ui/graphs/` load `/api/corpus.js`.
- In live mode (`app/ui/live/07-graph.js`), the Graph place offers only the real-archive WebGL graphs, pairs each theme with a WebGL default, refreshes cached graph iframes when the archive changes, and routes `{ type: 'graph.open', id }` from hosted graphs to Reader, Studio, or Your memory.
