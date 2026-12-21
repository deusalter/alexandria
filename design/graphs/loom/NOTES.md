# The Concordance Loom: working notes

Model: `claude-opus-5-5`

## Concept (written first)

The archive is a woven cloth, not a cloud. Every book, manuscript, motif, notebook and agent
memory is a **warp**: a thread running the length of the cloth, carrying its passages, chapters
and entries in reading or date order as small knots (khipu-like records). Every real relationship
is a **weft**: a dyed thread that leaves one knot, passes over and under the warps between, and
arrives at another knot. The rows are aligned like a canon table: passages that speak to each other
are pulled level, so a relation is mostly a straight pass across the cloth. From far away the
pattern *is* the structure. You see dyed stripes where a motif's books sit side by side, plain dark
ground where nothing connects, and a heading band at the top where book meets book and motif meets
motif. Up close the threads have twist, sheen and shadow.

What should make someone stop is the moment the whole archive reads as one real-looking textile.
Then, on a click, a single thread is pulled: its warp lifts and its wefts go taut across the cloth.

## Technique

- **Renderer**: raw WebGL2, ES modules, no build. All geometry is instanced: warps, wefts
  (three instance classes by segment count, with paths evaluated in the vertex shader from the
  endpoints, mode and fan offsets), knots, and a full-screen procedural ground.
- **Weave depth**: each fragment writes `gl_FragDepth` from a thread *height*, so over/under is
  decided per pixel by real depth. The ground weave is a procedural plain weave, and warps dip
  under its picks. Each kind of relation is woven in its own structure: echoes 1/1 plain, cites
  2/2 twill, recalls 3/1, drafts 1/3, bridges 5/1 floats (couched where they are long), and wrote
  2/1. That makes kinds legible by texture as well as by dye.
- **Shading**: a Kajiya-Kay/Blinn hybrid along the thread tangent, plus ply twist and fibre noise
  band-limited to pixel size so it never shimmers. Rendering is HDR into a 4x MSAA RGBA16F target
  with alpha-to-coverage for sub-pixel threads. A post pass derives height-based ambient occlusion
  at crossings and a raking-light shadow march from a height buffer, then adds a soft light pool,
  ACES tone mapping, vignette and grain.
- **Layout (`layout.js`, about 80-110 ms at 5k)**: clusters ordered by a linear-arrangement swap
  search that minimises total pass length. Warps within a cluster are placed by barycentre plus
  adjacent swaps. Long books split into several adjacent ends. Rows come from iterative neighbour
  averaging with a pull toward the date axis, then quantile equalisation and isotonic regression
  (PAV) with a minimum gap, so each warp's order is preserved exactly. Wefts route as
  **staircases** that climb in the gaps between knots and keep their horizontal floats level.
  Passes between regions travel on the reverse of the cloth and surface near their ends, which is
  how real brocade carries long floats. Edges between books or motifs are interval-packed into the
  heading band above the cloth.
- **Dye mask**: a texture of knot positions per warp. Warps are space-dyed only where they carry
  something, so the dye pattern at far zoom is literally the density of entries.
- **Camera**: exponential smoothing, inertial pan, zoom anchored at the cursor, and van Wijk
  smooth-optimal fly-to. `T` adds a slight conservator's tilt; the perspective is inverted for
  picking.

## Honesty rule

> Reserved for data: every dyed weft, every float and brocade (gold or silver couching), every
> knot, and every dyed span of a warp. Decoration: the undyed ground weave, fringe, reed and
> shuttle, thread slack and sway, fibre and ply texture, the moving raking light and light pool,
> grain, and the convention that long passes travel on the reverse. `D` removes all of it.

The rule is stated in the legend (`L`). With decoration off, every relation is drawn on the face,
untwisted and evenly lit (`shots/06-decoration-off.png`). Inferred relations are dyed in the colour
of the agent that proposed them and woven as **ikat**. The lower the stated confidence, the more
the dye bleeds and breaks into undyed gaps, so a 0.4 link visibly looks less certain than a 0.9
one. Bridges she made or sealed are gold-wrapped. Bridges an agent only proposed are silver.

## Fibres and dyes (legend mapping)

| relation | fibre / dye | | provenance (knots) | fibre / dye |
|---|---|---|---|---|
| echoes | madder | | the book's words | bleached linen |
| cites | indigo | | hers (and letters) | gold-wrapped silk |
| recalls | weld | | Claude | safflower |
| drafts | cochineal | | Codex | verdigris |
| inferred | agent dye, ikat | | Antigravity | logwood |
| bridges | gold / silver couching | | | |
| wrote | undyed silk | | | |

Motif warps take their own dyes (Whiteness bleached linen, Tides woad, Lighthouses saffron, The
art of memory kermes, and so on). Two grounds: dark walnut (default) and linen (`G` or
`?ground=linen`).

## Semantic zoom

1. **Far, the pattern**: wefts take the dye of their source region, so the cloth reads as motif
   stripes. Region names are woven as vertical Jacquard labels in the heading. There is a year ruler
   down the left, fringe and reed at the fell, and the ground is band-limited to an even tone.
2. **Mid, the threading chart**: wefts cross-fade to their *kind* dyes. Region names fade out and
   each warp is labelled along its length, rotated like a threading draft.
3. **Near, single crossings**: the real plain-weave ground, over/under at every crossing, and
   knots shaped by type (long knot for a memory, figure-eight for a scene, pendant for a note,
   diamond for a hypothesis). Knot labels are decluttered by screen-space occupancy and kept stable
   by priority.

Every step is a smooth cross-fade driven by `log2(zoom)`, not a hard switch.

Selecting (click, Enter in search, or `?focus=`) pulls the thread. Its warp lifts, every adjacent
weft goes taut and rises to the face, neighbours brighten and the rest of the cloth dims. The node's
real text appears on a sewn-in linen label whose stitch colour is its provenance.

## Ambient (`A` or `?ambient=1`)

The chrome hides. The camera runs an endless sequence of legs, each planned from the current pose:
travelling along a real weft from knot to knot, reading down a warp, pulling back to the whole cloth,
or following the shuttle at the fell (the recent end). Between legs it smoothly re-plans, so there
is no loop seam. Captions fade in: the real quote of the knot being passed, or the region name and
its gloss. The raking light crosses slowly, and the cloth advances on the loom as the shuttle
throws and the reed beats. Any key or pointer returns control, and a key press in ambient only
wakes the view.

## Controls

| | |
|---|---|
| drag / wheel / pinch | inertial pan, zoom about cursor |
| arrows, WASD (hold) | pan |
| + / - | zoom |
| 0, Home | whole cloth |
| / | find a thread (search and fly) |
| click | select (pull the thread); Esc backs out: label, then selection, then home |
| D (tap) | decoration on/off |
| A (tap) | ambient |
| L | legend / weaving draft |
| P | timing HUD |
| T | tilt |
| G | linen / walnut ground |

URL: `?n= &seed= &zoom=far|mid|near &focus=<ref or cluster name> &ambient=1 &hud=0|1 &deco=0
&ground=linen &tilt=1 &legend=1 &q=<search>`.

## Measured performance

Machine: NVIDIA RTX 6000 Ada, Chromium (Puppeteer, ANGLE/D3D11) via `design/tools/shot.mjs`, mid
zoom (the heaviest view, with the most threads on screen), 4x MSAA. Two measurements:
**frame**, the mean of `performance.now()` deltas between rAF callbacks over the last 120 frames
(shown with p95 in the `P` HUD), and **gpu**, from `EXT_disjoint_timer_query_webgl2` around the
whole frame. The tool's `--fps 4000` rAF counter agrees. Headless rAF is not vsync-capped, so fps
above 60 means headroom.

| knots | viewport | rAF avg | p95 frame | GPU time | layout |
|---|---|---|---|---|---|
| 5,000 | 1600x1000 | 221 fps | 8.3 ms | 4.2 ms | 82 ms |
| 5,000 | 2560x1440 | 93 fps | 16.6 ms | 12.1 ms | 86 ms |
| 10,000 | 1600x1000 | 95 fps | 16.6 ms | 8.9 ms | 159 ms |
| 10,000 | 2560x1440 | 106 fps | 12.6 ms | 7.8 ms | 191 ms |
| 12,000 | 1600x1000 | 91 fps | 16.7 ms | 11.3 ms | 197 ms |
| 12,000 | 2560x1440 | 135 fps | 12.5 ms | 6.9 ms | 172 ms |

The numbers are noisy from run to run (shared GPU, headless compositor), so treat them as
"comfortably above 60 with headroom" rather than as precise. JS per frame stays under 0.3 ms at
every size. The cloth carries 13.6k / 27.0k / 32.3k woven wefts at 5k / 10k / 12k. At 5k, another
3.9k relations (contains / part-of order) are carried implicitly by the warps themselves.

## Unresolved

- **Mid zoom is busy.** At the threading-chart level, kind dyes on every pass make a confetti
  texture. The structure is there, but it is not yet as calm as the far frame.
- **Silver (agent-proposed) bridges** are many and long. Even thin, they cross the whole cloth as
  hairlines at mid zoom.
- The **linen ground** works but is weaker. Light dyes (weld, bleached linen) lose contrast on it.
- With decoration off, the far view is honest but pastel-noisy, because all reverse passes come to
  the face.
- Heading band (book-to-book, motif-to-motif) is dense where Whiteness and The blank on the map
  meet.

## Next round

- Thin the mid view by weaving only the strongest kind per pair of warps as a float and
  representing the rest as a dyed stripe in the warp itself (a summary weave).
- Bundle silver bridges into couched cords by region pair, with count encoded as cord thickness.
- A proper woven *selvedge legend* (the legend as a woven sampler in the cloth itself).
- Time scrubbing: weave the cloth forward from 2011 to the fell.
- Tune a separate palette for the linen ground (darker madder and indigo, overdyed weld).

---

## Round two

The brief for this round: protect the near-zoom thread shading. The far view should read as a
hung cloth, not a bar chart. Mid zoom should aggregate instead of scattering confetti. Decoration
off should look clean. Ambient should weave. Round one is archived at
`design/archive/round1/graphs/loom/`.

### What changed and why

1. **Summary weave: aggregates between far and near.** `layout.js` now counts relations for
   every warp × row cell, split by dye. There are 12 dyes, and each one is a kind or a hand
   (`dyeIdx`).
   - A pass inside one region is deposited along its own path. A pass between regions leaves
     only a three-warp stub at each end. A loop leaves only its two ends.
   - Two textures carry the counts:
     - a fine one, holding the dominant dye, the √count, the second dye and its share;
     - a coarse one, in blocks of 4 warps × 4 rows.
   - At far and mid, the ground shader brocades each block in a weft-faced 5/1 structure. It
     uses the block's two leading dyes, alternated pick by pick. Coverage is
     `sqrt(total)/4.2`, so a block's fullness is its count.
   - Going in, single cells dissolve block by block into the fine summary. Each cell keeps its
     own kind's weave structure: plain, twill, 3/1 or 1/3. Individual wefts weave in only past
     `lz ≈ 2.4`, and then only when both ends are on screen (`uIndiv × inView`). The exceptions
     are the held knot's 40 and the pass the shuttle is laying.
   - Result: at far and mid you follow dyed blocks and stripes, not thousands of 1-px dashes.
2. **Couched cords: one bundle per pair of regions.** There are 249 cords at 5k and 383 at 10k.
   - Each inter-region pass is merged into the cord of its region pair. The cord's ends sit at
     the median warp of each region, and its row is packed so no two cords share a line.
   - A cord is two plies in its two commonest dyes. Thickness is `0.26 + 0.11·√n`, capped
     on screen at `1 + 3w` px.
   - It is couched with gold stitches if it carries any bridge she made or sealed. Otherwise it
     gets silver stitches if it carries an agent bridge.
   - At mid, a cord with neither end on screen is hidden. A cord with one end on screen is cut
     to a stub, and the stub's tip is lettered with the destination and the count, e.g.
     `← Islands · 34` (Pixelfield's idea). Weak cords fade out at mid.
   - Hovering a cord gives its count by dye.
   - This replaces round one's silver hairlines across the whole cloth.
3. **The hung cloth.** The post pass now has a drape field: two long sine folds that wander
   slowly down the warp.
   - Folds turn toward and away from the raking light (Lambert on the fold slope).
   - Silk takes a broad sheen where a fold faces the light.
   - At far zoom the cloth swings toward the hem (`uHang`): the image is displaced by the fold
     height × ramp², so the hem scallops and the horizontal lines sway.
   - The fringe and the heading band were already there. With the hem added, the far frame
     reads as a tapestry on a beam, not a chart in a box.
   - All of this is decoration and goes when D is pressed. It is far-only, so picking at mid and
     near stays exact.
4. **Decoration off is now cleaner than on.** Round one brought every reverse pass to the face
   when D was pressed, which made the cloth look like noise. Now:
   - Decoration off removes the ground picks, drape, sheen, light pool, slack and grain.
   - The summary weave, warps, cords and knots stay, at full contrast.
   - The fade takes about 0.9 s (τ = 0.22 s; 0.05 s under reduced motion), so the change is
     visible as it happens (Celestial's idea). A line at the lower right says which state you
     are in.
5. **Ambient weaves.** The fell starts at the head of an empty cloth and is beaten down season by
   season. Everything below it is bare warp, with the reed and the shuttle at the fell. The legs
   are:
   - *sweep*: stand back while the fell advances, with the years and the count woven in;
   - *lay*: fly down to the fell and follow the shuttle as it carries one real relation from
     knot to knot. The pass is raised and brightened. The caption names the year, the kind and
     the hand ("2016 · THE SHUTTLE CARRIES ECHOES · HERS"), gives a real quote from one end and
     names the two ends.
   - *whole*: the finished cloth, with its true totals;
   - *unroll*: the cloth comes off the loom, and the cycle starts again.

   Only relations with real records at both ends are laid, in fell order, so the order is the
   archive's own chronology.
6. **Leave by falling into a page.** Enter (or double-click on a knot) opens the sewn label into a
   leaf.
   - The leaf grows out of the label's own rectangle (FLIP) in 640 ms on the house settle curve
     `cubic-bezier(.16,1,.3,1)`, while the camera dives at the knot.
   - The ground is the **paper study** (`design/studies/shaders/studies/paper.js`, `safe` preset),
     mounted frozen. Stock follows provenance: laid for the library's books, wove for her pages
     and the agents' notes, as the paper study prescribes.
   - The text appears only after the paper has stopped, following the motion studies'
     "opening" rule. It is set in IM Fell DW Pica at 19 px on a 34 em measure (about 66
     characters).
   - The leaf lists every relation grouped by kind, up to 40.
   - Esc, Backspace or a click outside the leaf returns in 380 ms: the way back is quicker, as
     in motion study 09. Reduced motion makes both directions instant.
7. **Real and generated are told apart at mark level.** A generated knot is a hollow, undyed loop.
   A real knot is solid, in its provenance fibre.
   - The tooltip says "generated (no record behind it)".
   - Enter on a generated knot answers honestly. The page says there is no page behind it and
     why it exists, then lists the real records it is tied to.
   - "Real" now means `index < graph.stats.real`, not `node.ref`. An early build of this round
     treated the shelf's authors as generated, because they have no ref.
8. **Hub selection is capped at 40.** `planRelations` groups a knot's relations by kind ×
   destination warp and takes them round-robin until 40 are chosen. Those 40 are pulled taut
   and the others stay in the cloth. The label and the page letter each relation (Neural's
   idea):
   - direction, the other end and the hand;
   - the confidence, for an inference;
   - "and 91 more across 17 warps" for each group cut short;
   - "40 of 365 drawn in the cloth".
9. **Enter from where you were.** `?focus=<id>` with no `zoom` opens on the knot itself (z × 22),
   selects it, then pulls back to see its threads (z × 7) after 1.3 s.
10. **Type and chrome.**
    - Region names are no longer vertical Fraktur. They are the label set's roman (EB Garamond
      small caps, 15 px), set on a 42° slant like ledger column heads.
    - At mid and near they become running heads over their regions.
    - The honesty rule sits under the masthead in one sentence. The masthead no longer fades as
      you zoom in, and a scrim keeps labels from running under it.
    - There is a zoom ceiling (fit × 36).
    - `?n=` above 12,000 says so in the count line instead of clamping silently.
    - The legend now has the cords, the summary weave and the hollow loop.

### The Musts

| Must (05a) | Answer |
|---|---|
| At mid zoom, weave only the strongest relation per warp pair as a float and carry the rest as a stripe in the warp (summary weave). | **Done, in a stronger form.** At mid nothing is drawn per pair any more. Every warp × row cell carries its relations as brocade in its two leading dyes, in 4×4 blocks whose fullness is the count. Pairs across regions go into cords. Single floats come back only near, and only when both ends are visible. |
| Make D show the summary weave, not every pass. | **Done.** D removes the ground and the light and leaves the summary weave, cords, warps and knots. Round one's reverse passes are gone. |
| Replace the vertical Fraktur with the roman of the label set, or set it horizontally on a slant. | **Done, both.** Roman small caps on a 42° slant in the far view, and horizontal running heads at mid and near. Fraktur is no longer used anywhere. |

The Shoulds are done as well:
- Ambient legs are mostly near and follow one real pass knot to knot.
- The silver bridges are couched cords by region pair.
- Worth-exploring: the far textile has drape, sheen, a scalloped hem and fringe. The *perspective*
  part was not done. Tilt (`T`) already gives a perspective view on demand, and a permanent one
  would make picking and the DOM labels less exact at far.

### Verified, and how

- Every render was made with `design/tools/shot.mjs` (Chromium, RTX 6000 Ada).
  - The far view was checked at 1440×900, 1600×1000 and 2560×1440.
  - Mid and near were checked at 1600×1000 and 2560×1440.
- `shots/tour.json` runs clean, with zero page errors and exit code 0. It covers:
  - zoom, pan and hover;
  - selecting a knot, opening its page with Enter and leaving with Esc;
  - the generated-knot page;
  - search, then the Moby-Dick hub (40 of 365 drawn);
  - D off and on, the legend, then ambient and waking from it.
- `?n=10000` renders at full speed. `?n=20000` gives 12,000 knots, and the count line says so.
- Timing comes from the P HUD (EXT_disjoint_timer_query_webgl2) plus `--fps 3000`, with an
  uncapped rAF:

| Size | View | Viewport | Speed | GPU per frame |
|---|---|---|---|---|
| 5k | far | 1600×1000 | 237 fps | 2.1 ms |
| 5k | mid | 1600×1000 | 238 fps | 2.9 ms |
| 5k | near | 2560×1440 | 188 fps | 4.6 ms |
| 10k | far | 2560×1440 | 163 fps | 6.4 ms |
| 10k | mid | 2560×1440 | 240 fps | 3.3 ms |
| 10k | near | 1600×1000 | 238 fps | 3.5 ms |

  The worst p95 frame time was 12.3 ms. Layout takes 170–450 ms.

### Still weak

- **The far palette is still broad.** There are twelve dyes, and madder dominates the cloth in
  2020–2026. The blocks read as a woven pattern, but not yet as calm as the 07 mockup's
  three-colour restraint. A dyer's limit is the next step: at far, fold the agents' three dyes
  into one "inferred" dye.
- **Mid zoom in the dense years** (2022–26) is still busy where many cords run level. They are
  thin and lettered, but a dozen bands in one screen is a lot.
- The **drape** is a post-pass displacement, so DOM labels do not sway with the hem. It is only
  a few pixels, and only far.
- Near-zoom labels can crowd in the densest columns (Unlit Coast scenes); they are decluttered
  only by spacing.
- The **linen ground** still needs its own palette.
