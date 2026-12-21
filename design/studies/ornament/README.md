# Ornament computed from structure

*Alexandria · studies · ornament* — thirteen generative engines that draw what a thing in Ines Varley's archive is made of. Every figure is a pure function of real corpus data (a work, a manuscript, a chapter, a motif, a memory, an agent, a discovery, an annotation set) plus an optional seed: the same book always grows the same body, two books never grow the same one, and every engine can say what encodes what.

Open `index.html` (served from the repo root: `npm start` → <http://localhost:4173/design/studies/ornament/>).

## Embed in three lines

```html
<script src="/design/shared/corpus.all.js"></script>
<script type="module">import { draw } from '/design/studies/ornament/ornament.js';
draw('radiolaria', document.querySelector('#mark'), 'w-moby-dick', { ground: 'dark', size: 240 });</script>
```

`draw(engineId, target, data, options)`

- **target** — an `<svg>`, a `<canvas>` (or its 2D context), any other element (an `<svg>` is put inside it), or `null` to get a standalone SVG string back (`svg(id, data, options)` is shorthand). Both outputs come from the same stroke list, so SVG and Canvas 2D are identical.
- **data** — a corpus id, resolved by the engine's own adapter (`engines[id].meta.data(ALEXANDRIA, id)`), or a plain data object of the shape that adapter returns.
- **options** (every engine) — `ground: 'light'|'dark'` (ink on paper / bone line on black), `weight` (stroke multiplier, hairlines floored at ~½ device px), `seed` (a variation; 0 is the canonical drawing), `size` (rendered px — drives level of detail: < 40 px icon, < 150 px plate, else full), `background` (paint the paper), `style`, plus the engine options listed below.
- Each module also exports `meta`: `{ id, n, title, kicker, blurb, legend, box, styles, controls, items(A), data(A, id), plate(A), icon(A) }`. Several engines also export their data adapters for reuse (`skyOf`, `sectionOf`, `sealOf`, `docOf`, `ornamentOf` …).
- `lib/core.js` is the shared bench: seeded `rng`/`hash`/`noise`, path builders, `dSwell` (the burin line — a stroke whose width is a function of its length), Catmull-Rom splines, a raster `Mask` (keeps growth out of text, stops hatching out), marching-squares `contours`, and `pen`, the one drawing surface with three outputs.

## The gallery

- `index.html` — the plate book: a frontispiece with a contents list (each engine's own 28-px icon), then one plate per engine with its legend in the left rail. Plates render progressively as they scroll near.
- `index.html#<engine>` scrolls to a plate; `#<engine>/<item>` opens the full view.
- **Full view** (click any figure): item picker, seed (and *again*), style, stroke weight, engine controls, light/dark ground, SVG/Canvas target, **export svg**, **copy embed**, render time and path count. `Esc` returns. The volvelle's rings can be dragged.
- `index.html?solo=<engine>` — a chrome-free plate (for screenshots and iframes); add `&ground=dark`, `&item=<id>` for one figure, `&bare` to drop the caption line, `&only=<id,id>&cols=n` for a chosen subset.

## Surfaces — where each engine belongs

| engine | Library | Reader | Studio | Agents | Human memory | Agent memory | Discovery | Graph |
|---|---|---|---|---|---|---|---|---|
| radiolaria | the book's body on the shelf; 24-px list mark | running-head mark | — | — | — | — | node glyph for a work | far-zoom work glyphs |
| siphonophore | manuscript "spine" | — | chapter navigator; progress at a glance | budded zooid = where an agent was called | — | — | — | — |
| constellation | motif pages | — | motif sidebar | — | — | — | the figure a discovery joins | cluster labels / star atlas mode |
| vine | — | margins that flower where she annotated | page border for a title page | seed head marks a summons | — | — | — | — |
| asemic | — | — | — | an answer still streaming (resolve 0→1) | — | sealed / unread agent memory | — | near-zoom unread notes |
| sigil | ex libris on each work | provenance mark per gloss | — | the agent's seal at every answer | her device on her own words | seal on each store | which agent proposed it | node badges |
| volvelle | — | — | — | — | — | — | combinatory discovery browser | a radial index view |
| fleuron | catalogue cards | chapter heads, tailpieces, drop caps | chapter openings, part titles | — | — | — | — | — |
| chart | — | — | — | — | the archive as sea chart; tidal curve of activity | — | where the shoals are | base map under the graph |
| hatching | the "object" view of a work | — | manuscript as vessel | — | — | — | — | — |
| manicule | — | marginal notation alphabet | review marks | agents' marginal signs | her notes | — | — | edge-kind glyphs |
| neuron | detail card for any node | — | — | — | memory detail | an agent's reading of one node | evidence arbor | near-zoom node expansion |
| strata | — | — | — | — | the life-section of her reading | agent deposits as limestone | dikes = discoveries | time-slice view |

## Engines and their legends

Common options are listed above; each engine's own options follow its legend.

### I. Radiolaria — `radiolaria`

*A skeleton for every book.* Each of the eighty-nine works in the library grows one siliceous test. Nothing in it is chosen: the plan, the symmetry, the shells, the lattice and the spines are read off the catalogue record, so a book can be recognised by its body, and an unread book is visibly unfinished.

| what you see | what it encodes |
|---|---|
| body plan | kind — novel: lattice sphere · poetry, scripture: bell · essays, natural history, reference: disc · philosophy, memory arts: star · letters, journals, charts: pennate valve |
| symmetry order | motifs the work carries (2–9) |
| shells | times read, plus one (to five) |
| diameter | pages, on a log scale |
| fineness of lattice | her annotations in it (square root) |
| length of spines | age of the work |
| forked spines | read in translation |
| barbs | passages quoted in the archive |
| by-spines | subjects beyond two |
| solid nucleus | a full text is held |
| dotted remainder | the part not yet read; absent if abandoned |

Options: `style`: 'tone' · 'line'. Data ids: `w-moby-dick`, `w-confessions`, `w-phaedrus` …

### II. Siphonophora — `siphonophore`

*A manuscript as a colony.* The three manuscripts drawn as colonial organisms: one stem, one zooid for every chapter in order, each differentiated by the state the chapter is in. A stalled chapter is a contracted polyp with its tentacle wound tight; an agent that was called to a chapter has budded there and stayed.

| what you see | what it encodes |
|---|---|
| length of stem | words in the manuscript |
| swimming bells | one pair for each part; dotted if the part is stalled or unwritten |
| zooid | one chapter, in order, alternating sides; size ← words (square root) |
| form | revised: bract with veins, stippled flask, long tentacle · drafted: outline only · stalled: a coil in red · unwritten: a dotted bud |
| tentilla | motifs the chapter carries; coiled when revised |
| reach of tentacle | how lately it was edited (long = this year) |
| buds on the far side | an agent summoned there — ring: Claude · block: Codex · triangle: Antigravity |
| beads | discoveries that touch the chapter |
| ring on the stem | a boundary between parts |

Options: `style`: 'engraved' · 'line'; `orient`: 'v' (hanging) · 'h' (along a margin) (default "v"). Data ids: `ms-unlit`, `ms-datum`, `ms-doubtful` …

### III. Constellations — `constellation`

*A motif as a figure in the atlas.* Each of the thirty-eight motifs is a constellation: every book, chapter, memory and discovery that carries it is a star, placed by when it entered the archive and by whose it is. The figure engraved over them is a sea-serpent — the monster of the empty quarter of the chart — laid along the longest path of their spanning tree, its head at the lucida. It asserts no more than the tree does.

| what you see | what it encodes |
|---|---|
| across | the year the thing entered the archive, 2011 → 2026 |
| down | whose it is: her memories high, her chapters across the middle, books low |
| magnitude | work: her annotations in it · chapter: words · memory: length · discovery: the agent’s own strength |
| solid star | a book |
| open star | her own hand |
| stippled nebula | a discovery; dotted and marked E.D. if she dismissed it |
| red lines | minimum spanning tree of the thirteen brightest — a mnemonic, not a claim |
| serpent | laid along the longest path through that tree from the lucida: its head is the brightest star, its length the reach of the motif; cross-contours thicken on the flank away from the light |
| fins | the tree’s other branches, where they leave the spine |
| dash-dot meridian | the year the motif first appears in her notes |
| names in the border | neighbouring motifs |
| small dots | single annotations and quoted passages |

Options: `figure`: true/false (default true); `grid`: true/false (default true); `labels`: true/false (default true). Data ids: `m-whiteness`, `m-blank`, `m-unmapped` …

### IV. Vines — `vine`

*Growth that knows where the words are.* A real page is set and its lines are stamped into a mask the vine may not enter. Attractors fill the margin and gather wherever she annotated the page or called an agent; the vine grows toward them by space colonisation, thickens by the pipe model, and flowers exactly there. The text field stays clear: the ornament lives in the margin and, for the interlinear hand, in the gaps between lines.

| what you see | what it encodes |
|---|---|
| the page | the page of the text that carries most of her annotations (or any page you choose) |
| where it grows | only outside the text; attractors weighted toward her marks |
| stem thickness | how many tips each stretch of stem feeds (pipe model) |
| open bloom | a highlight (left margin) |
| bud | a marginal note (right margin) |
| tight tendril | a question |
| red thorns | an objection; the objected span is underlined in red |
| berries | a cross-reference |
| red seed head | an agent summoned at that line — ring Claude, square Codex, triangle Antigravity |
| style | leaf (from the foot), flame (tongues that rise), root (hangs from the head; hairs, no leaves) |
| layout | page margins · border round a title block · interlinear, threading between the lines |

Options: `style`: 'leaf' · 'flame' · 'root'; `layout`: 'page' · 'border' · 'interlinear' (default "page"); `density`: 0.3–2 (default 1). Data ids: `t-moby-dick-42`, `t-phaedrus-274`, `t-confessions-10` …

### V. Asemic hands — `asemic`

*Four scripts that can be deciphered.* Each agent writes its unread memory in a hand of its own, and the archive keeps a clerk’s hand for what nobody has opened. The script is not noise: every letter of the alphabet has one fixed ductus in each hand, so a word keeps its shape, a repeated word repeats, and length, rhythm and punctuation are true. Decipherment is a single parameter. Ines’s own words are never set in it.

| what you see | what it encodes |
|---|---|
| a word-shape | the word itself: same letters, same strokes, in that hand |
| letter | one to three down-strokes joined by hairlines (Codex: a 2–5 step walk on a lattice); ascenders, descenders, loops and bows fixed per letter and hand |
| punctuation | kept as written, in every hand |
| hand | whose memory it is — Claude: round chancery · Codex: unjoined letters walked on a 3×3 lattice, sitting on a ruled line · Antigravity: steep, looped, drifting off the line · the archive: compressed clerk’s hand with abbreviation strokes |
| thick and thin | direction of the stroke against a fixed nib angle |
| resolve | 0: sealed · 1: read. Letters cross over one at a time, in an order fixed by the word |
| marks above | belong to the hand, and fall away as a letter is read |

Options: `resolve`: 0–1 (default 0); `xh`: 4–26 (default 12). Data ids: `claude|sample`, `codex|sample`, `antigravity|sample` …

### VI. Seals & devices — `sigil`

*Whose words these are.* Provenance has to be legible at a glance, so each voice has a mark that differs in kind, not in colour: Claude is a ring, Codex a solid block, Antigravity has no enclosure at all, and Ines’s device is her father’s bench mark. Every work gets an ex-libris cut from its own title.

| what you see | what it encodes |
|---|---|
| Claude | a ring: lens and pupil. Inside, the path of the name through Bruno’s wheel (alphabet on a circle, vowels on an inner ring), begun with a ring and closed with a bar |
| Codex | a block, cut white-line. Each letter of the name is a column of bars set by its five-bit code, joined boustrophedon and read right to left |
| Antigravity | no frame. Rays from an eccentric focus to each distinct letter on the wheel; one body that does not fall |
| Ines | bar and broad arrow, the surveyor’s bench mark, whose three strokes are also I and an inverted V; mean sea level beneath |
| ex libris | author’s surname (first four letters) → a path round the wheel, folded into an interlaced ribbon · its motifs + 1 → order of symmetry · title → the initial at the centre · kind → shape of frame · times read → ticks at the foot · her own book is printed solid |
| at 16 px | ring · block · burst · arrow: told apart by silhouette alone |

Options: `style`: 'relief' · 'line' · 'worn'. Data ids: `claude`, `codex`, `antigravity` …

### VII. Ars combinatoria — `volvelle`

*A wheel of the thirty-eight motifs.* Llull’s fourth figure, built from her own alphabet. The outer wheel is fixed; the middle wheel carries the same thirty-eight motifs and turns; the inner wheel carries the five kinds of connection an agent may propose. Any radius reads a pairing, and the triangular table beside it holds all 703 of them at once, each cell hatched as heavily as the archive supports it.

| what you see | what it encodes |
|---|---|
| outer & middle rings | the 38 motifs, in the order she first noted them, each with its drawn sign |
| inner ring | the five kinds of discovery; tally strokes = discoveries of that kind |
| hub | chords between motifs she herself marks as related |
| red index | the radius being read |
| a cell of the table | one pair of motifs |
| hatching | books + chapters + memories that carry both, + 2 per discovery: one stroke, two, three, four, crossed, solid |
| red dot | an agent has surfaced a discovery joining the pair |
| a bare point | nothing joins them: a question nobody has asked |
| in the full view | drag the middle and inner rings; click the outer to move the index |

Options: `mid`: 0–37 (default 5); `inner`: 0–4 (default 0); `at`: 0–37 (default 0); `table`: true/false (default true). Data ids: `ars` …

### VIII. Fleurons & initials — `fleuron`

*One unit, mirrored into everything.* A printer’s flower is a sort: one small piece of metal that makes a border by being set again and again. Here the sort is grown from a seed — a scroll, some leaves, the furniture at its corners — and every composition is that one quadrant under mirror. The initials are constructed capitals; the vine springs from the ends of their strokes and fills what room the letter leaves.

| what you see | what it encodes |
|---|---|
| the unit | seed ← the id of the thing it ornaments; so a chapter keeps its flower |
| headpiece | units each side ← words in the chapter · medallion ← the sign of its first motif · right flank in outline ← the chapter is stalled |
| tailpiece | rows ← words (one row per 1,500) |
| initial | letter ← the first letter of the chapter · scrolls ← motifs it carries, plus four · each scroll fills the largest free disc left |
| ground | white vine: hatching stopped out round vine and letter · criblé: dots · line: a pen flourish in red |
| rules | swelled, double, diamond, wave, dotted |

Options: `style`: 'whitevine' · 'criblé' · 'line'. Data ids: `initial:ms-unlit/01`, `initial:ms-unlit/02`, `initial:ms-unlit/06` …

### IX. Chart language — `chart`

*Soundings of the archive.* She was a map cataloguer and her correspondent compiled Admiralty charts, so the archive is entitled to be sounded. A point for everything in a cluster of the graph; a hill of density on each; then the hydrographer’s whole vocabulary applied without metaphor — including the abbreviations for what is reported but not confirmed.

| what you see | what it encodes |
|---|---|
| land | where the density of things passes a threshold; the coast is that contour |
| shore & hill hachures | run down the gradient; longer where the ground is flatter |
| dotted, dash-dot, dashed, fine lines | isobaths at four falling densities |
| stipple | the shallows between coast and first line |
| soundings | fathoms = 10 × −ln(density ÷ coast density), on a jittered grid |
| capitals / italics | names on land / names lying in water (the heaviest nodes) |
| red, dotted ring | E.D. a dismissed discovery · P.D. a hypothesis · Rep. year: reported by an agent, unconfirmed |
| rose and rhumbs | set in the emptiest water; thirty-two lines |
| tidal curve | things entered per month (the archive) or per year (a ground); M.S.L. = the mean; hatched above it |

Options: `rhumbs`: true/false (default true); `tide`: true/false (default true). Data ids: `archive`, `m-whiteness`, `m-salt` …

### X. Burin work — `hatching`

*Shading by line alone.* No blur, no gradient, no shadow property: tone here is the width of a cut line. A height field is lit from the upper left; one family of strokes bows over the surface and swells as it turns from the light, a second crosses it past half-tone, a third in the deepest shade, and all of them stop at the highlight. The vessels are texts: the lengths of their paragraphs, turned on a lathe.

| what you see | what it encodes |
|---|---|
| a vessel | an anchor text or manuscript, read from lip to foot |
| area of its section at each height | words in that stretch of the text: paragraphs (or chapters) taken in order, averaged into at most nine bands; a lip and a foot are added |
| width of a stroke | darkness at that point of the surface (Lambert, light from the upper left) |
| on black | the tone is turned over: a cut line carries light, so the lit side is cut and the shadow left black |
| second and third families | cross-hatching, entering at tone 0.50 and 0.74 |
| breaks | the highlight: strokes thinner than a hair are not cut |
| level strokes beneath | the cast shadow, thinning away from the form |
| sphere, shell, torus, drapery | the same routine on plain forms: shade(pen, sample(heightFn)) will hatch any diagram |

Options: `style`: 'burin' · 'stipple' · 'line'; `gap`: 1.4–6 (default 2.3). Data ids: `t-moby-dick-42`, `t-phaedrus-274`, `t-confessions-10` …

### XI. The marginal hand — `manicule`

*Manicules, renvois and the alphabet of annotation.* Readers have always drawn in margins: a fist with one long finger, a dagger against a doubtful line, a pair of matching signs tying a note to its place. Here each of the 114 annotations cuts its own sign. The kind chooses the sign; what was marked and what was said about it set its proportions. Three hands are provided, because a reading page, an engraved plate and a 16-pixel gutter need different ink.

| what you see | what it encodes |
|---|---|
| pointing hand | a highlight. Length of the finger ← length of the passage marked |
| its cuff | one of four cuts, fixed by the work; buttons ← motifs on the annotation |
| flourish from the sleeve | a note was attached: one loop per sixty characters |
| brace and N° | a note. Height of the brace ← length of the note |
| query | a question, larger the longer it runs |
| obelisk | an objection. Blade ← length of the objection; doubled if it cites something |
| paired signs joined by points | a cross-reference: the sign is chosen by its target, so the same sign recurs wherever that target is cited |
| pen · engraved · pixel | the same skeleton written with a slanted nib, cut and shaded, or set on a 2.5-unit grid |

Options: `style`: 'pen' · 'engraved' · 'pixel'; `flip`: true/false (default false). Data ids: `a-001`, `a-002`, `a-003` …

### XII. Histology of a thought — `neuron`

*Graph neighbourhoods after Cajal.* A node of the knowledge graph, stained and drawn. Everything that points at it becomes dendrite, branching once for every source; everything it points to hangs from the axon as a lettered collateral. The four body plans are the four kinds of thing that can be a node. The wash is only wash, and the blots are earned.

| what you see | what it encodes |
|---|---|
| pyramidal cell | a work. Soma ← pages; spines on the dendrites ← annotation count |
| stellate cell | a motif: dendrites all round, one twig for every work, chapter, memory and discovery that carries it |
| Purkinje cell | a manuscript: the espalier is its chapters and everything that cites it |
| granule cell | a memory: small body, an ascending axon that divides in a T; its references are the beads on the fibre |
| a terminal twig | one inbound link (backlink, passage or annotation); unbranched stumps mean nothing points here yet |
| red terminal | the input came from an agent run |
| ringed terminal | the input is one of her memories |
| collateral, bouton and letter | one outbound reference; the small figure beyond it is the target (star motif, triangle text, circle memory), named in the key |
| blot | an abandoned work, or a motif with a dismissed discovery |

Options: `style`: 'ink' · 'line'; `wash`: true/false (default true); `key`: true/false (default true). Data ids: `w-moby-dick`, `w-urn-burial`, `w-confessions` …

### XIII. Strata — `strata`

*A section through the archive.* Fifteen years of reading laid down as sediment. Every dated thing in the archive is a deposit; a year is a stratum, and inside it the beds follow one another in the order things actually arrived, each in the lithology of its kind. The longest silence in a manuscript’s repository is a fault that cuts everything older than it; a discovery is a dike forced up from the oldest thing it connects to.

| what you see | what it encodes |
|---|---|
| a stratum | a year, 2011 at the foot, today at the surface; thickness ∝ √(things entered) |
| beds within | runs of the same kind of deposit, in the order they arrived that year |
| shale with shells | books acquired — one shell per book |
| shale | her annotations |
| sandstone | her memories: journals, letters, conversations |
| limestone | agent memory: hypotheses, research, interpretations |
| crystals | agent summonses |
| crystalline basement | everything before 2011 |
| fault | the longest silence in a manuscript’s git history: beds older than its last commit before the silence are thrown down on the right, by more the longer it lasted |
| dike | a discovery, from the year of its oldest linked thing to the year it was made; width ← strength; red for the strongest third, dotted if she dismissed it |
| wavy plane | an unconformity: a lean year, almost nothing laid down |

Options: `relief`: 0–2.5 (default 1); `labels`: true/false (default true). Data ids: `all`, `ms-unlit`, `ms-datum` …

## Performance

Plates render in the tens to low hundreds of milliseconds (89 radiolaria ≈ 30 ms; the heaviest, strata and burin work, 200–450 ms for a whole plate), and the book paints plates lazily as they approach the viewport. Every engine has an icon level of detail (bold silhouettes, no hairlines) and is legible at 16–28 px; at poster size the full view renders 1,000+ px SVG with the full line work. Stroke widths are in viewBox units with a floor of about half a device pixel, so hairlines survive reduction and stay hairlines at A2.

## Files

- `ornament.js` — the registry (`draw`, `svg`, `engines`, `order`, `core`).
- `engines/*.js` — one module per engine.
- `lib/core.js` — shared bench; `lib/signs.js` — Grosseteste-style motif signs (used by fleurons, manicules, volvelle, neuron).
- `index.html`, `gallery.js`, `gallery.css` — the plate book.
- `shots/<engine>.png`, `shots/<engine>-dark.png` — final plates; `shots/full-*.png` — the full view.
- `tools/` — dev helpers: `registry.cjs` (rewrite engine imports), `rep.cjs` (exact-string patches), `shoot.sh` (batch plates), `legend.mjs` (regenerate the legend section of this file).
- `meta.json` — index for the exploration's overview.

## Changes since handoff

The previous designer's library, gallery and eleven engines stand. Changed:

- **Vine** existed but crashed (a null paragraph-break entry in the line setter); fixed — it is now one of the strongest plates.
- **Core**: `Mask.stroke` silently stamped nothing when given a width *function* (NaN step). This is why the white-vine initials let hatching run through their vines; fixed.
- **Constellation**: the figure was an amorphous offset blob. It is now an engraved sea-serpent laid along the longest path of the spanning tree from the lucida (head = brightest star), with cross-contour hatching turned to the light, and fins where the tree branches. Same honesty: it asserts nothing the tree does not.
- **Seals / ex libris**: the per-work mark was a scribble (the whole title walked round the wheel). It is now an interlaced ribbon rosette folded from the author's surname, with symmetry order from the work's motifs and the initial at the centre.
- **Fleurons**: the arabesque unit was rebuilt (main volute, counter-volute, tangent-sheathed lobed acanthus, berries, a corner lozenge) — the earlier one read as birds' heads.
- **Asemic**: the Codex hand was a picket fence of identical strokes. It is now a designed, unjoined script: each letter a 2–5 step walk on a 3×3 lattice, sitting on a ruled line. Antigravity's ascender rate lowered so its line breathes.
- **Burin work on black** now turns the tone over (the cut carries the light), so forms are lit correctly on the dark ground.
- **New engine XIII, Strata** — a geological section through the dated archive (see legend). Faults come from the longest silence in each manuscript's git history. Lithologies are drawn in bed-local coordinates, so laminae and brick courses follow the folds. The full-archive section draws in about 60 ms and exports as about 2 MB of SVG.

## Unresolved

- Fleuron capitals are constructed from simple skeletons; their weight distribution is serviceable rather than fine, and the round letters (O, S) are the weakest.
- The serpent can kink where the spanning tree turns sharply; a curvature-limited spine would fix it.
- Strata at full archive scale is dense; a "lithology only / dikes only" toggle would help reading.
- Marbled endpapers, weaving drafts and graphic-score staves (the "if time" list) were not built.
