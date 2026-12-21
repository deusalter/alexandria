# DISPERSION

*Direction 10 · working title "chroma". Saturated colour as the ground, live computation as the material.*

> **Premise.** Alexandria is not a sheet of paper but a field of light. White light is every voice at once; Alexandria splits it, the way a prism does, so that each voice in the archive has its own band of the spectrum. The page you read on is a coloured light. Everything the machines make is computed light you can watch being quantised. Where voices agree, their light adds up toward white.

The name comes from the chapter the whole product is built around. In "The Whiteness of the Whale" Melville calls white "the visible absence of colour, and at the same time the concrete of all colours". He also says colours are "subtle deceits, not actually inherent in substances, but only laid on from without", which is the physics of a prism. Every other direction in this exploration *prints*: ink on paper, a subtractive medium. Dispersion *emits*: additive light, the actual medium of a screen. Its texture comes from the ways light is quantised on a display: dither, posterisation, sampling resolution, error diffusion, channel registration. None of these imitates a press.

---

## 1. The governing rule: two channels

Human vision carries **luminance** and **colour** in separate channels. Reading runs almost entirely on the luminance channel: letters are read from light–dark edges at high spatial frequency. Colour vision has low acuity and is nearly blind to fine detail at equal lightness. Dispersion is built on that division of labour:

| Channel | Belongs to | Rule |
|---|---|---|
| **Luminance (L)** | the letters | On a reading surface only type makes a light–dark edge. Body ink sits at a fixed, measured contrast against its ground (≥ 11:1). Nothing else may introduce luminance contrast within 32 px of the text block. |
| **Chroma / hue (C, h)** | the world | Hue, saturation and computed texture carry every other meaning. Near text they are **isoluminant**: equal in OKLab lightness to the ground they sit on, and only coarse (cell ≥ 6 px). So the text's own edges are never disturbed. |

This is how a reader can sit inside saturated, textured colour for three hours. The field around the page is alive in colour and silent in luminance, so the letters keep the only luminance signal there is. A highlight is a *hue shift at equal lightness*: Ines's highlight changes the colour of the ground under a phrase without reducing the contrast of a single letter. Press **`L` (luma)** anywhere in the prototype to see the luminance channel alone. The colour world vanishes and what is left is a calm, fully legible book. That greyscale view is also the colour-blind and greyscale test, passed by construction.

## 2. The legend: what each property of light means

Everything that is not a letter is light, and every property of light has exactly one job. If a mark matches no row here, it is not in the interface.

| Property | Means | How it looks |
|---|---|---|
| **Hue** | *whose voice* | five fixed spectral bands (below) |
| **Lightness** | *the letters* (and only the letters) | ink against ground, measured |
| **Chroma** (saturation) | *how attended-to* | a book she is reading now is vivid; one untouched for a decade has bled toward grey |
| **Process** (algorithm of the texture) | *which machine* | each agent quantises light by its own algorithm, so a claim's texture can be recognised in greyscale |
| **Levels** (bit depth) | *how certain* | a claim at 0.9 renders in 8 tones; at 0.3 in 2 |
| **Cell size** (resolution) | *how old / how far from the source* | an unexamined claim coarsens with age; a paraphrase is coarser than a quotation |
| **Registration** (alignment of R, G, B) | *agreement* | when voices agree their channels coincide and the mark is white; when they disagree it splits into colour fringes |

### The five bands

| Voice | Band | Process | In greyscale |
|---|---|---|---|
| **The book** | none. A book is *ink on the ground*: the book is what the light falls on | type only | plain type |
| **Ines (human)** | **Vermilion** | **continuous**. Her marks are never quantised: flat, solid, full bit depth. Only the human is continuous tone. | solid marks, upright serif *italic* |
| **Claude Code** | **Cerulean** | **error diffusion** (Atkinson). Each pixel's decision is passed on to its neighbours; close reading, carrying the remainder forward. | irregular fine grain |
| **Codex** | **Viridian green** | **ordered Bayer**. A fixed threshold matrix: a rule, a grid, countable. | regular cross-hatch lattice |
| **Antigravity** | **Magenta**. Magenta is not in the spectrum: the eye makes it out of red and blue. It suits the associative agent that goes sideways. | **reaction–diffusion** (Gray–Scott). Pattern that grows from local association; half of it does not survive. | labyrinth worms / spots |
| *Correspondent* (letters she received) | none | halftone dots, a received print | dot screen |

Ines, Claude and Codex sit close to the additive primaries (red, blue, green). When the three agents and Ines all affirm something, their light adds to white. A kept discovery is literally white light. Melville's sentence becomes the rule.

## 3. The world: a spectrum

The space of Alexandria is **one continuous band of light**, the spectrum, and every surface is a position on it. The screen is a window onto the band. Moving between surfaces moves the window along it, and the ground colour glides through hue on the way. The transition is not decoration: you can *see* that you are walking from the book's light into Ines's vermilion, or out to Codex's green.

```
 ◄──────────────────────── THE BAND (top edge of every surface, 10 px, 2 px dithered cells) ────────────────────────►
  1 LIBRARY    2 MEMORY     3 STUDIO    4 READER    5 SUMMON    6 CODEX   CLAUDE    ANTIGRAVITY   7 DISCOVERY   8 GRAPH
  the whole    vermilion    coral       sodium      sodium      viridian  cerulean  magenta       near-black    indigo
  spectrum,    her own      her light   the book's  (a call     ──── AGENT MEMORY ────            where lights  the archive
  quantised    light        at writing  light       in place)                                   add up        at night
```

The order is a walk: from everything she owns (library), through her own light (memory, studio), into the book (reader, summon), out to the three machines, to where their lights meet (discovery), to the whole archive (graph).

- **Library**: the whole band at once, a *spectrum of the shelf*. Every book is an emission line on an acquisition-date axis: width = spine, length = the book's height, colour = the **additive mix of the voices that have attended to it** (her marks in vermilion, each agent's touches in its hue; where they overlap, light adds), brightness = how recently it was opened. The unread part of a line is Bayer-quantised away from the top, so a half-read book is literally half resolved. Opening a book widens its line until its light is the page.
- **Reader**: the book's light. Day ground is **sodium**, a saturated yellow, because yellow is the only hue that can be both high-chroma and light enough to carry dark ink at hour-long contrast. Night ground is **deep indigo**: saturated, low-luminance, bone ink.
- **Studio**: Ines's own band at writing lightness, **coral** by day and **astronomer's red** by night. Red light preserves dark adaptation, and a writer at 5 a.m. should not be lit blue.
- **Human memory**: vermilion at full strength. Her field, never quantised.
- **Agent memory**: three adjacent territories, viridian / cerulean / magenta, each made of its agent's own process.
- **Discovery**: the place where bands overlap. Light mixes additively here and agreement registers as white.
- **Graph**: the far end, indigo. The archive at night, as accumulated light.

Navigation is the **band** across the top: click a position, press `1`–`8` (1 Library, 2 Memory, 3 Studio, 4 Reader, 5 Summon, 6 Agents, 7 Discovery, 8 Graph), or `[` `]` to step one position, including the three agent territories. There are no tabs and no sidebar. The band is also a legend: its eight positions are the colours of the eight places.

## 4. Typography

- **Reading and writing: Roboto Serif.** It is screen-native, A-grade for hours, and has a **grade axis** (GRAD), which changes stroke weight without changing advance widths. Light and dark grounds emit differently, so the type is regraded per ground (sodium GRAD 0; dark grounds GRAD −8, no tracking change) and **the page never reflows when the light changes**: verified by comparing line breaks day vs night. Body: 19 px / 1.62 in a 640 px column, **measured 66.3 characters per full line** (average over 86 lines of Moby-Dick ch. 42), the column width set in px from that measurement, not in `ch`. Old-style figures are not available in this face; lining figures are set at 0.94 size in running text.
- **Display: the same Roboto Serif at its extremes**, opsz 144, width 125–150, weight 200–300. A wide, light, extended serif that reads as projected rather than printed, and one family from the 15 px note to the 140 px title.
- **Instrument labels: Martian Mono**, condensed, 10.5–11 px, caps, +0.08em. Dates, counts, hashes, channel readouts.
- **Readouts: Bitcount Prop Single** (dot-matrix, 30/40/60 px), only for numbers that are measurements (confidence, counts, years). A dot-matrix numeral is light by nature.
- **Voices in the margin**: Ines in Roboto Serif *italic*. Claude in Roboto Serif condensed (wdth 82). Codex in Martian Mono. Antigravity in Roboto Serif italic at wide width (wdth 118). The faces are part of the provenance system, so the voices still read apart in greyscale.

## 5. Palette (sRGB hex computed from OKLCH; contrast is WCAG against the ground)

| Role | OKLCH | Hex | Note |
|---|---|---|---|
| Sodium (reader day ground) | 0.905 0.125 98 | `#F6E17B` | saturated yellow, the book's light |
| Indigo ink (on sodium) | 0.27 0.05 285 | `#24233E` | 11.5:1 |
| Indigo (reader night ground, graph) | 0.25 0.14 280 | `#1C0761` | deep, high chroma |
| Bone (night ink) | 0.90 0.05 95 | `#E8DEB9` | 12.7:1 on indigo; never pure white |
| Vermilion — Ines | 0.46 0.15 33 / 0.80 0.12 33 | `#9A2B16` / light variant | on light / dark grounds |
| Cerulean — Claude | 0.44 0.12 240 | `#0D5890` | |
| Viridian — Codex | 0.45 0.14 145 | `#036819` | |
| Magenta — Antigravity | 0.48 0.20 340 | `#9F0F80` | |
| Coral (studio day) / Astronomer's red (studio night) | see css | | |

Final values live in `js/tokens.js` (BAND) and are set as OKLab CSS variables by `setLight()` in `js/app.js`. Measured with `node lab/contrast.mjs` (WCAG 2 ratio against the ground):

| Ground | Hex | Body ink | Ink contrast | Voice inks (Ines / Claude / Codex / Antigravity) |
|---|---|---|---|---|
| Reader, day (sodium) | `#F6E17B` | `#201F3A` | **12.1:1** | 5.6 / 5.3 / 5.3 / 5.8 |
| Reader, night (indigo) | `#1C0A5F` | `#E6DDB8` | **12.2:1** | 7.9 / 8.5 / 9.1 / 7.7 |
| Studio, day (coral) | `#FFCDB0` | `#361713` | **11.3:1** | 5.4 / 5.4 / 5.3 / 5.3 |
| Studio, night (astronomer's red) | `#3D050A` | `#F5CFB6` | **11.8:1** | 8.1 / 8.7 / 9.3 / 7.9 |
| Human memory (vermilion) | `#70170C` | `#FCECD9` | **9.9:1** | 6.1 / 6.0 / 6.2 / 6.2 |
| Codex memory (viridian light) | `#87EC98` | `#032617` | 11.1:1 | 5.3 each |
| Claude memory (cerulean light) | `#8CD5FF` | `#111F37` | 10.3:1 | 5.2–5.4 |
| Antigravity memory (magenta light) | `#F7A5DF` | `#2C162A` | 9.1:1 | 5.3–5.4 |
| Discovery | `#0C0D14` | `#EDEBE4` | 16.3:1 | 8.9–10.5 |
| Graph (indigo night) | `#0E0038` | `#EBE5CF` | 15.4:1 | 9.0–10.6 |
| Library | `#111221` | `#ECE8D9` | 15.1:1 | 8.5–10.0 |

Voice inks are computed, not picked: `voiceInk()` walks the voice's hue in lightness until it reaches ≥ 5.2:1 on a light ground or ≥ 6:1 on a dark one. Highlights (`voiceIso()`) are the voice's hue **at the ground's own OKLab L**: they change hue and chroma and leave luminance alone, which is why body text keeps its full contrast inside a highlight. On dark grounds the iso chroma is raised ×1.7, because at L ≈ 0.25 the same chroma reads as brown.

## 6. Composition and grid

The reading column is 640 px and sits left of centre in a 1118 px core (64 px year strip · 44 px paragraph numbers · 640 px text · 54 px gutter · 316 px margin). The **inner margin** is an *attention strip*: 16 year-columns of 4 px cells per paragraph, her marks solid, agents' glosses in their process. The **outer margin** is where voices answer. Beyond it on the right is the **fore-edge**, a scaled map of the whole chapter in four lanes (hers, Claude, Codex, Antigravity) with a bracket for where you are; click it to go there. The left **field** is a posterised OKLab ramp towards the neighbouring band colour, Bayer-dithered in 6 px cells, at nearly the ground's lightness. It may vary in hue; it barely varies in luminance (switch on `L` to see it nearly vanish).

Each surface is a *tableau* in the band, not a panel layout. Library is one full-bleed spectrum. Memory is a time-exposure. Agent memory is three territories of process. Discovery is a light table on which separated channels are brought into register.

## 7. Summoning: "calling a light"

1. Ines selects a phrase (or types `@` in the studio) and names an agent: `@claude`, `@codex`, `@antigravity`.
2. The selected span takes on the agent's hue **at equal lightness**, so the words keep their contrast. A thin luminous lead runs from the span to the outer margin at the same height.
3. In the margin the agent's **plate** opens. It is an area of the agent's own process that starts at the coarsest cell size and resolves, 12 frames a second, octave by octave, while the agent is "thinking". Resolution is how far along the answer is. Nothing spins and nothing types dots.
4. The answer streams in as type on the resolved plate, set in the agent's face.
5. **Residue.** Closing the plate (`Esc`) leaves a **gloss** of under forty words in the margin, signed by band and sigil. The span keeps a faint isoluminant tint. **Keep** (`K`) sends the gloss along the band to the agent's memory: it shrinks to a single pixel of its hue and travels. **Contest** (`X`) puts a vermilion bar of hers across it. **Dismiss** returns the span to the plain ground.

There are no bubbles, no avatars and no input box at the bottom of anything. Agents answer *at the place they were called to*.

## 8. Discovery: bringing light into register

A discovery arrives without a badge. On the band, its position shows a **fringe**: a thin, chromatically split mark, three channels out of register. Opening it shows the connected passages (3–6) as sources of light in their voices' colours. The discovery's title is set **in three channels, misregistered by an amount equal to the doubt** (1 − strength, plus the disagreement). Examining it means **dragging the channels into register**. When they coincide, the title turns white, and that act is Ines keeping it. A contested discovery cannot be brought fully into register: some fringe stays, and its width is the dissent. A dismissed one loses its chroma and its resolution and falls back to coarse grey.

## 9. Human memory vs agent memory

- **Human memory** is never quantised and never decays. Other people's words that she kept (letters, transcripts) are amber halftone, because they are printed into her memory rather than emitted by her; conversations split by turns, hers solid, the agent's in its process. Her own entries are flat, solid colour at full bit depth: a time-exposure of sixteen years in vermilion, each entry a stripe of continuous light whose length is its word count. Text is verbatim and set like the reader.
- **Agent memory** is quantised throughout. Each hypothesis is an **exposure**, an area of the agent's process whose **levels** are its confidence, whose **cell size** is its staleness, and whose history is a strip of earlier exposures. Her verdicts stamp them in solid vermilion. Abandoned claims fall to 1-bit.

## 10. The graph and the honesty rule

The archive at night: ~6,000 nodes accumulated as **additive light** in their voices' hues into a float buffer, then **quantised** to a small palette through a blue-noise threshold at a cell size that follows zoom. Far away it is a coarse field of colour territories. Closer, it resolves into discrete nodes. Close up, it is crisp points with labels. The semantic zoom *is* resolution.

**Honesty rule: crisp is real, dithered is atmosphere.** Every relationship (an edge, a node) is drawn crisp and unquantised at full resolution. Everything quantised, dithered or drifting is atmosphere, the density of light, which makes no claim. Inferred (agent-proposed) edges are dashed at a dash density equal to their confidence. `A` switches the atmosphere off, and what remains is only what is asserted. The ambient mode drifts the camera, never the data.

## 11. Motion

- **Nothing moves in the text field** unless she made it move.
- The field moves only at the edges and only in hue. In luminance it is still.
- Machine processes animate in **stepped frames (12 fps)**: resolution octaves, dither ranks. Continuous 60 fps easing is for her actions and for travel along the band (520 ms, ease-in-out in OKLab, so the hue glide never passes through mud).
- `prefers-reduced-motion`: plates appear already developed, travel is instant, the graph does not drift.

### The transitions that carry meaning
1. **Library line → page.** Opening a book grows its spectral line, in its own light, until it fills the window. The light becomes the reader's ground.
2. **Gloss → band.** Keeping a gloss shrinks it to one pixel of the agent's hue, which travels up to that agent's place on the band, and the place flashes. That is where the claim now lives.
3. **Passage → node (`G` in the reader).** The paragraph at the reading line is quantised down by octaves into one cell of her ink, and the graph opens focused on that passage as a single crisp node in the archive.
4. **Ground glide.** Every route change moves the ground colour through OKLab, so moving from coral to sodium is a walk along the band.
5. **Register.** Dragging a discovery's title closes the three channels; at ≤ 2 px they snap to white in six stepped frames. Keeping it is that act.

## 12. Influences → principles

- **Nous Research**: one saturated ink replaces black; provenance printed on the artefact; texture stays at visible scale. *Refused:* the anime, the Mac-paint chrome, the manifesto voice.
- **Newton's *Opticks* and the prism**: white as the sum, colour as separation. *Refused:* rainbow decoration. Hue is only ever voice.
- **Josef Albers, *Interaction of Color***: colour is relative to its ground, and equal-lightness colours "vibrate". So isoluminant textures are always coarse.
- **Margaret Livingstone, *Vision and Art*** (equiluminance, the "where" and "what" streams): luminance carries form and colour carries identity. This is the two-channel rule.
- **Bridget Riley / Op art**: optical mixing at scale. *Refused:* pattern glare. Large fields stay below 25 % or above 75 % density.
- **Atkinson, Bayer, Turing / Gray–Scott**: three ways to quantise, made into three temperaments.
- **Astronomers' red light and sodium lamps**: functional colour. A ground's hue is chosen for what it does to an eye.
- **Colour separations and registration marks**: agreement as registration.

## 13. Refusals

No paper, no ink texture, no off-white page. No scanlines, CRT glass, terminal cosplay, vaporwave, 8-bit pastiche, glitch for its own sake. No "dark mode with neon": the dark ground is a saturated colour, not grey, and nothing glows. No CSS gradients standing in for tone: every tone is a dither of two colours or a flat field. No texture with luminance contrast near text. No icons; the sigils are the agents' own processes in an 11 px square.

---

## Round two

Round one had the rules right and the material missing: most of the window was flat ground, and the computation lived in strips and small plates. This round puts the process at full-window scale on every surface except where letters stand, and moves agent answers out of boxes and into the ground. Round one is archived unchanged at `design/archive/round1/directions/10-chroma/`.

### What changed, and why

1. **Every surface is now a picture made by a process, legible from across a room.**
   - **Library: a spectrogram of 89 books × 15 years.** Each row is one book, sorted by the hue of its total light. Each column is a month. Every dated act of attention (her annotations, memory links, last opening, summons, discoveries, hypothesis evidence) lights its cell, and the light then decays like a phosphor over about 8 months. It is tone-mapped, its chroma raised in OKLab, and posterised through Bayer at 2 px. Her light is vermilion. Agent light comes in at the right from March 2025 in cerulean, viridian and magenta.
   - **Human memory: a sixteen-year exposure over the whole window.** Each entry is a full-height column of continuous, never-quantised light: width and strength from its word count, hue shift rather than lightness. Letters she received are amber halftone columns. Conversations carry the agent's grain where the agent spoke.
   - **Agent memory: a confidence-time plane.** Each hypothesis is a streak whose height is its confidence over time. It is rendered in the agent's own process: levels are confidence, cell size is staleness, thickness is the amount of evidence. A wide spill of the same process lights the whole plane. Revisions are crisp steps, her verdicts are solid vermilion bars, and an abandoned claim drops to 1-bit at 10 px cells. This replaces the table.
   - **Discovery: a light table.** Each connected passage is a lamp on a shallow arc near the foot of the window. Halftone beams in three separations converge under the title. The thirty discoveries are registration targets on the right, each one's RGB rings offset by its doubt.
   - **Reader and studio.** The reader's side fields are an Atkinson-diffused picture of the chapter's attention, row by row. The studio's chapter list is full-height bands of continuous light: reach is words, colour is how recently and how much she worked.
2. **Agent answers have no box.** Where an agent speaks, the light under its words is shaped by the line boxes of the answer, falls off in the agent's own process to the left, and runs out to the right until it becomes the reader's field. On that side the field starts from the same colour, so the two are one ground. Nearby notes keep a calm ground of their own. The actions are a line of text.
3. **The misregistered title is real process-colour separation.** It is three halftone screens (R 15°, G 75°, B 45°) composited additively with a slight ink spread. The screen pitch coarsens with doubt, and the channels offset by the doubt. Dragging closes the offset and the screen together. In register it is crisp white type. It now reads as a print out of register, not as a glitch.
4. **Graph, rebuilt to the brief.** Bundles per pair of territories: the solid core is the number of real relations (1 relation = 12/37 px at far zoom), the stippled sheath is the generated ones on the same scale. Single relations appear only near, and only when both ends are in view (at most 320, real ones first). The hovered node's relations show at any zoom. A selected hub draws at most 40 relations, round-robin across groups of kind → destination territory, and lists every group with its count and how many are drawn. A real record is a solid square; a generated one is a stippled square. Enter on a generated node answers: what it is, and the nearest real record, which a second Enter reaches. You arrive on the thing you were reading (state.lastRef, or the passage from `G`), close at zoom 9, then the camera pulls back to mid. You leave by falling into a page: the mark grows to the window in eight steps in the destination's light. Ambient mode drifts to a real record every twelve seconds and shows a verbatim quotation with its source. URL parameters: `?n=` (500–12,000; tested at 10,000, grown in about 115 ms), `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`. The honesty rule is set on the graph in italic: *Whatever is crisp was written down by someone; whatever is dithered was grown or guessed, and asserts nothing.* Density raises chroma, not lightness, so territories are coloured, not white.
5. **Labels.** Nothing that is read is under 13 px. `--ink-2` and `--ink-3` are now 20% and 30% mixes toward the ground (they were 32% and 55%). The worst case across all grounds is 4.90:1 (`lab/contrast.mjs`). Body inks run from 9.1 to 16.3:1.
6. **2560 px.** `--k` = clamp(1, width/1600, 1.32) scales the reader and studio leaf: text 19 → 25 px, the column and margins in proportion, and the measure unchanged at about 66 characters. The fields fill the rest.

### Route transitions (each one under 900 ms, interruptible, and instant under `prefers-reduced-motion`)
- **Library row → reader page.** 620 ms, eight steps. Esc or a click puts the row back.
- **Reader passage → graph node** (`G`). The paragraph is quantised down by octaves to one cell, 560 ms. The graph opens with that cell's node in the same place on screen, then pulls back. Esc cancels.
- **Graph node → page** (Enter). The mark grows to the window in the destination's ground, 560 ms, eight steps. Esc cancels.
- Kept gloss → its agent's place on the band (from round one, kept).

### Each Must, and my answer
| Must | Answer |
|---|---|
| Material at full-window scale (library, memories, agents, discovery, thresholds) | Fixed. Each surface is now a process picture; see 1 above. |
| Library is a sparse bar chart | Fixed. It is a phosphor spectrogram: 89 rows × 192 months. |
| Conventional layouts (agent table; discovery list + headline + buttons) | Fixed. The agent page is a confidence-time plane. Discovery is lamps, beams and registration targets, and its actions are text. |
| Agent answer is a blue rectangle | Fixed in the reader: the light follows the answer's lines and becomes the field. Partly fixed in the studio, which has no right field to join, so the answer's light is a soft cloud there. |
| Labels under 13 px or 4.5:1 | Fixed. A global pass raised every size to at least 13 px and re-derived the inks; the worst ink-3 is 4.90:1. |
| Misregistered title reads as glitch | Fixed by real separation: screens, angles, pitch from doubt. See 3. |
| Graph: everything in "What every graph needs" | Done, point by point. See 4. |
| 2560: the column floats | Fixed: `--k` scaling. |
| Reader and studio attributable without chrome | Already true: sodium ground, year strip, fore-edge and voice fields; the studio has peach ground and chapter bands. |
| Two designed transitions | Three, listed above. |
| Use the studies | Dither and halftone come from the dither and riso studies. The light table and graph use their additive and separation ideas. Reaction-diffusion is Antigravity's own process throughout. |

### Graph pass (after the creative director's second note)
The far view was the one muddy picture: every voice was averaged into a dusty pink, with grey ropes laid over it. It now follows the law: hue is whose voice, separated, never averaged.
- **Field by voice.** The light pass now renders two targets: a voice vector (hers, Claude, Codex, Antigravity) and an intensity. The quantise pass prints each cell in ONE voice at full chroma, chosen through a second blue-noise sample in proportion to that voice's light sharpened (^5). Choices come in about 12 px clumps, so plates read as plates. A cell's vote is 35% the thing's own relations by asserting voice (as shares) and 65% its territory's lift: each voice's share there relative to its share of the whole archive, sharpened ^4. A territory is printed in the voice that holds it more than that voice holds the archive overall. Her raw share is 75% of all relations, so without lift every territory would simply be vermilion. A lit cell is printed at no less than 60% of its voice, so a faint print keeps its hue and does not slide through the indigo ground into a false magenta.
  - A bug had cleared the light buffer's alpha to 1, giving every cell a free Antigravity vote. That was the magenta haze under everything. It is fixed.
  - Result: Salt is Antigravity's magenta; The footnote, Mothers, Fathers, The art of memory and Ruin and dust are Claude's cerulean; Fog and white-out is Codex's viridian; Lighthouses, Tides and Forgetting are hers. Whiteness is an overprint of hers and Codex's, and Existence doubtful of hers and Claude's. Equal chroma and equal black, as in the library.
- **Bundles as light, behind.** A bundle is drawn as strands side by side, one per asserting voice in that voice's ink, sized by its real relations. Its generated sheath is a stipple in the main voice's hue on the same scale. Bundles are composited only where the field is unlit, so they pass behind territories, not over their centres. At far only the 22 strongest pairs show; at mid only the 36 strongest, and only those that leave a territory in view.
- **The field fills the window.** At far the camera stretches the map horizontally to the window's aspect (eased out by zoom 2.4), so the territories fill the surface. The key is compact and sits at the lower left. The field is calmed (6–70 px falloff) around it and around the selection and caption, so the text is on ground the field leaves quiet. The key list moved into the foot.
- **Every territory named at far.** A label tries its centre, then offsets, then a spiral out to 5 radii, and takes the first place clear of other labels and the key. All 26 are named at 1440, 1600 and 2560.
- **Small fixes.** The foot is one line (the place's legend ellipsises before the global keys), and the agent-memory and library hints are shortened. The library key is 600 px wide with balanced lines, so no word stands alone.

### Still weak
- **Studio answers** still read as a soft cloud in the margin, because there is no field to join on that side.
- **Human memory's calm zones** around the meta and links columns read a little like dark panels, because the calm mask uses block rectangles, not glyph shapes.
- **Mid zoom in the graph** still has bundles crossing open ground toward off-screen territories; they are now capped at 36 and drawn behind, but remain busy at the edges.
- **The graph’s voice plates are a lift, not a majority.** A territory printed in Claude’s cerulean is one Claude holds more than it holds the archive, not one Claude mostly made; the key does not yet say so.
- **Graph fall-into-page** is a flat colour growing in steps. It carries the destination's light but none of its material.
- **Discovery at 2560**: the title is set at the same 76 px on one line, so it is small in a large room.
- **The library is still warm-weighted.** Her light dominates fifteen years; agent colour appears only in the right-hand quarter, because the agents arrived in 2025. That is true, but it reads as a red picture.

## 14. Known weaknesses (round one, kept for the record; see Round two for what changed)

- **Night highlights are dim.** At OKLab L 0.25, an isoluminant highlight cannot carry much chroma inside sRGB; even at ×1.7 it reads as dark crimson on indigo rather than as vermilion. The rule (equal luminance) is kept and the colour suffers.
- **2560 px wide screens.** The reading core is fixed at 1118 px, so at 2560×1440 the page is a well-set column in a very large yellow room. I chose measure over fill and did not scale the type up; a reader on a 27" display might want 20–21 px.
- **The graph is red-heavy at far zoom.** Her provenance dominates the corpus (most synthetic nodes are hers), and although each voice's light is normalised to its own total, territories still read as salmon until you zoom to mid range, where the voices separate.
- **The RGB-split title flirts with "glitch".** It is defended by meaning (misregistration = doubt, and the act of keeping is bringing it into register), but in a still screenshot it can read as an effect. It is used only on discovery titles.
- **Responses are composed, not generated.** Codex's counts are true (computed from the corpus at call time), recorded summons replay their real text, and other calls get an in-voice composition. A generic question to Claude on an unrecorded passage gets a plausible but generic close reading.
- **Library colours lean warm.** Every book carries some of her light, so the spectrum is weighted to the red end. Agent-touched books do read as lavender, cyan or lime, but a viewer may at first take the colours for decoration.
- **Plate height is reserved.** The streamed words are pre-laid (invisible) so the margin doesn't jump; the cost is an empty, coloured plate below the cursor while the answer streams.

## 15. Unresolved

- Whether sodium is too strong for a 3-hour session on a bright monitor. Contrast is 12:1 and luminance is about 0.75 of white, so it should be gentler than white paper, but I have no long-session testing behind that.
- Selection colour. The native selection is a cyan tint at the ground's L. It works, but it is a fifth hue that means nothing in the legend.
- The fore-edge lanes for agents are pale iso tints on day grounds and dark on night grounds; whether four lanes at 3 px are legible without the legend is untested with readers.
- The graph's semantic zoom is octave-snapped (cell 8 → 4 → 2 px). The snap is honest about resolution but makes a visible jump during continuous zoom.
- Night variants exist for reader, summon, studio and human memory; agent memory, discovery, library and graph have one ground each (the dark ones are already dark).

## 16. How to drive

Serve the repo root (e.g. `npx http-server .`) and open `/design/directions/10-chroma/index.html`. No network beyond localhost; fonts and corpus come from `/design/shared/`.

| Key | Where | Does |
|---|---|---|
| `1`–`8` | everywhere | Library, Memory, Studio, Reader, Summon, Agents, Discovery, Graph |
| `[` `]` | everywhere | step along the band (includes the three agent territories) |
| `N` | everywhere | night / day ground for this place |
| `L` | everywhere | luminance only: proves text contrast does not depend on hue |
| `↑ ↓` `Enter`, click | library | move through the spectrogram's rows; open the selected book (second click also opens) |
| select text, then `M` `C` `X` `A` | reader | mark it, or call Claude / Codex / Antigravity to that span |
| `K` `X` `Esc` `D` | plate (reader, studio) | keep (travels to the agent's memory) · contest · fold to a gloss · dismiss |
| `G` | reader | the passage at the reading line becomes its node in the graph |
| type `@cla` `Tab`, question, `Enter` | studio | call an agent from inside your own paragraph |
| `← →` | human memory | through time (or click any stripe) |
| `↑ ↓` / `← →`, click a claim | agent memory | select a claim (its evidence and her reply appear top right) / next agent |
| drag title; `K` `X` `D`; `↑ ↓` | discovery | bring into register (keep) · contest · dismiss · move through the thirty |
| wheel, drag, click, `Enter`; `A` `M` `F` `Esc` | graph | zoom · pan · select a hub · open it (or ask a generated node what it is) · atmosphere · ambient · fit · cancel |

URL forms: `#reader`, `#summon`, `#studio`, `#human-memory/h-2019-03-17`, `#agent-memory/codex`, `#discovery/d-28`, `#graph/t-moby-dick-42:26`, plus `?night=1`, `?luma=1`; graph: `?n=10000`, `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`.

Tour: `node design/tools/shot.mjs design/directions/10-chroma/index.html - --steps design/directions/10-chroma/shots/tour.json` (from the repo root) writes all 37 shots.

