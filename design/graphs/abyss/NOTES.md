# Abyss — the archive as a living water column

Model: claude-opus-5-5

## Concept

The archive is a column of black water and its records are organisms that make their own light. Each colony
(cluster) hangs below a few lantern-bearing giants, its hubs, the way a siphonophore or a medusa hangs from its
float. Passages and notes are dinoflagellate sparks, works are ctenophores with comb rows, motifs are medusae.
Real edges are threads and zooid chains strung between two organisms. Age is depth: what entered the archive in
2011 hangs deeper, dimmer, bluer and out of focus. Colonies sit at the depth of their mean year, so the oldest
blooms are lowest in the frame. Touching an organism makes it flash, and the light travels only along its real
chains, hop by hop with delay and decay. That flash is how hover and selection are shown.

Zooming is a descent. From far away you see blooms from a submersible, with chart lettering under each colony.
At mid distance the organisms have distinct shapes. Up close the screen becomes a microscope field: a darkened
circular stage, readable labels, and a specimen card with the record's real text.

## Technique

- Raw WebGL2. There is no library and no build step. Rendering is HDR into RGBA16F targets and needs `EXT_color_buffer_float`.
- **Nodes** are one instanced quad each. They fetch position (x, y, depth, seed) and state (flash time, flash strength, eased focus, growth time) from RGBA32F textures by `gl_InstanceID`. Each type has its own procedural shape in the fragment shader (theca and girdle, comb rows with travelling iridescence, a bell with marginal lights and tentacles, a lattice with spines, and so on). A small organism shows as a spark and its full shape cross-fades in as its on-screen radius grows. A per-node crowding gain stops dense cores from clipping. Old nodes get depth-of-field blur (CoC), except the hubs, which stay lit.
- **Edges** are one instanced 18-segment strip per real edge. Each is a world-space quadratic Bézier with sag (bridges sag like catenaries) and sway from an analytic current. The same current function exists in GLSL and JS, so threads stay attached to both endpoints and labels and picking match what is drawn. Kind sets the style: `contains`/`wrote` are mucus threads; `echoes` are paired zooids; `inferred` has beads only, with no thread, spaced by confidence, blinking intermittently; `bridges` are great siphonophores; the other kinds are zooid chains. Provenance sets colour. A travelling-pulse term lights an edge when a flash crosses it. Where many chains converge on one organism, each chain dims close to it, so a hub reads as a knot and not a white-out.
- **Flashes** are a CPU BFS over real adjacency. It writes per-edge (start, direction × strength, travel time) into an instance buffer, with per-hop caps. Hubs with degree above 48 absorb the flash beyond the first hop.
- **Light in water:** a quarter-resolution scatter pass (wide energy-normalised gaussians tinted blue), a Jimenez 13-tap bloom over 6 mips, and soft saturation of both, so dense blooms glow without burning. Hue-preserving ACES is applied on the max channel, and the hottest cores whiten. The composite adds slight chromatic dispersion, the microscope stage vignette at near zoom, a faint surface gradient and IGN dither.
- **Marine snow** is 2600 analytic flakes in three parallax layers, lit only by sampling the scatter target. They are point-shaped and drift; they never form a line.
- **Layout** (`js/layout.js`, rewritten in round two): each colony is grown as a siphonophore from its own real chains. The float is the heaviest record; the bell is its neighbours that have at most two chains inside the colony; K = 1–6 arms (from the float's degree) are a round-robin depth-limited DFS along real intra-colony edges, each laid out as a clothoid whose total coil grows with the colony's span of years; records with more than three leaf children carry them as a cormidium (sunflower whorl), others hang as alternating beads. Colonies are placed by ordinal mean year (older deeper; the depth ruler on the left reads it) and by relatedness. Deterministic for a given `?seed=`.
- **Labels** are DOM spans on a greedy grid declutter with hysteresis, kept out of the chrome corners. Cluster labels are chart lettering that cross-fades out as you descend.
- **Camera** uses log-zoom smoothing about the cursor, inertia, and van Wijk & Nuij smooth zoom/pan for every fly-to (click, search, `[ ]`, ambient legs).

## Honesty rule

> Every organism is a record and every thread between two of them is a real relation; light moves only along those threads, outward from an organism you touched or one a caption is quoting — what drifts, sways or twinkles on its own is decoration, and D withdraws it.

(The sentence is on the graph, bottom right. The legend carries the longer form.)

Notes:
- The current sways the chains but never detaches one. Positions stay those of the layout plus a small bounded sway, which `D` freezes.
- Round one's idle "currents" fired real flashes from a decorative trigger. They are gone. The idle life is now a twinkle: a single organism brightens white-blue and fades, locally, and the light never travels.
- `D` removes snow, scatter, bloom, dispersion, depth-of-field, sway animation, pulsing, iridescence and the idle currents. A caption ("decoration withdrawn · what remains is data") confirms the mode. `?deco=0` starts in that state.

## Semantic zoom (descent)

1. **Column (far):** each colony as its siphonophore body (float, stems, cormidia), faint currents between colonies (thickness = number of real chains), colony names as chart lettering under each body, depth ruler on the left.

1. **Bloom (far, under ~12–30 px):** sparks, lanterns, colony glow. Only intra-colony threads and the great bridges show; long edges fade. Cluster names appear as chart lettering with organism counts.
2. **Organisms (mid):** shapes cross-fade in, chains become beaded, inter-colony chains appear, and the hubs and largest organisms get labels.
3. **Specimen (near, over ~55–120 px):** the microscope stage. Full shapes, readable labels for most organisms in view, and the specimen card with the real passage, note or gloss, its provenance, entry year and its real chains counted by kind.

Every gain is a smooth function of the level weights, so levels cross-fade. The gauge (top right) shows magnification, field name, counts and a scale bar in "reaches" (one reach = mean neighbour distance).

## Ambient (`A` or `?ambient=1`)

All chrome hides. A submersible drifts between colonies forever. Each leg is a van Wijk flight to a colony picked by weight of real inter-colony edges (bridges ×6) and penalised for recent visits. The framing alternates between the whole water column, a whole colony and a dive among its organisms, followed by an 8 s dwell with slow micro-drift. Captions alternate between colony name with keywords and a real quote from a real organism in that colony with its attribution. When a quote appears, that organism flashes along its real chains. The colony's own chart label yields while its caption shows. Any key or pointer movement returns control.

## Controls

| key | action |
|---|---|
| drag / wheel | inertial pan, zoom about cursor |
| click | select (fly to, open specimen, hold the neighbourhood lit) |
| dbl-click | zoom in at point |
| hover | flash along real chains and light the true 1–2 hop neighbourhood |
| arrows, W/S, Q/E | pan (Q/E pan horizontally because A and D are taken) |
| + / − | zoom |
| 0 / Home | reset to the whole column |
| / | seek (search organisms and colonies), Enter flies there |
| [ ] | step to the previous / next real neighbour of the selection |
| Enter | (with a selection) descend to specimen magnification; at specimen magnification, fall into the record's page (Esc, Backspace or Enter returns) |
| Esc | close search / deselect / back out one level |
| D | decoration on/off |
| L | legend |
| P | performance HUD |
| A | ambient drift |

URL params: `?n=`, `?seed=`, `?zoom=far|mid|near`, `?focus=<ref or colony name>`, `?select=<ref>`, `?open=1`, `?ambient=1`, `?hud=0|1`, `?deco=0`, `?legend=1`, `?grow=0` (skip the rising-into-light intro), `?from=<ref>` (arrive on that record at specimen magnification, then pull back to mid), `?mag=` (magnification relative to the whole-column fit). `?n=` above 12 000 is clamped with a visible note under the title. (`?sink=` is gone with the old buoyancy layout.)

## Measured performance

Method: headless Edge through `design/tools/shot.mjs` on this machine. Its rAF runs at 240 Hz, so frame time sits at 4.17 ms and does not measure cost. The HUD (`P` / `?hud=1`) reports JS time per frame (`performance.now` around update and submit) and GPU time per frame from `EXT_disjoint_timer_query_webgl2`. Numbers were read from the HUD about 5–7 s after load, dpr 1.

| case | js avg | gpu avg (p95) | layout |
|---|---|---|---|
| 5 000, far, 1600×1000 | 0.20 ms | 1.04 ms (≈3.2) | ~225 ms |
| 5 000, mid (Lighthouses), 1600×1000 | 0.27 ms | 0.69 ms | |
| 5 000, mid (Whiteness, densest), 1600×1000 | 0.22 ms | 2.81 ms (4.67) | |
| 5 000, near, 1600×1000 | 0.31 ms | 0.87 ms | |
| 5 000, far, 2560×1440 | 0.19 ms | 1.11 ms (2.76) | |
| 10 000, far, 1600×1000 | 0.22 ms | 1.98 ms | ~450–530 ms |
| 10 000, mid, 1600×1000 | 0.22 ms | 2.86 ms | |
| 10 000, near, 1600×1000 | 0.31 ms | 1.30 ms | |
| 10 000, far, 2560×1440 | 0.19 ms | 1.53 ms (3.02) | |
| 10 000, mid (Whiteness), 2560×1440 | 0.24 ms | 2.81 ms (3.61) | |
| 10 000, ambient, 1600×1000 | 0.26 ms | 3.68 ms (4.59) | |
| 12 000, far, 1600×1000 | 0.22 ms | 2.98 ms (5.13) | ~550 ms |

Every case fits inside a 16.7 ms frame with a wide margin. The worst p95 GPU time measured was 5.1 ms (12k). Label declutter is the largest JS cost and stays under 0.5 ms at p95.

## Unresolved

- From far away, colonies are still mostly soft round blooms with a lantern on top. The siphonophore or medusa silhouette reads in the larger colonies and at 10k, but not in every one.
- The largest colony (Whiteness, 1009 organisms) is very dense at mid zoom. Its core is a bright lamp-glow where individual organisms are lost, and when you select it, it is the busiest frame in the piece.
- Flashes depend on timing, so stills catch them at arbitrary moments. The motion carries them better than any shot.
- The reticle around a selected giant hub is large. Label declutter is greedy and can drop a label you would want when the specimen card covers the right third of the screen.
- Layout takes about 0.5 s at 10k and runs on the main thread during the loading veil.

## Next round

- Give colony bodies real siphonophore anatomy at far zoom: a stem from the float, with the colony strung along it by sub-structure, so the silhouette comes from the data's internal structure and not only from buoyancy.
- Thin the largest colonies at mid zoom by depth of field on the colony's own internal age, plus a local exposure adaptation like an eye adjusting to the dark.
- Move flash propagation to the GPU (transform feedback) so whole-archive "storms" can follow real paths at 12k+.
- Add sound: a low hydrophone hum, with clicks timed to real flash arrivals.
- Move layout to a worker, and cache it per seed.

## Round two

### What changed and why

The critic found the near view a delight and the far view a failure: about 25 similar cyan blobs tied with dashes. The creative director asked for a water column with depth, each colony a creature with its own body plan grown from its data, real darkness between them, and relations that appear when light passes rather than as permanent dashes. I kept the organisms, the specimen card, age as depth and the flash that travels only along real chains, and rebuilt the far view.

1. **Each colony is a siphonophore grown from its own real chains.** `js/layout.js` was rewritten. The float is the colony's heaviest record. Its stems are walks along real intra-colony edges, laid as clothoids. Every stem segment is a true edge, and stems are always drawn. The number of arms comes from the float's degree. How tightly they coil comes from the colony's span of years. Cormidia are leaf records whorled on their parent. So Signal is a single loose S-curve, Whiteness is a six-armed pinwheel, and Datum has short arms around a dense bell. The far view now shows anatomy instead of glow, with black water between the creatures.
2. **Depth means something.** Colonies sit at the ordinal rank of their mean year of entry: the oldest are deepest, bluer and dimmer through a depth fog. A ruler on the left reads it (2018 at the bottom, 2023 near the top). There is faint surface light at the top of the frame.
3. **Relations are shown honestly at each distance.** Between colonies, the critic's dashes are replaced by currents. Each colony keeps its two strongest pairs (with at least 3 chains) plus any pair with at least 30% of the maximum. A current is one faint thread whose thickness is the number of real chains between the two colonies. Currents fade almost to nothing by mid zoom. Every other single chain appears only when both ends are in view, only at mid–near zoom, and fades with on-screen length. A chain also shows while light is passing along it. Beyond the first hop, light that leaves a colony now runs along the current rather than along one more long single line. From a great hub, the first hop lights at most the 40 chains drawn for it.

Smaller changes:
- Selecting a hub draws at most 40 chains, chosen round-robin by kind and destination colony, heaviest first. The specimen card says "265 real chains · 40 drawn, one per kind and colony in turn" and lists what is not drawn, by kind and colony.
- Real records have a lit warm-white nucleus. Generated filler is empty glass with no nucleus, at about half the light.
- Enter at specimen magnification opens the record's page. The specimen card grows into it with a 640 ms FLIP; reduced motion skips that. The page is a 64ch column, 19px/1.62 Old Standard on dark, with the full text and the record's real chains. For a generated record the page says plainly that it is filler with no text, and its list is headed "its generated chains". `?from=<ref>` arrives on that record and then pulls back to mid.
- D now gives a visible flare: the snow brightens once, then decoration fades out over 0.5 s.
- Zoom is clamped from 0.55× fit out to about 210 px per reach in. Zooming in anchors to the nearest organism, so you never land in black.
- Colony labels sit under each body and are placed first in a shared declutter grid that keeps clear of all chrome. Organism labels get a dark radial plate behind them.
- Ambient captions every 13–18 s, shown 9 s: a real quote from a real organism (its light runs along its real chains), or the colony's name and keywords.
- Read text raised to 13px: legend, specimen meta, and the legend now hides the plate rather than covering it.

### The Musts and my answers

- **Must: bundle inter-colony edges at far zoom into a few weighted currents (count = thickness); drop the dashed palette.** Done. Single inter-colony chains are not drawn at far zoom. Currents are drawn per colony pair, with thickness from the count.
- **Must: mark idle currents visibly as decoration.** Done more strongly than asked. The idle trigger no longer causes data-shaped events at all. Idle life is a local white-blue twinkle on one organism, which never travels, and the rule sentence says so. Real flashes happen only on touch, selection, `[ ]`, or for an ambient caption's quoted organism.
- **Should: local exposure adaptation / dark plates behind labels.** Dark plates are done. Exposure is handled by anatomy rather than adaptation: the Whiteness blot came from a hub with 265 drawn chains, and that is solved by the stem layout plus the hub cap.
- **Should: clamp zoom.** Done, with an organism-anchored zoom.
- **Worth exploring: spiral siphonophores grown along a spanning tree from the float.** This is the centre of round two.
- **ITERATION-BRIEF:** aggregates between far and near (yes); single edges only when both ends are in view, plus the held organism's (yes); hub selection readable with ≤40 chains and the rest listed (yes); real versus generated told apart at mark level, and Enter on generated answers (yes); enter from where you were via `?from=` and leave by falling into a page (yes); ambient says something true (real quotes); `?n= ?zoom= ?focus= ?ambient= ?hud=0` (yes, 10 000 and 12 000 tested, 20 000 clamped with a note); the rule in one sentence (yes).
- **Declined:** nothing outright. The pixelfield stubs and murmuration's land transition (cross-pollination) were not adopted. Currents and the D flare cover the same needs here.

### Verified, and how

All through `design/tools/shot.mjs` (headless Edge). There were zero page errors in every run.
- far, mid, near and select at 1600×1000; far at 1440×900; mid at 2560×1440; `?n=10000`; `?n=20000` (clamped to 12 000, with a note).
- `?ambient=1` at 14, 19.5 and 30 s; `?deco=0`; `?from=p-walden-2`; Enter on a generated author (`au-ines`); the whole of `shots/tour.json` (12 shots, including the leaf page).
- Performance (avg / p95 GPU ms, HUD timer queries): 5k far 2.3 / 5.1, 5k mid 0.9 / 3.2, 10k far 1.1 / 3.0, 10k mid 1.9 / 4.6, 10k 2560×1440 far 1.5 / 2.8, 10k ambient 1.9 / 3.8, 12k far 4.8 / 6.0. JS is under 0.5 ms. Layout takes 0.07–0.1 s at 5k and 0.15–0.24 s at 10k, faster than round one. (The performance table above is round one's.)

### Still weak

- At far zoom the currents are honest but still straight-ish lines that cross colonies. Routing them around bodies would read more like water.
- At mid–near zoom, light leaving a held organism still draws its first-hop chains as long straight lines across the frame (see `05-ambient.png`). They are real and transient, but they are the least organic thing left.
- The depth ruler is ordinal. Colonies are spaced by rank of mean year, so the year ticks are unevenly spaced, and at 10k the lower ticks can fall outside the frame.
- Organism labels on the water are still 12px serif, with a dark plate. Raising them to 13px costs about a fifth of the labels to the declutter.
- Cormidia in the largest colonies (Whiteness, Salt) still clump into bright knots at far zoom.
