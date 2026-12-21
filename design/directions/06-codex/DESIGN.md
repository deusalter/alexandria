# Legenda

*Direction 06 (working title was "Decodex"; renamed, because Codex is also the name of one of the three agents, and because the truer word already existed).*

**Legenda** — Latin gerundive, "the things that are to be read". Also the *legend* of a map (the key that turns marks into meaning), and a legend in the ordinary sense. Ines Varley catalogued maps for a living. The word fits her.

> **Premise.** Alexandria is an encyclopedia of one mind, compiled by a meticulous naturalist from elsewhere, and everything in it that has not yet been read is still written in a hand that cannot be read. Understanding is the moment the script gives way to language.

---

## 1. The world

### The spatial model: one book, lying open

There is one object: a very large encyclopedia, open at one leaf. The window *is* the leaf. There are no panes, cards or panels on top of a canvas; there is paper, and the apparatus printed on paper (running head, guide words, folio, fore-edge).

```
┌──────────────────────────────────────────────────────────────────────────┬──┐
│ ‖⁝ II  OF READING        whiteness — whale        Moby-Dick, ch. 42   ⁝‖ │▒▒│ ← running head: section numeral,
│                                                                          │▒▒│   guide words, folio
│   ¶   ┌──────────── text column ───────────┐  ┌──── margin ─────┐       │██│ ← fore-edge: the bleed marks of the
│  key  │  the book's words, in the book's   │  │ her hand (ink)  │       │▒▒│   eight books of the encyclopedia,
│  nums │  type. Always readable. Nothing    │  │ agents' glosses │       │▒▒│   printed on the page edges
│       │  moves here.                       │  │ (pencil; sealed │       │▒▒│
│       │                                    │  │ ones still in   │       │▒▒│
│       └────────────────────────────────────┘  │ their own hand) │       │▒▒│
│                                               └─────────────────┘       │▒▒│
│                                                              folio ‖⁝⁝  │▒▒│
└──────────────────────────────────────────────────────────────────────────┴──┘
```

The encyclopedia has eight books. Each surface is a kind of leaf that such a book really has:

| Book | Route | Leaf type | What it is |
|---|---|---|---|
| I · Of Books | `#library` | **Taxonomic plate** | 89 books drawn as specimens, sorted into genera. A book is coloured in as far as she has read it; the rest stays an outline. Books the archive holds only as a catalogue record have captions still in the archive's hand. |
| II · Of Reading | `#reader` | **Text leaf with a keyed margin** | The serene page. Key numerals in the text, words in the margin. |
| III · Of Writing | `#studio` | **Text leaf, her ink** | The same leaf, but the words are hers and the leaf is editable. |
| — | `#summon` | (the Studio leaf with a summons in progress) | An agent writing in the margin, in its own hand, which resolves as it writes. |
| IV · Of Her Own Words | `#human-memory` | **A ruled ledger, sixteen years wide** | A frieze of notebooks. Ink only. Nothing here is ever unreadable and nothing is drawn on by anyone else. |
| V · Of the Three Hands | `#agent-memory` | **Three illustrated chapters, one per agent** | Each agent's reading of her, written in its own hand and drawn in pencil. Unopened entries stay asemic. |
| VI · Of Grafts | `#discovery` | **Specimen plate** | A discovery is a hybrid: three to six passages grown into one organism, dissected and lettered. |
| VII · The Folding Plate | `#graph` | **Fold-out plate** | Everything, on one sheet, at a distance from which most of it cannot be read. |
| ⁂ · The Key | `?` anywhere | **Legend plate** | The only documentation: every convention, drawn in the product's own manner from live state. |

### The one rule everything hangs from

> **Asemic means unread. Nothing else.**

Script that cannot be read appears only where the true state of a thing is *not yet read by her*, *not yet ingested*, *sealed*, or *too far away to read*. It never decorates. It never sits in the reading or the writing column. Her own words are never rendered in it: she has, by definition, read them.

The script is not random. It is generated from the real text underneath: each word has its true length and its true outline (ascenders, descenders, capitals, punctuation), so a paragraph has its real shape before it can be read ("structure precedes content"), and the same word always produces the same form. It is lossy (twenty-six letters fold into about eighteen forms, with positional variants), so it is truly unreadable, but it has a grammar because the language under it does.

Reading is the opposite of a loading spinner: the unreadable *resolves*, word by word, in reading order, in place, without the layout moving by a pixel.

The same idea in the second medium: **colouring-in means read.** Every illustration is drawn first as a graphite outline and coloured in pencil only as far as the thing it stands for has been read, confirmed or evidenced. A book read to 40% is coloured to 40% of its height. A hypothesis at confidence 0.6 is coloured to 0.6.

---

## 2. Provenance: five voices, told apart by hand, face, medium and place

| Voice | Unread form (hand) | Read form (type) | Medium | Colour | Place |
|---|---|---|---|---|---|
| **The book** | *Archive hand*: a broad-nib running cursive, thick and thin, connected | **Junicode** roman (round two; was Source Serif 4) | printer's ink | graphite black `#24232b` | the text column |
| **Ines** | — (never unread) | Her notes: the first two or three words in **Zeyada**, the rest in **Alegreya** italic 16.5px (round two). **Alegreya** roman for what she typed at length (manuscripts, transcribed journals) | wet ink. Never erased, never hatched over | ultramarine `#2438c8` (7.6:1) | her own margin (inner, left), her own leaves |
| **Claude** | *Claude's hand*: upright minims like a picket, a minim after every second letter, wide spacing | **Anybody** at 64% width, monoline (round two; was Fraunces). Body in graphite ink; rose only on the siglum, the ductus rule and the first letter | coloured pencil | rose madder `#cf2f72` | the outer margin, as a tipped-in slip |
| **Codex** | *Codex's hand*: rectilinear forms hanging from a ruled headline; tally bars | **IBM Plex Mono** | coloured pencil | viridian `#0a8a66` | margin, as a tipped-in slip |
| **Antigravity** | *Antigravity's hand*: wide, slanted loops; small rings tethered above the line like balloons | **Bricolage Grotesque** | coloured pencil | cadmium orange `#d9620f` | margin, as a tipped-in slip |
| (letters she received) | — | **La Belle Aurore** heading, Alegreya italic body | another person's ink | sepia `#7a5230` | her ledger, on inserted sheets |

Three independent channels, so it survives greyscale and colour-blindness:

1. **Face.** A roman book serif, a handwriting face, a soft serif, a monospace, a grotesque. Five silhouettes of text.
2. **Hand.** Every agent utterance is headed by its *siglum*, the agent's name written in its own script, and bounded by a *ductus rule*, a vertical line drawn in that hand's stroke (minims, a meander, a string of rings). These are textures, not colours.
3. **Medium.** Human = ink: solid, saturated, permanent. Agent = pencil: hatched, toothy, erasable, and visibly erased when retracted. Book = print. The compiler's apparatus (the app itself) = graphite and Bodoni.

The compiler never speaks in the first person. The app's own voice is captions, numerals and keys, set in **Bodoni Moda** (tracked capitals, italics for captions).

---

## 3. Navigation

- **The fore-edge.** The right edge of the window is the fore-edge of the book: fine page-edge lines with eight *bleed marks*, the coloured steps a printed encyclopedia shows on its edge so you can open it at the right book. Click a mark, or press `1`–`7` (the keys are the books' own numerals; `8` opens a summons). The mark of the open book is pulled out and labelled; the others label themselves when approached. A mark with an undeciphered leaf behind it carries a slip of asemic script sticking out of the edge (this is the only "notification" in the product).
- **The running head.** Section numeral and name on the left; **guide words** in the centre, as in a dictionary (the first and last things on the leaf: "whiteness — whale"); a folio on the right, in the encyclopedia's own numerals with the Arabic beside it. Click the head for the **contents leaf**.
- **Numerals.** Folios, figure numbers and paragraph keys use the *fathom numerals*: a positional system in base 36, each digit a stem with ticks on the left (sixes) and on the right (ones), because a fathom is six feet. They are always accompanied by the ordinary number at first use; the Key explains them. It is rigorous and learnable (Serafini's base 21 was decoded; this one is given away).
- **The Key** (`?`). The legend plate.
- **Following a reference.** Every cross-reference is a typeset "see" (☞ is banned; the mark is a small pencil arrow) that turns to the right leaf. `Alt+←` returns.
- In the Reader and the Studio the apparatus fades to almost nothing while she reads or types and returns when the pointer goes to an edge.

Keys: `1`–`7` books, `8` a summons · `?` the Key · `N` night · `Esc` close/return · in Reader `j`/`k` paragraph, `[` `]` previous/next text, `g` send the paragraph to the folding plate, and on a selection `@` summon, `n` note, `u` band, `o` objection · in Grafts `a`–`f` examine, `k` `c` `x` keep/contest/dismiss · in Graph `A` ambient, `D` decoration, `L` labels, `0` whole sheet. The full list is section 13.

---

## 4. Rituals

### Summoning

1. She selects words (or, in the Studio, just types `@` where she is). A **label** rises at the selection: `band · note · object · ask @`. It is a ruled specimen label, not a toolbar.
2. Typing `@` opens the **hand-chooser** in the margin, level with the selection: the three sigla, each agent's name written in its own script, with the name in plain type beside it. She types the handle and the question in her own hand.
3. A pencil **leader line** is drawn from the selection to the margin. The agent **writes its answer in its own hand**: the pen moves, the script runs along the lines the answer will occupy, and a few words behind the pen the script resolves into type. Streaming is decipherment. The paragraph has its final shape from the first stroke, so nothing jumps.
4. She can reply underneath (her hand). When she is done:
   - **Keep** — the slip folds down to its *residue*: a gloss of under forty words, signed with the siglum, keyed to the passage by a numeral; cross-references become small "see" lines. A copy of the gloss *turns back into the agent's hand* and travels to the fore-edge mark of Book V: what goes into an agent's memory is the agent's again.
   - **Contest** — her objection is written under the gloss in ink. Ink on pencil. Both stay.
   - **Dismiss** — the slip is rubbed out. A ghost of the erasure and a few crumbs stay for the session; then nothing.

### Marginalia

- In the text, an annotation is only a pencil stroke under the words and a small key numeral. *Kind is stroke*: underline (note), a soft yellow band under the line (highlight), a zigzag (objection), dots (question), an underline ending in an arrow (cross-reference). Greyscale-legible.
- In the margin, level with it: her note in her hand, with the date. Fifteen years of notes: older ink is slightly paler.
- Agent glosses sit in the same margin but can never be mistaken: type, siglum, ductus rule, pencil colour. A gloss she has never opened is **still in the agent's hand**; pointing at it resolves it and stamps it *first read* with today's date.
- Footnotes of the book itself are set in the *cellar*: below the paragraph that calls them, smaller, under a short rule. (Her motif: "the text's cellar: where an author goes to argue with himself.")

### Discovery

- No badge, no count. A new discovery is an **undeciphered leaf**: a slip of the discovering agent's script protruding from the fore-edge beside Book VI, and, where it touches the text she is reading, a faint asemic line in the margin at the passage it concerns.
- Opened, it is a **specimen plate** in outline: the graft drawn in graphite, captions in the agent's hand. She examines it by approaching each organ; the organ is coloured in and its caption resolves into the quoted passage. When all organs are read the thesis resolves.
- **Keep** — a graft is a species, so she *names* it; the plate is numbered in fathom numerals and bound into Book VI. **Contest** — a determination slip in her ink is glued across the caption ("non satis", in her own words). **Dismiss** — the plate's script crumbles to dust at the foot of the leaf, with her one-line reason. Dismissed plates are not deleted: they are the encyclopedia's *errata*, and the agents can see them.

### Human memory against agent memory

| | Her own words | The three hands |
|---|---|---|
| Material | ink on feint-ruled ledger paper | coloured pencil on drawing paper |
| Legibility | always | only once she has read it |
| Change | none. Verbatim. No machine mark is ever made on these leaves; agents may only *point* to them from outside | revised in view: superseded text is rubbed out and its ghost stays; confidence histories are growth rings |
| Order | time. A frieze sixteen years wide | argument. Understanding, readings, hypotheses, research |
| Illustration | none by the compiler. Only the shape of the thing itself (a letter folded in three, a list, a blank where a photograph was described) | every hypothesis is a specimen coloured in to its confidence; evidence for is root, evidence against is thorn |

---

## 5. Typography

| Role | Face | Setting |
|---|---|---|
| Reader body (the book) | Junicode | 21.5px / 1.55 on 596px: measured median 70 characters a line (67 at 1280). Old-style figures. Night: identical metrics, so the lamp never reflows the page |
| Studio body (her typescript) | Alegreya | 21px / 1.52 on 560px: measured median 63 characters. Old-style figures |
| Her hand | Zeyada lead, then Alegreya italic | the first 2–3 words (to the first stop) in Zeyada at 1.4em; the rest Alegreya italic 16.5px / 1.42 in `#2438c8` |
| Apparatus | Bodoni Moda | tracked capitals 10.5–12px for labels; italic 14–15px for captions; large numerals for plate numbers |
| Claude | Anybody, width 64% | 16.5px / 1.44 in slips; 21px in its own chapter. Graphite ink, never rose |
| Codex | IBM Plex Mono | 13px / 1.55 |
| Antigravity | Bricolage Grotesque | 15px / 1.5 |
| Correspondents | La Belle Aurore; Alegreya italic | headings; bodies |

One paragraph signal (indent, first paragraph flush). `text-wrap: pretty`. `font-synthesis: none`. The reading faces are loaded before the leaf is shown, so nothing swaps under the eye.

## 6. Palette

Named, after Werner, for things in the corpus.

**Day — "salt-pan white"**

| Hex | Name | Role |
|---|---|---|
| `#f3f3ee` | salt-pan white | paper (cooled from `#f4f1e6` after handoff: the old value read as cream beside the acid colours) |
| `#24232b` | lamp black | the book's ink, body text |
| `#5b5966` | graphite | apparatus, outlines, the archive hand |
| `#c8c8bf` | chart-rule | hairlines |
| `#2438c8` | Admiralty blue | Ines: ink, underlines, her hand |
| `#cf2f72` | rose madder | Claude |
| `#0a8a66` | viridian | Codex |
| `#d9620f` | cadmium orange | Antigravity |
| `#f3cd2b` | yolk | highlight band; unread glow of a new leaf |
| `#39a3dc` | cerulean | illustration only (water) |
| `#b4a2d8` | lilac | illustration only (all shadows are lilac, never grey) |
| `#57ab48` | leaf | illustration only |
| `#e2452b` | tomato | illustration only; contested |

**Night — "carta nera"**: paper `#17151c`, ink `#d3ccbd` (bone), graphite `#9d98a8`, rule `#37333f`; the pencils become pastels on black paper: blue `#8d9cff`, rose `#ff7db0`, viridian `#48d3a3`, orange `#ffa955`, yolk `#f2d24a`, lilac `#8d7cc0`.

Colour is acid, flat and local. No gradients except pencil pressure. No rainbow.

## 7. Composition and material

- A twelve-column leaf, 1180px at 1600: key gutter (2), text (6), margin (4). Asymmetric on purpose: the margin is a first-class place and is always on the outside.
- Plates float on white, as in a field guide: no ground, no horizon, no frames. Figures are numbered and captioned; leader lines are straight, thin and graphite.
- **Material is the grain of the mark.** The paper has no texture image under the text. Tooth appears only where pencil has gone over it.
- The pencil manner: graphite contour with varying pressure; colour laid in parallel strokes in one direction per form; a second colour across it at another angle for shadow (lilac) or warmth (yolk); the paper's tooth showing through as fixed white specks.

## 8. Motion

What moves, and why:

- **Resolve** (asemic → type): 20–60 words per second in reading order. Means: *this has now been read*.
- **Write** (pen → asemic → type): about 12 words per second. Means: *an agent is speaking now*.
- **Colour-in** (hatching grows across an outline): 400–900ms. Means: *read / confirmed / evidenced this far*.
- **Turn** (between books): the leaf slides a short distance and the fore-edge marks shift; 240ms.
- **Travel** (a gloss to memory, a passage to the folding plate): the thing shrinks, becomes unreadable *because it is now too small to read*, and lands.

What never moves: the text column while reading or writing; margin notes when something else opens; anything on her own leaves.

`prefers-reduced-motion`: resolves become a single 150ms crossfade; nothing travels.

## 9. The graph: The Folding Plate

A fold-out plate on white paper (black at night), not a starfield: from far off it is a double spread from an encyclopedia of an unknown world, with its key alongside. WebGL2 for the records, a 2D sheet for the bodies, the ducts and the lettering. Near, records are pencil marks whose shape is their type and whose colour is their provenance, inside fields hatched in one graphite at 15% ink and told apart by the angle of the hatch (22°, 67°, 112°, 157°, by greedy colouring), never by hue.

**Far, every field is a body** (`js/fields.js`, Corpus campi), drawn with the same pencil engine and the same rule as the library's bodies: every countable part is a count of the field's own records, and each kind of part means exactly one thing.

| Part | Counts |
|---|---|
| size | how many things the field holds (the area its records take when you come near) |
| flesh | the shelf of her library that most of its books stand on, in the library's colours; graphite when none of its books are hers |
| kind | what it holds more of than the other fields do (its share of each kind of record against the sheet's, as a z-score): *Medusa*, a bell, notes; *Capsula*, a pod, memories; *Rota*, a wheel on a handle, works; *Isopus*, segments, scenes; *Radix*, a root, agents' inferences; *Flabellum*, a sea-fan, passages; *Crinus*, a sea-lily, figures. The largest field, Whiteness, is the *Leviathan*, and its flesh and sails are left white. |
| growth lines | one for each year it has records |
| cells (graphite) | passages, one for ten |
| organs (ink, with a nucleus) | works, one each |
| scales (blue) | her notes, one for five |
| eggs (blue) | her memory entries, one for five |
| vertebrae, segments, rings, joints (blue) | her novel's scenes, one for two |
| fins, arms, sails, leaves, polyps, spines (flesh) | her figures, one each |
| tendrils (dotted, agent colour) | agents' inferences, one for three |
| buds (agent colour, crossed) | grafts, one each |
| solid or hollow | the archive's own, or grown in its idiom (the rule of the plate) |

Each body has a figure number (by size) and a Latin binomial under it, and both decipher like every other label. Where two neighbouring fields share relations they are joined by a **duct**: ink walls, a paper lumen, rings, a collar where it enters each body, as thick as the count (1 px for every 4 relations, the count at the middle), with a root of dotted pencil beside it in the colour of the agent who inferred most of the inferred share. A duct is drawn only between a field's three strongest partners when they are neighbours and no other body lies in the way; every other shared relation is counted on the field's card, never drawn across the sheet. Fields that share the most are drawn towards each other when the sheet is laid out, so that most strong pairs are neighbours. Point at a body and its card gives every count with how many are the archive's own; click it, or `Enter`, and you go into the field.

**The sheet is used.** The colony is packed into a wide ellipse, the size of a double spread. The key folds (`K`, or the button under the rule): folded, only the rule of the plate is shown and the plate grows into the room; unfolded, the key gives the anatomy at a distance and, near, the marks, lines and hatching. Whole sheet (`0`) fits the plate to everything the title, the folded or unfolded key and the controls leave, finding the largest scale at which no body goes under them.

**Semantic zoom is decipherment, and it is the event.** Every label is first written in the archive's hand, at the true length and outline of its words. Each thing has its own distance of legibility (the heavier, the further off); when you reach it, a front passes along the label from left to right, with her blue pencil at the front, and behind the front it is type. Pull back and the front runs the other way. What you point at, you read: hovering or choosing a thing deciphers its name at any distance.

| Distance | What is drawn |
|---|---|
| far (below ×1.6) | each field a body, with its Bodoni name above and its figure and Latin name below; ducts between neighbours. The records themselves are not drawn: the body stands for them. |
| between (×1.6 to ×2.3) | each body gives way to its records: the body fades as the marks and the hatching come up beneath it; the names fade out by ×2.4; nothing else is lettered. Name or works, never both. |
| middle (×2.4 to ×4) | works and figures, in script until each reaches its distance; single relations only between two works or figures that are both in view |
| near (above ×4) | passages, notes, entries; single relations only where both ends are in view and both are lettered; a hub's relations only when it is chosen |

A chosen hub draws at most 40 relations, a few from each kind and destination field in turn, and its card lists every group with its count ("cites · whiteness · 7 of 91"). Real and grown records differ at the mark: the archive's own are solid; the grown are hollow and paler, and their names, when type, are italic. `Enter` on a grown mark answers in the card: there is no page behind it, and here is the nearest real thing it touches (Enter again goes there).

You enter from where you were (`g` in the reader: the paragraph shrinks into its node at ×8, then the plate pulls back to ×3.2) and leave by falling into a page: the name lifts off the plate and becomes the headword of the page it opens (a carried view transition). `Esc` returns to the text you came from. The camera is kept between visits.

**Ambient** (`A`, or `?ambient=1`) is a performance of decipherment, every fifteen seconds: drift to a field; come near one real thing until its name is read; its own words appear below, quoted, written first in the archive's hand and then in type (a passage, her note, a gloss, a hypothesis with its confidence, a graft's thesis: only real records, never generated); they hold; the camera pulls back and the name returns to script.

URL: `?n=` (60 to 20,000; tested at 10,000: 35,040 relations, grown in 63 ms, 8 ms a frame while zooming), `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`.

### Honesty rule

> **Every field is a body counted from its records; each kind of part counts one thing, and nothing is drawn for ornament. Ink is what a person or a book asserted, dotted pencil is what an agent inferred, and a hollow part or a pale mark was grown to fill the sheet and opens nothing.**
>
> 1. A **solid graphite line** is a relationship a person or a book asserted (contains, wrote, annotates, cites, recalls, drafts, echoes). One line style per kind; the Key lists them.
> 2. A **dotted line in an agent's colour** is a relationship that agent inferred. The dots are closer together the more confident it is. It is never drawn solid, at any zoom, and an inferred bundle is dotted too.
> 3. **A duct's width is a count**, and so is every countable part of a body (the table above). Nothing else about them (a duct's bend, a body's pose, where a cell sits inside it) means anything.
> 4. **The near hatching, the paper's tooth, and the drift of ambient mode are decoration.** They encode nothing but membership of a cluster and are drawn with no outline. Press `D` and the hatching is gone.
> 5. Corollary of the first rule of the product: **anything that resolves into a name when approached is a record; decoration never resolves.**

## 10. Influences → principles

| Source | Principle taken | Pastiche refused |
|---|---|---|
| Serafini, *Codex Seraphinianus* | The apparatus of knowledge (grid, caption, key, numeral, index) carries authority before any proposition is understood; so show true structure first and let content arrive. Deadpan: the stranger the claim, the drier the plate. An invented notation is acceptable if it is rigorous. | His alphabet, his creatures, his rainbows. No copied forms: four hands of my own construction; specimens built from this corpus's motifs. |
| The Voynich manuscript; Xu Bing, *Book from the Sky* | An unreadable text convinces through statistics: word lengths, repetition, positional variants. So the script is generated from real text, not noise. Xu Bing's care (4,000 hand-cut characters) is the standard: the fake must be made as well as the real. | Mystery as a mood. The rule here is strict and declared. |
| *Heaven's Vault* | Provisional knowledge is shown as provisional and allowed to propagate. | Puzzle mechanics; she is never asked to decode anything. |
| Herbarium determination slips | Interpretation accretes on separate, dated, signed slips; the specimen and earlier labels stay intact. | Brown-paper nostalgia. |
| Haeckel's plate and facing leaf | Numerals on the object, words on the facing leaf. | Symmetry, radiolaria. |
| Broodthaers's *Un coup de dés* (image) | A text has a shape independent of its words. | — |
| Franco Maria Ricci's editions | Bodoni and a great deal of white as the voice of deadpan authority. | Black silk and gold. |
| Werner's *Nomenclature of Colours* | A palette is a taxonomy with referents. | — |
| Field guides (Peterson, Collins) | Variants in rows, differing by one feature; arrows to the diagnostic part. | — |
| Colouring books; the under-drawing | Outline first, colour as far as you have got. | Cuteness. |

## 11. Refusals

- No asemic script as decoration, ever. No asemic in the reading or writing column. No asemic for her own words.
- No rainbow gradient, no glow, no glass, no drop shadows, no rounded cards, no pills.
- No parchment, no leather, no gilt, no fantasy-codex chrome, no runes. The fonts for real scripts (Glagolitic, Linear B) are not used as "alien" texture: that would be using someone's writing as a costume.
- No cream-and-terracotta. The paper is a cool salt white and the colours are acid.
- No whimsy for its own sake: every creature on a plate is a motif from her notes, and every part of it is a count of something.
- No chat thread. An agent speaks in a margin, at a place, once.
- No notification badges or counts. An unread thing looks unread.
- The compiler never says "I".

---

## Changes since handoff

The concept above is unchanged. What changed in the second half of the build:

- **Paper cooled.** `#f4f1e6` became `#f3f3ee`, with greyer rules. Next to rose, viridian and orange the old paper read as cream, which is the trap this direction most has to avoid.
- **The script lost its readability.** The handed-over engine mapped letters one-to-one, so the hands could be read with a minute's squinting ("Psido from thoso words…"). That breaks the rule that asemic means unread. The grammar is now lossy and has more structure:
  - letters fold into small pools per hand (seven x-height forms, four ascenders, three descenders, two wide forms), picked by hash and the hand's salt;
  - each letter has an initial, a medial and a final variant;
  - sixteen common pairs and trigrams (*th, in, er, ing, ion…*) are written as one tied ligature;
  - eighteen common words (*the, and, of, to…*) are single **logograms**: a capital-height sign with a determinative mark beneath.
  
  The result reads as language with a grammar: words repeat, frequent words are short and recurrent, endings rhyme. It cannot be read back. The resolve transition was also rebuilt: the script lifts off its line (rising 2px, flattening on the vertical) while the type comes into focus from a blur. Nothing moves horizontally.
- **Hypothesis specimens stopped being flowers.** The handed-over hypotheses were drawn as cheerful flower heads, which tipped into the children's-book cuteness the brief refuses. Each is now a **seed capsule cut lengthways**, drawn the way a botanical plate shows a section:
  - Claude's is an ovoid berry with seeds in two files.
  - Codex's is a square pod ruled into cells.
  - Antigravity's is a ribbed bladder with two tethered floats.
  
  Each capsule is coloured in to its confidence, beside a graduated 0–1 scale with a pointer. Evidence for is a leaf on the right of the stem; evidence against is a graphite thorn on the left. Each revision leaves a sheath on the stem. Her tick or cross is in ink, on top.
- **Book VI, Of Grafts, built.** Each discovery is drawn as a cleft graft: a rootstock (its roots count its motifs plus two for the agent's confidence) with one scion per node. Each scion is that node's motif specimen, bound with whip-and-tongue tape and lettered a–f.
  - An unexamined graft is in outline and its captions are in the agent's hand.
  - Examining a scion (hover, click or `a`–`f`) colours it in with a circular wipe and resolves its caption into the quoted passage. When every scion has been examined, the title and thesis resolve.
  - *Keep* asks for a name in her hand. *Contest* glues a determination slip across the plate. *Dismiss* crumbles the plate to dust and redraws it unbound and uncoloured.
  - The index groups the grafts as undeciphered / bound into the book (with fathom-numeral plate numbers) / under determination / errata.
- **Book VII, The Folding Plate, built** in WebGL2 with instanced quads: 5,000 nodes from `makeGraph`, 17,520 edges, and 25 hatched fields.
  - **Layout.** Each cluster is a Fermat spiral (phyllotaxis) sorted by weight, so works sit at the heart and notes at the rim. Clusters are sized by population and packed by relaxation.
  - **Semantic zoom.** Far shows fields and their Bodoni names. Middle (×1.4–×4) shows only works and motifs. Near (×4 and closer) shows passages, notes and memory entries.
  - **Labels.** A label is drawn in the archive's hand until it reaches 10.5px on screen, then crossfades to type. Labels are placed with a collision grid.
  - **Travel.** `g` in the reader sends the current paragraph to the plate. Its words shrink in the archive's hand into their node, and the camera pulls back.
  - **Ambient** is a time-based Lissajous drift at middle distance with all chrome withdrawn.
- **⁂ The Key built.** One legend plate, drawn by the live engines. It shows the four hands (each sample in script beside its type, plus a line that resolves when pointed at), the provenance table set in each voice's face, the five annotation strokes, fathom numerals, the colouring-in rule on a live specimen, the honesty rule and every key.
- **Keys renumbered.** `1`–`7` now match the books' fathom numerals (`4` used to open a summons and `5` Book IV). `8` opens a summons. `n` toggles night as well as `N`.

## 12. Round two

Round one is archived at `design/archive/round1/directions/06-codex`. The note from the creative director was clear about what to protect (script that resolves into language, the pencil library, hypotheses as flowers, the graft) and that execution held it back. This round changes execution, and makes three bigger moves.

### The three biggest changes

1. **A body for every book (Corpus libri).** `js/bodies.js` grows one large, strange specimen per book from its record, as Serafini would have drawn it: novels are fish folded from a chart (one fold per hundred pages, a window in the flank with one leaf per sixty pages, gill rings for each time read through, scales for her notes); verse is a segmented worm (a segment for every sixteen pages); essays a fan shell; philosophy a nut cut lengthways with a sprout; natural history a beetle; charts a ray whose tail is a scale bar; memory arts a nautilus with one room for each figure. Her notes carried into the archive are blue conservator's stitches; each motif is a lettered appendage; specks of age, one per quarter-century; the eye is open (reading), shut (finished), crossed (abandoned) or squared (reference). It is coloured in from the head only as far as she has read. A Latin name and a key that says what every part counts stand under it. The plate is the library entry (as large as the column allows: up to 980px at 2560) and the reader's chapter plate, and it is **carried** between them: open a book and the same drawing flies from the library entry into the reader's margin while the title becomes the headword (a view transition, 0.62s, interruptible, off under reduced motion). Click the plate in the reader and it flies back to its shelf.
2. **The folding plate rebuilt around decipherment.** One graphite for the hatching, at 15% ink, angle not hue; bundles between fields with width as count; names or works, never both; labels that decipher with a moving front, each at its own distance; hubs capped at 40 drawn relations with the rest listed; grown records hollow and pale; ambient as a performance of reading with real quotations; entry from the paragraph and exit by falling into the page; `?n= ?zoom= ?focus= ?ambient= ?hud=`. See §9.
3. **The leaf rebuilt, and what has been read stays read.** The reader is now an open leaf with architecture rather than ornament: her margin on the inner side (ink, 236px), a fine vertical rule and the gutter's shade, the text column, then the outer margin for the agents' pencil and the book's plate. The article number hangs in her margin as an encyclopedia hangs its headwords. The full-page veil is gone: only paragraphs past where she stopped reading (Inferno at 34%, Emerson at 70%) are still in the archive's hand, marked "Here her reading stops", and each is read into type once, when it reaches the upper part of the window, and is never veiled again. The position in every text is kept across routes and across night. The face changed from Source Serif to Junicode, the measure to 596px.

### The Musts, answered

| Source | Must | Answer |
|---|---|---|
| Art direction | Agent answer body in graphite; colour only on the ductus rule and siglum | **Fixed.** Every slip's body is in graphite ink; the agent colour is on the siglum and ductus rule only (the round-one coloured first letter is gone). In agent memory, the agent's own paragraphs are dark aubergine `#3a2731` at max-width 600; only the name and its rule carry the colour. |
| Reading & writing | Her notes: Zeyada for the first 2–3 words, then Alegreya 16px italic in `#2438c8` | **Fixed** everywhere her hand appears (margins, library notes, passages, journal, figures, verdicts): `LG.Margin.lead` sets up to three words, stopping at the first stop, in Zeyada; the rest is Alegreya italic 16.5px, 7.6:1. Applied automatically to any `.hand` element by an observer, so no surface can forget. |
| Reading & writing | Freeze margin positions while the caret is active | **Fixed.** The studio's margins are re-laid only when the draft is not focused (input, resize and font settling are all gated) and once on blur. Measured: six notes kept their exact offsets while three lines were typed above them. |
| Reading & writing | Fix the date/label overprint | **Fixed.** The key line of every note has a 0.45em bottom margin; summons replies are laid out before they are written (below). |
| Interaction | Remove the reader veil for read text | **Fixed.** See change 3. Only text past her reading is veiled, once. |
| Interaction | Persist scroll per text; toggleNight should restyle, not remount | **Scroll fixed** (kept per route and text, restored on return, across night). **Remount kept, with a reason**: the pencil plates are rendered for their paper (graphite reads differently on carta nera), so night must redraw them; instead of a restyle, night is now a lamp: a circle of the new state opens from the switch, the page keeps its place, and the night setting has identical metrics so nothing reflows under the lamp. |
| Interaction | Fix Alt+← | **Fixed.** Back pops once and does not push. |
| Interaction | Lay out the margin before the chooser and slip appear, pushing glosses down | **Fixed.** A summoned slip is pinned at its anchor and laid out first; every other gloss that would overlap moves below it; the leaf then scrolls just enough for the whole slip to be seen. |
| Provenance | Give Claude's resolved type a silhouette no human voice has | **Fixed.** Claude is Anybody at 64% width: narrow, upright, monoline, set in graphite. No human text in the set looks like it. Its asemic hand now has its own rhythm too (below). |
| Graphs | Field hatching in one graphite at 12–18% ink; angle not hue distinguishes neighbours | **Fixed.** 15% (20% at night), angles by greedy colouring. |
| Graphs | Mid zoom shows the cluster name or its works, never both; fade the name between ×1.8 and ×2.4; 2px paper knock-out on every label | **Fixed.** Works are not lettered until the names are gone. Every label, script or type, has a 2px paper knock-out. |
| Brief | 58–72 characters; ≥7:1 body; ≥4.5:1 for read text; nothing read under 13px | Reader 70 (median, measured), 67 at 1280; studio 63. Body 14:1; her notes 7.6:1; agent slip bodies 8.6:1, an agent's own chapter 12.5:1. `--faint` raised from 3.0:1 to 4.6:1 (night 5.4:1). Graph labels, when they are type, are never under 13px. **Partly declined**: the apparatus's tracked capitals (dates, kinds, "PL." lines) stay at 10–11px. They are labels, read as a glance at a word-shape, letterspaced at .16–.2em, and at 13px they would outshout the text they label; every one of them repeats something that is also said in a readable size nearby (a date beside a note, a kind on the Key). |
| Brief | No agent answer in a box | Slips have no box: a ductus rule on one side, the siglum above, and the leaf's paper. |
| Brief | Two route changes with a real in-between | Library → reader (the body plate and the title are carried), graph → page (the name falls off the plate and becomes the headword), reader → graph (the paragraph shrinks into its node). Night is a lamp from the switch. All under 0.9s and interruptible; reduced motion turns them off. |
| Brief | Take back one thing I flinched from | **The plate per book.** In round one I drew a 128px motif icon beside each entry and called it the plate. Now each book has a large drawn body, and it is the first thing on the entry. |
| Brief | Use something from `design/studies/` | Treasure #3 ("a body for every book", the radiolaria grammar from 02-tafel, made Serafinian: one species per genus, parts that count), and the folding-plate endpaper idea (#12) in the fish's folded panels. |

### A second pass: the far plate as a bestiary, and room for the bodies

The note on round two: the folding plate at far had become correct and lost its strangeness (pale dotted discs joined by grey bands, close to an ordinary network diagram, beside a library where Moby-Dick is a fish folded from a chart). One focused pass:

1. **At far, every field is a body** (`js/fields.js`). Seven plans and the leviathan, chosen by what the field holds more of than the others; anatomy counted from its records (passages as graphite cells, works as ink organs, her notes as blue scales, her memories as blue eggs, her novel's scenes as blue vertebrae, her figures as fins, arms and sails in the flesh, agents' inferences as dotted tendrils in their colours, grafts as buds, a growth line a year); flesh in the colour of the library shelf most of its books stand on, at full pressure; solid parts the archive's own, hollow parts grown. Whiteness, the largest, is *Leviathan albus*: left white, the paper showing through a skin shaded only at its rim, a row of white folded sails along its back (her nine figures), thirty-three vertebrae seen through it, and a beard of 39 dotted tendrils in three agents' colours with 19 grafts budding on them. Fields that share relations are joined by ducts (ink walls, paper lumen, rings, collars), as thick as the count, and only between neighbours; the far-off bundles that used to cross the sheet are counted on the field's card instead. The rule of the plate is restated for it (§9), each body has a figure number and a Latin name, and the records' own marks fade in beneath the body between ×1.6 and ×2.3, so the body dissolves into what it counts. Zoom, decipherment, the 40-relation limit, `Enter`'s answers, ambient and the frame time are unchanged (25 bodies are drawn once, 2 to 10 ms each, cached per size, light and pixel ratio; 4 ms a frame at 1600).
2. **The sheet is used.** The colony is packed wide, as a double spread. The key folds (`K`): folded, it is the rule and a button, and the plate grows into the room (at 1600 the whole sheet now spans about 1,200 px, where it spanned about 870); unfolded, it is the anatomy far and the marks near, and the plate steps aside for it. Whole sheet finds the largest scale at which no body goes under the title, the key or the controls.
3. **The library gives the body plate the room.** The shelves are drawn at 0.46 px to the millimetre (from 0.57) in a 744 px column, so the entry's plate is 640 px wide at 1600 (from about 420) and 980 at 2560. Under the shelves, *Corpus libri*: every one of the 89 books as its own small body, two columns to a genus so that the first row (visible without scrolling at 1600) already holds a fish, a worm, a shell, a nut, a beetle, a ray and a nautilus; each is coloured in as far as she has read it, names itself when pointed at, and opens its plate when chosen.

A fix from the second review: on the reader and studio (and #summon) the running head is now a solid paper band with a short fade below it, and in the quiet state only its words dim, so margin notes and text pass under the head instead of showing through it.

### Shoulds taken

The three asemic hands now have different **rhythms**, not just textures: Claude is a picket of minims (narrow letters, a minim after every second one, wide spacing); Codex is cut into a fixed grid of cells hung from a headline with a tick at each boundary; Antigravity is a run-on whose letters vary wildly in width and whose baseline bounces. A blind reader of the lab sheet tells them apart at a glance. Unread agent slips sit at 25% until looked at. The studio measure is 560px. `.see`, `.ref`, `.trace` and `.gi` without an href are focusable links that answer Enter. `Esc` on the graph returns to the text. A 1290 breakpoint. A new slip scrolls into view. The edge label hides on click. The average sentence length counts real sentences only. Low-weight nodes are specks below ×3; the running head names the field and the nearest work at middle and near distance.

### Shoulds and treasure not taken

Hydrographic doubt notation (confidence as sounding marks rather than `0.60`), sigils instead of colour plus icon, synopsis columns, Lieferung ideal-versus-observed, the neural plate, and a new year strip for human memory. Each is right for this direction; none fitted beside the three changes above.

## 13. What is unresolved

- **The near graph is still busy with script.** At ×6 many labels are in the archive's hand at once. That is the concept (most of the archive is not yet near enough to read) but it is a lot of ink; labels in script could be fewer, perhaps only for things heavier than the median.
- **The field bodies are counted from grown records too.** At 5,000 things, 822 are the archive's own; the rest were grown in its idiom, and the bodies count both (solid and hollow tell them apart, and the card gives both numbers). At the real archive's size the bodies would be small and few-celled; that is honest, and it is not yet drawn.
- **Far labels can still crowd.** Figure captions give way to names, but a name can lie across a neighbouring body's sails or tendrils at 1280.
- **Two of the seven bodies are plain.** The fish, the worm, the ray and the nautilus are strange enough; the nut (philosophy) and the beetle are still close to diagrams. They need the same second pass the fish had (folds, a window, a part that only this species has).
- **Night still remounts.** It is invisible under the lamp and keeps its place, but it is work the machine does that a restyle would not.
- **Apparatus capitals are under 13px.** Argued above; a critic may still be right that the date over a note deserves 12px.
- **The library at 1440** now gives the plate 500px, but the tray of bodies starts below the fold there; at 1600 only its first row is in view.
- **Summons answers are pre-written** (the corpus `summons`). The writing is real-time and the resolve follows the pen.
- **Nothing persists** across reloads (by design for a prototype: `LG.state` is in memory).

## 14. How to drive the prototype

Open `design/directions/06-codex/index.html` through the shared static server (`node design/tools/shot.mjs …` serves it, or any localhost server at the repo root; the corpus loads from `/design/shared/`). Add `?night` for the night condition, or press `N`.

| Route | What to try |
|---|---|
| `#library` | Arrow keys walk the shelves; `/` finds; `Enter` opens (the body plate and the title are carried into the reader). Lettering on spines resolves where the pointer comes near. Under the shelves, *Corpus libri*: every book's body; point to name it, click to see its plate. The lab sheet of all seven plans is `lab/bodies.html?n=2`. |
| `#reader` (`#reader/t-moby-dick-42`) | Select words, then `u` band, `n` note (write in her hand, `Enter`), `o` objection, `@` ask an agent. Point at an unread agent slip in the margin to read it. `j`/`k` move the paragraph cursor; `g` sends it to the folding plate. `[`/`]` previous/next text. |
| `#studio` (`#studio/ms-unlit/07`) | Click into the text and write; it is editable. Type `@` anywhere in the leaf: the hand-chooser opens in the margin, `Tab` chooses, `Enter` sends. When an answer is written: `k` keep, `c` contest, `x` rub out. |
| `#summon` | The studio with Claude answering a summons (`s-07`) in real time, and Codex's slips in the same margin. Re-trigger by typing `@` in the leaf. |
| `#human-memory` | Sixteen years of her ledger. `j`/`k` entries, `[`/`]` years, `End` for 2026. Nothing here is ever asemic. |
| `#agent-memory` (`/claude`, `/codex`, `/antigravity`) | `←`/`→` between the three hands; `j`/`k` hypotheses; `Enter` opens one (its confidence history, evidence and revisions). Unread hypotheses stay in the agent's hand until opened. |
| `#discovery` (`/d-01` kept, `/d-05` contested, `/d-17` dismissed, `/d-28` new) | On a new graft, hover or press `a`–`f` to examine each scion. Then `k` keep and name, `c` contest, `x` dismiss (it crumbles). `j`/`[` move between grafts; `g` to the folding plate. |
| `#graph` (`#graph/<node id>`, `?n=10000`, `?zoom=far\|mid\|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`) | Drag; wheel zooms to the cursor; `+`/`−`; arrows pan; `0` whole sheet; `K` folds and unfolds the key (the plate grows into the room). Far, point at a body for its card (every count, with how many are the archive's own, and what it is joined to); click it or `Enter` to go into the field. Watch the names decipher as you come near. `D` removes the hatching, `L` names, `A` ambient. Hover a mark to read it; click to choose it (a hub draws 40 relations and lists the rest); click again or `Enter` to fall into its page; `Enter` on a hollow mark asks it what it is. `Esc` unchooses, then returns to the text you came from. |
| `?` anywhere | The Key. |

Global: `1`–`7` books, `8` summons, `N` night, `Esc` close, `Alt+←` back, click the running head for the contents leaf.

Screenshots of every state are made by `node design/tools/shot.mjs "design/directions/06-codex/index.html#library" - --w 1600 --h 1000 --steps design/directions/06-codex/shots/tour.json` (34 states, zero console errors; the three 2× details are cropped from `--scale 2` captures with `lab/crop.mjs`).

