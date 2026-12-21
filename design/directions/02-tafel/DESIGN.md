# HABITUS

*(working title: Tafel)*

**Premise.** Everything in the archive has a body that is computed from its real structure, and every reading of it is a dated, signed slip pinned beside that body, never on it.

*Habitus* is the naturalist's word for the general form by which a thing is recognised before it is examined. Ines should come to know *Moby-Dick* ch. 42 by its silhouette (twenty-six cells, one of them absurdly long, a thicket of bristles at the foot) the way a diatomist knows a genus across the room.

---

## 1. The world

The space of the app is **an atlas seen through one instrument**. It has two controls and nothing else.

```
 OBJECTIVE (how close)                       ILLUMINATION (what kind of light)
 ×1    the Haul      everything dredged      bright field  = stone paper, ink: what was observed
 ×4    the Cabinet   every specimen          dark field    = black ground, silica: what was inferred
 ×10   the Plate     one specimen and kin
 ×40   the Leaf      its text, to be read    (the Leaf and the Bench can be turned to dark field
       the Bench     her text, being made     at night; the two Memories cannot: their ground is
 ×100  the Slip      one reading of one line  a fact about them, not a preference)
```

Every surface is a **spread**: a *plate* (bodies, wordless except for figure numerals) and its *facing leaf* (words, keyed to those numerals). The proportion between the two slides. In the Cabinet the plate is nearly everything. On the Leaf the plate shrinks to one organism hung beside the text.

| Surface | What it is in this world |
|---|---|
| **Library** → *the Cabinet* | One plate holding all 89 books and 3 manuscripts as bodies, disposed in mirror pairs about an axis. Its facing leaf is the *Erklärung*: the numbered key. Pulling a specimen to the axis makes a *Tafel* of it: its kin left (older) and right (younger), its mapping stated, an empty mirror position where a counterpart is unread. |
| **Reader** → *the Leaf* | The facing leaf at full size. The text column; to its left the chapter's body, a *chain* with one cell per paragraph that is also the scroll; to its right the margin, where her notes are typed labels and agent readings are slips. |
| **Studio** → *the Bench* | The same leaf, but the specimen is alive: the chain grows a cell when she starts a paragraph and each cell lengthens as she types. `O` steps back to the *colony*: the manuscript as a siphonophore, one polyp per chapter, unwritten ones dotted. |
| **Agents** → *the Slip* | A determination slip pinned in the margin at the line it concerns. |
| **Human memory** → *the Core* | A sediment core, 2011–2026, on stone paper. Each entry is a foraminifer deposited at its date; the selected one is mounted as a sheet with its original label. |
| **Agent memory** → *the Dark Field* | Three preparations on black. Hypotheses are radiolarian skeletons whose spines are their evidence; what the agent has not observed is dotted. |
| **Discovery** → *the Lieferung* | Plates issued in instalments of ten. A discovery is a plate whose layout has the symmetry of its argument: five witnesses, pentaradial. |
| **Graph** → *the Haul* | Everything at once, in dark field: a plankton tow of 5,000 bodies. |

## 2. Form is computed

One engine (`js/morph.js`, `js/morph2.js`) grows every body from parameters, deterministically, with a seed taken from the thing's id. Line work only: key-line, hairline, stipple, dotted. No fills except ground (to occlude) and the two tissue colours.

| Thing | Body | What the data does |
|---|---|---|
| novel, travel, history | **radiolarian** (latticed concentric shells) | symmetry order = number of motifs · shells = times read + 1 · spine length = annotations · lattice fineness = pages · the unread fraction is an open wedge, dotted · translator = an outer veil · abandoned = fractured |
| essays, philosophy, criticism | **nassellarian** (a helmet of stacked segments) | segments = subjects · feet = motifs · unread = the lower segments dotted |
| poetry, drama, scripture | **pennate diatom** | striae = pages, as lines · valve outline by century |
| natural history, cartography, reference, memory arts | **centric diatom** | sectors = motifs · alternate sectors stippled |
| manuscript | **colony** (siphonophore) | one polyp per chapter · length = words · tentacle = words, tentilla = motifs · revised = shaded, drafted = contour, stalled = tied off with red thread, unwritten = dotted · swimming bells = parts |
| chapter or anchor text | **chain** (after *Chaetoceros*) | one cell per paragraph · cell length = words · a red seta per note of hers · a dotted blue bud per agent slip |
| memory entry | **foraminifer** | one chamber per paragraph or turn · coiling = kind (journal spiral, letter uniserial, list and conversation biserial, dream clustered, voice-note a flask, photograph a single spined orb) · in a conversation the agent's chambers are blue |
| hypothesis | radiolarian, dark field | one spine per piece of evidence, snapped where it is evidence against · lattice complete to the fraction of the agent's confidence, the rest dotted · shells = times revised |
| motif | centric diatom | sectors = related motifs |

**Colour is tissue, never category.** Skeletons are ink. Carmine appears only where Ines's attention is or has been (a stained capsule in a book she is rereading; the cells of the paragraph on screen). Blue appears only where an agent has inferred something. Two injections, arterial and venous, as in an anatomical preparation.

**Dotted means not observed.** One rule, used everywhere: the unread part of a book, the unwritten chapters, the portion of a hypothesis that is the agent's idealisation, an inferred edge in the graph, a discovery nobody has opened. Solid ink is evidence. Nothing dotted is ever evidence and nothing inferred is ever solid.

## 3. Provenance

Told apart by **face, enclosure and ground**, so that it survives greyscale. Colour only confirms.

| Voice | Face | Enclosure | Ink | Reads as |
|---|---|---|---|---|
| **The book** | Old Standard TT on the Leaf (Source Serif 4 for apparatus) | none; it is the leaf | key-line black | print |
| **Ines** | Special Elite (inked, uneven typewriter) for notes and labels; Literata for her drafts at the Bench | none: written on the sheet itself, with a typed date `17 iii 2019` and a carmine key | carbon black; carmine marks | a typed specimen label |
| a correspondent | book italic under a `recd.` rule | a single hairline above | carbon black | a letter kept |
| **Claude Code** | IBM Plex Sans | a cut-paper label on a pin: **hatched** edge band, scissor-cut corners, no box | blue | line |
| **Codex** | Commit Mono | a label with a **torn** top edge and a **perforation** it carries everywhere, agent memory included | blue | dot |
| **Antigravity** | Space Grotesk, reversed | a label that is a **cyanotype**: Prussian ground, white line, clipped corner | white on blue | negative |

Each agent draws in one technique, as each naturalist did: Claude in line (Cajal), Codex in stipple and count (the diatomist's areolae), Antigravity in the photogram (Atkins). Each has a sigil grown by the engine (a pennate diatom, a centric one, a spined radiolarian) that is *ruled in* while it thinks.

Every slip carries a determination line: `det. Claude Code · 19 iii 2025`. Her replies to an agent are typed in her face on the slip, because they are hers wherever they sit.

## 4. Navigation

**The stage scale**: a ruled micrometer along the bottom edge, eight stations in order of magnification, a carmine index at the current one, an illumination switch at the left end and today's date at the right. It withdraws to its ruler and carmine index (never further) while she reads or writes and returns when the pointer nears the bottom edge. `1`–`8` (or `Alt`+digit while typing) move between stations; `[` and `]` step the objective; `D` changes the illumination; `?` shows every key.

Magnification is literal. A specimen in the Cabinet is pulled to the axis (×10) and opened (×40); `Esc` always steps one objective back out.

## 5. The summoning: *determination*

1. She selects a passage and types `@claude …` (or presses `@`, or picks an agent from the forceps that appear at the selection).
2. Fine carmine brackets `⌜ ⌟` close on the selection: *hers*, she chose it. Nothing is painted over the words.
3. A blank slip is pinned in the margin level with the line. Her question is typed at its head in her face.
4. While the agent thinks, its sigil is **ruled in**, stria by stria. No shimmer, no dots.
5. The answer is set onto the slip in the agent's own face and technique, paragraph by paragraph.
6. At the foot: `det. <agent> · <date>` and four verbs.
   - `keep` — the slip is cut down to its **gloss** (the residue, under forty words). The full answer folds underneath and can be *lifted*. The chain grows a dotted blue bud at that cell. A copy of the gloss turns negative and travels to the Dark Field station on the scale: it is now in that agent's memory.
   - `contest` — she types a counter-label; the slip is stamped `contra I.V.` in carmine and stays, disagreed with.
   - `reply` — the thread continues on the same slip.
   - `unpin` — the slip goes. Two pinholes stay in the margin, with the date. The archive does not pretend it never asked.
7. Slips never cover the specimen or her labels. They overlap *each other*, and the stacking order is the chronology.

## 6. Marginalia

In the text, a note of hers is a carmine superior figure and a hairline under the exact span. The note itself is a typed label in the right margin, dated, level with its line. Kinds are marked as a herbarium would: `!` agreement, `contra` objection, `?` query, `cf.` with the small body of the thing referred to, which can be clicked. Twenty-one notes over fifteen years sit in date order where they collide, so the margin of ¶26 reads as a stratigraphy.

## 7. The discovery ritual

No badge and no count. A discovery announces itself as **a foreign body**: a small dotted form in the far margin of a paragraph it concerns, which was not there yesterday; and one dotted body at the Lieferung station on the scale. Hover gives its thesis. Opening it lays out the **plate**: each witness is the body of its source with the exact quotation in that source's own voice; the agent's connection is drawn as a dotted blue reconstruction joining them, and `I` toggles *ideal / observed* so the witnesses can be seen without the idealisation. She can `K` keep (stamped `! I.V.`), `C` contest (her counter-label is pinned), `X` dismiss (one line of reason; the plate goes to the *rejectamenta* tray and its lines are struck). Dismissed plates remain visible in the tray: the agents' misses are part of the record.

## 8. Human memory and agent memory

| | Human memory: the Core | Agent memory: the Dark Field |
|---|---|---|
| ground | stone paper, always | black, always |
| body | foraminifera: solid, chambered, deposited | radiolarian skeletons: glass, hollow, partly dotted |
| time | depth in the core; scrub by dragging | a growth series: the same hypothesis at each date it changed |
| behaviour | cannot be edited; carries a `typus` mark; later readings are pinned beside | revisable; shows its confidence, its evidence against itself, and her verdict |
| words | typed, verbatim | slips |

Crossing from one to the other is a change of illumination, so the difference is felt before anything is read.

## 9. Typography

- **Book on the Leaf**: Old Standard TT, a nineteenth-century Didone-era text face, `clamp(19px, .55vw + 12.2px, 24px)` / 1.56, measure 29 em: 18.5 px at 1280, 21 px at 1600, 24 px at 2560, always ≈ 67 characters a line (measured). The first line of a chapter in letter-spaced capitals; 1.5 em indents. Ink on leaf 14.7 : 1.
- **Ines**: Special Elite 13.5 px for her notes and labels: an inked typewriter with an uneven baseline and worn counters, which no machine voice here is ever given. At the Bench she drafts in **Literata** (`clamp(18px, .5vw + 11.4px, 22.5px)` / 1.62, ≈ 61 characters), a face for hours of composition. `F` sets the chapter as **typescript** in Special Elite, to see it as her machine would.
- **Agents**: IBM Plex Sans 14 px / 1.55 · Commit Mono 13–13.5 px / 1.62 · Space Grotesk 14 px / 1.55.
- **Floor**: nothing meant to be read is under 13 px; graphite and pencil both clear 4.5 : 1 on stone and leaf in both fields.
- **The atlas's own lettering**: Bodoni Moda for plate numbers and titles; Source Serif 4 italic (caption master) for figure legends. No tracked monospace capitals.
- Dates are written as a collector writes them: `17 iii 2019`.

## 10. Palette

| Hex | Role |
|---|---|
| `#DDDCD4` | stone: the ground of the bright field |
| `#EFEEE8` | leaf: the sheet text is set on |
| `#1D1C19` | key-line ink (body text, 14.6 : 1 on leaf) |
| `#56544E` | graphite: captions, dates |
| `#B4B2A8` | hairline |
| `#D4123A` | **carmine**, arterial: the human. Marks and tissue only, never body text |
| `#1A3FD0` | **injection blue**, venous: inference by an agent |
| `#10296F` | Prussian: the cyanotype ground of Antigravity's slips |
| `#07090B` / `#0C0F12` | dark field ground / leaf |
| `#D2CEC0` | silica: line and text in dark field (11.9 : 1) |
| `#FF4F6E` / `#7EA2FF` | carmine and blue as they fluoresce in dark field |

Cold, not cream. No brown, no sepia.

## 11. Composition, texture, motion

- **Grid.** The Leaf is a sheet of paper laid on the stone: gutter with the polyp chain, text column, her notes, then the agents' labels pinned over the paper's right edge, half on paper and half on stone. Below 1440 the margins narrow (labels 258–272 px); at 2200 and above everything grows and the sheet centres. Plates are symmetric about one vertical axis; text never is.
- **Texture.** None behind text. The only texture is stipple, and stipple is always shading on a body.
- **Motion.** Specimens are dead and do not wiggle. What moves: (1) *inking-in*: opening a figure from the Cabinet lifts it from its drawer and draws it again at plate size, contour first, then lattice, then stain, in 840 ms; any key or click finishes it; (2) a slip being pinned (140 ms); (3) the objective changing (a 420 ms scale-and-settle between stations); (4) the camera and the marine snow in the Haul. Nothing on the Leaf or the Bench moves unless she causes it. `prefers-reduced-motion` removes (1) and (3), the rise and the descent.

## 12. The graph: the Haul

WebGL2, instanced, in **dark field** by default (a haul is looked at against black; `D` turns it to bright field). Each of the 5,000 nodes is a real body from the same morphology engine as the plates: at start-up the engine grows 8 variants of each of the 10 node types, rasterises them into a 160 px texture atlas (line, ground and tissue in separate channels, with mipmaps), and each point sprite samples its own cell. Tissue takes the provenance colour in the shader: ink for a book, carmine for her, blue for an agent. Between far and near, relations are drawn as **tracts**: one per pair of colonies, routed through the centre as a cubic, with one fibre for every few real relations (thickness counts them) and a dotted blue tract for inferred ones. Single threads appear only when both of their ends are in view, plus those of the body under the pointer; a taken-up hub draws at most 40, round-robin across kind and destination colony, and lists the rest. Held records are drawn as their own engine bodies (330 distinct ones in a second atlas); generated labels with nothing behind them are drawn as a **stipple** ghost, never as an opaque body. No additive glow anywhere. Far out, colonies are named outside their own rim in small caps with a count; closer, works and motifs are labelled; closest, passages and notes. Labels never sit on the legend, the header or the card.

**Rise.** When she leaves a Leaf, a Bench or a memory for the Haul (`1`), the objective starts on the body she was just looking at and pulls back over 2.6 seconds until it is one body among 5,000. It stays marked in carmine and named. Any key stops it where it is.

**Descent.** `Enter` on a held body falls into it (720 ms) and lands on its page. `Enter` on a body that is only named says so, and takes up its heaviest held neighbour instead.

**Survey** (`A`, or `?ambient=1`). The stage rests 22 s on each colony in order of size, refocusing from blur, and sets one real line from a held record in it beside the body, in that record's own face, with its source.

**Honesty rule**, as the Haul states it in one sentence: *What is drawn is held; what is stippled is only named. A solid fibre was asserted, a dotted one inferred. Nothing out of focus is data.* Everything in sharp focus is data. A solid hairline is a relation a person or a book asserted. A **dotted blue** line is an inference by an agent, and its dots thin as its confidence falls. The *marine snow* that drifts through the field is decoration: it is always out of focus, never joined to anything by a line, and `S` switches it off. `I` hides every inferred edge so the observed graph can be seen alone.

## 13. Influences → principles

- **Haeckel, *Kunstformen* and the *Challenger* Radiolaria** → form is explanation; the plate inherits the symmetry of its specimens; numerals on the plate, words on the facing leaf; ground follows optics; show the idealisation. *Refused:* jellyfish wallpaper, Art Nouveau curl, mandalas for their own sake.
- **Herbarium determination slips** → interpretation accretes beside the object and never replaces it; `det.`, `!`, `conf.`; stacking order is chronology.
- **Cajal** → one specimen, one hairline, no atmosphere; the drawing as the argument (Claude's technique).
- **Anna Atkins** → the cyanotype as an honest negative: you see that it is a print of something, not the thing (Antigravity's slips).
- **Blossfeldt** → the cold frontal view; magnification as estrangement.
- **Merian** → the life-cycle on one plate: the growth series of a hypothesis.
- **Anatomical injection** → two colours, two systems, used only in tissue.
- **The micrometer and the nosepiece** → navigation as magnification.

## 14. Refusals

No brown paper, no sepia, no foxing, no deckle, no copperplate script, no faux handwriting. No ornament that does not encode. No colour by category. No bubbles, no avatar, no "thinking" shimmer, no composer docked at the bottom. No sidebar, no tabs, no cards. No animation on the reading page. No symmetric text. No body that is not computed.

---

## Changes since handoff

I continued the previous designer's work rather than restarting it. Every decision I changed is listed here, with the reason.

1. **The Haul defaults to dark field.** *Why:* the bright-field Haul looked like a grey graph on grey paper. Dark field is how a plankton haul is actually examined, and it is the one surface where 5,000 bodies need luminance contrast. `D` still switches it, so the Haul now has its own illumination (`night`/`setNight` on the surface) and is no longer tied to the Leaf's.
2. **Graph nodes are engine bodies, not shader glyphs.** *Why:* the thesis is "form is computed from real structure", and the procedural fragment-shader glyphs were a second, cheaper grammar. Now the Haul uses the same generators as the Cabinet, through a texture atlas. The old glyphs remain only as a fallback for the few frames before the atlas is ready.
3. **Curved, bundled threads.** *Why:* 17,520 straight lines turned the overview into felt. Bending the between-colony threads toward the centre gives the overview a structure, like a radial colony plate. The alpha of each thread now depends on zoom, so the near view is not drowned.
4. **Cluster labels sit outside each colony**, in book small caps with a count. *Why:* when they sat centred they covered the densest, most interesting part of each colony and collided with the legend.
5. **The rise transition** (Leaf to Haul, described in §12). *Why:* the brief asks for transitions that mean something. This one says "this paragraph is one body among 5,000", which is the whole relation between reading and the archive.
6. **Margin geometry fix.** Labels and slips were measured from the sheet, so they sat 64 px below their anchor lines. Scroll targets also double-counted the text offset, by about 330 px. Both are now measured from the margin column. *Why:* a slip that is not level with its line is a lie about what it annotates.
7. **Level-of-detail threshold.** Lod 2, which carries stipple and the full shell, now starts at 52 px instead of 84 px. *Why:* the Cabinet's mid-sized bodies were rendering as outlines, so the plate looked unfinished.
8. **`K` keeps a slip that is still being written.** The keep is deferred until the answer lands, then it is pinned. *Why:* before this, pressing `K` during streaming did nothing silently.
9. **Every surface records what is being looked at** (`H.here`), which the Haul uses for the rise. The Cabinet `S` description in the keys sheet now matches the actual sort orders. A `data:` favicon stops the only 404.

## What was unresolved after round one

(Kept as written; round two answers most of it below.)


- **The Haul at middle zoom is still dense.** The overview and the close view work. In between, a colony is a bright fog of edges with labels floating in it, and edge bundling should be real (force-directed or hierarchical), not a bend toward the centre.
- **Small nassellarians are muddy at lod 2**: their segment cells close up below about 60 px. They want a separate small-size drawing, not a scaled-down large one.
- **The `scene` row of the atlas** (colony bodies) is thin at sprite size; scenes read as hairlines in the Haul.
- **Slip stacking on the Bench.** When two agents pin to the same paragraph, the newer slip's band sits on the older slip's head. It is legible as a stack but has not been designed as one.
- **At 1440×900 the Lieferung's Rejectamenta row clips** at the plate edge, and the Leaf's margin has less room for a full answer before you scroll.
- **The reconstruction on the Lieferung** grows each time it is opened. It is honest and pretty, but it may become tiresome on the thirtieth plate.
- **Nothing is persisted.** Labels, keeps and contests last until reload.

## Round two

The creative director's note set the order of work: the Haul had lost the bodies, the slips were boxes, Ines and Codex wore the same monospace, four interaction bugs, and the hero transition was described but not built. Those came first; the reviews' Musts are answered underneath.

### What changed, and why

1. **The Haul is made of the organisms again.** Held records are drawn as their own engine bodies from a second atlas (330 distinct bodies, 128 px cells), legible from middle zoom on, with no halo and no additive blending (premultiplied alpha). Records that are only named are drawn as a stipple ghost, so real and generated are told apart at mark level before any click. Between far and near the relations are **tracts**: one per pair of colonies, routed through the centre, with a fibre for every few real relations; the dotted blue tract is the inferred one. Single threads appear only when both ends are in view, plus the hovered body's. Taking up a hub draws at most 40 threads, round-robin across kind and destination, with grouped headers and a "not drawn" count. *Why:* round one's middle zoom was a white fog (review 05b), and the note said the bodies are the point. The far plate now reads as the radial colony plate of the mockup, and the middle as bodies in a stream.
2. **Determinations are labels, not boxes.** Each agent's answer is typed on a piece of cut paper with a visible pin at its top left and no border: two `clip-path` layers (edge and paper) with a cut that is hashed per label, so no two are the same. Claude's has scissor-cut corners and a hatched band; Codex's has a torn top edge and its perforation; Antigravity's is a cyanotype with a clipped corner. Kept labels on the same line share one pin and fan. They sit over the paper's right edge, half on the leaf and half on the stone, so the margin is a place on the sheet rather than a third column.
3. **Faces.** Ines now writes in **Special Elite**, an inked typewriter with an uneven baseline and worn counters; no agent is ever set in it, and Codex keeps Commit Mono. Her drafts at the Bench are set in **Literata** by default (the typewriter is `F`, "typescript"). The book on the Leaf moved from Source Serif 4 to **Old Standard TT**, on a sheet of paper laid over the stone, sized by viewport: 18.5 px at 1280, 21 px at 1600, 24 px at 2560, measured at 67 characters a line at every size (Bench: 61–62). Ink on leaf is 14.7 : 1; `--pencil` was darkened to clear 4.5 : 1; every size under 13 px that is meant to be read was raised to 13.
4. **The plate is inked in.** Opening a figure from the Cabinet lifts the figure from its drawer (a vector FLIP inside the view transition, not a raster snapshot) and draws it at plate size: contour first, lattice, then the carmine tissue, 840 ms in all; the kin and the leaf arrive after. Any key or click finishes it at once, and the key still does its work. See `shots/transition-inking-sheet.png`.
5. **Leaving the Haul by falling into a page.** `Enter` on a held body zooms into it over 720 ms with the chrome withdrawn and lands on its Leaf (shots 35–36). `Enter` on a named body says that nothing is held behind it, pulses the card, then takes up its heaviest held neighbour. The descent is quicker than the rise, as motion study 01 says the way back should be.
6. **The four interaction bugs.** (a) While she types at the Bench the margin is frozen and dims to 30 % in 170 ms; 1.6 s after she stops (or on blur) it settles, moving at most 200 ms, and comes back over 2.7 s. These are the timings of motion study 08, *Hyperfocus*. (b) `k` and `K` both keep the open answer; previous note moved to `Shift+J`; with nothing open, `K` says so. (c) Kept and contested labels, her own labels and the pinholes of unpinned ones are kept in `sessionStorage` and restored on every mount, so a kept answer is still at its line after visiting agent memory (shot 12). (d) Below 1440 the margins narrow (labels 258–272 px), and at 1280 nothing clips; at 2200 and above the sheet grows and centres.
7. **Survey mode.** `A` (or `?ambient=1`) rests 22 s on each colony in order of size, refocuses from blur, and after 2.4 s sets a real line from a held record in that colony beside the body, in its own face, with its source (her gloss, a passage, a memory, an agent's claim). `?hud=0` removes all chrome.
8. **Smaller things.** Every surface sets `H.here` (the Dark field did not). `Esc` steps use `location.replace`, so Back does not walk you in again. A carmine tick replaces the browser focus ring. The stage scale withdraws to its ruler and index, never further. Correspondents are book italic under a `recd.` rule, not Ines's face. The Dark field ring is laid out between the heading and the rows at every size. Toasts (`H.note`) and the Haul's flash sit on a soft ground of stone, not a box.

9. **Labels on one pin fan, never cover.** After the second review: each label on a shared pin is offset by its header and first lines (up to 96 px), the one last touched (clicked, kept or just answered) comes to the front, and hovering a stacked label raises it; checked at 1440 and 1600 (shots 13–18).

### Each Must, and the answer

| Review | Must | Answer |
|---|---|---|
| Creative director | The Haul made of the bodies, legible from mid zoom, no halo, asserted threads as tracts | **Fixed** (1). Shots 29, 31, 32, hero-haul-mid. |
| Creative director | Slips as typed cut-paper labels with a visible pin, no box | **Fixed** (2). Shots 04, 09, 16, hero-summon. |
| Creative director | A face for Ines no machine uses; reconsider the typewriter as the studio default | **Fixed** (3): Special Elite for her hand, Literata as the Bench default, typescript on `F`. |
| Creative director | Margin shifts while typing; `k` jumps; kept answers vanish; clipping at 1280 | **Fixed** (6). Shots 12, 14; 1280 checked. |
| Creative director | The plate inked in as the hero transition | **Fixed** (4). |
| 01 art direction | Draw bodies at legible size from mid zoom, drop the halo | **Fixed** (1). |
| 02 reading | Freeze slip positions while the caret is in the text; reflow after > 1.5 s idle or on blur, in ≤ 200 ms | **Fixed**: 1.6 s idle or blur; the move is a 200 ms `top` transition. |
| 02 reading | Replace Courier Prime on the Bench with a proportional face | **Fixed**: Literata, ≈ 61 cpl. |
| 03a interaction | `k` and `K` both keep; previous note to `Shift+J` | **Fixed**. |
| 03a interaction | Re-render kept slips on remount | **Fixed**, through `sessionStorage`, for the session. |
| 03a interaction | A breakpoint below 1440 | **Fixed**: two steps, ≤ 1439 and ≤ 1300. |
| 04 provenance | Take monospace away from one of Ines and Codex; perforated border around every Codex text block, including agent memory | **Fixed**: Ines is an inked, irregular typewriter that Codex never gets. Codex's labels carry the perforation, and so does its whole leaf in the Dark field, with a dotted rule beside each block of its text. Codex quotes on the Haul's card and survey caption are in its face, but not perforated. |
| 05b graphs | Replace additive blending at mid zoom; intra-colony alpha ∝ 1/√degree; inter-colony only as tracts | **Fixed**: premultiplied blending, alpha damped by 1/√(mean colony degree), inter-colony threads only as tracts until both ends are in view. |
| 05b graphs | Cold `#graph` opens on the far plate | **Fixed**: with nothing being read it fits the whole slide; after reading something it rises from it, as the brief asks. |
| Brief | Two designed transitions, interruptible, < 900 ms, reduced motion | **Fixed**: the inking-in (840 ms) and the descent (720 ms), both finished by any key and removed under `prefers-reduced-motion` (checked with an emulated preference). |
| Brief | Graph: aggregates, ≤ 40 edges for a hub, real vs generated, Enter answers, enter from where you were, leave into a page, true ambient, URL options, honesty sentence | **Fixed**, all. `?n=10000` holds 240 fps at 1600 × 1000. |

**Declined, in part:** the **rise** takes 2.6 s, longer than the brief's 900 ms. It is the transition the reviewers and the creative director asked me to protect, its length is what lets you see one body become one of 5,000, and any key stops it where it is. The two transitions that answer the 900 ms rule are the inking-in and the descent.

### What is still weak

- **The Haul's middle zoom is legible but busy**: the tracts converge on the centre, so Whiteness, which sits there, is crossed by most of them. Routing tracts round the central colony rather than through it would help.
- **Labels on the Haul** still crowd in the densest colonies at near zoom, where held and named labels compete; the collision pass places them but cannot thin them by importance well enough.
- **The rise and the survey are long** by design. On a slow machine the atlas build can still make the first frames of the rise jump.
- **The persistence is per session.** A reload in a new tab starts clean, which is honest for a prototype but not what she would expect.
- **The Lieferung plates still grow their reconstruction on every visit.** I did not get to it.

### How it was verified

Every change was captured with `design/tools/shot.mjs` and the image opened and criticised: the full tour (`shots/tour.json`, 40 shots plus the transition sheet, zero console errors, 240 fps in the Haul), the heroes at `--scale 2`, and the Leaf, Bench, Dark field and Haul at 1280 × 800, 1440 × 900 and 2560 × 1440. `_lab/check.mjs` cold-loads all eight routes at 1600, 1440 and 2560: all clean, with no request leaving localhost. `_lab/cpl.mjs` measures characters per line on the Leaf and the Bench at four widths. `_lab/rm.mjs` checks that reduced motion removes the inking-in, the rise and the descent, and that a key finishes the inking-in. The transition frames were taken by pausing every animation and setting its clock.

## How to drive the prototype

Open `index.html` through any static server rooted at the repo (fonts load from `/design/shared/`). Press `?` anywhere for the keys sheet.

- `1`–`8` are the eight stations: Haul, Cabinet, Leaf, Bench, Slip, Core, Dark field, Lieferung. `[` `]` step the objective; `D` changes the illumination; `Esc` steps back out.
- **Cabinet:** arrow keys move, `Enter` pulls a body to the axis and then opens it, `S` re-sorts.
- **Leaf / Bench:** select text and the forceps appear. `N` labels the selection, `@` summons an agent (type `claude`, `codex` or `antigravity`, then the question, then Enter). `K` keeps the open answer (even while it is still being written) and sends it to that agent's memory; `7` then opens that memory on the new item. `J` / `Shift+J` move between notes. `F` sets the Bench as typescript, and `O` shows the whole colony.
- **Core / Dark field:** `C` `X` `A` switch agents, and ↑ ↓ or dragging moves through time.
- **Lieferung:** ← → move between plates, `I` toggles ideal and observed, and `K` `C` `X` keep, contest and dismiss.
- **Haul:** drag and wheel to move; click a body to take it up and `Enter` to fall into its page. `I` hides the inferences, `S` toggles snow, `A` is the survey, `Y` plays the years and `0` shows the whole slide. URL options: `?n=10000`, `?zoom=far|mid|near`, `?focus=m-whiteness`, `?ambient=1`, `?hud=0`.
- Deep links work: `#library/w-moby-dick`, `#studio/ms-unlit`, `#human-memory/h-2025-11-02`, `#agent-memory/codex`, `#discovery/d-05`, `#graph/w-moby-dick`.
- Tour: `node design/tools/shot.mjs design/directions/02-tafel/index.html - --steps design/directions/02-tafel/shots/tour.json`.
