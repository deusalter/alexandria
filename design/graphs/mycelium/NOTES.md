# Plasmodium: the archive as a living transport network

`design/graphs/mycelium/` · WebGL2 · no build step · model `claude-opus-5-5`

## Concept

A black agar plate in a 90 mm petri dish under one low raking lamp. The archive lies on it as food:
- pale oat flakes (works) and crumbs (passages)
- husks (authors)
- clear droplets (notes, stained by the agent if an agent wrote them)
- amber sclerotia (memories)
- grey sporangia (scenes and characters)
- glossy lobed plasmodial knots (motifs)
- thin bubbles (hypotheses) and crystals (discoveries)

Over it grows *Physarum polycephalum*: a sulphur-yellow, wet, self-optimised web of veins. Veins are translucent lemon where thin and deep ochre where thick. Each colony is fringed with pale exploratory hyphae, and a few dark amber rhizomorph cords run between distant colonies. The far frame should read as a macro photograph of something alive.

The moment that makes you stare is the growth. The plate opens with food only. The organism is inoculated at the most-connected body (*Moby-Dick*) and reaches the other 4,999, vein by vein, in the order the real relations allow. After that it keeps breathing and, in ambient mode, retracts and re-forages whole colonies.

## The honesty rule

> Every vein runs from one named body to another and is as thick as the relations it carries; the organism adds no branch points. Fringe, sheen, breathing and growth are only its life: **D** takes them away.

(Round two wording, now printed on the plate under the title. The round-one routing described below, through k-means junctions, has been replaced; see **Round two**.)

**Why a physarum sim would normally lie.** A free physarum simulation invents connections: agents wander and condense into a trail network that has nothing to do with the data. Here no agent is free.
- **Vein agents.** About 255k at 5k nodes and 509k at 10k. Each agent belongs to one *segment of a real route*. Its state is (u along the segment, lateral offset −1..1, heading relative to the tangent, segment id).
  - It senses, steers and deposits only inside its corridor, in the corridor's own isotropic metric, and the walls reflect it.
  - Its heading is clamped to a ±0.62 rad cone, so the agents stream along the vein rather than beading.
  - The trail field can therefore only ever be non-zero along real routes.
- **Routing.** Each route is a bundling of real edges through a pruned transport network:
  - k-means junctions inside each colony, joined by a Gabriel graph
  - a colony-level Gabriel graph for traffic between colonies (a Tokyo-rail metaphor)

  Segments with no traffic are pruned and never created. Width is a function of traffic only (hw = 0.5 + 0.62·est^0.46). A vein exists exactly where relations run.
- **Fringe.** The fine hyphae at the margins are a separate, world-space population (49k).
  - They are tethered to peripheral "homes" and avoid every trail, so they fan outward into empty agar.
  - They die past their reach or on touching any body; a body mask at a quarter of field resolution enforces this.
  - They are drawn pale and rust, short and unterminated. They never join two bodies.
- **Provenance.** Each edge kind is drawn so its origin stays legible:
  - **Agent-inferred edges** never share a vein with human links. They get their own tentative threads: hairline, stained by the proposing agent (Claude safranin, Codex methylene blue, Antigravity malachite green) and beaded by confidence. In the trail field they are *reinforced intermittently*: deposition is gated on and off per time-window with a duty cycle equal to the agent's confidence, so a 40%-confidence inference flickers into being and fades.
  - **Human links** are the established veins.
  - **`bridges`** are the dark, twisted rhizomorph cords (80 at 5k). They deposit only into their own channel and get their own melanised material, so they never read as ordinary veins.
- **What `D` removes.** `D` stops the simulation and removes the agar texture, fringe, wetness, shimmer and breathing. It draws every real route as a flat stroke: gold for established relations, the agent's stain for inferred ones, brown for bridges. The far view keeps the same topology in both modes (`shots/01-far.png` vs `06-decoration-off.png`).

## Technique

*Round one. Layout and routing were replaced in round two (see **Round two**); the simulation and the material are unchanged.*

**Data and layout** (`js/data.js`, 170 ms for 5k, 325 ms for 10k):
- Uses the shared seed layout ×1000, spread outward, then lightly relaxed: no gravity, a weak spring, collision on body radii. Colonies keep their identity and the dish has breathing room.
- Junctions per colony: k-means with k ≈ size/17, clumped towards the junction centre so a colony reads as a mesh of hubs.
- Routing: Gabriel graph of junctions with Floyd–Warshall next-hop. Each relation becomes a chain of segments:
  - STALK: node → junction
  - LINK: junction → junction
  - CORD: colony → colony, via the colony Gabriel graph and nearest-junction ports
  - DIRECT: two nodes on the same junction
  - BRIDGE: `bridges`, an arc from node to node

  Each segment is sampled into 12 route points with bow and wiggle. Traffic per segment is accumulated by kind (established / inferred × confidence / bridge).
- Growth: Dijkstra from the inoculum over the node+junction graph. Every segment gets a start time, a duration and a direction. A third texel per segment holds retraction times, for re-foraging.

**Simulation, per 60 Hz tick** (`js/shaders.js`, `js/main.js`):
1. Agent update: a fragment shader over an RGBA32F texture with ping-pong FBOs, 1024×256 or 1024×512 agents. Agents sense three probes in the local corridor metric, turn inside a cone, move at a per-agent speed (0.45–1.55×) and are respawned at random with p = 0.004 inside the already-grown range. This kills synchronized packets.
2. Fringe update: 256×192 explorers in world space, with autotropism away from veins and other hyphae.
3. Deposit: agents are drawn as `GL_POINTS` with additive blending into an RGBA16F trail field, 3072² (`?field=` to change).
   - R established, G fringe, B inferred, A bridges.
   - A standing peristaltic wave modulates deposit. It has no direction, so it cannot suggest one.
4. Diffuse and decay: a 3×3 tent filter with a decay per channel.

**Rendering, per frame:**
1. **Field material.** A full-screen pass over the trail field.
   - The trail value is treated as height, giving normals; raking light and short cast shadows.
   - Colour follows a Beer–Lambert-like absorption ramp (lemon → sulphur → ochre), with translucency and wet specular from the lamp.
   - The agar is near-black olive with fbm and a soft lamp reflection.
   - Glass dish rim with meniscus, and the table outside the dish.
2. **Tubes.** One instanced triangle strip per segment (24 vertices) reads the route texture.
   - Mid zoom: a translucent sheath over the simulated strands.
   - Near zoom: tissue with longitudinal fibrils, a wall, a darkfield rim, streaming granules and septa.
   - Strokes much longer than the viewport fade unless they belong to the focus.
3. **Bodies.** Instanced quads with an SDF morphology per type. Outlines and stain colours are driven by type and provenance.
4. **Focus.** A per-segment focus texture lights the routes of the hovered or selected body's true neighbourhood. Each lit route carries a pulse from *source → target*, so direction is data. Inferred relations light up in their agent's stain, everything else steps back, and the bodies of neighbours keep full colour.
5. **Bloom and composite.** Five-mip bloom; filmic luminance tonemap; vignette; a microscope field stop at near zoom; grain and dither.

## Semantic zoom

zr = log2(zoom / plate-fit). The levels cross-fade continuously: mid = smoothstep(0.9, 2.4), near = smoothstep(3.2, 4.8), tubes fade in over 1.8–3.6.

- **Far: the plate.** A macro photograph of the whole dish. The colonies are named in italic Cormorant, set outward towards the rim, with colony number and population in mono. The scale bar reads 10 mm. Golden arteries are visible between colonies, rhizomorph cords as dark threads, the fringe as pale haze.
- **Mid: the vein hierarchy.** A colony fills the screen. The hubs, the vein hierarchy and the bodies with their morphologies become readable, and labels for the big bodies (works, motifs) appear, decluttered.
- **Near: the microscope.** At about 500 µm the veins become translucent tubes with fibrils, septa and granules, and inferred hairlines are separable. Every body is labelled, and labels are placed greedily with hysteresis so they do not flicker. Opening a body shows its *specimen slip*:
  - catalogue number, type and morphology
  - the real text: the quote, note, hypothesis or discovery body
  - provenance (who wrote it, when, in what colony)
  - its relations, with kind, direction, agent and confidence

## Ambient (`A` or `?ambient=1`)

All chrome hides. The camera drifts and travels along real cords from colony to colony, with van Wijk fly-to and slow orbiting drift. A caption at each colony gives its name and the motif's gloss from the corpus. Every 26 s one colony is *re-foraged*: its veins retract from the margin inward and regrow from the hub, in the same Dijkstra order. Any key, click or wheel returns control. `shots/ambient.webm` is 14 s of it.

## Controls

| key | action |
|---|---|
| drag / wheel | inertial pan; zoom about the cursor |
| arrows, W/S (and Q/E) | pan |
| `+` / `-` | zoom |
| `0` / Home | whole plate |
| click | open the body's specimen slip (the neighbourhood stays lit) |
| `/` | seek a name, then Enter to fly there |
| Esc | back: close the slip, then search, then ambient |
| `D` | decoration off: corridor skeleton only |
| `L` | key to the plate (legend, with the honesty rule) |
| `A` | ambient |
| `P` | timing HUD |

`A` and `D` belong to ambient and decoration as the brief requires, so WASD panning is reduced to W/S plus the arrows.

URL parameters:
- `?n=` (default 5000), `?seed=`
- `?zoom=far|mid|near`, `?focus=<ref or colony name>`, `?ambient=1`, `?hud=0|1`, `?deco=0`
- `?grow=0|1` forces growth off or on; growth is skipped automatically for capture parameters
- `?field=` sets the trail-field size

## Measured performance

**How it was measured.** Headless rAF is capped at 240 Hz, and `EXT_disjoint_timer_query_webgl2` is unavailable in the capture browser, where the HUD says "gpu timer n/a". So the numbers below come from `window.__plate.bench()`:
- It brackets 200 simulation steps, and then 60 full renders, between two `gl.readPixels` calls. These are synchronous GPU flushes.
- It divides by the count to give milliseconds per step and per frame.
- The simulation runs one step per 60 Hz tick (at most 3 to catch up).
- Frame cost = render + one sim step.

**Machine.** A desktop NVIDIA RTX 6000 Ada through headless Chromium (ANGLE/D3D11). **This is not a laptop GPU.** On a laptop expect roughly 5–10× these costs; see unresolved.

| bodies | viewport | sim / step | render / frame | frame total |
|---|---|---|---|---|
| 5,000 | 1600×1000 | 0.67 ms | 0.45 ms | ~1.1 ms |
| 5,000 | 2560×1440 | 0.50–0.63 ms | 0.67–0.80 ms | ~1.4 ms |
| 10,000 | 1600×1000 | 1.5–1.7 ms | 0.79–0.90 ms | ~2.5 ms |
| 10,000 | 2560×1440 | 0.76–0.84 ms | 0.78–0.85 ms | ~1.7 ms |
| 12,000 | 2560×1440 | 0.57–0.62 ms | 0.58–0.62 ms | ~1.2 ms |

- Run-to-run variance is about ±30%, so the 10k/1600 row being slower than 10k/2560 is noise and clock state, not scaling.
- The tour's rAF loop holds 240 fps (4.16 ms average, p95 4.3 ms) at 5k with every pass running.
- World build: 170 ms at 5k, 325 ms at 10k, before the first frame.
- Scale: 255k vein agents and 49k hyphae at 5k; 509k and 65k at 10k. Zero console or shader errors at 5k, 10k and 12k.

## Unresolved

- **Laptop GPUs.** These are untested here. The 3072² RGBA16F field (75 MB) and half a million agents at 10k are the costs. `?field=2048` cuts fill by 2.25×, and halving agents would be the next lever. There is no automatic quality scaling yet.
- **Near zoom is busy.** It is still more *illustration* than *microscope*. The tube sheath, the per-type bodies and the inferred hairlines all compete, and at the most-connected bodies (*Moby-Dick*, with 365 relations) a selection lights nearly everything in view. That is honest, but it does not explain anything.
- **The quote at near.** The real quote appears in the specimen slip, not on the plate itself. Labels on the plate are titles.
- **Bridge count.** `bridges` in the corpus become 80 rhizomorphs at 5k. That is more than "a few great cords"; in skeleton mode they make a visible web.
- **Leftover streaks.** Ambient re-foraging is real, but the retraction leaves trail in the field until decay clears it (a few seconds of honest-looking "ghost" vein). The ghost is drawn from data that exists, but it is not instantaneous.

## Another round

- Automatic quality tiers measured at startup: field size and agent count from a first-second benchmark.
- A truer microscope at near zoom: depth of field across the plate, cytoplasm flowing visibly inside the tube in the shuttle rhythm, and the quote set *on* the specimen as an engraved label beside the body.
- Time as an axis: replay the growth by *date* (the archive's own chronology from 2011 to 2026) instead of Dijkstra distance, so you watch the reading life grow.
- Per-colony lighting, so a selected colony is lit by its own lamp while the rest of the plate dims.
- Spore release on the discovery crystals, as a decoration that marks where agents have found something.

## Round two

The critic called this the best of the eight to watch and the least truthful about its own geometry: the glowing star-shaped knots were k-means junctions made up by the router, yet they were the brightest marks on the plate. The creative director's note was to make the junctions real or make them nothing, so that a person can follow a vein from one named body to another, and to make sure the decoration-off view is not worse than the living one. I chose to make them nothing. The router no longer invents a single point.

### What changed and why

1. **Routing is now edge-path bundling over the archive's own relations** (`js/data.js` §2, after Wallinger et al.).
   - Inside a colony, each relation is either drawn directly, body to body, or carried along a short chain of *other real relations*. The chain is found by Dijkstra with cost length², at most 2.2× the direct length and bounded to 2,500 pops.
   - Between colonies there is one artery per colony pair, joining the two real bodies whose product log(1+degree) is highest. Other colony pairs ride a backbone of arteries (Gabriel test on colony centres, plus MST edges for connectivity) when that path is at most 2× the direct one; otherwise they get their own artery.
   - A cross-colony relation therefore runs: its source → (real intra veins) → an artery's real end body → artery → … → (real intra veins) → its target.
   - Every place two veins meet is a body with a name. The plate at 5k has 10,158 segments, 74 drawn cross-colony veins (53 arteries, 21 unroutable relations drawn directly) and no junctions (`J = 0`). The console line says so: "no invented junctions".
2. **Colony layout is hierarchical**, so the bundling has a skeleton to follow.
   - The colony's top body (two above 300 members) sits at the centre. Sub-hubs (about size/18, intra-degree ≥ 3) are placed on a ring; every other body sits in a sunflower disc around its most specific related sub-hub.
   - A short relaxation (10 iterations, inferred and bridge edges excluded) and a collision pass follow.
   - At mid zoom Whiteness is now a network of veins meeting at its motifs and works, with black voids between, instead of a mesh of fake stars (`shots/02-mid.png`).
3. **D shows what living shows** (`js/shaders.js`, TUBE_FS).
   - Bridges and inferred-only relations are "line classes". They are drawn by the same tube pass with the same alpha in both modes and are never grown into the trail field, so `D` can neither reveal nor hide them. Bridge width is now that of a single vein.
   - The skeleton uses the living palette's hierarchy: thin veins recede, as they do in the material.
   - Single relations (one edge on the segment) are drawn only when both ends are in view, or when the stroke is short on screen. From afar, long singles and bridges step back to a whisper in both modes alike; the plate shows aggregates (arteries whose thickness is the number of real relations riding them).
4. **Selection reads as one sentence.**
   - Opening a body lights at most 40 relations (`litRelations`): one per kind × destination colony first, round-robin by score. The slip lists the rest grouped ("222 more contains → Whiteness").
   - Every route that is not lit thins to a thread (`uThin`). Lit routes are opaque strands capped at 1 + 0.6·log₂(1+n) px half-width, so the selected route is the only thick thing.
   - Only the bodies the lit relations reach are labelled.
   - Hover draws **true chords**: thin, end-to-end strokes from the hovered body to each related body, with a bead running source → target. Inferred chords are dashed by confidence.
5. **Real and synthetic differ at mark level.** Synthetic bodies are hollow grey casts (solid only at the wall); real ones are solid with a wet glint (`shots/03-near.png`). Enter on a synthetic body answers in the slip, with a highlight, instead of failing silently: "synthetic: no page behind it".
6. **Enter from where you were; leave by falling into a page.**
   - `?focus=<id>` without `zoom` opens near on the body, selected, then pulls back to mid after 1.3 s.
   - Enter on an opened real body grows a circle from the body's screen position, tinted with its material colour, into a dark reading leaf (820 ms) while the camera dives. The leaf holds the record, its neighbouring paragraphs, its annotations and its relations, lettered a, b, c… (the lettered leaf is borrowed from neural); the rest are grouped.
   - The transition is taken from the motion studies: study 01 (`design/studies/motion/studies/01-passage-node.js`) opens the field "as an iris, a circle from the node point". The leaf is that iris, with the studies' own curves from `lib/ease.js`: the circle opens on *lift* (0.55, 0, 0.2, 1, slow to leave so the eye sees what is leaving), the text arrives on *settle* (0.16, 1, 0.3, 1), and the rise uses *depart* (0.5, 0, 0.9, 0.4), because exits do not need to be watched.
   - Esc rises back in 560 ms to the previous view. With reduced motion it is a plain 160 ms fade, and camera flights become cuts.
7. **Ambient says something true, and the growth is replayed by date.**
   - Captions alternate a colony's gloss with a real quotation from a body in view.
   - Every third ambient act, and `Y` at any time, wipes the plate and regrows it by **year**, 2011 → 2026. A segment appears at max(year of its two ends), growing from the older end. Bodies are gated by year, the fringe waits until the end, and a counter says "1,128 of 5,000 bodies had entered the archive" (`shots/09-years.png`).
8. **Re-foraging no longer leaves ghosts.** Withdrawn corridors are erased from the trail field by an erase pass (blend ZERO/SRC_COLOR) until they regrow, so the field matches the routes within a frame or two.
9. **The honesty rule is on the plate**, under the title, in the world's words: *Every vein runs from one named body to another and is as thick as the relations it carries; the organism adds no branch points. Fringe, sheen, breathing and growth are only its life: D takes them away.* The key repeats it, with the critic's sentence: "Branch points are the routing's, not the archive's: where veins meet there is always a body, never an invented knot."
10. **Text, chrome and limits.**
    - Every font size below 13 px was raised to 13 px, and uppercase mono tracking was tightened to fit.
    - `--ink-faint` moved from 34% to 54% (about 4.6:1 on the agar). Slip colours that failed 4.5:1 on paper were darkened, and leaf context paragraphs were raised to 8.2:1.
    - Label declutter treats the chrome (title, rule, scale, keys, slip, legend, years) as occupied ground. The key scrolls instead of running off a 900-px screen and hides the rule it repeats.
    - The zoom ceiling is 34× the far view. `?n=` accepts up to 20,000; asking for more prints "asked for 30,000; the archive grows at most 20,000" on the plate.
    - Asked-for camera flights are capped at 0.88 s and are interruptible by any input.
11. **Automatic quality tiers.** A governor watches real frame intervals once the plate has grown. Two seconds averaging over 25 ms step down one tier: tier 1 runs the organism at 30 Hz and caps resolution at 1.25×; tier 2 runs it at 20 Hz at 1×. It never steps back up. `?tier=` forces a tier and the HUD shows it. The data drawn is identical in every tier.

### The Musts

- **Render junctions as unmarked confluences; the legend says "branch points are the routing's, not the archive's".** *Fixed, further than asked.* There are no junctions to mark: every confluence is a real body, drawn as that body. The legend carries the sentence, and adds that where veins meet there is always a body. The far plate is protected: dish, outward colony names, golden arteries (now hub body to hub body) and black voids (`shots/01-far.png`).
- **Bring bridges in living mode up to their skeleton visibility.** *Fixed by making them identical.* Bridges and inferred-only relations are drawn by one pass with one alpha in both modes and never enter the field. `shots/01-far.png` and `shots/06-decoration-off.png` show the same marks.

The Shoulds (true chords on hover, the sheath fading on selection, automatic quality tiers) are all done. Of the "worth exploring" items, routing veins to real bodies became the core of the round, and replay by date is now the `Y` key and an ambient act.

### Verified, and how

- **Viewports.** 1440×900, 1600×1000 and 2560×1440 for far, mid, selection, key and the whole tour (`design/tools/shot.mjs`, headless Edge, GPU). Zero console or page errors in every run.
- **Tour.** `shots/tour.json` runs clean: far, zoom, hover, select Moby-Dick, Enter (falling, leaf), Esc, seek "Phaedrus", D, key, Y, ambient. The rAF loop holds 240 Hz (avg 4.16 ms, p95 4.3 ms at 1600×1000; p95 8.2 ms at 2560×1440).
- **Scale.** `?n=10000` builds in 1.35 s; `?n=20000` builds in 5.5–7 s and renders; `?n=30000` reports the clamp on the plate.
- **Bench** (`__plate.bench`). At 5k: sim 1.05 ms/step + render 1.30 ms at 1600×1000, 0.75 + 1.39 at 2560×1440. At 10k: 1.37 + 1.71 and 0.74 + 1.30.
- **Reduced motion.** Checked with Playwright's `reducedMotion: 'reduce'`: selection cuts to the body, the leaf fades in and Esc returns with no movement.
- **Contrast.** Computed with the WCAG formula for every changed colour pair.

### Still weak

- **Hub selection is honest but busy.** Moby-Dick's 40 lit relations run along many intra veins, so a third of Whiteness lights up (`shots/04-selected.png`). Thinning everything else helped; a per-destination summary ribbon would help more.
- **The trail field blurs crossings.** Two veins that cross without meeting can look like they merge at mid zoom, because the field diffuses. The tubes are exact, and `D` shows the crossing as a crossing, but in the living material a crossing can still read as a confluence.
- **Long build at 20k.** 5.5–7 s of layout and bundling on the main thread before the first frame, with no progress shown during the build itself.
- **Quality tiers are untested on a real laptop.** Every number here is from a desktop RTX 6000 Ada in headless Edge. The governor's thresholds are reasoned, not tuned.
- **Near zoom is still more illustration than microscope.** The sheath now thins on selection, but an unselected near view is a dense weave of fat tubes.
- **Lit routes show joints.** Consecutive segments of different counts change width abruptly, so lit strands can look jointed like bamboo.
