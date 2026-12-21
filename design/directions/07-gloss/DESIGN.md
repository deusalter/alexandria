# GLOSSA — one page, seen at different rings

*Direction 07 · working title was "The Iceberg Page".*

**Premise.** Alexandria is a single page: a small island of primary text held inside nested rings of
commentary. Every surface of the product is that same page seen from a different ring, and the page
is made of nothing but type, rule, ink colour and white space.

No illustration, no texture, no icon, no shadow, no rounded corner. The identity is a way of
*setting*: who is at the centre, who is allowed in which ring, in which face and which ink, and
whether a block has been justified yet.

---

## 1. The world: six rings

```
 V   THE PLAIN      every page in the archive, as a silhouette          (#graph)
 IV  THE LIBRARY    the catalogue, flowing round one title page         (#library)
 III APPARATUS      section numbers, parallels, sources, the collation
 II  GLOSSES        the three agents, each in its own place, face, ink
 I   HAND           Ines's own words about the text
 0   TEXT           the island: one text at a perfect measure
```

The ring dial (top right, keys `0`–`5`, `[` and `]`) is the whole navigation model. Turning it
inward silences rings one at a time until only the island is left — no marks in the text, no
furniture but the running head — and turning it outward shrinks the page into a title page in the
Library and then into one silhouette on the Plain. Nothing is ever "another screen": the page is
re-made (re-composed, re-keyed) for the ring you are standing on.

How the eight surfaces live in that one model:

| Surface | What it is in the rings |
|---|---|
| **Reader** | A book at the centre, justified. Rings I–III around it. |
| **Studio** | Her manuscript at the centre, ragged (it is not set yet). Ring I is her own journal about the chapter; ring II the agents; ring III is the git history set as an *apparatus criticus*. |
| **Summons** | An event in rings I and II: her question is written in ring I, the answer is composed in the agent's own region of ring II. Never a thread. |
| **Human memory** | Ring I unwound through time. One of her entries takes the centre; ring I is what *she* later wrote that points back at it; a chronicle rule along the foot carries the sixteen years. Agents may cite, in the outer ring, but never sit next to her text. |
| **Agent memory** | Ring II turned inside out: the agent's own book. A Bayle page — a few lines of self-description floating on a sea of its remarks. Any remark can be brought to the centre, and then *she* is the gloss: her confirmation or her strike is set in ring I. |
| **Discovery** | A synopsis: the passages are set in parallel columns under an arcade of rules and slid until the quoted lines stand on one row. |
| **Library** | Ring IV: the whole catalogue as one justified text flowing around a window, and in the window the title page of whichever entry is under the hand. |
| **Graph** | Ring V: the Plain, tiled with page silhouettes whose rings are visible. |

**Eversion** is the one transition that matters most: any item standing in a ring can be turned to
the centre (click a gloss, a note, a reference). The gloss grows into the island; the text it was
glossing becomes a guest, quoted inside it. A gloss travelling to agent memory, a note travelling to
human memory and a parallel travelling into a synopsis are all the same gesture.

## 2. Provenance

Five redundant channels. Any one of them is enough; they never disagree.

| Voice | Face | Ink | Place | Edge | Mark |
|---|---|---|---|---|---|
| **The book** | Source Serif 4, roman | black | the island | justified | `*` `†` (the book's own footnotes) |
| **Ines** | Alegreya — *italic* in the ring, roman when she is the text | vermilion | ring I, always adjacent to the text | **ragged** — the only ragged edge in the product | superior letters *a b c* |
| **Claude** | IBM Plex Sans | lapis | ring II, left | justified once set | numerals, siglum **Cl.** |
| **Codex** | IBM Plex Mono | malachite | ring II, right | justified once set | numerals, siglum **Cx.** |
| **Antigravity** | Bricolage Grotesque, condensed | ochre | ring II, above (the eyebrow) | justified once set | numerals, siglum **Ag.** |
| a correspondent | Literata italic | sepia grey | only inside human memory | ragged | initials |

Rules that make it systematic:

1. **A person is a serif; a machine never is.** In greyscale, at a glance: serif roman justified = a
   book; serif italic ragged = Ines; any sans or mono = an agent. Which agent is told by place (left,
   right, above), by face (sans, mono, condensed grotesque) and by siglum.
2. **Nearness is authority.** Ines is always nearer the text than any agent. On an agent's own page
   she is still in ring I.
3. **Colour means attribution and nothing else** (the Wuxing rule). The four inks are used for no
   other purpose anywhere — not for state, not for emphasis, not for decoration. Status is carried by
   critical signs and by rules.
4. **A quotation keeps the ink and the face of its source.** When Claude quotes her 2017 objection
   inside a gloss, her words are set in vermilion Alegreya italic inside his lapis sans; when he
   quotes Melville the words turn black and serif. The resolver looks every quotation up in the
   corpus; what it cannot find stays in the quoting voice.
5. **Ragged is alive, justified is set.** While an agent is answering, its text is composed ragged,
   line by line; when it finishes the block is *locked up* — re-broken by the total-fit algorithm,
   hyphenated and justified. Her words are never justified: nobody has set them but her.
6. **Whoever is at the centre is printed in black** (a deep shade of their own ink) for the sake of
   the eye; their ink then lives in the rubrication — running head, initial, dialogue dashes, rules.

Critical signs (after the Alexandrian set), in the ink of whoever makes the judgment:
`☞` new, unread · `I.V.` kept / confirmed (her countersignature) · `†` contested (the obelus) ·
a rule struck through the line: dismissed (hers, vermilion) or abandoned (the agent's own ink).

## 3. Navigation

- The **ring dial**: `0` text · `1` hand · `2` glosses · `3` apparatus · `4` library · `5` plain.
  `[` steps inward, `]` outward. `Esc` always steps outward one level from whatever is open.
- **Reference marks resolve.** Every letter, numeral, section number, parallel and siglum on a page
  is live: hover brings its ring forward and marks the lemma in the text; click everts.
- **Leaves, not scroll.** The Reader is made up page by page, as a book is; `→` `←` `Space` and the
  wheel turn the leaf. Each leaf is composed for its own commentary: on a leaf nobody has written on,
  the island stands alone.
- The **direction line** at the foot of the page (where a printer puts the signature mark and
  the catchword) carries the few verbs available at this moment, as a line of small capitals.
- `/` **leap** (after the Canon Cat): type a few letters, and jump to any page in the archive.
- `N` night / day.

## 4. Rituals

**Summoning.** Select words (in the Reader) or put the caret in a paragraph (in the Studio) and type
`@`. The selection is taken as a *lemma*. Her question is written, in her hand, in ring I. As soon as
the handle is recognisable the name takes that agent's ink and face. On Enter the answer is composed
in that agent's own region — Claude on the left, Codex on the right, Antigravity above — ragged while
it is being set, then locked up. Follow-ups alternate between ring I and ring II and stay keyed to
each other. Afterwards: `K` keep — the answer is distilled to its signed residue (under forty words)
with a numeral in the text, its cross-references join the apparatus, and the full answer travels to
the agent's memory; `C` contest — an obelus is set against it with her reason; `D` distribute — the
type goes back in the case and the page closes over it.

**Marginalia.** Select, press `N`: a new lettered note opens in ring I and the leaf is re-made around
it. `U` underlines without a note (Wuxing emphasis dots, in her ink). Every note is a lemma followed
by `]`, her words, and the date.

**Discovery.** No badge, no toast. A discovery announces itself as a **parallel**: a line at the foot
of the leaf, in the agent's ink, set where a catchword goes — because that is what it claims: that
this page continues on another. New ones carry a `☞`. Following it turns the page into a synopsis:
the island narrows and steps aside, the other passages are set beside it, and the columns slide until
the quoted lines share a row. `K` countersigns, `C` sets an obelus and asks why, `D` strikes it.

**Human memory / agent memory.** Hers: serif, ragged, black-and-vermilion, dated, never justified,
never re-set, and the only things in its first ring are her own later words. Theirs: sans or mono,
justified, in their ink; every claim carries its confidence as the *weight of the type* (a
hypothesis held at 0.3 is set light, one at 0.93 is set bold) and as a ruled measure, its history
as a table, its evidence as a ledger for and against — and her verdict in ring I.

## 5. Typography

*(Round one's values follow; round two changed the face, the sizes and the justification — see §15.)*

- **Island (book):** Source Serif 4, 20/32 px at 1600×1000 (x-height 9.5 px), measure 592 px ≈ 62
  characters, justified by a Knuth–Plass total-fit breaker written for this prototype
  (`js/set.js`), hyphenated by Liang's algorithm with the TeX US-English patterns (`js/hyph.js`),
  with protruding punctuation (hyphens, stops, commas and quotation marks hang in the margin), old-
  style figures, real small capitals, first paragraph flush and the rest indented 1.5 em.
- **Island (Ines writing):** Alegreya 21/32, ragged right, hanging dialogue dashes.
- **Rings:** a 16 px line grid, exactly two ring lines to one island line. Her hand: Alegreya italic
  14.5/20. Claude: Plex Sans 12.5/16. Codex: Plex Mono 11.5/16. Antigravity: Bricolage Grotesque
  (width 80) 12.75/16. Apparatus: Source Serif 4 caption master 11/16 with tabular old-style figures.
- **Display:** the same families at their display optical sizes. No separate display face.
- The whole page scales with the window (0.9× at 1440×900 to 1.25× at 2560×1440); extra width goes
  to the outer rings.

## 6. Palette

| | Day | Night | Role |
|---|---|---|---|
| paper | `#F3F0E7` | `#171614` | the sheet |
| black | `#1B1A17` | `#CFC8B8` | the book; whoever is at the centre |
| ruling | `#BFB8A6` | `#4A463D` | hairlines, the arcade, silhouettes |
| vermilion | `#B8321A` | `#E8735A` | Ines |
| lapis | `#1F4E9C` | `#86A8EE` | Claude |
| malachite | `#1C6A4A` | `#63BF97` | Codex |
| ochre | `#8C6408` | `#D8AE4E` | Antigravity |
| sepia | `#6E6252` | `#9C9281` | correspondents |

Inks overprint (`multiply` by day, `screen` by night): an underline in two inks under the same words
means two voices have marked them.

## 7. Composition

One sheet, no panels. An 8 px quantum; island leading 32, rings 16 or 20–24. The island is centred;
ring I flanks it; ring II holds the far left, the far right and the head; the apparatus runs in the
outer margins (section numbers) and along the foot. Each leaf is *made up*: the make-up routine
chooses how many text lines the island gets so that the leaf's own commentary fits around it.

## 8. Motion

- Nothing moves in the island while it is being read or written.
- Rings fade (220 ms) when the dial turns; they are never animated otherwise.
- While she types in the Studio the rings go silent by themselves and return when she stops.
- Composition (an agent answering) is the only "streaming" motion and is user-triggered.
- Transitions are drawn with a single hairline frame travelling from where a thing was to where it
  will be (420 ms), never with a slide or a zoom of the text itself.

## 9. The graph — the Plain

*(Round two replaced the page silhouettes with a field of critical signs — see §15.)*

Every node is a page silhouette: black bars for an island, coloured bars for the rings it has
gathered, in the inks of who wrote them. Clusters are gatherings, tiled like an imposed sheet.

**Honesty rule.** *Only a rule is a relationship.* A solid black hairline is something a person or a
book asserted. A dotted rule in an agent's ink is something that agent inferred, and the gaps
between the dots widen with its doubt. Nothing else on the Plain is ever line-shaped and no ink is
used for anything but authorship. The only decoration is the slow drift of the camera and the eye
that walks from page to page in ambient mode — and the eye walks only along real rules, naming each
one as it goes. `H` stops all of it and prints only what is true.

## 10. Influences → principles (and the pastiche refused)

| Source | Principle taken | Refused |
|---|---|---|
| Vilna Talmud (Romm, 1880–86) | The nested frame; position is identity; each leaf is made up for its own commentary | Hebrew letterforms, any religious costume |
| *Glossa Ordinaria*; Accursius | The lemma and the keyed reference letter; two gloss lines to one text line | Blackletter, red-and-blue penwork |
| Bayle, *Dictionnaire* (1697) | The waterline: the source above, the readings below, in columns | The antique look |
| Wuxing polychrome editions (1610s) | One ink per commentator; colour is attribution and nothing else | Chinoiserie |
| Jain *pañcapāṭha* | A frame is a commentator; the human never shares the agents' margins | — |
| Eusebian canon tables | A coloured numeral under a section number points to a table of parallels; the arcade | Gold, evangelist portraits |
| Venetus A; the Alexandrian critical signs | A tiny fixed vocabulary of signs for judgment (obelus, asterisk) | — |
| Arno Schmidt, *Zettel's Traum* | Where a text stands on the sheet is part of its meaning | Typewriter costume |
| David Small, *Talmud Project* (1999) | Focus is a typographic variable; context waits behind as texture | 3-D |
| Knuth & Plass; Zapf's *hz*; pdfTeX microtype | Total-fit breaking, protrusion | — |
| Broodthaers, *Un coup de dés … Image* | A text has a shape without its words (the Plain) | — |

## 11. Refusals

No icons. No images. No textures or paper grain. No shadows, no rounded corners, no cards, no pills.
No chat thread, no composer docked at the bottom, no avatar. No sidebar, no tabs. No handwriting
font for the human (on a printed page the hand is italic). No colour used for state. No animation of
body text. No hairball.

---

## 12. Changes since handoff

The concept, the rings, the provenance system and every built surface stand as they were. What
changed, and why:

- **Human memory was a stub; it is now built** (`js/memory.js`) to the model in §1 and §4. One
  entry is the island, set in her face, ragged; ring I is split by time — her *earlier* words that
  this entry reaches back to on the left, her *later* words that point back at it on the right
  (chosen by explicit links first, then shared motifs). The glossators who have cited the entry
  stand in ring II, at arm's length. Ring III is an apparatus (source, place, who it was with,
  what it points to, motifs) and **the chronicle**: sixteen years as a single rule along the foot,
  one hairline per entry (its height is its length; vermilion for hers, sepia for a letter
  received, an agent-ink cap where a conversation was with an agent), her 114 marginal notes in
  books as a fine rain under the rule, and the day the glossators arrived marked with their sigla.
  The lettered notes of ring I are keyed to the chronicle: hovering *c* lifts its hairline, and
  hovering a hairline names the entry. A click (or `←` `→`, `⇧←` `⇧→` for a year) travels.
- **A preserved conversation** is set as a responsory inside her page: her turns in her face, the
  other voice quoted in its own face, indented, with an inline siglum. The rule "agents never sit
  next to her text" is kept by treating their turns as *quotations in her record*: they are never
  re-set (ragged, not justified), which is the mark of her keeping, not of their composing.
- **The graph was a stub; the Plain is now built** (`js/graph.js`, raw WebGL2, 4,000 pages,
  14,016 rules, ~240 fps on the capture GPU). Decision added beyond §9: clusters are *imposed* —
  each is a forme of pages in a grid, read in date order like a register, under its own running
  head, inside a hairline chase. That kills the hairball while keeping every rule real. Each page
  silhouette is drawn in the shader in the product's own page geometry (island, ring I left and
  right, Claude's far-left column, Codex's far-right column, Antigravity's brow, an apparatus
  hairline), with bars only where someone wrote; her islands are ragged in the shader, books and
  agents justified. Pages are opaque paper: rules pass *under* them. Semantic zoom: sheets and
  running heads far off; titles of the weightiest pages in the middle distance; every page's title
  near; real pages show their first words when very near.
- **Antigravity's brow turns the corner.** When an answer is longer than the three-column brow, it
  continues down whichever outer column is empty on that leaf, as outer commentary wraps a Talmud
  page. Previously it was silently truncated.
- **Ring 0 silences marks without leaving holes.** Hidden reference marks used to leave a gap
  before punctuation (`naught .`); they now collapse.
- **The Library fills a large sheet.** Its column count follows the window, the title-page window
  keeps a sane height, and when the books run out the catalogue continues into *The leaves* (her
  memory entries, newest first) as far as the sheet allows; a leaf has its own title page.
- **Studio replay** picks the recorded summons that belongs to the open chapter, if any.
- Small: the route now clears a surface's event handlers when it leaves.

## 13. What is unresolved

- **The ghost transition is honest but quiet.** A single hairline frame travels 420 ms from where a
  thing was to where it will be (passage → its silhouette on the Plain, silhouette → its page, tick
  on the chronicle → the entry, kept gloss → ring II of the dial, catalogue line → title page). It
  carries meaning; it does not yet carry *type*. A version where the words themselves re-set at the
  new measure in passing was not attempted.
- **Ring II in human memory is uneven**: when only one glossator has cited an entry, one outer
  column is empty. That is truthful, but on some entries it leaves the page lopsided.
- **The Plain's rules inside a sheet** are still dense at the middle distance for the hub sheets
  (Whiteness, Salt). The imposition in date order is a register, not a layout that minimises
  crossings.
- **Codex in the Studio replay**: the corpus records Codex's studio summons on chapters whose text
  is not in the corpus, so the hands-free studio replay is Claude's; Codex and Antigravity are
  shown summoned in the Reader and by hand.
- The leap (`/`) is a plain list; it should be set as a running index.

## 14. How to drive it

Open `design/directions/07-gloss/index.html` from the static server (`npm start`). Every key is on
the direction line at the foot of the sheet.

| Route | What is there |
|---|---|
| `#library`, `#library/<id>` | The catalogue round a title page. `↑ ↓` entry, `Enter` open, `S` re-order (author · accession · her hand), hover any line. |
| `#reader`, `#reader/<text>/@<block>` | Leaves. `← →` `Space` wheel turn. Select words → `N` note · `U` underline · `@` summon (type `@codex …`, `@claude …`, `@antigravity …`, `Enter`). While an answer stands: `R` reply · `K` keep · `C` contest · `D` distribute. |
| `#summon`, `#summon/<s-id>[/fast]` | A recorded summons replayed (s-01 Claude by default; `s-09` Antigravity). |
| `#studio`, `#studio/<ms>/<nn>[/summon]` | Her chapter, editable. Rings go silent while she types. `@` summons at the caret, `Alt ← →` chapter. |
| `#human-memory/<h-id>` | Ring I unwound. `← →` through time, `⇧ ← →` a year, `↑ ↓` scroll a long entry; hover the chronicle and the lettered notes. |
| `#agent-memory/<agent>[/<item>]` | A glossator's book. `← →` glossator (or sibling item), `Space` the sea of remarks continues, `Esc` back. |
| `#discovery/<d-id>` | The synopsis. `← →` canon, `K` keep, `C` contest (she writes why), `D` strike, `Enter` first witness. |
| `#graph`, `#graph/all`, `#graph/ambient`, `#graph/truth` | The Plain. Drag, wheel, hover, click a real page to turn to it; `F` whole plain, `A` ambient, `H` only what is true. |

Everywhere: `0`–`5` rings (`0` is the text alone), `[` `]` inward/outward, `Esc` outward, `N` night,
`/` leap. Any siglum, letter, numeral or citation on the sheet is a live reference.


## 15. Round two

The note said: protect the catalogue round the title page, nearness as authority, quotations keeping
their own face inside a gloss, the aligned synopsis, ragged-is-alive and justified-is-set; fix the
monotone, the graph nobody would leave running, and a list of breakages. The constraint stays —
type, rule, ink and white, nothing else — so the drama had to come from **scale**.

### What changed, and why

**1. The Plain is a forme of great letters.** *(Second pass. The first round-two Plain was
hub-and-spoke made of type, with four giant initials parked beside their clusters. The W stood
nearer Shipwreck than Whiteness, and a quarter of the sheet was empty.)*

Now type *is* the structure. Each cluster is **set as its own initial**: W for Whiteness, S for
Salt, A for The Art of Memory, B for The Blank on the Map, and so on.
- **The letter.** It is cut in Newsreader 800 and stretched like wood type, condensed or extended up
  to 2:1, to fill a block of the forme. This is the Werkman and Anthology move, made with a book
  face.
- **Size follows count.** The forme is an ordered treemap: each block's area is its cluster's
  record count, and the sheet is filled edge to edge.
- **The arrangement follows relations.** The order of the blocks is a chain built greedily from the
  strongest real relations between clusters. Each cut balances the areas across the longer side, so
  clusters that cite each other stand side by side.
- **The records fill the letter.** The letter is rasterised, and a hexagonal screen of exactly as
  many points as the cluster has records is laid inside it. Each record is one sort from the case of
  marks, chosen by its kind: ¶ work, § author, † passage, \* note, ‡ scene, ※ motif, ⁂ memory,
  ÷ hypothesis, ☞ discovery, an italic letter for a character. It is inked by who made it.
- **Inside the letter.** The hub stands where the letter is thickest, and the few most-bound records
  gather round it. The rest are spread through every stroke by a golden stride, so that the real
  sorts (full ink) and the grown ones (half ink) both draw the whole letter.

Far off, one reads a page of historiated capitals in four inks. At mid each letter dissolves into
its marks, with degree as a superior figure. Near, the marks are words, and only real records are
named: a passage by its place in its work, such as "ch. 42 · ¶24". A grown page stays a mark, so
the repeated borrowed titles are gone. Each cluster's name stands on the line beneath its letter.
The hub-to-member rules wait for a nearer view, like the other rules inside a letter. At far, only
the bundles between letters are drawn, as hairlines.

Rules follow the brief's ladder:
- Far: one hairline bundle per pair of letters (thickness = number of real relations).
- Mid: the rules between letters, and the hub's own rules.
- Near: the rules inside a letter.
- Hover: at most 40 rules, real neighbours first, with the rest listed on the card by kind
  ("forty rules drawn; N more are listed, not drawn").
- Inferred rules are dotted in the agent's ink, the period widening with doubt.

A year scrubber (2011–2026) dims everything not yet written. The legend states the honesty rule in
one sentence. Ambient mode walks only along real rules and quotes both ends from `A.textOf`.
Entered from a page, the Plain opens near on that page's node, then pulls back after 1.5 s. A cold
`#graph` fits the whole field, which is kept clear of the head, the foot and the legend.

Supported: `?n=` (200–20,000; tested at 10,000 at about 240 fps, p95 4.3 ms), `?zoom=far|mid|near`,
`?focus=<id>`, `?ambient=1` and `?hud=0`.

**2. Scale as drama, on every route.**
- Library: a well is cut into the column beside the title page. It holds the held entry's initial
  (a giant italic M for Moby-Dick), sized to the letter's own ink by canvas metrics and set on an
  SVG baseline so nothing is guessed. It is in her vermilion Alegreya for her own leaves and in the
  agent's face and ink for an agent. Each author section opens on its own italic capital. Titles on
  the title page are italic Newsreader 300 at 68 px.
- Reader: the title leaf carries the chapter number at up to 60% of the window height in the left
  margin. Every turn of the leaf flashes its folio numeral across the whole window (92 vh, 16% ink,
  fading over 0.9 s).
- The disputation's signs are 52 px.

**3. Eversion is a real animated event.** Click a gloss and its lines are cloned at their own rect.
The clone grows (translate plus scale, up to 3.2×) to the centre of the new page, while the island
(or the galley) shrinks into the place where the gloss stood. The new page fades in under them from
35%. It takes 760 ms with `cubic-bezier(.55,0,.15,1)`; any key or pointer finishes it, and reduced
motion falls back to a plain go. It runs from the reader, the summon and the studio into the
agent's memory.

**4. The disputation gutter** (from `studies/interaction`, s-10) is a new route,
`#dispute/s-10|h-09`. Codex on the left and Claude on the right write at once, at recorded rates
(Claude a beat behind). Then the signs = ≈ ≠ are set in the gutter at display size, each tied by
a drawn rule to the exact clauses it compares; ≠ is in her vermilion. The left ring holds the lemma
(the chapters of The Unlit Coast by length, with 7, 14 and 21 in vermilion). The right ring holds
the ledger "Where they part", her line and the judgement. `←`/`→` sides with one of them: the
other column recedes but is not struck. `O` leaves it contested. Reach it with `=` from the
contested canon d-05 or from either hypothesis in agent memory.

**5. Reading faces.** The text face is now Newsreader at 21/30, measured at 58–72 characters per
line. No ring face is under 13 px: Claude is 13.5, Codex 13, Antigravity 14 at 92% width, her hand
15.25, the apparatus 13. The folio and chrome are `#7D776B` (4.4:1) and `--pale` is `#736D60`
(4.6:1).

### Every Must, answered

| Must (source) | Answer |
|---|---|
| Rebuild the Plain as a field of signs and sigla (01, director) | Done, and then rebuilt again as a forme of great letters (see 1). |
| Tonal hierarchy: real 100%, grown 35%, running heads 18–24 px (05b) | Done: 100/50%, a little stronger than asked so the grown sorts can still draw their letter. Cluster names are 13–20 px beneath each letter. |
| Degree order spiralling from the hub; date order as an alternative (05b) | Partly. The most-bound records gather round the hub, and the rest are spread through the letter so that it reads. `O` re-imposes by date. |
| Constrain the line-breaker (02) | Done in `js/set.js` `strict`: glue stretch 0.13 em and shrink 0.03 em; tolerances 1 → 1.4 → 2.2 → 4; tracking ±0.01 em as secondary stretch; never more than two hyphenated lines in a row (the hyphen count is part of the KP state); a line that still cannot fit inside +0.14 em is set ragged. About 2 of 23 lines per leaf go loose or ragged at 1440. Fitness classes (the neighbour-ratio penalty) are approximated by the tolerance ladder, not implemented as such. |
| Studio Enter must not inherit `.first` (02) | Done: on input, `.first` is removed from every paragraph but the first. |
| Esc cancels or closes only (03b) | Done: Esc calls the surface's `escape()` and never travels. |
| Verbs not bare letters while the caret is in her manuscript; C opens a reason line (03b, director) | Done: in the manuscript a letter is always a letter. Alt+K/C/D (by physical key) work from inside it. C opens a reason line in her hand ("Why not?"). While she writes it, no key is a verb, so typing "No." no longer contests or turns on night. |
| Leaf in the hash, restored on return and resize (03b, director) | Done: `#reader/<id>/<leaf>`. Resize stores `place()` and restores it. |
| Widen ring II while an answer is open, 15–16 px, level with the lemma (04) | Done: `Page.openAnswer`. The open answer takes ring I and ring II on its side (about 420 px, Claude 15.5 px, Codex 14.5 px, ragged). It is level with her question, or raised just enough to finish above the foot. Her other notes on that side wait (and the question too, if the answer had to rise over it). K locks it back into its residue. |
| Antigravity's answer cut off (director) | Fixed: it turns the corner down the outer column, on the side opposite the open answer. |
| 12.5 px in a narrow column (director) | Fixed: see 5 and the open answer. |
| Justification uneven (director) | Fixed: see the line-breaker. |
| Last library shot showed the reader (director) | Fixed: the tour now starts with `goto #library`. |
| Use a study (brief) | The disputation gutter. The memory-audit ring and the timed recede were not taken. |
| Transitions as designed moments (brief) | Eversion (gloss → island). The Plain from a page (open near, pull back). The folio flash on every turn. |

### Shoulds declined, or not reached

- The catchword in small caps in the bottom margin was not done. It is still a right-aligned word
  in the margin.
- `tabindex` and `:focus-visible` on catalogue lines and sigla were not done.
- The dial's larger hit areas were not done.
- The ghost transition into the Plain does not carry type. The pull-back replaces it.
- Type weight for discovery confidence was not done.

### What is still weak

- **The Plain's letters are made of half-ink sorts for the most part.** About 80% of the records
  are grown ones, so a letter reads by its many pale marks and is darkened only by the real ones.
  From across a room the letters and the vermilion read clearly. Lapis, malachite and ochre are
  there only where the agents wrote, which is less.
- **The letter is the cluster's name, not its content.** Six clusters begin with S, so the page is
  more S than anything else. I kept it: the alternative was choosing letters for their looks.
- **Near a high-degree hub the rules still make a dense star.**
- **Disputation leaders cross** when the two agents make their points in different orders. I kept
  the crossings: they are the argument. h-09 was cut to three pairs so that it reads.
- **The open answer** can rise over her question when the question is low on the leaf. The question
  then waits too, so the lemma is no longer level with its answer.

### Second pass (after the coordinator's note)

- **The Plain** was rebuilt as a forme of great letters (see 1). Zoom levels, the honesty sentence,
  the year scrubber, the 40-rule hover limit, ambient mode and performance are kept (about 240 fps
  at `?n=10000`). Labels never run into the head, the foot, the legend or the scrubber.
- **The reader's chapter number** now stands at every ring. It is sized to the white of the left
  margin above the first note or gloss there. Before, it was hidden at rings II–III, which is where
  a first-time visitor arrives.
- **The studio galley** now ends above the apparatus and fades over its last two lines, instead of
  being cut by the rule.
- **The foot line** fits itself. If the direction line cannot stand centred, it moves right of the
  signature, and the signature gives way with an ellipsis (its full text is kept as a title). This
  fixes the memory pages, where two texts were printed over each other.
- **The studio hints** say `Alt K` / `Alt C` / `Alt D` / `Alt R` while the caret is in her
  manuscript, and bare letters when it is not.
- **Plain, final fix:** head, foot, legend and scrubber stand on paper-coloured ground over the marks (day and night), and a page with 32+ rules (or the one she came from) is named large on its own paper plate, up and right of its sort, never under it.
