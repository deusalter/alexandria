# Neural — *Textura de una mente*

Model: `claude-opus-5-5`. Open `index.html` (default `?n=5000`); ambient at `index.html?ambient=1`.
Round two changes are summarised in **Round two** at the end; the sections in between describe the
current state.

## Concept

A plate from a histology monograph of about 1899, drawn the way Cajal drew: warm rag paper, a
transverse section through one whole mind, stained by the black reaction. Each of Ines Varley's
motifs is a **nucleus** of tissue (the three largest are curved **cortical bands**), and inside a
nucleus the cells are laminated by kind: great hubs deepest, then works and authors, a dense granular
layer of passages, scenes and characters, memories, her notes, and at the rim the agents' material.
Cell bodies take their shape from their type (pyramidal = work, stellate = note, granule = passage,
bipolar = memory, unipolar = scene, ring = character, ghost = hypothesis, Purkinje-like for the most connected 0.6% of cells, never fewer than 36 relations). Every relation is a fibre that leaves one soma and grows to another, ending in a
bouton. Fibres between nuclei gather into **fascicles** that run through the white matter as tracts.
The rare `bridges` (agent-found discoveries) are golden commissures that arch across the section.

Far, it is a stained section: ochre washes with dried tide-lines, stippled tissue tone, dark tracts,
names in small capitals, and lettered hubs keyed in the figure caption. Near, it is a lettered
monograph figure: single cells, their arbours and boutons, labels in the hand that made them, and
a numbered figure on a leaf of text for the cell you hold.

The three largest nuclei are each ruled by a **great cell**: Moby-Dick (365 relations), Salt (162) and
Existence doubtful (132). Each one is drawn as a single trunk rising from a heavy flask-shaped soma
into a branching crown that reaches every one of its targets. These few monumental neurons stand
against fine tissue, as in Cajal's pyramidal and Purkinje plates. Between the section and the
figure, a nucleus opens into **lobes** (sub-nuclei grown round its own most-connected works), and a
declared **Golgi impregnation** stains only some arbours, so the middle level shows structure.

The spectacle is growth. You open on the record you last read; the stain grows outward from that
nucleus while the camera pulls back to the whole section. In ambient mode a carmine impulse travels
along real fibres from cell to cell, and each nucleus it enters is re-inked over a pencil
under-drawing.

## Technique

Plain WebGL2, no libraries, no build. `js/build.js` makes the world on the CPU (5k: about 0.6 s in
Node and 1.1 s in the browser; 10k: about 1.0 s in Node and 2.1 s in the browser). `js/render.js` draws it in six passes. `js/main.js` handles
camera, labels, the panels, search and ambient mode.

- **Layout.** Clusters are placed as discs or bands (top three by size), with radial laminae set
  by type, golden-ratio radial fractions, 5 rounds of barycentric angular ordering (so linked cells
  sit near each other in a layer), and collision relaxation with anisotropic gravity, which gives
  the section its landscape shape.
- **Arbours (intra-nucleus edges).** Edges are grouped by their higher-degree endpoint. Each group
  is split by angle into k primary dendrites, which split recursively at the largest angular gap.
  Branch points are shared, so sibling fibres run in parallel lanes before diverging. Every leaf
  ends on its own real target.
- **White matter (inter-nucleus edges).** Brute-force Delaunay triangulation of the nucleus
  centroids gives junctions on Delaunay edges and chiasms in triangles. Routes are found with
  Dijkstra, which may not pass through other nuclei, over 5 rounds where heavily used routes get
  cheaper (`len·pen/(1+0.55√traffic)`). That pulls separate pair-tracts into shared fascicles.
  Lanes are ordered per segment by side, so fibres do not cross inside a bundle. Bridges are
  separate arcs bent away from the centre of the section.
- **Polylines on the GPU.** Every fibre is resampled at a fixed step (3 units in arbours, 7 in
  tracts) with a small world-noise wiggle. Samples go into an RGBA32F texture (x, y, lane spacing,
  edge id), with two more textures for per-edge and per-node data. A single attribute-less
  `drawArrays(TRIANGLES)` call draws all fibre segments, reading samples by `texelFetch` and
  building miter joins in the vertex shader. Segments where the edge id changes are made
  degenerate. 5k uses 664k samples; 10k uses 1.59M.
- **Ink, not alpha.** Fibres are drawn with absorbance blending
  (`blendFunc(ZERO, ONE_MINUS_SRC_COLOR)`), so ink is subtracted from paper and overlaps darken the
  way stained tissue does. Fibre width grows with `zoom^0.3` while lane spacing grows linearly, so
  fascicles open into individual fibres as you zoom in. Bundle tone is normalised by local fibre
  depth, so a 300-fibre tract does not turn into a black rope.
- **Growth.** Each edge stores a delay (Dijkstra arc distance from its nucleus's hub over
  intra-nucleus fibres) and a duration. The fragment shader reveals each fibre by arc length, up to
  a moving front marked by a growth cone. Per-nucleus `uStart[32]` and `uRedraw[32]` uniforms let
  ambient mode regrow one region with a pencil under-drawing beyond the front.
- **Ground.** A quarter-resolution RGBA16F density splat (two Gaussian scales) drives the paper
  pass: an ochre wash that follows real cell density, a tide-line at the wash edge, and two
  octaves of stipple anchored to world space whose presence is the local cell density. Paper
  mottling and wash granulation are decoration.
- **Somata** are instanced quads with a per-type SDF, counterstained (violet, blue or eosin) when
  an agent made the cell. Terminals (boutons at targets; growth cones at fronts) are a separate
  instanced pass. A composite pass adds the vignette and, in dark field, maps absorbance to a
  silver-gold glow on black.
- **Labels** are DOM elements on a 64-px declutter grid, with hysteresis and priority by degree.
  Nucleus names are placed by candidate search (below/above/right/left; outer/inner for bands),
  avoiding other bodies and the frame. The plate's own lettering and any open leaf reserve their
  space first. Text is knocked out of the drawing with `-webkit-text-stroke` in paper colour.
- **Camera.** Zoom is smoothed in log space about the cursor, pan has inertia, and fly-to uses
  van Wijk–Nuij smooth zoom-pan. Picking uses a uniform grid.

## Honesty rule

This sentence is printed on the plate, under the title:

> Every fibre that ends on a cell is a real relation: inked where a book or Ines made it, pencilled
> where an agent inferred it, more broken the less it is sure. The rest is the draughtsman's hand;
> d takes it away.

Tone and wash are where the cells are; the legend (`L`) says so.

What follows from this:
- **Ink.** Book-made edges are black reaction. Ines's own are iron-gall sepia. Agent-made edges
  (non-inferred) are inked in the agent's stain: Claude violet, Codex blue, Antigravity eosin.
  `inferred` edges are graphite under-drawing, tinted by agent. The pencil is dotted with duty
  `mix(0.16, 0.97, confidence)`, so a confidence-0.3 inference is a broken row of graphite dots
  and a 0.9 one is almost continuous. `echoes`/`recalls`/`drafts` are varicose (beaded).
  `contains`/`wrote` are heavy; `cites`/`annotates` are fine. `bridges` are gold commissures.
- **Shape and position.** Soma shape = node type, soma size = degree, and the counterstain =
  agent authorship. Depth inside a nucleus = node type (the legend says so). Nearness between
  nuclei is not a relation; only fibres are.
- **Ground.** Wash, tide-line and stipple density are smoothed real cell density.
- **Decoration (removed by `D`):** unterminated fine spines on larger somata (they end nowhere,
  so they cannot be mistaken for fibres), growth cones and the growth animation itself, wet-ink
  darkening, the ambient pencil re-inking, paper grain, mottling and wash granulation. Shot
  `06-decoration-off.png` shows the plate with only data left.
- Synthetic nodes beyond the real corpus say so in their leaf ("A synthetic specimen grown around
  the real corpus: its label is plausible, not true, and there is no text behind it."). Real nodes show their real text and provenance.
- **Real versus generated at mark level.** The 742 real records are nucleated somata: a pale
  nucleus with a dark nucleolus, drawn at full ink. Generated cells are solid and paler. Pressing
  Enter on a generated cell gives an answer, not silence: "A generated cell: grown to fill out the
  tissue, it has no record behind it, so there is no page to open."
- **Golgi.** At middle zoom the unstained arbours are drawn at 9% tone, never removed. Hovering a
  cell stains its arbour fully. The stained fraction and the rule are printed on the plate
  (bottom left), with the exact count of fibres that take the stain.

## Semantic zoom

Zoom is in px per world unit. The fit zoom at 5k and 1600×1000 is about 0.55. Zoom is clamped at
10 px/u, about 1.5× the figure threshold.

1. **Section (far, up to ~1.15× fit).** Nucleus names in small capitals (fading from 1.6× to 3×
   fit). Hubs and great cells carry only a letter, keyed in the Fig. 1 caption. Washes with
   tide-lines, stipple. Fascicles read as solid tracts. The great cells' trunks and crowns are the
   largest marks on the plate.
2. **Lobes (middle, ~1.15× fit to ~4.2 px/u).** Each nucleus opens into its lobes. The names
   (`lob. Arthur Gordon Pym`) are set in italic under each lobe. A lobe head that is already named
   keeps only its letter. Small lobe fascicles join the lobes. The Golgi stain ramps in from 1.15×
   to 1.8× fit: every great cell, each nucleus's chief cell, every tract and every lobe fascicle
   of four or more fibres is stained, plus one arbour in eight (a fixed hash of the anchor cell).
   Everything else is 9% tone. The Fig. 1 caption fades out between 1.2× and 1.45× fit, and the
   stain note takes its place.
3. **Figure (near, above ~4.2 px/u).** The stain returns to full by 6.5 px/u. Individual fibres
   with beads and pencil dots are legible. Labels are in the maker's hand: Ines's in sepia roman,
   books in italic, authors and characters in small caps, agents' in a pencil script tinted by
   agent. There are 55 labels below 4 px/u and up to 140 above. Selecting a cell opens its leaf
   ("Fig. n").

All transitions are continuous functions of zoom (smoothsteps), so levels cross-fade.

## Ambient

`A` or `?ambient=1`. The chrome is hidden. The camera dives to a real cell. From there each leg is
one real edge: a carmine impulse with a lit trail travels the fibre's actual polyline (sampled from
the same sample texture the GPU draws), and the camera rides it. On arrival it dwells a few seconds
and picks the next fibre leaving that cell, preferring real records. Every sixth leg pulls back to
the whole section and dives somewhere far.

Each arrival sets a caption that states the relation followed ("from Moby-Dick · ch. 49 ¶27 within
the nucleus, along a relation of echoes in her hand, to Remarks on Colour · p. 212"). Sometimes it
sets a real quotation from the cell reached instead. Entering a new nucleus raises the plate number
and re-inks that nucleus over a pencil under-drawing.

The impulse is drawn in a second pass with ordinary alpha over that one edge, so it stays visible
even inside a black great-cell trunk. Any key, pointer or wheel input returns control.

## Controls

| key | action |
|---|---|
| drag, wheel / pinch | pan (inertial), zoom about cursor |
| arrows, **W/S** (up/down), **Q/E** (left/right) | pan. A and D are taken by ambient and decoration, so WASD is W/S + Q/E here |
| `+` / `-` | zoom |
| `0` / Home | whole section |
| `/` | seek a cell or nucleus, then fly there |
| Esc | close the page, then search, then legend, then deselect, then back to the whole section |
| click | select (holds the carmine neighbourhood; opens its leaf); hover previews |
| Enter | open the held cell's page (a real record), or be told a generated cell has none |
| `D` | decoration on/off; switching off first flashes what is leaving in carmine (0.86 s) |
| `L` | explanation of the plate (legend + honesty rule) |
| `N` | dark field |
| `A` | ambient |
| `G` | regrow the plate |
| `P` | timing HUD |

URL: `?n=` (clamped to 500–12 000; asking for more says so on the plate), `?seed=`,
`?zoom=far|mid|near`, `?focus=<node id / ref / nucleus name>`, `?ambient=1`, `?hud=0|1`,
`?dark=1`, `?decor=0`, `?grow=0`, `?from=<node id>` (the record to open on; the default is her most
recent dated record), `?intro=0` (skip the opening pull-back), and `?view=x,y,zoom` (an exact
camera, for shots).

## Measured performance

Method: headless Edge (Chromium, GPU-accelerated) on an NVIDIA RTX 6000 Ada, driven by
`design/tools/shot.mjs`. GPU time comes from `EXT_disjoint_timer_query_webgl2` around all passes
(EMA, shown in the `P` HUD). Frame times come from rAF deltas; this machine caps rAF at 240 Hz,
so frame time is pinned at about 4.2 ms and the GPU time is the useful number. Measured with
growth finished, at the whole section (`?zoom=far`) and the middle level (`?zoom=mid`).
Round two numbers:

| n | edges | fibre samples | build (in browser) | 1600×1000 GPU ms (far / mid) | 2560×1440 GPU ms (far / mid) | rAF avg fps (1600×1000 far) |
|---|---|---|---|---|---|---|
| 5 000 | 17 520 | 832 793 | ~1.1 s | 3.5 / 3.2 | 3.6 / 3.3 | 240 (cap) |
| 10 000 | 35 040 | 2 001 488 | ~2.1 s | 6.6 / 5.0 | 10.7 / 5.6 | 204 |

The tour's rAF measure (5k, 1600×1000, interactive, HUD on) is avg 4.17 ms, p95 4.3 ms and worst
8.5 ms (the 240 Hz cap). Cost still scales with fibre sample count (vertex-bound). Round two has about 25% more
samples, from the great cells' long arbours and the lobe gathering. The 10k far view at
2560×1440 (10.7 ms) is the one figure that worries me on weaker GPUs. On a laptop iGPU I would
expect 3–4× these times; that is an estimate, not a measurement.

## Unresolved

- **The middle of Whiteness is still the densest place on the plate.** Lobes, Golgi and the gathered
  axons turned the blot into a readable crown with named sub-nuclei, but at 1–1.5 px/u the great
  cell's crown, the tract ropes and the lobe arbours still overlap into a dark mass. In the
  standalone render the crown is a clean branching tree; on the plate it competes with everything
  else in the nucleus.
- **Salt's great cell is weaker than Moby-Dick's.** Its targets are spread across lobes on both
  sides of the soma, so its crown reads as a fan of long limbs rather than a tree.
- The tract ropes (white matter) are heavy at mid zoom, and tracts are always stained. They are the
  aggregate that carries inter-nucleus structure, so I left them, but they compete with the crowns.
- Labels are DOM. Declutter runs at 8 Hz, and labels lag a little during fast flights. During the
  opening pull-back the plate is deliberately unlettered.
- At extreme zoom a hub's fibres begin a little outside its soma, because lane offsets are in world
  units.
- `D` at the near-view scale changes little you can see (06 against 03). The carmine flash now
  shows what leaves, but decoration is sparse by design.
- Dark field is still a straight inversion of the absorbance model.

## Next round

- Draw tracts as continuous ribbons, splitting where fibres leave, so the white matter recedes and
  10k gets cheaper.
- Space-colonisation growth for great-cell crowns, so Salt grows a tree like Moby-Dick.
- A printed-plate export (`?print=1`) at 300 dpi.

## Round two

The critic ranked this first of eight. The creative director asked for three things: a true middle
level, the monumental scale contrast of `mockups/graph-visions/01-cajal.png`, and an ambient mode
that travels along real fibres instead of parking. Round one is archived at
`design/archive/round1/graphs/neural/`.

### What changed and why

1. **Great cells: monumental scale contrast.** The top cell of each of the three largest nuclei is
   now a *great cell*.
   - It has a heavy flask soma (radius 21 + 6w, against 2–9 for ordinary cells) and a single
     trunk (k = 1, width 1.5√n).
   - Its arbour grows up to 18 levels: near targets peel off as bowed twigs, and the rest branch
     at the widest angular gap with lateral drift.
   - Tone is depth-weighted: black where many fibres run together, fine where one twig goes
     alone.
   - The nucleus is laid out as a fan of lobes above the soma.

   At far zoom, A (Moby-Dick) is now the tallest thing on the plate: a trunk rising into a crown
   over Whiteness. D (Salt) and E (Existence doubtful) are smaller versions. Everything else is
   fine tissue.
2. **A true middle level: lobes and Golgi.**
   - Every nucleus is divided into sub-nuclei (lobes) by work. Heads are the cells with the highest
     intra-nucleus degree. Cells join a lobe by their `contains` edges first, then by strongest
     tie, then by two rounds of neighbour majority.
   - Each lobe is a laminated disc named on the plate in italic (`lob. The Rime of the Ancient
     Mariner`).
   - Relations between lobes travel as small lobe fascicles. Axons leaving the nucleus first
     gather at their lobe's rim, then bow round the cells to the port. This replaced round one's
     rays across the nucleus.
   - Between 1.15× fit and 4.2 px/u a declared Golgi impregnation stains only the great cells,
     each nucleus's chief cell, the tracts, the lobe fascicles and one arbour in eight. The count
     and the rule are printed on the plate.
3. **Ambient travels real fibres.** A carmine impulse rides each real edge's own polyline, and the
   camera follows it. Legs are fibre to fibre, with a pull-back to the section every sixth leg.
   Captions state the relation followed, or quote the cell reached. Because absorbance ink cannot
   show carmine inside a black bundle, the impulse is drawn in a second alpha pass.
4. **Selection of a hub.** At most 40 fibres are drawn in carmine, chosen round-robin across
   groups keyed by kind × destination (nucleus and lobe). The other fibres of the held cell are
   quietened, not hidden. The leaf groups relations under headings ("contains → Whiteness, lobe of
   The Rime of the Ancient Mariner") and lists the undrawn ones in a "the rest" fold with clickable
   names. A hub is framed far enough out to see its fibres' destinations, and a great cell is
   framed on its crown.
5. **Enter from where you were, leave by falling into a page.**
   - The default URL opens on the record she last read (`?from=` to choose). The stain grows
     outward from that nucleus while the camera pulls back to the section. This is reduced to a
     cut under `prefers-reduced-motion`.
   - Enter on a held real cell opens its page. The leaf's rect expands to full screen by clip-path
     and its title FLIPs into the page's h1 (760 ms), borrowed from motion study 06, "title
     becomes first line". Esc reverses it (620 ms).
   - Enter on a generated cell answers that there is no record behind it.
6. **Real versus generated at mark level.** Real records are nucleated somata at full ink;
   generated cells are solid and paler.
7. **The honesty rule** is printed under the title in one sentence.
8. **`D` shows what leaves.** For 0.86 s, spines, growth cones and the laid sheet turn carmine,
   then go. It is skipped under reduced motion.
9. **Studies used.** The laid-paper chain and laid lines come from
   `design/studies/shaders/studies/paper.js`, as decoration. The page transition is after motion
   study 06.
10. **Legibility.** Keys, leaf, legend, results and HUD are at 13 px minimum. `--faint` was
    darkened to #5f5141 (about 6:1 on the paper); page and leaf body text is ink or sepia at over
    9:1. The title block has a paper veil, so fibres never run under the rule sentence.

### The Musts

| Must | Answer |
|---|---|
| Reserve the caption band, or fade Fig. 1 past 1.2× fit | **Fixed.** The Fig. 1 caption fades between 1.2× and 1.45× fit; the declutter also reserves the caption while it is visible, and reserves the stain note in its place. |
| Clamp zoom at ~1.5× the figure threshold | **Fixed.** `ZMAX = 10` px/u (the figure level starts at ~6.5 after the stain returns). Soma growth is also compressed past 2.6 px/u, so a cell no longer fills the screen. |
| Run the label declutter against hub-letter glyphs too | **Fixed.** Nucleus names pre-place a rect round every hub, Purkinje and great-cell glyph and its letter. When no candidate place is free, they take the least-overlapping one instead of the first. Lobe labels avoid nucleus names, and cell labels avoid both. |

Declined: none.

### Graph needs from the iteration brief

- **Aggregates between far and near.** These are the lobe level (named sub-nuclei with their own
  fascicles) and the tracts. The Golgi sampling is declared on the plate, as the review asked.
- **A selected hub draws at most ~40 edges, grouped, the rest listed.** Done (see 4 above).
- **Real versus generated at mark level; Enter on a generated node answers.** Done.
- **Enter from where you were; leave by falling into a page.** Done (see 5 above).
- **Ambient captions with real quotations.** These are relation captions with occasional real
  quotes.
- **URL parameters.** `?n=` is tested at 10k. `?zoom=`, `?focus=`, `?ambient=1` and `?hud=0` all
  work.
- **The honesty rule on the graph.** Done.
- **Two designed transitions under ~900 ms that respect reduced motion.** The page transition
  (760 ms in, 620 ms out) and the D flash (860 ms).

### Verified, and how

- I ran the look–fix loop with `design/tools/shot.mjs` at 1600×1000, 1440×900 (`10-far-1440`) and
  2560×1440 (`11-mid-2560`), in light and dark, and at 5k and 10k.
- I checked the great cell in isolation by rendering only Moby-Dick's arbour to a scratch canvas.
- The whole `shots/tour.json` ran with exit 0 and no page errors. It covers: intro, far, wheel to
  mid, hover and click a great cell, Enter and Esc, search "Snow-blind", Enter into her journal
  page, D flash, D off, legend, HUD with fps, dark field, ambient for 16 s, and return.
- The ambient video was checked frame by frame with ffmpeg contact sheets for the impulse and
  trail.
- Node builds of 5k and 10k produced no NaNs.

### What is still weak

- The middle of Whiteness is improved, not solved (see Unresolved).
- Salt's crown is a fan, not a tree.
- The ambient's first dwell, on the first great cell, is a few seconds long before it begins to
  travel.
- 10k far at 2560×1440 costs 10.7 ms of GPU.
