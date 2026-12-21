# The Alexandria corpus

One coherent body of content for every prototype: the library, manuscripts, notes, memory and agent
memory of one invented writer, plus a knowledge-graph generator grown around it. Nothing in it is
placeholder text. Use it as it is; do not paraphrase it into lorem ipsum.

```html
<!-- one tag: corpus + graph -->
<script src="/design/shared/corpus.all.js"></script>

<!-- or the two files separately (same result; graph.js must come second) -->
<script src="/design/shared/corpus.js"></script>
<script src="/design/shared/graph.js"></script>
```

Both are classic scripts (no `type="module"`), with no dependencies and no network access. They
define one global, `window.ALEXANDRIA`. Load either the bundle or the pair, never both.

| File | Size | What it is |
| --- | --- | --- |
| `corpus.js` | ~605 KB | All content and the lookup helpers. Complete on its own. |
| `graph.js` | ~65 KB | `ALEXANDRIA.makeGraph()` and `ALEXANDRIA.graphToTyped()`. |
| `corpus.all.js` | ~670 KB | The two above, concatenated. |
| `corpus-check.mjs` | | `node design/shared/corpus-check.mjs` validates everything below and prints counts and graph timings. |
| `_build/` | | Sources. `node design/shared/_build/build.mjs` regenerates `corpus.js` and `corpus.all.js`. Not needed at runtime. |

The bundle is larger than first planned (about 600 KB against a 250–450 KB target) because the six
anchor texts are complete and nothing was cut to fit. It parses in a few milliseconds.

---

## 1. Quick tour, for a designer in a hurry

`const A = window.ALEXANDRIA;` and then:

| You are building | Start with | Why |
| --- | --- | --- |
| **The reader** | `A.get('t-moby-dick-42')` | Melville's "The Whiteness of the Whale", complete: 26 paragraphs, two real footnotes as objects (`t-moby-dick-42:fn1`, `:fn2`), and 21 of her annotations over fifteen years (`A.annotationsOn('t-moby-dick-42')`), including an objection to the footnote itself (`a-005`). Paragraph 3 is a single sentence of 467 words: a good stress test for a measure. |
| Reader, dialogue | `A.get('t-phaedrus-274')` | Thirty short speeches (Socrates / Phaedrus) on whether writing destroys memory. The passage the whole product argues with. |
| Reader, verse | `A.get('t-inferno-1')` | 136 numbered lines in tercets (Longfellow). |
| **Summoning an agent in the margin** | `A.get('s-01')`, `s-04`, `s-12` | Each has the exact anchored quote, her prompt, the agent's reply in paragraphs, follow-ups, and the residue it leaves (a gloss of under forty words, cross-references, a hypothesis update). `s-10` has two agents disagreeing in one thread. |
| **The writing studio** | `A.get('ms-unlit/07')` | A complete chapter, "The White on the Sheet" (1,678 words). Dialogue is set with dashes. Then `ms-datum/03` (complete, first person, single-quote dialogue) and `ms-doubtful/01` (a complete essay). `A.get('ms-unlit').repo` has the git state: head, branches, commit messages worth reading. |
| A stalled chapter | `A.get('ms-unlit/21')` | 87 words and a bracketed note from the author where the chapter should be. The emotional centre of the "today" state. |
| **Human memory** | `h-2019-03-17` | "Snow-blind (dictated)". Then `h-2013-01-13` (a list of four kinds of white), `h-2015-08-22` (a voice note of her father), `h-2019-12-01` (text messages with her sister), `h-2019-04-07` and `h-2026-11-08` (letters from Tobias), `h-2026-03-22`, `h-2026-08-14`, and today, `h-2026-12-14`. |
| Human and machine in one thread | `h-2025-11-02` | A preserved argument with Claude, as `turns`. Also `h-2025-03-15` (Codex), `h-2025-04-02` (Antigravity). |
| **Agent memory** | `A.agent('codex').memory` | Start with `cx-u-01` (the corpus in figures; the numbers are true), `cx-h-02` (a hypothesis with a dated history that she confirmed and did not thank it for), `cl-h-03` (one she rejected), `ag-h-04` (one the agent abandoned itself). |
| Agents disagreeing | `cl-h-09` against `cx-h-09` | Claude claims a pattern in her objections; Codex counts them and it is four in nine. Also `d-16`, where she ran the experiment. |
| **Discoveries** | `d-01`, `d-07`, `d-21`, `d-28` | The four strongest. `d-28` "No bottom" is dated yesterday and `d-30` today, both `new`, unread. `d-17`, `d-18`, `d-19` are wrong and were dismissed in one line each; show at least one of those. |
| **The library** | `A.works` | 89 real books with accurate metadata, spine colour and size, reading state, and a one-line note in her voice. Sort by `acquired` for the shelf as she built it. `w-tide-machine` is her own novel. |
| **The graph** | `A.makeGraph({ nodes: 5000 })` | See section 8. Every node above is in it under its own id. |

Today is **Monday 14 December 2026** (`A.meta.today`). The archive begins on 9 January 2011. The
agents arrived on 2 March 2025 (`A.meta.alexandriaSince`).

---

## 2. The person

**Ines Varley** (b. 1980, Northwich, Cheshire; lives in Leith, Edinburgh). Novelist and essayist,
formerly a map cataloguer at the National Library of Scotland. `A.meta.owner` has the biography in
three paragraphs, habits, and publications.

- Her father, Gerald (1944–2016), was a levelling surveyor in a salt town that is sinking. He left
  thirty-eight field books and no other writing.
- Her mother, Mariña, from the Galician coast, was a school librarian for thirty-three years and has
  had dementia since 2019.
- She abandoned a doctorate on Sir Thomas Browne, published one novel in 2014, and has been writing
  two more for a long time.
- She dates everything, distrusts her memory, and is short with the agents when they are clever.

The people who appear in her memory (`A.meta.correspondents`): **Tobias Reuss**, a retired Admiralty
chart compiler who writes on the backs of cancelled charts; **Dervla Quigg**, her editor; **Anselm
Okafor**, a historian of the memory arts; **Lucía**, her sister; **Mariña** and **Gerald**, her
parents; **Kirsty Mowat**, who got her off a mountain.

### What she is writing

| id | Title | Premise |
| --- | --- | --- |
| `ms-unlit` | **The Unlit Coast** (novel, 24 chapters, 79,830 words, Part Three stalled) | In 1857 an Admiralty surveyor is sent to fix the position of an island the chart marks "position doubtful", and finds that the more exactly he measures it the less he is willing to draw. |
| `ms-datum` | **Datum** (novel, 18 chapters, 48,874 words, resumed in 2025 after seven years) | A paper conservator clearing her dead father's house in a sinking Cheshire salt town finds thirty-one years of his levelling books, and a mother who no longer knows how high up she is. |
| `ms-doubtful` | **Existence Doubtful** (essays, 11 pieces, 37,322 words, due March 2027) | Eleven essays on what records leave out and how they admit it: phantom reefs, blank maps, Lot's wife, lighthouse logs, a mother's shelf-list. |

### What she thinks about

Thirty-eight motifs (`A.motifs`), each with a gloss in her terms and the year it entered the notes.
The central ones: whiteness, the blank on the map, doubt (in the hydrographer's sense: *existence
doubtful*), salt, datum, the art of memory, forgetting, Theuth's gift, the footnote, names and words
not said at sea, lighthouses and keepers, fathers, mothers.

### The three agents

| id | Name | Temperament | In one line |
| --- | --- | --- | --- |
| `claude` | Claude Code (`@claude`) | The close reader | Asks what a passage is doing; marks its confidence; has been wrong about her mother twice. |
| `codex` | Codex (`@codex`) | The philologist-engineer | Counts, cites commit hashes, will not interpret, and knows that where it stops is a choice. |
| `antigravity` | Antigravity (`@antigravity`) | The associative researcher | Goes sideways into optics and hydrography; half of it does not survive; keeps a list of its misses. |

Each has its own memory and they do not always agree.

---

## 3. Conventions

**Ids are globally unique** and typed by prefix. `A.get(id)` resolves any of them.

| Prefix | Thing | Example |
| --- | --- | --- |
| `m-` | motif | `m-whiteness` |
| `w-` | work in the library | `w-moby-dick` |
| `p-<work>-<n>` | quoted passage from a work | `p-walden-2` |
| `t-` | anchor text (a chapter in full) | `t-moby-dick-42` |
| `t-…:<n>` | block of an anchor text, 1-based | `t-moby-dick-42:26` |
| `t-…:fn<k>` | footnote of an anchor text | `t-moby-dick-42:fn1` |
| `ms-` | manuscript | `ms-unlit` |
| `ms-…/<NN>` | chapter or essay | `ms-unlit/07` |
| `c-` | character | `c-garrow` |
| `a-<NNN>` | annotation | `a-005` |
| `h-<YYYY-MM-DD>` | human memory entry | `h-2019-03-17` |
| `cl-` `cx-` `ag-` + `u/i/h/r` + `-NN` | agent memory: understanding, interpretation, hypothesis, research | `cx-h-02` |
| `s-<NN>` | summons | `s-01` |
| `d-<NN>` | discovery | `d-01` |
| `claude` `codex` `antigravity` | the agents | |
| `ines` `tobias` `dervla` `anselm` `lucia` `marina` `gerald` `kirsty` | people | |

**Provenance** is one of `book`, `human`, `claude`, `codex`, `antigravity` (plus `correspondent`,
for letters she received: words that are neither hers nor a book's). `A.provenanceOf(id)` returns
it for anything; `A.meta.provenance` has display labels. This is the most important visual
distinction in the product.

**Dates** are ISO strings (`2019-03-17`); `A.formatDate(iso)` gives `17 Mar 2019`.

**Typography.** All text uses curly quotes, real dashes and ellipsis characters. Do not re-smarten it.

**Italics.** Manuscript text, memory text and annotation notes are light Markdown: `*asterisks*`
mark italics and nothing else is used. Anchor texts mark italics differently, with `em` ranges
(below), because their text must stay verbatim.

**Quotation.** Every annotation span, summons anchor and discovery quote is a verbatim substring of
the thing it points at; the checker enforces this. Books are quoted only from public-domain
editions (Project Gutenberg). Works in copyright have metadata and her notes, and `passages: []`.

---

## 4. Shapes

### `ALEXANDRIA.meta`

`{ name, version, today, earliest, alexandriaSince, generated, owner, correspondents, provenance, counts }`

- `owner` `{ id, name, fullName, initials, born, birthday, birthplace, city, occupation, oneLine, biography[3], habits[], publications[] }`
- `correspondents[]` `{ id, name, relation, note }`
- `provenance` `{ book|human|claude|codex|antigravity|correspondent: { label, note } }`
- `counts` every count in section 9, computed at build time.

### `ALEXANDRIA.motifs[]`

`{ id, name, gloss, related[], since }` — `gloss` is one sentence in her terms; `related` are motif
ids; `since` is the year the motif first appears in her notes.

### `ALEXANDRIA.works[]` (89)

| Field | Meaning |
| --- | --- |
| `id`, `title`, `short` | `short` is a title fit for a label ("Moby-Dick", "Dickinson, Poems"). |
| `author`, `authorSort` | `authorSort` is "Melville, Herman". |
| `year`, `yearLabel` | `year` is a number, negative for BC; `yearLabel` is for display ("c. 370 BC", "written 1837–61; published 1906"). |
| `translator`, `translationYear` | `null` when not a translation. |
| `language`, `originalLanguage` | Language of her copy; language of composition. |
| `kind`, `subjects[]`, `motifs[]` | `kind`: novel, poetry, essays, philosophy, natural history, memory arts, cartography, … |
| `acquired`, `lastOpened` | ISO dates. Some books were acquired before the archive begins (the earliest in 1989). |
| `status`, `progress`, `timesRead` | `status`: `reading` `rereading` `finished` `abandoned` `reference`. `progress` is 0–1. |
| `annotationCount`, `annotationsInCorpus` | How many notes she has in that book in total (a number to display), and how many of them are actually present in `A.annotations`. |
| `note` | One or two sentences in her voice. The best single field for a library card. |
| `edition`, `pages`, `format` | The physical copy. `format`: paperback, trade paperback, hardback, small hardback, slim hardback, slim paperback, folio, boxed, pamphlet, scans. |
| `heightMm`, `spineMm`, `spineColor` | For drawing a shelf. `spineMm` is 0 for the one item that exists only as scans. |
| `rights`, `quotable` | `quotable` is true when the corpus carries text from the work. |
| `textSource` | `{ name, ebook, citation, edition }` for quoted works, else `null`. |
| `anchorTexts[]` | Ids of full texts in `A.texts` (six works have one). |
| `passages[]` | `{ id, workId, n, loc, form, language, text, motifs[], sourceNote? }`. `form` is `prose` or `verse`; verse lines are separated by `\n`. Two passages are in the original (German, Italian). |

### `ALEXANDRIA.texts[]` (6 anchor texts, complete)

| id | Text | Edition | Blocks |
| --- | --- | --- | --- |
| `t-moby-dick-42` | Melville, *Moby-Dick*, ch. 42, "The Whiteness of the Whale" | PG 2701 | 26 paragraphs, 2 footnotes, 3,601 words |
| `t-phaedrus-274` | Plato, *Phaedrus* 274b–277a, the myth of Theuth | Jowett, PG 1636 | 30 speeches, 1,243 words |
| `t-confessions-10` | Augustine, *Confessions* X.viii–xvii, on memory | Pusey, PG 3296 | 15 paragraphs, 3,870 words |
| `t-urn-burial-5` | Browne, *Hydriotaphia, Urn-Burial*, ch. V | PG 586 (modernised spelling) | 19 paragraphs + 2 verse quotations, 2,612 words |
| `t-inferno-1` | Dante, *Inferno*, Canto I | Longfellow, PG 1001 | 46 stanzas, 136 numbered lines |
| `t-circles` | Emerson, "Circles" | PG 2944 | 32 paragraphs + 2 verse blocks, 4,778 words |

`{ id, workId, title, label, short, form, author, translator, source{name, ebook, url}, words, blockCount, paragraphs, speeches, stanzas, lines, blocks[], footnotes[] }`

`form` is `prose`, `dialogue` or `verse`. A **block** is one of:

- `{ id, n, type: 'para', text, em?, fn? }`
- `{ id, n, type: 'speech', speaker, text }` (the Phaedrus)
- `{ id, n, type: 'stanza', lines: [{ n, text }], em? }` — `lines[].n` is the line number in the
  poem (1–136 in the Inferno) or, for a verse quotation inside prose, within the quotation.

`em` is a list of `[start, end)` character ranges of italics within the block's text (for stanzas,
within the lines joined by `\n`). `fn` lists the footnote ids called from the block; the `*` mark is
left at the end of the paragraph, where Melville printed it.

A **footnote** is `{ id, mark, block, paragraphs[], em? }` where `block` is the id of the paragraph
that calls it. A footnote's `em`, when present, has one list of ranges per paragraph (`em[i]` belongs
to `paragraphs[i]`).

Two things to know about the texts as printed: the Melville mixes British and American spelling
("colourless" and "colorless" in one paragraph), and the Browne is the modernised Bund edition
("outlasted", not "out-lasted"). Both are the sources' own. Codex has noticed (`cx-u-04`, `cx-i-09`).

### `ALEXANDRIA.manuscripts[]` (3)

`{ id, title, subtitle?, kind, status, started, words, targetWords, epigraph{text, source, workId}, premise, synopsis[], repo, parts[], characters[], motifs[], chapters[] }`

- `kind` is `novel` or `essays`. `words` is the sum of the chapters.
- `repo` `{ name, path, remote, branch, branches[], commits, firstCommit, lastCommit, ingested, lastSync, head, recentCommits[{ hash, date, message }], tree[] }` — the git repository the manuscript lives in. `recentCommits` is newest first and is written in her voice. `tree` is the file listing.
- `parts[]` `{ n, title, span, status }`
- `characters[]` `{ id, name, role, note }` (the essay collection has none)
- `chapters[]` `{ id, manuscriptId, n, title, part, words, status, lastEdited, summary, motifs[], hasFullText, text?, opening?, formerTitle?, published? }`
  - `status`: `revised` `drafted` `stalled` `unwritten`.
  - `text` (3 chapters) is the complete chapter as an array of paragraphs.
  - `opening` (12 chapters) is the first 85–260 words as an array of paragraphs.
  - Every chapter has a one- or two-sentence `summary`, so a chapter list never has an empty row.
  - `published` names the journal issue for the essays that have appeared.

Complete: `ms-unlit/07` "The White on the Sheet" (1,678 words), `ms-datum/03` "Levels" (1,324),
`ms-doubtful/01` "Existence Doubtful" (1,422). Openings: `ms-unlit/01`, `/02`, `/06`, `/12`, `/17`,
`/21`; `ms-datum/01`, `/09`, `/11`; `ms-doubtful/03`, `/04`, `/05`.

### `ALEXANDRIA.annotations[]` (114)

`{ id, date, kind, workId, textId, target, targetType, quote, start, end, note, motifs[], links[] }`

- `kind`: `highlight` (36), `note` (57), `crossref` (9), `objection` (9), `question` (3).
- `target` is the id of a block, footnote or passage; `targetType` says which; `textId` is the
  anchor text or `null` for a passage.
- `quote` is the exact span; `start`/`end` are character offsets into `A.textOf(target)`.
- `note` is her marginal note (empty for most highlights).
- `links[]` are ids of anything: a memory entry, a chapter of her own, another passage. A `crossref`
  always has at least one.

On the anchor texts: Moby-Dick 21, Urn-Burial 15, Confessions 11, Phaedrus 10, Circles 6, Inferno 4.
The other 47 are on passages across the library.

### `ALEXANDRIA.memories[]` (93, in date order, 2011-01-09 to 2026-12-14)

`{ id, date, kind, title, text[], place?, source, with?, voice, links[], motifs[], words, turns? }`

- `kind`: `journal` (41), `reading-log` (10), `letter-received` (7), `list` (5), `conversation` (5),
  `letter` (4), `email` (4), `email-received` (4), `fragment` (4), `photo` (3), `voice-note` (2),
  `dream` (2), `postcard` (1), `messages` (1).
- `text` is an array of paragraphs. For a `photo` it is the caption (there is no image).
- `source` is where the entry physically lives ("Notebook 10", "Letter, on the back of a cancelled chart…").
- `with` is the id of the other person or agent, when there is one.
- `voice` is `human`, or `correspondent` for letters and emails she received.
- `turns[]` `{ who, text, at? }` for `conversation` and `messages`: `who` is `ines`, an agent id or
  a correspondent id. The five conversations are preserved exchanges with the agents.

### `ALEXANDRIA.agents[]` (3)

`{ id, name, handle, short, temperament, since, self, manner[], memory{ understanding[], interpretations[], hypotheses[], research[] } }`

`self` is the agent describing itself in the first person. Every memory item carries `agent` and `kind`.

- **understanding** `{ id, title, text, updated, revisions[{ date, note }] }` — what the agent
  believes about her and her work, with a visible history of changing its mind.
- **interpretations** `{ id, target, title, text, date, confidence }` — a reading of one thing;
  `target` is any id.
- **hypotheses** `{ id, claim, confidence, status, created, evidence[{ ref, note, weight }], history[{ date, confidence, note }], human?{ date, stance, text } }`
  - `status`: `open` `supported` `weakened` `confirmed-by-human` `rejected-by-human` `abandoned`.
  - `evidence[].weight` is `1` for and `-1` against. The agents record evidence against themselves.
  - `history` is oldest first; its last `confidence` is the current one.
  - `human` is her reply, when she gave one.
- **research** `{ id, question, date, summary, findings[], sources[{ title, author, year, ref? }] }` —
  `ref` is a corpus id when the source is on her shelf or in her archive.

### `ALEXANDRIA.summons[]` (13)

A recorded summoning of an agent from somewhere in the product.

`{ id, date, surface, agent, anchor{ ref, quote }, prompt, response[], followups[{ who, text, at? }], residue{ gloss, crossrefs[{ from, to, label }], memory[], hypothesis?{ id, from, to, status } } }`

- `surface`: `reader` `studio` `note` `memory` `discovery` `library`.
- `anchor.quote` is the exact text she had selected, inside `anchor.ref`.
- `prompt` is what she typed, including the `@handle`.
- `response` is the agent's answer in paragraphs (200–290 words).
- `residue` is what the summoning left behind after the panel closed: a marginal `gloss` (under
  forty words, signed), `crossrefs` to draw as links, the agent-memory items it wrote or revised
  (`memory`), and, twice, a change to a hypothesis's confidence.

### `ALEXANDRIA.discoveries[]` (30)

A connection an agent surfaced unasked.

`{ id, title, kind, agent, date, strength, status, thesis, explanation, nodes[{ ref, quote, role }], motifs[], response?{ date, stance, text, reason? } }`

- `kind`: `symbolic` (9), `philosophical` (8), `literary` (6), `biographical` (4), `structural` (3).
- `status`: `kept` (17), `contested` (4), `new` (4), `dismissed` (5).
- `strength` 0–1 is the agent's own estimate. The dismissed ones are between 0.04 and 0.12.
- `thesis` is one sentence; `explanation` is a paragraph.
- `nodes` are three to six places across the archive, each with the exact quote and its `role` in
  the argument. Draw these as the connected things.
- `response` is hers. Dismissed discoveries also carry a one-line `reason`.

---

## 5. Helpers

Non-enumerable functions on `ALEXANDRIA` (so `JSON.stringify(ALEXANDRIA)` is still pure data).

| Call | Returns |
| --- | --- |
| `get(id)` | The object, or `null`. |
| `entry(id)` | `{ id, type, item, parent }`. `parent` is the containing work, text or manuscript. |
| `typeOf(id)` | `work` `passage` `text` `block` `footnote` `manuscript` `chapter` `character` `motif` `annotation` `memory` `agent` `understanding` `interpretation` `hypothesis` `research` `summons` `discovery` `person` |
| `label(id)` | A short label: `Moby-Dick · ch. 42 · ¶26`, `journal, 17 Mar 2019 — Snow-blind (dictated)`. |
| `textOf(id)` | Plain text; paragraphs joined by blank lines, verse lines by newlines. |
| `provenanceOf(id)` | `book` `human` `claude` `codex` `antigravity` `correspondent` |
| `dateOf(id)` | The ISO date the thing entered the archive. |
| `refsFrom(id)` | `[{ to, rel }]` everything it points at. |
| `backlinks(id)` | `[{ from, rel }]` everything that points at it. `backlinks('t-moby-dick-42:26')` is a good demo. |
| `annotationsOn(id)` | Annotations on a work, text, block, footnote or passage, in date order. |
| `byMotif(id)` | `{ works, passages, chapters, annotations, memories, discoveries }` |
| `timeline()` | Every dated thing, oldest first: `[{ date, id, type, provenance, label }]`. |
| `locate(id, quote)` | `{ start, end }` offsets of a quote in `textOf(id)`. |
| `agent(id)`, `formatDate(iso)`, `wordCount(text)` | |

---

## 6. Threads worth following

The corpus is cross-referenced so that these stories can be walked from any end.

- **The white on the sheet.** `h-2013-01-13` (four whites at the map desk) → `h-2019-03-17`
  (snow-blind) → `h-2021-02-14` (the chapter written in one go) → `ms-unlit/07` →
  `A.annotationsOn('t-moby-dick-42:26')` → `d-01`, and Codex's account of where the fourth white went (`d-09`, `cx-h-07`).
- **Theuth in the kitchen.** `t-phaedrus-274:9` → `h-2015-11-08` → `h-2020-04-11` → `ms-datum/09` →
  `s-04` → `d-02`.
- **The register.** `h-2021-10-03` (a dream) → `h-2022-01-30` → `h-2026-08-14` → `ms-unlit/21` →
  `d-07` → today's list, `h-2026-12-14`.
- **Doubt at its right size.** Tobias's letters (`h-2012-10-27`, `h-2013-06-19`, `h-2019-04-07`,
  `h-2023-02-20`, `h-2025-07-22`, `h-2026-11-08`) → `ms-doubtful/01` → `d-04`, `d-28`, `d-30`.
- **The agents being wrong.** `cl-h-03` → `h-2025-11-02` → `d-18`. `ag-h-02` → `d-17`.
  `cx-h-08` → `d-19`. `ag-h-04` → `s-03`.

---

## 7. What is real and what is invented

Real, and accurate so far as I could make them: every book in the library with its author, date,
translator and edition; every quotation from a book; the facts the essays and the agents rely on
(Sandy Island and the *Southern Surveyor*; the Aurora Islands; Ordnance Datum Newlyn; the Cheshire
brine subsidence; milky seas; the Ordnance Survey Name Books).

Invented: Ines Varley and everyone she knows; her three manuscripts and her first novel; Fathom
Editions and *The Causeway Review*; the island of Trosay, the town of Overwich, the cutter
*Kittiwake*, the wreck of the *Agnes Rae*, and the reef "Ardent Breakers (1864)", which she made up
and which Codex duly marked E.D.

---

## 8. The graph

```js
const g = ALEXANDRIA.makeGraph({ nodes: 5000, seed: 1 });   // both optional; these are the defaults
const t = ALEXANDRIA.graphToTyped(g);                        // flat typed arrays
```

Deterministic: the same `{ nodes, seed }` always gives the same graph. Sizes from 500 to 12,000 are
supported; 5,000 nodes generate in about 25 ms in a browser and 12,000 in well under a fifth of a second.

```
g.nodes[]    { id, index, label, type, cluster, weight, year, provenance, ref, degree, x, y }
g.edges[]    { source, target, kind, weight, provenance, confidence }     source/target are node indices
g.clusters[] { id, index, name, motif, size, keywords[], x, y, r }
g.types        ['work','author','passage','note','memory','scene','character','motif','hypothesis','discovery']
g.edgeKinds    ['contains','wrote','annotates','echoes','cites','recalls','drafts','inferred','bridges']
g.provenances  ['book','human','claude','codex','antigravity']
g.stats      { nodes, edges, real, synthetic, clusters, edgesPerNode, avgDegree, medianDegree, p90Degree,
               p99Degree, maxDegree, isolated, interClusterRatio, largestCluster, smallestCluster,
               yearRange, byType, byKind, byProvenance, seed, ms }
```

**Nodes.** `ref` is a corpus id when the node is a real thing, and then `id === ref`; otherwise
`ref` is `null`. `cluster` is an index into `g.clusters`. `weight` is 0–1 and follows degree on a
log scale (use it for size). `year` is when the thing entered her archive, 2011–2026 (use it for a
time scrubber). `x`, `y` are a seed layout in roughly −1…1 with clusters already separated; use
them as starting positions for a simulation or as a static layout.

How corpus things map to node types: works and manuscripts → `work`; passages, anchor texts and
their blocks → `passage`; annotations and agent interpretations → `note`; memory entries →
`memory`; chapters → `scene`; hypotheses and discoveries keep their names. Letters she received
count as `human` in the graph.

**Edges.**

| kind | Meaning | Provenance |
| --- | --- | --- |
| `contains` | work → passage, manuscript → chapter, chapter → scene | of the container |
| `wrote` | author → work | `book`, or `human` for her own |
| `annotates` | note → passage | whoever wrote the note |
| `echoes` | thematic resonance; also item → motif | `human` |
| `cites` | a note, memory or scene pointing at a book | `human` |
| `recalls` | anything pointing at a memory | `human` |
| `drafts` | a note or memory that feeds a chapter | `human` |
| `inferred` | a link an agent proposed | always an agent; `confidence` 0–1 |
| `bridges` | a long-range link between clusters | human or agent |

`confidence` is 1 for everything a person or a book asserted, and less than 1 for what an agent
inferred. Draw inferred edges differently.

**Structure.** 18 to 28 clusters depending on size (25 at 5,000), each named after a motif, with
heavy-tailed sizes (about 70 to 1,000 nodes at 5,000). About 3.5 edges per node. Roughly 9% of
edges cross clusters at 5,000 nodes and 7% at 10,000. Hubs are real: *Moby-Dick* and the motif
"Whiteness" have several hundred neighbours each.

**Real and synthetic.** At 1,000 nodes and above, every work, passage, annotation, chapter,
character, memory entry, motif, hypothesis and discovery in the corpus is a node with its real
edges (698 real nodes at 1,000; 822 from 1,500 up, when every paragraph of the anchor texts is
included). The remainder is synthetic expansion in the same idiom: passages located in real books
(`Moby-Dick · ch. 87 · ¶14`), dated notes and journal entries on the cluster's themes, scenes and
drafts of her three manuscripts, a minor cast, agent hypotheses and discoveries. Synthetic labels
are plausible, not true; do not open a synthetic node and expect text behind it. Below about 700
nodes the corpus itself no longer fits and the least central real nodes are left out. Because the
real corpus is densely cross-referenced, small graphs are less modular: 43% of edges cross clusters
at 500 nodes, 25% at 1,000.

**Typed arrays** (`graphToTyped`): `edges` (Uint32Array, `[s0, t0, s1, t1, …]`), `edgeKind`,
`edgeProvenance` (Uint8Array, indices into `edgeKinds` / `provenances`), `edgeWeight`,
`edgeConfidence` (Float32Array), `nodeType`, `nodeCluster`, `nodeProvenance` (Uint8Array),
`nodeWeight` (Float32Array), `nodeYear`, `nodeDegree` (Uint16Array), `positions` (Float32Array,
`[x0, y0, …]`), and a CSR adjacency: the neighbours of node `i` are
`adjNeighbors[adjOffsets[i] … adjOffsets[i+1])`, with the matching edge indices in `adjEdges`.

---

## 9. Counts

| | |
| --- | --- |
| Works | 89 (80 authors; 46 quotable, 43 metadata only) |
| Quoted passages | 65 |
| Anchor texts | 6 (172 blocks, 2 footnotes, 17,193 words) |
| Manuscripts | 3 (53 chapters, 166,026 words nominal, 1,241 commits) |
| Complete chapters | 3 (two novel chapters and one essay); 12 more with openings |
| Characters | 16 |
| Motifs | 38 |
| Annotations | 114 |
| Human memory entries | 93 |
| Agent memory | Claude 10 understanding / 12 interpretations / 9 hypotheses / 4 research; Codex 10 / 11 / 9 / 4; Antigravity 9 / 11 / 9 / 5 |
| Summons | 13 (Codex 5, Claude 4, Antigravity 4) |
| Discoveries | 30 |
| Distinct ids | 808 |

`node design/shared/corpus-check.mjs` recomputes all of these and fails if any reference, quotation
or count is wrong.
