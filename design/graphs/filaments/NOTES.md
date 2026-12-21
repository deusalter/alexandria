# Filaments — working notes

Model: claude-opus-5-5 (recorded in `design/docs/agents/graph-filaments.txt`).

## Concept (written first)

The archive as large-scale structure: a drypoint plate of a cosmic web. Ines Varley's fifteen years of
reading are drawn as a volume of hair-thin ink threads that braid into strands, knot where works and
motifs gather, and leave great voids between the superclusters of her motifs. The picture is printed,
not lit: every mark deposits pigment, and the plate is read the way one reads an etching under a lens.

What should make someone stop: the far frame as a single sculpture of silk on paper, where density is
earned by real relations and the empty space is as composed as the full; then the discovery that one
can fly *into* a knot and read the passages that tie it.

Two light conditions. **Paper** (default) is a drypoint: indigo, sepia, madder, graphite, verdigris and
vermilion inks on warm paper. **Night** (`I`) is a platinum negative: the same plate printed as light on
a near-black ground. It is warm, not neon.

## Technique

- **Renderer: raw WebGL2, no build step.** I considered WebGPU and chose not to use it. Everything here
  is instanced draws, a float accumulation target and a short bloom chain, and WebGL2 does all of that
  (`EXT_color_buffer_float`). The layout runs in a worker on the CPU and is fast enough (about 300 ms
  at 5k), so compute shaders would not have bought anything visible. WebGL2 also runs in every browser
  and capture tool used for this round. WebGPU would matter for a GPU-side force solver or for
  per-pixel linked-list order-independent transparency. Neither is needed here.
- **3D layout (`js/layout.js`, run in `js/layout-worker.js`).** Supercluster centres are simulated
  in 3D, attracted by inter-cluster weight and kept apart by a minimum void distance. Members are seeded
  in rank order along a cluster axis and then relaxed with grid repulsion. Hub–hub repulsion is
  long-range and capped. Parent springs are strong and short, which makes the halos; all other springs
  are weak. A PCA rotation then puts the broadest axis on screen-x. Each cluster's centroid becomes
  a virtual "knot" node.
- **Skeleton bundling.** The cluster knots form a relative-neighbourhood graph, with all-pairs shortest
  paths computed by Floyd–Warshall. An inter-cluster edge is routed as a B-spline through parent(a),
  then the knots along the skeleton path, then parent(b), with at most 8 control points. Intra-cluster
  edges go through the parents; an edge that *is* a parent relation is drawn straight. Bridges are left
  unbundled as bowed arcs so they stand out. Holten's β straightening goes from 0.86 at far to 0.1 at
  near, so the bundles unbraid as you fly in. A small per-edge knot jitter makes the strands braid
  rather than merge into one rope.
- **Thread shader.** Each edge is a 32-segment triangle strip evaluated on the GPU as a clamped
  uniform cubic B-spline and extruded in screen space. Lines are never thinner than 1 px; below that,
  energy is scaled down instead. Depth of field widens and softens a thread by its circle of confusion.
  Fog and aerial perspective push distant threads towards the ground colour. Threads longer than half
  the plate fade at mid and near, because they are only passing through. Inferred edges are drawn as
  screen-space dashes whose duty cycle equals their confidence.
- **Ink, not light.** Everything accumulates additively into an RGBA16F plate. In paper mode each
  mark adds *absorbance*, −ln(ink/paper), and the composite is `paper·exp(−A)` (Beer–Lambert). Ink
  can only darken towards the ink colour, so the plate cannot white out or black out to flat. In night
  mode the plate accumulates exposure and the composite is `ground + (1−e^−E)(1−ground)`. A 13-tap
  downsample / tent upsample chain gives restrained "plate tone" (paper) or "halation" (night).
  Interleaved-gradient-noise dither before 8-bit output keeps the hair-lines stable.
- **Knots and nodes.** Instanced sprites with bokeh when out of focus. At near zoom a glyph shows the
  object's type, and the sprite's pixel radius is clamped so that close objects do not turn into
  blobs.
- **Camera.** Orbit camera with target, yaw, pitch and log-distance. Dolly is anchored at the hovered
  node or the point on the focus plane. All motion has inertia. Fly-to uses van Wijk & Nuij optimal
  zoom/pan in 3D with a yaw sweep. Focus distance follows a critically damped spring, so the focus
  visibly pulls onto what you hover or select.
- **Labels.** DOM labels with grid declutter and hysteresis, so incumbents stay in place. Superclusters
  are set in Cormorant Garamond italic, objects in Newsreader, chrome in IBM Plex Mono. Labels are
  hidden when their node lies behind dense foreground; the focus and its neighbours are exempt.

## Honesty rule

> A continuous thread between two knots, and a bead running along it, is always a real relation,
> travelling from source to target; drifting motes, the breathing of the plate, its grain, its plate
> tone and the idle turn of the camera are decoration, and D removes them all.

Data motion and decoration have different shapes. A data pulse is a bead with a short tail. It runs
along a real directed edge (`annotates`, `cites`, `recalls`, `drafts`, …) from source to target, at a
constant speed in screen pixels, then rests for 3–15 s. Decoration is never line-shaped: round
bokeh motes, a slow breathing of exposure, grain, vignette, plate tone, and the idle yaw after 5 s
without input. `D` removes all of it, and also skips the opening "condensation" growth.

Provenance is the ink colour of a thread: Ines's hand, the source text, conversation, machine, and so
on. Bridges are vermilion arcs. Inferred relations are dashed, and the dash fill equals the confidence.
The legend (`L`) draws live samples of each.

## Semantic zoom

zl = log2(D_far / distance). The levels cross-fade with smoothsteps: far fades out between 0.7 and 1.8,
and near fades in between 2.7 and 3.8.

- **Far — the sculpture.** Strongly bundled filaments and dark knots on paper, with voids between them.
  Only supercluster names float over the plate, rank-filtered so that big clusters win.
- **Mid — strands resolve.** Bundling relaxes and hub halos separate. Hub names appear. Labels respect
  depth: a name behind a dense foreground stays hidden.
- **Near — inside a knot.** Threads are almost straight and individually followable. Type glyphs
  appear, labels are readable, and pulses are frequent and legible. The slip (on selection) shows the
  real text and the relations grouped by kind; each relation is clickable and flies you there.

## Ambient (`A`, `?ambient=1`)

Chrome is hidden, and so are object labels apart from supercluster and hub names. An autonomous camera
travels forever between superclusters, choosing each next one by real inter-cluster weight. Each visit
has a far leg, a mid leg and a near leg (11–17 s each) followed by a dwell. Captions name the cluster
with its motif gloss, then give a real quotation with its provenance. Any key or pointer movement
returns control.

## Controls

drag orbit · shift/right-drag pan · wheel dolly about the cursor · arrows pan · W/S pan vertically ·
Q/E orbit · +/- dolly · 0/Home reset · `/` search and fly (clusters and objects) · Enter select ·
Esc back out (slip, then selection, then home) · click select · hover neighbourhood ·
`D` decoration · `L` legend · `P` HUD · `I` night/paper · `A` ambient.
`A` and `D` belong to ambient and decoration, so WASD is reduced to W/S plus the arrows.

URL: `?n=` (default 5000), `?seed=`, `?zoom=far|mid|near`, `?focus=<ref or cluster name>`,
`?select=1`, `?ambient=1`, `?hud=0`, `?mode=night`, `?deco=0`, `?t=<seconds>` (pins the clock for
deterministic stills), `?grow=0`.

## Measured performance

Machine: Windows 11 workstation (RTX 6000 Ada), Chromium via `design/tools/shot.mjs`, 1600×1000, dpr 1.
`window.__bench(frames)` renders N frames back to back, bracketed by `readPixels`, and divides the
elapsed time by N. The results were noisy on this shared machine: the same 5k far configuration gave
1.7 ms in one run and 3.9 ms in the next. I report ranges over all runs.

| graph | far | mid | near |
|---|---|---|---|
| 5k (17,520 relations) | 0.7 – 3.9 ms | 0.9 – 2.7 ms | 0.65 – 1.4 ms |
| 10k (35,040 relations) | 1.9 – 5.5 ms | 1.4 – 4.1 ms | 1.45 – 3.9 ms |
| 12k (42,048 relations) | ~2.0 ms | 2.9 – 4.7 ms | ~3.5 ms |
| 10k at 2560×1440 | 4.0 – 5.5 ms | 2.9 ms | 3.6 ms |

The rAF rate in the capture browser is locked at its 240 Hz display: 5k averaged 4.29 ms per frame
(p95 4.4 ms) and 10k averaged 4.24 ms (p95 4.3 ms), with a worst frame of 8.5 ms in both. The `P` HUD
reads `EXT_disjoint_timer_query_webgl2` where the extension is available, and once reported 3.5 ms
GPU time at 5k. That is higher than the bracketed bench, presumably because it includes the
composite, labels-frame contention and clock ramp. I have left both numbers in rather than pick
the flattering one. The layout worker takes about 300 ms at 5k and about 700 ms at 10k.
At 10k the main cost is the edge strips: 35k instances × 66 vertices.

## Unresolved

- Mid zoom inside the largest supercluster (Whiteness, ~700 objects) is still a dense ink cloud.
  The strands only resolve once you are near.
- Label declutter in 3D is screen-space only. When nodes overlap in depth, a nearer and a farther
  label can sit close together. The depth filter helps but is not occlusion-correct.
- In paper mode a pulse reads as a darker bead and is quieter than in night mode, where it is
  luminous. On paper it is honest but easy to miss at far.
- At far zoom the Beer–Lambert composite keeps the biggest knot from going flat black, but the
  Whiteness knot is still the heaviest mark on the plate. That reflects the data, but it pulls the
  composition upwards.

## Next round

- Per-supercluster sub-skeletons (bundle inside a knot through its sub-hubs), so that mid zoom inside
  Whiteness shows strands.
- A GPU force refinement pass, which is where WebGPU compute would actually help. With it the
  layout could breathe in response to selection instead of staying static.
- Order-independent coverage for labels: render a depth-aware label occlusion mask from the plate.
- Time as a fourth axis: scrub 2011–2026 and watch filaments spin out in the order they were made
  (the growth machinery is already there).

---

## Round two

The critic found round one handsome but conventional: a force layout with bundled edges, clusters overlapping in projection, mid a blot, near a blur. The structure is rebuilt. The drypoint ink (Beer–Lambert composite), true 3D, bundling that relaxes with zoom, the slip and the source→target bead are kept.

### What changed and why

1. **The cosmic web comes from the data** (`js/layout.js`, rewritten).
   - Every subject is a knot. Every pair of subjects that share relations gets exactly one filament, and its width is the number of those relations.
   - The backbone is the maximum spanning tree of subject ties plus each knot's two strongest ties. Filaments route along it with shared bend points, so they braid the way the mockup does.
   - Pairs that never connect (W = 0) get a minimum distance of `crad_a + crad_b + 2.6·Lf`, fed to a 3D SMACOF stress layout. That pressure opens the voids.
   - Objects are placed by role. A record that only touches its own subject sits in the knot. One that bridges to another subject sits along that filament. One that touches several sits on the wall between them.
   - Within a knot, radius is year: 2011 at the core, 2026 at the rim.
   - Voids are the largest empty spheres enclosed by at least four knots. Each is named for its most opposed pair, e.g. "between Surveying and Fog and white-out · void · never connected". Where no pair is fully unconnected, the label says how few relations cross it ("3 relations in fifteen years").
2. **Aggregates between far and near.**
   - One ribbon per subject pair, with one fibre per relation, coloured by hand (book, Ines, Claude, Codex, Antigravity, bridge).
   - Individual threads appear only when both ends are named on the plate, or for the hovered or held node. Hub spokes are kept only for the ~30 most prominent members.
   - At mid, filaments that don't touch the knot in view recede, and those passing between lens and subject thin away. Fibre spacing is capped in pixels, so a filament passing the lens is never a sheet.
   - Looking at a subject, the camera picks a yaw/pitch where its filaments leave sideways instead of straight at the lens.
3. **Reading, entering, leaving.**
   - Kinds are line textures at near: cites = double hairline, annotates = ticked, recalls = dotted, drafts = long dash, echoes = finest, inferred = dashes by confidence.
   - Real records are pressed marks with a seal ring; generated ones are open, broken rings.
   - Enter falls into the record's page: a circle clip from the node, under 900 ms, a fade under reduced motion. Esc closes the page first, then lets go.
   - `?from=<id>` opens on that record and pulls back to its subject.
   - The arrow keys travel along filaments at a knot, or walk to neighbours when near or holding; shift+arrows pan. The wheel dollies toward the object under the cursor and stops short of it.
4. **Near zoom.**
   - Depth of field now has an in-focus zone, and labels no longer fade by DoF, so names at the focal plane are fully dark.
   - Labels are capped (16 at mid, 48 at near, mixed by band).
   - Holding a hub shows only its drawn neighbours' names. Its second ring dims, because for a hub that ring is the whole subject.
5. **Decoration and ambient.**
   - D is an event: the motes flare vermilion and fall away, and the sheet fades.
   - Ambient opens on the condensation, not black, with a push-in. It then travels: legs along filaments, past voids, into a knot, out to far.
   - Captions are quiet and real: the subject's gloss, a void's name and count, a record's own words.
6. **Typography.** All readable text is ≥ 13 px. Body text uses ink-2 at .76 (≈ 6:1); the zoom band moved from ink-3 to ink-2. Captions are sentence case. The sheet is the paper study from `design/studies/` (stone-grain stock).

### The Musts

| Must | Answer |
|---|---|
| Superclusters with enforced voids; default camera with no overlap in projection | **Fixed.** Never-connected pairs are forced apart in the stress layout, and voids are detected and named. `fitHome` searches 36 yaws × 4 pitches to minimise projected knot-disc and name overlap (01-far, 2560 and 1440 checks). |
| Clamp DoF on labels so in-focus labels stay dark | **Fixed.** DoF has an in-focus zone (`uFocusZone`), and labels carry no DoF fade, only "behind" dimming (03-near). |
| Start ambient on the condensation, not black | **Fixed.** `?ambient=1` starts on the condensing web with a caption, then travels (05-ambient, ambient.webm). |
| Aggregates: one bundle per cluster pair, thickness = count; individual edges only when both ends are in view, plus the hovered node's | **Fixed.** As above; the rule is "both ends named on the plate", which is stricter than in view. |
| A held hub stays readable: ≤ ~40 edges grouped by kind and destination, the rest listed | **Fixed.** Cap of 40, round-robin over (kind, destination); the slip lists "and 225 more · Whiteness 223 · …" (04-selected). |
| Real vs generated at mark level; Enter on generated answers | **Fixed.** Seal ring vs open broken ring. Enter on a generated record says it has no page and offers the nearest real record; Enter again goes there (tour-08). |
| Enter from where you were; leave by falling into a page | **Fixed.** `?from=` pull-back; Enter falls into the page (07-page). |
| Ambient captions with a real quotation or fact | **Fixed.** |
| `?n=` (10,000), `?zoom=`, `?focus=`, `?ambient=1`, `?hud=0` | **Fixed.** 20,000 is no longer silently clamped: tested at 20,000 objects and 70,079 relations. |
| Honesty rule on the graph in one sentence | **Fixed.** It sits bottom-left on the plate and in meta.json. |

None declined.

### Should / worth exploring

- Sub-skeleton bundling in big superclusters is answered differently: objects sit along the filament they bridge, so the large knot's own outflow is already split by destination.
- The dolly stops at `DIST.min` and anchors to the nearest content.
- Night stays one key away, not the default. Paper is the drypoint the director asked to protect, and Beer–Lambert ink can't white out where filaments meet. Night is the hero shot.
- Bloom stays restrained, as plate tone.

### Verified, and how

- `node --check` on all modules. The layout was tested headless in Node at 5k: 104–113 ms, no NaN, 271 routes, 3–4 voids.
- Playwright renders (`design/tools/shot.mjs`) at 1600×1000, 1440×900 and 2560×1440. This caught the zoom band colliding with the hint at 1440, which is fixed.
- Renders at n = 5k, 10k and 20k.
- The full tour (13 steps) runs with zero console errors. It covers far, legend, turn, wheel, seek, held hub, page, travel, generated answer, D event, night, ambient and return.
- Bench: 5k 1.3–2.1 ms/frame, 10k 3.2 ms, 20k 5.6 ms; rAF locked at 240 Hz at 5k.

### Still weak

- **Whiteness at mid.** With 1,009 objects, its knot is still the densest ink on the plate. Its long outflow to The blank on the map reads as one heavy rope whatever the camera does.
- **Near is busy at big knots.** Generated passages (hundreds of Moby-Dick paragraphs) are many small broken discs. They recede when something is held, but not at rest.
- **Few voids.** There are 3 at 5k and 1 at 10k. The data's subjects are well connected, so most cells are bounded walls, not empty. The voids are true but sparse.
- **The page view is plain.** The relations column runs long, and there is no designed way back other than Esc and the falling camera.
- The D event is brief, and easy to miss on paper.
