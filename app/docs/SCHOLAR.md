# Scholar API, citation syntax, and quotation markers

This document is the integration contract for the scholar endpoints (`app/server/routes/scholar.mjs`), used by the Reader and Studio interface (`design: page`) and manuscript exporters (`export`).

All endpoints live under `/api/scholar/*`, return JSON unless noted, and return `{ error: "plain sentence" }` on 4xx/5xx responses. Every write is atomic, and deletions move files under `<archive>/trash/scholar/` instead of unlinking them.

---

## Archive layout

```
<archive>/
  scholar/
    sources/<id>.json                  CSL-JSON source records (+ x-alexandria metadata; `emptied` there names the parts you emptied, which no import fills again)
    files/<source-id>/<filename>       attached files imported from Zotero exports
    styles/<id>.csl                    user-added CSL 1.0.2 style files
    quotations/<id>.json               quotations copied from the Reader with provenance
    projects/<project-id>/
      project.json                     research project metadata
      notes/<note-id>.md               questions, claims, and evidence (YAML front matter + Markdown)
  trash/scholar/<category>/            trashed sources, files, styles, quotations, projects, notes
```

---

## Citation syntax (Studio & Export)

Citations stay as plain Pandoc Markdown inside chapters so your files remain readable without the app:

- Standard citation: `[@plato-phaedrus, 274b]`
- Locator with prefix and suffix: `[see @plato-phaedrus, pp. 274b–275b, on memory]`
- Suppress author: `[-@plato-phaedrus, 274b]`
- Multiple sources in one cluster: `[@plato-phaedrus, 274b; @melville-moby-dick, ch. 42]`
- Narrative (in-text) citation: `@plato-phaedrus [274b]`

Built-in style IDs:
- `chicago-note-bibliography` (Chicago 17th ed., notes & bibliography, with `Ibid.` and short subsequent notes)
- `chicago-author-date` (Chicago 17th ed., author-date)
- `mla` (MLA 9th ed.)
- `apa` (APA 7th ed.)

Any valid CSL 1.0.2 XML file added to `<archive>/scholar/styles/<id>.csl` (or uploaded via `POST /api/scholar/styles`) can be selected by its `id`.

---

## Quotation markers (Reader, Studio & Export)

When you copy a passage from the Reader, the server returns a quotation with a single-line HTML comment marker using the `ax-` prefix:

```markdown
“This discovery of yours will create forgetfulness” [@plato-phaedrus, 275a] <!-- ax-quote id="q-001" work="w-phaedrus" text="t-phaedrus-1" block="t-phaedrus-1:1" start="0" end="49" page="275a" source="plato-phaedrus" -->
```

- Always strictly one line, either at the end of the quoted line or alone on the line directly after a blockquote.
- Only comments beginning with `<!-- ax-quote ` are treated as quotation markers; your own `<!-- ... -->` notes to self are never touched.
- **Studio**: hide the `<!-- ax-quote ... -->` range and show a link back to `route` (`#reader/<textId>?at=<blockId>`).
- **Export**: strip `<!-- ax-quote ... -->` in Word, EPUB, Print PDF, and default Markdown exports; keep them in Markdown exports when `preserveQuoteMarkers: true` (**Quote links: Kept** on the Export screen) is chosen for bringing a draft back in.

---

## Endpoints

### Studio shortcuts (used by `design: page`)

- `GET /api/sources?q=` — returns `[{ id, key, title, author, year, type, workId }]` directly (usefulness-ranked when `q` is supplied).
- `POST /api/works/:id/source` — creates or returns `{ source, created }` for a book in the Library.
- `GET /api/styles` — returns `[{ id, name, class, builtin }]`.
- `POST /api/manuscripts/:id/citations` — accepts `{ texts?: { "<nn>": markdown }, style? }` (defaults to `manuscript.json`'s `style`, else `chicago-note-bibliography`), reads any other chapters from the archive for continuous numbering and `Ibid.` state, and returns `{ style, styleClass, chapters: { "<nn>": [{ from, to, text, note?, noteHtml?, noteNumber?, missing? }] }, works: [{ id, text, html, runs }], missing, ms }`.

### 1. Sources & citation picker

- `GET /api/scholar/sources?q=&type=&workId=&hasFile=`
  - Returns `{ sources, picker }`.
  - When `q` is supplied, results are ranked in usefulness order (exact key, title, author, contributors, metadata).
  - Each `picker` row has `{ key, id, author, year, title, type, workId }` ready for Studio autocomplete.
- `POST /api/scholar/sources` — create a CSL-JSON source (`201 { source }`).
- `POST /api/scholar/sources/from-work/:workId` — create or return the CSL-JSON source linked to a Library book (`201`/`200 { source, created }`).
- `GET /api/scholar/sources/:id` — fetch one source (`200 { source }`).
- `PATCH /api/scholar/sources/:id` — update fields (`200 { source }`).
- `POST /api/scholar/sources/:id/read` — put the file that came with a source among the books and tie it to the source (`201`/`200 { source, workId }`). A book and a source are also tied by themselves when the source, and no other of its list, came with that very file (a chapter only when it has the book's title), or when title and all authors are the same and the book says no year.
- `DELETE /api/scholar/sources/:id` — move source and its attachments to trash (`200 { ok, id, trashedTo, trashedFilesTo }`).
- `GET /api/scholar/files/:sourceId/:filename` — serve an imported Zotero attachment safely (`X-Content-Type-Options: nosniff`, sandboxed CSP).

**Example — Studio citation picker:**

```bash
curl "http://127.0.0.1:4180/api/scholar/sources?q=plato"
```

```json
{
  "sources": [{ "id": "plato-phaedrus", "type": "book", "title": "Phaedrus", "author": [{ "family": "Plato" }] }],
  "picker": [
    {
      "key": "plato-phaedrus",
      "id": "plato-phaedrus",
      "author": "Plato",
      "year": "370 BC",
      "title": "Phaedrus",
      "type": "book",
      "workId": "w-phaedrus"
    }
  ]
}
```

### 2. Import & export

- `POST /api/scholar/import`
  - **JSON text import**: `{ content, format?: "auto"|"bibtex"|"ris"|"csl-json", filename?, onDuplicate?: "rename"|"skip"|"complete"|"overwrite" }` (`complete` leaves a source that is there as it is, and gives it only the details it lacks)
  - **Local Zotero export folder**: `{ dirPath, onDuplicate? }` (reads `.rdf`/`.bib`/`.ris`/`.json` and copies referenced files under `scholar/files/<id>/`)
  - **Zotero export ZIP upload**: send raw ZIP bytes with `Content-Type: application/zip` (optional `?onDuplicate=rename|skip|complete|overwrite`).
  - Returns `200 { format, imported, completed: [{ id, title, added }], skipped, errors, warnings }`.
- `GET /api/scholar/export?format=bibtex|ris|csl-json&ids=&download=1`
  - Without `download=1`: returns `200 { format, mimeType, extension, count, content }`.
  - With `download=1`: streams the exported bibliography file as an attachment.

### 3. CSL styles & live citation rendering

- `GET /api/scholar/styles` — list built-in and user-added CSL styles (`200 { styles }`).
- `POST /api/scholar/styles` — upload a `.csl` file as JSON `{ id?, xml, filename?, overwrite? }` or raw `application/xml` (`201 { style }`).
- `DELETE /api/scholar/styles/:id` — move a custom style to trash (`200 { ok, id, trashedTo }`). Built-in styles cannot be deleted (`400`).
- `POST /api/scholar/citations/render`
  - Body: `{ markdown, style?: "chicago-note-bibliography", manuscriptId?, chapterId?, firstNote? }`
  - Offsets `start` and `end` are exact UTF-16 indices into the unmodified `markdown` string sent in the request.
  - Pass `manuscriptId` + `chapterId` (or `firstNote`) so footnote numbers and `Ibid.` / subsequent-note state continue across chapters.
  - Returns `200 { style, firstNote, nextNote, citations, notes, bibliography, manuscriptBibliography, missing, renderedMarkdown, renderedHtml, ms }`.
  - Each entry in `citations` includes `start`, `end`, `label` (short running-text mark such as `"1"` or `"(Plato 274b)"`), `noteNumber`, `noteText`, `noteHtml`, and formatted `runs: [{ text, italic?, bold?, smallCaps?, superscript? }]`.

**Example — Live Studio render:**

```bash
curl -X POST http://127.0.0.1:4180/api/scholar/citations/render \
  -H "Content-Type: application/json" \
  -d '{"markdown":"Plato warns against forgetting [@plato-phaedrus, 275a].","style":"chicago-note-bibliography","firstNote":1}'
```

### 4. Quotations (Reader ↔ Studio)

- `POST /api/scholar/quotations/copy`
  - Body: `{ workId, textId?, blockId, start?, end?, page?, quote?, sourceId?, manuscriptId?, chapterId?, style?: "inline"|"block", save?: true }`
  - Validates that the quotation appears in the source block and offsets are in bounds.
  - Returns `201 { quotation, citation, marker, markdown, html }`.
- `GET /api/scholar/quotations?workId=&textId=&manuscriptId=&chapterId=` — list saved quotations (`200 { quotations }`).
- `GET /api/scholar/quotations/:id` or `GET /api/scholar/quotations/resolve?marker=...`
  - Resolves a quotation ID or raw `<!-- ax-quote ... -->` marker back to `{ exists, workId, textId, blockId, start, end, page, route, workTitle, chapterTitle, blockText }`.
  - `route` is `#reader/<textId>?at=<blockId>`, which opens the book and flashes the passage.
- `POST /api/scholar/quotations/verify`
  - Body (optional): `{ markdown?, manuscriptId?, chapterId?, includeRecords?: true }`
  - A quotation whose book was read in again since is looked for by the words that were copied: `shifted: true`, with `textId`, `blockId`, `foundStart` and `foundEnd` for where they stand now. Where the book says them otherwise now, `expected` is what stands there; where they are gone, the status is `source_missing` and `expected` is null.
  - Checks every quotation against its live book block and reports `{ ok, total, exact, whitespaceDiff, changed, sourceMissing, results, mismatches, warnings }`.
- `DELETE /api/scholar/quotations/:id` — move quotation to trash (`200 { ok, id, trashedTo }`).

### 5. Research projects & notes

- `GET /api/scholar/projects` — list projects with note counts (`200 { projects }`).
- `POST /api/scholar/projects` — create a project `{ title, description?, manuscriptId? }` (`201 { project }`).
- `GET /api/scholar/projects/:projectId` — fetch one project (`200 { project }`).
- `PATCH /api/scholar/projects/:projectId` — update metadata (`200 { project }`).
- `DELETE /api/scholar/projects/:projectId` — move project to trash (`200 { ok, id, trashedTo }`).
- `GET /api/scholar/projects/:projectId/notes?kind=&status=&tag=&parentId=&workId=&q=` — list and filter notes (`200 { notes }`).
- `POST /api/scholar/projects/:projectId/notes` — create a `question`, `claim`, or `evidence` note with optional passage `links`, `tags`, `parentId`, `relatedIds`, and Markdown `body` (`201 { note }`).
- `GET /api/scholar/projects/:projectId/notes/:noteId` — fetch one note (`200 { note }`).
- `PATCH /api/scholar/projects/:projectId/notes/:noteId` — update only the patched fields while preserving hand-written YAML front matter and untouched body (`200 { note }`).
- `POST /api/scholar/projects/:projectId/notes/:noteId/move` (`{ projectId }`) — a question goes to another project with everything under it: the same files in the other folder (`200 { ok, id, projectId, moved }`). A number that is taken there is given anew.
- `DELETE /api/scholar/projects/:projectId/notes/:noteId` — move note to trash (`200 { ok, id, projectId, trashedTo }`).

### 6. Opt-in DOI & ISBN look-up

- `GET /api/scholar/lookup/info?doi=...` or `?isbn=...`
  - Validates the identifier offline (including ISBN-10/ISBN-13 checksums) and returns the service disclosure `{ kind, normalized, service: { id, name, host, url, purpose } }` without making any network request.
- `POST /api/scholar/lookup`
  - Body: `{ doi?, isbn?, confirm: true, save?: false, onDuplicate?: "rename"|"skip"|"overwrite" }`
  - Refuses with `400` naming `Crossref` or `Open Library` unless `confirm === true`.
  - When `confirm === true`, contacts the disclosed service and maps the record to CSL-JSON; if `save === true`, saves it to `<archive>/scholar/sources/` and includes `saved` in the `201` response.

---

## CSL style compatibility

Alexandria includes a zero-dependency CSL 1.0.2 XML engine (`app/server/scholar/csl-engine.mjs`) so user-added `.csl` files work without copyleft dependencies.

To measure compatibility against external public fixtures without bundling them into the repository, run:

```bash
node app/scripts/prove-csl.mjs
```

External test fixtures (`citation-style-language/test-suite`) and official styles (`citation-style-language/styles`) are downloaded into the OS temporary folder only.

### Measured results

- **20 widely used official CSL styles (`20/20` clean on structural and semantic checks)**: `apa`, `modern-language-association`, `chicago-notes-bibliography`, `chicago-notes-bibliography-17th-edition`, `chicago-author-date`, `oscola`, `harvard-cite-them-right`, `elsevier-harvard`, `american-sociological-association`, `american-political-science-association`, `american-anthropological-association`, `ieee`, `association-for-computing-machinery`, `nature`, `science`, `cell`, `american-medical-association`, `elsevier-vancouver`, `american-chemical-society`, and `springer-basic-author-date`.
  - Checked against an 11-item corpus covering single-author books, 5- and 6-author `et al.` articles, same-author and same-team disambiguation (ensuring identical teams stay `et al.` with year suffixes or short titles), `Ibid.` and short subsequent notes, edited and translated works, book chapters, unsigned web pages, undated works (`n.d.`), and a French title (`language: "fr"`). These checks verify clean rendering (no crashes, empty fields, stray punctuation, duplicated titles, or mangled non-English casing) rather than byte-for-byte parity with `citeproc-js`.
- **Public CSL processor test suite (`443/845` passing, `0` crashes)**: exact-output comparisons against `citation-style-language/test-suite` (`master`), with strong coverage in `etal` (4/4), `condition` (16/17), `nameattr` (88/97), `textcase` (23/31), `group` (5/7), `decorations` (5/7), `plural` (5/7), `position` (10/16), `disambiguate` (34/71), and `collapse` (10/21).

### What stays unsupported

- **Dependent CSL styles** (files with an `independent-parent` link): refused with a clear message asking for the independent parent `.csl` file.
- **Bundled non-English locale packs**: only `en-US` is bundled (styles may still override terms via inline `<locale>` elements, and non-English titles keep their original casing).
- **Author-year collapsing & bibliography dashes**: `collapse="year"` / `year-suffix` author suppression (e.g. `(Smith 1990, 2000)`) and `subsequent-author-substitute` (`---`) are not implemented; numeric range collapsing (`collapse="citation-number"`, e.g. `[1–3]`) is supported.
- **Advanced typography & legal extensions**: nested inline HTML flip-flopping (`<i>` inside italics), `page-range-format` shortening, `near-note-distance` tuning, multi-era/season date-range rules, and `citeproc-js` non-standard extensions.

