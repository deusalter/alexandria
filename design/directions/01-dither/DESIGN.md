# PROGRESSIVE PROOF

*Direction 01 · computational texture · working title was "1-BIT"*

**Premise.** Alexandria is one press sheet, and everything on it can be read along two axes that
printers already have names for: **the separation** (whose plate put this mark down) and **the
resolution** (how finely it has been resolved). The book and the person print in continuous tone.
The three machines print only through a screen. How dense that screen is says how sure the machine
is; how coarse it is says how far away, how stale, how unexamined the thing is.

The name is the specification. In a print shop a *progressive proof* is the set of pulls that shows
each separation alone and then in combination. In image coding a *progressive* picture arrives
coarse and resolves. Those are the two axes.

---

## 1. The world

```
                      RESOLUTION  ───────────────────────────────────────────────►
                      1 px per thing        1 plate per thing         type, 1:1
                    ┌──────────────────┬──────────────────────┬─────────────────────┐
 all plates         │ 8 GRAPH          │ 1 LIBRARY            │ 2 READER  3 STUDIO  │
 (composite)        │ the archive as   │ the shelf as one     │ the page, fully     │
                    │ a stipple chart  │ picture, each spine  │ resolved            │
 S                  │                  │ at its own cell size │                     │
 E  + one screen    │                  │                      │ 4 SUMMONS           │
 P  laid on a page  │                  │                      │ a screen develops   │
 A                  │                  │                      │ beside a passage    │
 R  H alone         │                  │ 5 HUMAN MEMORY       │ an entry, verbatim  │
 A  (the hand)      │                  │ the roll: continuous │                     │
 T                  │                  │ tone, never screened │                     │
 I  one screen      │                  │ 6 AGENT MEMORY       │ a claim, resolved   │
 O  alone           │                  │ a proof in one       │ on demand           │
 N                  │                  │ screen, graded       │                     │
    plates in       │                  │ 7 DISCOVERY          │                     │
 ▼  register        │                  │ a progressive: the   │                     │
                    │                  │ pulls side by side   │                     │
                    └──────────────────┴──────────────────────┴─────────────────────┘
```

The space of the app is **the sheet**: a single press sheet that fills the window, with the working
furniture of a real one in its slug area, outside the trim. Nothing floats above it; there are no
panels, cards or windows. Every surface is the same sheet pulled through a different set of plates
at a different resolution. Moving between surfaces is either *changing resolution* (a spine
resolves into a page; a passage reduces to one pixel and becomes a node) or *pulling a plate*
(dropping everything but one voice).

- **Library** (all plates, one plate per work). The shelf is a single procedural picture, a coast
  seen from the sea. Each spine, at its true relative size in millimetres, is a window onto that
  picture *rendered at the resolution of her reading*: a book read four times is razor-fine, an
  abandoned one is sixteen-pixel blocks. Re-sorting the shelf moves the books, not the picture.
  Reading the whole library would bring the picture into focus. Her own work is the only
  continuous-tone part of the shelf.
- **Reader / Studio** (all plates, 1:1). The page is the place of rest: flat ground, a text serif,
  no texture. The left margin is the hand's, the right margin is the machines', and the fore-edge
  at the far right is a one-pixel-per-line proof of how the chapter has been read.
- **Summons** (one screen laid onto the page). An agent's answer *develops* in the machine margin
  beside the passage it was called to.
- **Human Memory** (the H separation alone). The only surface with no quantisation anywhere:
  a long roll of continuous tone. Distance in time is *optical* (things far from the focus go soft,
  small and pale, as they do for eyes) and never digital. Nothing on it is ever dithered, because
  nothing on it has ever been decided by a machine.
- **Agent Memory** (one screen alone). An agent's store printed in its own screen. Every claim is
  set in type whose *grade* is its confidence: a hypothesis at 0.97 is crisp; at 0.45 it is
  visibly bitten; one she rejected is unreadable blocks until it is asked for.
- **Discovery** (plates in register). A discovery is a claim that several separate places in the
  archive *register*. It is laid out the way a printer lays out progressives: each source pulled
  alone, in its own voice, then the composite.
- **Graph** (all plates, one pixel per thing). The archive reduced as far as it will go.
- **The sheet itself** (`#sheet`, no hash): the imposition. All eight pages, eight-up, as coarse
  1-bit proofs. This is the front door and the only "home".

## 2. Provenance system (the semantic core)

Five voices; four independent tells, any one of which is sufficient, and none of which is colour
alone.

| Voice | Rendering regime | Face | Ink | Place |
|---|---|---|---|---|
| **The book** (K, key) | continuous, upright | Newsreader | carbon `#22232A` | the measure |
| **Ines** (H, the hand) | continuous; solid rules, flat highlighter | Literata (italic in margins, roman in her manuscripts) | pen blue `#2337F0`, blue-black `#18225C` for long text | left margin; the measure in the Studio |
| **Claude Code** | **AM dot screen, 45°** (round halftone dots) | Redaction, graded | vermilion `#FF3B14`, screen only | right margin |
| **Codex** | **line screen** (diagonal hatch) | Redaction, graded | same ink | right margin |
| **Antigravity** | **FM stipple** (blue noise) | Redaction, graded | same ink | right margin |
| *the press* (Alexandria itself, no author) | ordered Bayer | Departure Mono, 11 px | carbon | the slug |
| *a correspondent* | continuous | Literata roman, carbon | — | inside human memory only |

Rules that follow, and that are never broken:

1. **Continuous means a person said it.** Anti-aliased type, solid rules, flat colour: the book or
   the human. **Screened means a machine said it.** If a mark is made of dots, a machine made it.
2. **One screen per agent**, three classical families (amplitude-modulated dot, line, frequency
   modulated). They are told apart in one ink, in greyscale, at 12 px wide.
3. **Density is confidence.** Ink coverage of a machine mark equals the number the machine gave
   (the number is always printed beside it).
4. **Grade is confidence, in type.** Machine prose is set in Redaction; where the machine hedges,
   the type loses resolution (Redaction 10 / 20 / 35 / 50 / 100). A sentence beginning "I am less
   sure of this" is literally less resolved.
5. **Cell size is distance.** Coarse cells mean far, stale, unvisited, weakened or abandoned.
6. **Solid means passed.** When Ines confirms a machine claim its screen is replaced by solid ink
   and countersigned in blue. When she rejects it the ink is removed (hollow) and her line is
   struck through it. Her words are always the sharpest thing in the frame.
7. **The pixel face belongs to the press.** Departure Mono appears only on things no one authored:
   ids, hashes, dates of machine events, plate names, coordinates. Never on a sentence.
8. Machine ink (vermilion) is never used for text, and never appears solid unless she has signed it.

## 3. Navigation model

No tabs, no sidebar. Four instruments, all in the slug of the sheet, all real press furniture:

- **Collation ladder** (left edge): the eight back-step marks a binder uses to check that
  signatures are gathered in order. One step per surface; the current step is solid. Keys `1`–`8`.
- **Control strip** (bottom edge): five patches, K · H · ● · ▤ · ▒, each printed as a tint ramp in
  its own screen. This is the legend, the plate puller (click a patch to drop or restore that
  separation on the page) and the way into a separation proof (`Alt`+click, or `5` / `6`).
- **Slug line** (top edge): job, signature, coordinates on both axes, date. It doubles as the
  status line: whatever the pointer is over is named there, in the press's face.
- **Registration marks** (the four edges). The one at top right is the discovery announcer.
- **`Esc`** always steps one level out (answer → page → sheet). **`0`** is the imposition.
- **`T`** trims the sheet: every piece of furniture dithers out and only the page is left. Typing
  in the Studio and scrolling in the Reader trim automatically; moving the pointer to an edge
  restores the slug.

## 4. The summoning ritual

1. Ines selects words (or just leaves the caret in a line) and types `@`. A one-line field opens
   *in the machine margin, level with the selection*. It is hers: blue italic. The selection takes
   four crop marks.
2. As she types a handle, the three screens offer themselves as patches; the handle resolves into
   the agent's patch and name. `Tab` completes, `Enter` sends.
3. **Exposure.** A screened rule in that agent's pattern runs under the anchored words. In the
   margin a band of the agent's screen, the *developer front*, pulses at 12 fps.
4. **Development.** Text arrives behind the front, never on it. The leading words arrive coarse
   (Redaction 100, then 50, then 20) and sharpen as the stream moves on: language in progressive
   scan. Hedged sentences stop sharpening early and stay bitten.
5. **The colophon.** The finished pull is footed with one press line (agent, screen, date, words,
   memory items written) and three proof marks: **KEEP** (`Enter`), **CONTEST** (`C`), **KILL** (`X`).
6. **Residue.** *Kept*: the pull reduces to its gloss (under forty words, signed) with a screen
   bar whose density is the confidence, cross-references as leaders, and one pixel that travels to
   the agent's patch on the control strip: that is the memory item being written. *Contested*: her
   reply is attached in blue, the agent answers once more, and the gloss is thereafter printed out
   of register. *Killed*: the pull de-rezzes to nothing and leaves a hollow cell in the margin;
   the fact of the summons is kept, the ink is not.

## 5. Marginalia

- Left margin, hers: Literata italic, pen blue, dated in old-style figures, hung at the line of the
  words it answers. In the text: a solid blue rule under the words (note, question, objection,
  cross-reference) or a flat acid highlighter (highlight). The kind is a word in small capitals.
- Right margin, theirs: glosses (residue of a summons), interpretations (a patch at confidence
  density, a title in graded Redaction, opening on demand), and discovery marks (a registration
  cross). In the text: a three-pixel rule in the agent's screen.
- The fore-edge: text mass in the press's Bayer, her marks as solid blue ticks, machine marks as
  patches of their screens. It is the scroll position and the map of the chapter.
- Paragraph numbers and block ids are the press's and sit in the gutter in Departure Mono.

## 6. The discovery ritual

- **Announcement without a badge.** When an agent has registered something new, the registration
  mark at the top right of the sheet prints *double*: a second cross in machine ink, off register.
  On the page, the paragraph involved gets the same doubled cross in the machine margin. Nothing
  moves, nothing counts. A sheet that is out of register is simply visibly so.
- **Examination.** The discovery opens as a progressive: one column per source, each quotation in
  the voice it came from, each with its role (the agent's words, graded). Above them the thesis,
  set large in Redaction at the grade of the agent's own estimate. Selecting a column resolves it
  (more of the source, and the way back into it).
- **Kept** (`K`): the crosses come into register and the rule joining the pulls goes solid.
  **Contested** (`C`): the pulls shift out of register; if two agents disagree their two screens
  are overprinted and the moiré is the picture of the disagreement. **Dismissed** (`X`): the pulls
  de-rez, the thesis drops to blocks, and her one-line reason is the only sharp thing left.
- The register strip along the top shows all thirty at once, by date, in those four states.

## 7. Human memory and agent memory

| | Human memory | Agent memory |
|---|---|---|
| Material | continuous tone: gradients, soft focus, grain-free ink | 1-bit: screens, cells, graded type |
| Distance | optical: smaller, paler, out of focus | digital: coarser cells, eroded letters |
| Change | none. Entries are verbatim; only the focus moves | visible: every claim carries its history, density and grade move with it |
| Forgetting | never; unvisited entries are merely far | claims that go unexamined lose resolution; abandoned ones are blocks |
| Authority | hers | revisable; her countersignature turns a screen solid |
| Space | one roll through time, 2011 → 2026 | one proof per agent, ordered by confidence |

## 8. Typography

- **Book**: Newsreader (round two; Source Serif 4 is gone, so no other direction shares this
  recipe), `clamp(19px, 0.42vw + 13.6px, 25px)` / 1.56, measure 29 em (64–68 characters at every
  width tested), old-style figures, optical sizing on, first paragraph flush then 1.4 em indents,
  hung opening quotes. Night: weight 420, +0.003 em.
- **Display**: big titles are *lettered*, not set: `SCR.letter` rasterises Newsreader at a coarse
  cell and thresholds it through a screen, so a title prints at the resolution of what it names
  (the library's "Library" at the shelf's resolution, a discovery's claim at its strength, a chapter
  numeral in her blue above the column).
- **Hers**: Literata. Studio body 19 px / 1.62, measure 562 px (≈ 59 characters), blue-black.
  Margin notes italic 14.5 px / 1.45 in pen blue.
- **Machines**: Redaction (a Century-like serif issued in seven grades of rasterisation). Their long
  prose has its own printed form (round two): umber ink (`--mk`, never the book's carbon), every
  line underscored in the agent's own screen (dotted, dashed, doubled), and a 5 px screened edge at
  its left. Answers 17 px / 1.5; glosses 15.5 px; display at sizes where the grade's pixels land on device pixels
  (Redaction 50 at 20 / 40 px, Redaction 100 at 20 / 40 / 100 px, Redaction 20 at 50 / 100 px).
- **Press**: Departure Mono at exactly 11 px (and 22 px), tracking in whole pixels, capitals.
- Nothing is bold except by grade. `font-synthesis: none` everywhere.

## 9. Palette

| Role | Day ("positive") | Night ("negative") |
|---|---|---|
| Paper / ground | `#E9E9E3` proof stock | `#0F1014` |
| K: book ink | `#22232A` (12.8:1) | `#D4D1C6` bone (12.4:1) |
| H: her long text | `#18225C` blue-black | `#C9CEEE` |
| H: her marks and notes | `#2337F0` pen blue | `#8C9AFF` |
| Machine ink (screens only) | `#FF3B14` vermilion | `#FF5A30` |
| Her highlighter | `#E4E79A` flat fill (round two: lower chroma) | as a rule under the words |
| Machine prose | `#2F1F1B` umber | `#EBD3C8` |
| Quiet (small press type only) | `#62636E` | `#8A8B95` |

There are no greys and no opacity tokens in the chrome: every intermediate tone is a density of
one of these inks. Two saturated inks never share a dither. The only gradients and soft edges in
the product are on the Human Memory roll, where continuous tone is the point.

**Who resolved it, whose ink.** Round two adds one rule for pictures: a picture is printed in the ink
of whoever resolved it. The shelf, the reader and studio columns and her memory's shore are resolved
by her reading and print in her blue; an agent's picture prints in vermilion through its screen; a
discovery's band overprints each witness in its own separation.

## 10. Composition / grid

The sheet has a 30 px slug on every side. Inside it, pages are asymmetric: the measure sits left of
centre, a 270 px hand margin to its left, a wider machine margin (to 520 px) to its right, a 44 px
fore-edge at the trim. All textured elements are sized and positioned in whole device pixels; one
unit `u = round(devicePixelRatio)` device pixels is the smallest cell, so a screen is exact at
100, 125, 150 and 200 %.

## 11. Texture / material

Four threshold maps and nothing else: Bayer 8×8 (the press), a 45° clustered dot 8×8 (Claude), a
diagonal line 8×8 (Codex), a 64×64 void-and-cluster blue noise (Antigravity). They are generated
once and used three ways: as CSS mask tiles for DOM marks, as textures in the plate shader, and in
the graph. Pictures are procedural (a coast, a white-out, three "photographs") and are rendered in
a small WebGL2 layer: luminance in linear light, one sample per cell, thresholded. Her photographs
go through the same shader with the screen switched off.

## 12. Motion

- Machines move in **steps**: 12 frames a second, by threshold rank, so no pixel ever flickers.
  Development, de-rezzing, plate pulls, surface changes.
- The hand and the camera move **continuously**: scrolling, the memory roll's focus, flying the graph.
- Nothing moves in the measure unless she caused it. No loops anywhere but the developer front
  during a summons and the graph's atmosphere, which can be switched off.
- Surface changes dissolve only the outgoing page (3 frames at a 4 px cell, about 190 ms); the new page is legible at once and only its pictures develop. Two designed flights carry a thing across: spine to column, passage to cell (round two). Trimming is a 3-frame dissolve. Under `prefers-reduced-motion` every stepped animation shows its last frame.

## 13. Graph identity and honesty rule

*Rewritten in round two. The soundings are gone; they belonged to 08.*

The archive as a press proof. Under the marks lies **tone**: three density separations (the book's
things in an ordered 8×8 screen in carbon, hers in a 45° AM dot in pen blue, the machines' in a
blue-noise stipple in vermilion), each counting that hand's things and overprinted one design pixel
out of register. **Resolution is the zoom**: the tone is printed at a 6 px cell when pulled right back, 4 px at
the fitted far view, then 3, 2 and 1 px close up, and it falls back as the marks take over. At far it prints at
full strength, so the chart has the same mass of colour from across a room as the shelf. The screen anchors to the world, so it pans
as one rigid sheet.

- **Far**: the map is fitted to the free area of the sheet (below the title block, between the
  legend and the caption) so nothing is cut. Tone at full strength; ground names in pixel caps set at
  the lower edge of each ground, so the halftone's core stays whole; and **ropes**: one chain of carbon squares per pair of
  grounds, its square size counting the lines between them (the heaviest 18). Single lines are
  only the solid bridges; inferred single lines wait until mid.
- **Mid** (×1.5–×4): the ropes carry the relations, with counts at their middles; a rope prints only
  if one of its grounds is on the sheet. Single lines are only the strongest 2 % with *both* ends in
  view, plus the hovered thing's own lines.
- **Near**: single lines with both ends in view, admitted by importance as you come closer; the
  tone is at a tenth. Things on file print solid and one size up; grown things print in a 50 %
  screen. Labels carry their kind in pixel caps; a grown thing's label is in the pixel type too, and
  only things on file speak in a serif.
- **Selection** draws at most 40 of a thing's lines, taken in turn from each group of (kind ×
  destination ground), and lists the rest by kind and ground in the caption. Enter on a grown thing
  answers at the mark: GROWN · NOTHING TO OPEN.
- **Arriving**: from the reader, `G` reduces the selected words to one cell at the middle of the
  window, and the chart opens on that passage's mark at ×26 and pulls back. **Leaving**: Enter on a
  real thing develops its cell into the page.
- **Ambient** (`A`, `?ambient=1`): the chart accretes year by year; every seven seconds a real
  thing in view speaks its own words beside its mark.
- URL: `?n=` (tested at 10,000), `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`.

**Honesty rule**, printed on the chart: *Every mark is a thing and every line a relation in the
data; the tone beneath only counts them, and is printed coarser the further you stand back.* A
solid line was asserted by a book or by her; a broken line was inferred by a machine, in its screen,
with the ink share equal to its confidence. A rope counts lines. `D` lifts the tone.

## 14. Influences → principles

- **Nous Research** → decide the bit depth first; let one saturated ink replace black; print the
  provenance on the artefact. *Refused*: the anime-and-marble collage, the manifesto voice, Mac
  paint chrome.
- **Bill Atkinson / Susan Kare** → throwing information away on purpose can make a thing clearer;
  every pixel is a decision. *Refused*: icons, window furniture, any 1984.
- **Lucas Pope, *Obra Dinn*** → the pattern must be anchored to the content and stable under
  motion; step the time. *Refused*: the diegetic sepia.
- ***Redaction* (Mickel / Young, for Kaphar and Betts)** → degradation as a typographic axis: the
  same words at different fidelities, used here as a measure of belief.
- **Progressive proofs, control strips, registration and collation marks** → the working
  furniture of the press is already a complete system for separation, density and order.
  *Refused*: CMYK nostalgia, fake paper grain, misregistration as a "look".
- **Muriel Cooper, *Information Landscapes*** → focus, size and depth are information.
- **Risograph zines** → two spot inks on grey stock, never mixed in one screen.
- **Pixelfield** (`design/graphs/pixelfield`) → zoom is resolution: the chart re-prints at a finer
  cell as you come close (round two, replacing the hydrographic soundings).
- **Hydrographic charts** (from the corpus) → blank paper is a statement about the survey, not
  about the sea. An agent's proof is white where it has not read.
- **The Vilna Talmud page / glossed Bibles** → provenance by position: whose column is this.

## 15. Refusals

No CRT, scanlines, phosphor, terminal, window chrome or boot text. No pixel type in a sentence. No
texture under running text, ever; the developer front runs ahead of the words. No greys. No
opacity, blur or gradient outside Human Memory. No cards, pills, shadows, avatars, bubbles, badges
or spinners. No hue per agent. No colour used for decoration: blue is her, vermilion is them,
yellow is her highlighter. No motion that is not either hers or labelled as a step.

---

## Changes since handoff

I took this direction over with the Reader, Studio, summons, memories and discovery built, the
graph built but without its CSS, the imposition (`sheet.js`) a stub, and no shots, tour or meta.
What I changed, and why:

1. **The graph's fog became soundings (isobaths).** *(Superseded in round two: see Round two.)* The blurred density field read as a grey
   smudge, which this direction forbids (no greys, every tone a density of one ink). Quantising the
   same field into five levels and printing only the level boundaries as a dotted carbon line turns
   it into a hydrographic chart's soundings, which the corpus already supplies as a metaphor. It is
   still decoration under the honesty rule: carbon only, 2 px cell, 12 fps steps, `D` removes it.
   The legend, slug line and status messages now say SOUNDINGS instead of FOG.
2. **The graph's layout and level of detail.** Clusters collapsed into a hairball because hub nodes
   pulled them together. Each cluster is now scaled about its centroid by its size, springs act only
   inside a cluster and skip nodes of degree above 24, and edge importance is divided by hub degree.
   The level of detail is a quantile of importance that admits more edges as you come closer, plus a
   length cap so that cross-chart lines wait until you are near. It measures 240 fps (p95 4.3 ms)
   on the test machine with 6,000 nodes and 21,024 edges.
3. **The sheet (imposition) is built.** At no hash or `#sheet` the eight surfaces are imposed
   eight-up on one press sheet, the top row printed head-down as on a sheet that will be folded.
   Each page is drawn from the real data (actual spines, chapters, graph positions) through the same
   K/H/screen rules, at a 2 px cell that develops to 1 px on hover. The plate pullers and `P`
   progressive work on it, so the sheet can be shown one separation at a time.
4. **Discovery quote marks became corner crop marks.** Vertical bars at either end of a quoted
   phrase read as text carets. Two small corner marks, like a crop mark around an image, say "this
   span is cited" without looking like a cursor.
5. **A dismissed discovery is a blind impression.** The handoff left the dismissed plates as empty
   outlined boxes, which looked broken. "The ink is taken off" now means literally that: the type is
   still bitten into the sheet but uninked, as a blind emboss (a one-unit light and dark edge). This
   is the only shadow in the product, and it is a printing process, not an elevation effect.
6. **Small fixes.** The graph caption printed "null"; a contested summons left her line selected
   in yellow; Codex counted the wrong word when the term in the prompt was not in the chapter; at
   1440 px wide her notebook headings in the Studio margin ran into the measure (they now wrap) and
   the galley caption was clipped (shortened).

## What is unresolved (round one; the current list is under Round two)

- **The selected graph is busy.** Selecting a hub like *Whiteness* prints all 282 of its lines and
  up to 36 labels. It is a good burst, but the labels collide at the edges and some are clipped by
  the frame. A label solver that respects the frame, and fewer labels for hubs, would help.
- **Near zoom on the graph is sparse rather than rich.** The length cap and quantile thin the
  middle distance well, but close up there are fewer passage openings than I wanted.
- **Agents' prose is fixed.** Summons replay prepared answers from the corpus (with Codex's counts
  actually computed). Nothing here talks to a model; the grading of the type by confidence is real,
  the answers are not generated.
- **The sheet thumbnails are coarse at 1440.** At small viewports the imposed pages are close to
  diagrams. They are honest about it (they are proofs), but the Studio and Reader pages read mainly
  as bars.
- **Mobile and touch are not designed.** The direction assumes a keyboard and a pointer.
- **Accessibility of the screens.** Provenance survives greyscale and colour-blindness (it is by
  texture, not hue), but the dither textures have no text alternative beyond the press labels.

## Round two

Eight critics and a creative director's note. The note's charge was that my own concept images in
`design/mockups/01-dither/` were far braver than the build. I went back to them. The organising idea
of this round is one rule: **every route is one dithered picture at scale, printed in the ink of
whoever resolved it.** Her reading resolves the shelf, the reader and studio columns and her
memory's shore, so they print in pen blue. An agent's memory prints in vermilion through its own
screen. A discovery overprints its witnesses as separations, out of register until she keeps it.
The sibling `10-chroma` owns saturated grounds; this stays the press sheet: paper, separations,
registration, overprint.

### What changed, and why

1. **A picture at scale on every route, in a saturated ink.**
   - **Library:** the coast and spines are now pen blue. "Library" is lettered in bitmap at the
     shelf's own resolution, and the caption says so: THE PICTURE IS 62% RESOLVED · THE TITLE TOO.
   - **Reader and Studio:** a full-height picture column at the left, with the chapter numeral in
     bitmap above it. It shows the whale (a new procedural plate) in Moby-Dick and the coast
     elsewhere. Rows above the reading line print at the cell of her knowledge; rows below print
     coarser. The picture resolves as she reads, but the text never does.
   - **Human memory:** one continuous-tone shore in her blue fills the window and pans with the year
     as you move through time. The entries are prints laid on it.
   - **Agent memory:** one vermilion picture in the agent's own screen. Its density is the mean
     confidence of all it holds, and its cell is the median staleness. The agent's name is
     overprinted in carbon.
   - **Discovery:**
     - the claim is lettered in vermilion at the resolution of its strength (cell 2 at ≥ .9,
       cell 5 below .55);
     - the witnesses are one band of overprinted separations (multiply), misregistered until kept;
     - a dismissed claim prints at a tenth of the ink.
2. **Legible first.** The whole-page entry proof is gone. Only the outgoing page dissolves (three
   frames, about 190 ms). The new page arrives at final resolution, and only its pictures develop
   (16 → 8 → 4 → its cell, at 12 fps). Under `prefers-reduced-motion`, every stepped animation
   jumps to its last frame.
   - The first render used to compile one huge shader, which blocked the main thread for about
     3 s on ANGLE. Each scene now compiles as its own program, in parallel at boot
     (`KHR_parallel_shader_compile`), and the column waits for its scene to be ready.
3. **The long answer has its own printed form.**
   - Agent prose is set in umber (`#2F1F1B`, never the book's carbon), and every line is
     underscored in the agent's own screen: Claude dotted, Codex dashed, Antigravity doubled.
   - A 5 px screened edge runs down its left.
   - The same form applies to discovery theses and explanations and to agent-memory claims.
   - Nothing is in a box.
4. **Kept answers survive navigation.** A kept or contested gloss writes a record to session state.
   The reader and studio reprint it from that record wherever its passage is. Discovery verdicts,
   her notes and plates are saved too.
5. **The graph** (section 13, rewritten).
   - The hydrographic soundings are gone; they belong to 08.
   - In their place, three density separations are overprinted, and their cell is the zoom
     (pixelfield's "zoom is resolution").
   - Ropes of squares carry the relations between grounds from far to mid zoom.
   - A single line prints only when both its ends are in view, plus the hovered thing's lines.
   - A hub is capped at 40 lines, drawn one from each group in turn, with the rest listed.
   - Real and grown things are told apart at the mark, and Enter on a grown thing answers at the
     mark.
   - Ambient mode shows real quotations; the URL takes parameters; the honesty rule is one sentence
     on the sheet.
6. **Two designed transitions.**
   - **Spine to column:** Enter on a book carries the spine across the window, and it lands as the
     reader's picture column and develops there.
   - **Passage to cell:** `G` reduces the selected words to one cell at the middle of the window,
     which is exactly where the chart opens on that passage's mark at ×26, before it pulls back.
   - Both take 6 steps at 12 fps (500 ms) plus a 190 ms dissolve. Any key or press cuts them short
     (`SCR.steps` stops when its frame function returns false). Under reduced motion they jump.
7. **Type.** The book moved from Source Serif 4 to **Newsreader**, so no other direction shares the
   recipe.
   - Size: `clamp(19px, 0.42vw + 13.6px, 25px)` / 1.56, at a 29 em measure. That gives 64–68
     characters per line from 1280 to 2560, and the type now grows on large displays.
   - The Studio follows at 0.94 of the size. Big titles are lettered with `SCR.letter`.
8. **Studies used.**
   - Motion study 08's hyperfocus timing in the Studio: typing recedes everything but the measure to
     22 % in 170 ms; it holds 1.2 s and returns over 2.7 s.
   - Smart quotes, en and em dashes and the ellipsis are converted as she types.
9. **The sheet** is redrawn to match: a blue shelf with its lettered title, the reader and studio
   columns, the shore under her memory, the agent's picture, the discovery band, and ropes on the
   chart.

### Each Must, and my answer

| Must (review) | Answer |
|---|---|
| One picture at scale per route in a saturated ink (01) | **Fixed.** Every route except the sheet now carries one, in pen blue or vermilion. |
| Entry proof off the text; ≤ 300 ms; honour reduced motion (02) | **Fixed.** Only the outgoing page dissolves (about 190 ms). Text is final on first paint; reduced motion jumps. |
| Render kept glosses on remount (03a) | **Fixed.** Records in session state are reprinted in the reader and studio (shot 12). |
| Reset trim on route change; never trim outside reader and studio (03a) | **Fixed.** `PP.trim` returns unless the route is reader, studio or graph (the graph's ambient mode trims); the router clears it on every change. |
| Enter in agent memory opens, not toggles (03a) | **Fixed.** Enter opens the row; on an open row it follows the first piece of evidence or says NO EVIDENCE ON FILE. |
| Ladder labels at 1280×800 (03a) | **Fixed.** Each label has a full and a short form (HUMAN MEMORY → HERS), switched by height. |
| Move the machine margin under the measure below about 1400 px, not delete it (03a) | **Fixed differently.** It is never deleted. Below 1500 px it narrows (320, then 250 px) and keeps its place beside the measure. Position is provenance in this direction (whose column), so I would rather narrow it than move it under her measure. |
| Agent prose in a machine regime, including discovery theses and explanations (04) | **Fixed.** Umber, screened underscore per agent, screened left edge (shots 10, 19, 21). |
| Graph: aggregates between far and near; no hairball (05b) | **Fixed.** Ropes per pair of grounds; single lines only with both ends in view; the tone falls back near (shots 24–26, 30). |
| Graph: real versus grown at the mark; Enter on a grown node answers (05b) | **Fixed.** Solid and one size up, or a 50 % screen; a slug at the mark (shot 28). |
| Brief: a hub draws at most about 40 edges, grouped, the rest listed | **Fixed** (shot 27: 418 lines, 40 drawn). |
| Brief: enter from where you were; leave by falling into a page | **Fixed.** `G` from the reader; Enter develops the cell into its page. |
| Brief: ambient captions with real quotes | **Fixed** (shot 29). |
| Brief: `?n= ?zoom= ?focus= ?ambient= ?hud=0`, tested at 10,000 | **Fixed** (shot 30; 240 fps at 6,000). |
| Brief: nothing read below 13 px | **Declined for the press type only.** Departure Mono stays at its native 11 px grid, because any other size breaks its pixels across device pixels. It is used only for labels, which repeat what the page already says in text at 13 px or more. Everything else read is 13 px or more. |

### What is still weak

- **The pictures are procedural.** The whale, the coast and the ledger are shader scenes. At display
  size, the mockups' photographic dither is richer than anything I can paint in a fragment
  shader. Real archival photographs (her three are described in the corpus) would raise every
  route.
- **The agent pictures are small.** In a 330 px sidebar the AM dot carries the picture only just.
  The mockup's scale (half the window) would need a different agent-memory layout.
- **Near zoom on the chart** still has a faint 1 px tone over dense grounds. It is better than the
  old felt but not yet the clean particle field of pixelfield.
- **The machine margin at 1280** is narrow (250 px); its header lines now wrap instead of clipping.
- **The transitions are made of steps, not tweens,** by rule (machines step). At 12 fps the spine
  flight reads as six positions; that is intended, but it is not smooth.
- **Second review, fixed:** the ground names on the chart now go through a declutter pass. Each
  ground's core is reserved, then the largest ground first tries eight positions just outside its
  own edge, at three distances, so every ground is named and no two names overlap. The summons
  footer wraps instead of being cut at the right edge.
- **Unused treasure I did not take:** the hydrographic notation of doubt (it belongs to the chart's
  world, which I gave up) and "answer condenses from marks".

## How to drive the prototype

Serve the repository root with any static server (fonts load from `/design/shared/fonts/`) and open
`/design/directions/01-dither/index.html`; for example the server in
`design/tools/static.mjs` (or use `node design/tools/shot.mjs` for screenshots). No build.

- **Anywhere:** `1`–`8` go to the eight surfaces (the collation ladder on the left); `0` or `` ` ``
  returns to the sheet; `V` switches day/night (positive/negative); `P` runs a progressive proof
  (each separation alone, then together); `K H CL CX AG` in the control strip pull a plate off;
  `T` trims the furniture; `?` lists keys; `Esc` steps back.
- **Library:** `←`/`→` along the shelf (each spine develops as you reach it); `A U W K` re-stand by
  acquired, author, written, known; `Enter` opens the book and carries its spine to the reader's column.
- **Reader:** select text, then `@` summon, `N` note (type, `Enter`), `H` highlight, `G` reduces the
  passage to its cell on the chart. `[` `]` change the book on the desk. The fore-edge on the right is the
  scrollbar and a map of everyone's marks.
- **Summons (`#summon`):** replays a Claude summons; the answer develops coarse-to-fine. When it is
  pulled: `Enter` keeps, `C` contests (type your line, `Enter`), `X` kills. `Space` skips developing.
- **Studio:** `I` or `Enter` puts the caret in the chapter; type; `@` summons an agent to the
  sentence at the caret (type e.g. `codex how many times does unlit appear`, `Enter`);
  `Ctrl+Enter` commits; `[` `]` change chapter.
- **Human memory:** `←`/`→` or the wheel through time; `[` `]` by year; `Home`/`End`; `Enter` opens
  a link.
- **Agent memory:** `Tab` cycles Claude, Codex, Antigravity; `H U I R` change drawer; `J`/`K` move;
  `Enter` opens the evidence.
- **Discovery:** `←`/`→` through the register; `K` keep, `C` contest, `X` dismiss, `R` restore,
  `N` next new; click a plate to go to its page.
- **Graph:** drag to pan, wheel to zoom, click a thing, `Enter` opens it (a grown thing says so), `F`
  fits, `D` lifts the tone, `A` ambient, arrows and `+`/`-` move the camera. URL: `?n=10000`,
  `?zoom=far|mid|near`, `?focus=w-moby-dick`, `?ambient=1`, `?hud=0` (before the `#graph`).
- **Tour:** `node design/tools/shot.mjs design/directions/01-dither/index.html - --steps design/directions/01-dither/shots/tour.json`
  re-shoots every frame in `shots/` from cold loads.
