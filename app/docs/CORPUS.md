# What the interface reads: `window.ALEXANDRIA`

`GET /api/corpus.js` builds one global from the archive on disk. Every collection is there and may be
empty. Nothing in it is invented: a field the archive does not know is `null`, `''` or an empty list,
and the interface leaves it out. The code that builds it is `server/archive.mjs`, `corpus.mjs`,
`client-runtime.js` and `graph-real.mjs`; if this page and the code disagree, fix both in one change.

## Conventions

**Ids** are unique and typed by prefix. `A.get(id)` resolves any of them.

| Prefix | Thing |
| --- | --- |
| `w-<slug>` | book |
| `t-<slug>-<n>` | chapter of a book |
| `t-…:<n>`, `t-…:fn<k>` | block (from 1) and footnote of a chapter |
| `a-<n>-<tail>` | mark or note; the tail is random, so no id comes twice (older ones are `a-<n>`) |
| `a-hl-<hash>` | mark or note from an imported highlight; made from the highlight and its place, so it is the same on every computer |
| `ms-<slug>`, `ms-<slug>/<nn>` | manuscript and its chapters |
| `h-<yyyy-mm-dd>` (`-<slug>` when a day has several) | entry in Your memory |
| `s-<n>` | an agent asked, and its answer |
| `claude`, `codex`, `antigravity` | the agents |

**Provenance** is `book`, `human` (yours), `claude`, `codex`, `antigravity` or `correspondent` (words you
received). `A.provenanceOf(id)` gives it for anything. It is the most important visual distinction in the app.

**Dates** are ISO strings. **Italics** in manuscripts, memory and notes are `*asterisks*`; book text marks
them with `em` ranges, because its text stays as printed. **Quotes** are exact pieces of what they point at.

## Collections

### `meta`
`{ name, version, live, today, earliest, defaults { work, text, manuscript, chapter }, owner { id, name }, correspondents[], provenance, counts }`.
`defaults` are the last things opened, else the first, else `null`.

### `works[]`
| Field | Meaning |
| --- | --- |
| `id`, `title`, `short`, `author`, `authorSort` | `short` fits a label; `authorSort` is "Melville, Herman" |
| `year`, `yearLabel` | a number, negative for BC, and its display form |
| `translator`, `language`, `kind`, `subjects[]`, `motifs[]` | |
| `acquired`, `lastOpened`, `status`, `progress`, `timesRead` | `progress` is 0 to 1 |
| `annotationCount`, `note` | your marks and notes in it; your note on the book |
| `edition`, `pages`, `format`, `heightMm`, `spineMm`, `spineColor` | for drawing a shelf |
| `anchorTexts[]`, `passages[]` | ids of its chapters; quoted passages, if it has no full text |

### `texts[]`
`{ id, workId, title, label, short, form, author, words, blocks[], footnotes[] }`. A block is
`{ id, n, type: 'para', text, em?, fn? }`, `{ …, type: 'speech', speaker, text }` or
`{ …, type: 'stanza', lines: [{ n, text }] }`. `em` lists `[start, end)` ranges of italics; `fn` the ids of
the footnotes it calls. A footnote is `{ id, mark, block, paragraphs[], em? }`.

### `annotations[]`
`{ id, date, kind, workId, textId, target, targetType, quote, start, end, note, motifs[], links[] }`.
`start` and `end` are offsets into `A.textOf(target)`.

### `manuscripts[]`
`{ id, title, kind, status, started, words, targetWords, premise, synopsis[], parts[], characters[], motifs[], chapters[] }`.
A chapter is `{ id, manuscriptId, n, title, words, status, lastEdited, summary, hasFullText, text[] }`.

### `memories[]`, in date order
`{ id, date, kind, title, text[], place, source, with, voice, links[], motifs[], words, turns? }`.
`voice` is `human` or `correspondent`. A turn is `{ who, text, at? }`; `who` is `you`, an agent or a correspondent.

### `agents[]`
`{ id, name, handle, short, since, memory { understanding[], interpretations[], hypotheses[], research[] } }`
- understanding `{ id, title, text, updated, revisions[{ date, note }] }`
- interpretation `{ id, target, title, text, date, confidence }`
- hypothesis `{ id, claim, confidence, status, created, evidence[{ ref, note, weight }], history[{ date, confidence, note }], human? { date, text } }`
- research `{ id, question, date, summary, findings[], sources[{ title, author, year, ref? }] }`

### `summons[]`
`{ id, date, surface, agent, anchor { ref, quote }, prompt, response[], followups[], residue { gloss, crossrefs[], memory[] } }`.

### `discoveries[]`
`{ id, title, kind, agent, date, strength, status, thesis, explanation, nodes[{ ref, quote, role }], response? }`.
`status` is `new`, `kept`, `contested` or `dismissed`. Each node is one exact quote and its part in the argument.

## Functions on `ALEXANDRIA`

| Call | Returns |
| --- | --- |
| `get(id)`, `entry(id)`, `typeOf(id)` | the thing, or `null`; `{ id, type, item, parent }`; its type |
| `label(id)`, `textOf(id)`, `dateOf(id)`, `provenanceOf(id)` | short label; plain text; when it entered the archive; whose words |
| `refsFrom(id)`, `backlinks(id)` | `[{ to, rel }]` and `[{ from, rel }]` |
| `annotationsOn(id)`, `timeline()`, `locate(id, quote)` | marks in date order; every dated thing; `{ start, end }` |
| `agent(id)`, `formatDate(iso)`, `wordCount(text)` | |
| `makeGraph()`, `graphToTyped(graph)` | the graph of the real archive: see "The real-archive knowledge graph" in `app/CONTRACT.md` |
