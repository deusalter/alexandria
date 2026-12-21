# Planet — notes

## Round 4 (Swarm pass)

### Section A polish
1. **Viewport-aware full-plate and sheet framing (`camera.js`, `agents.js`, `main.js`)**: replaced Codex's hardcoded `D = 1.98` (which slightly clipped the outer compass bezel on shorter hosted viewports) with viewport-aware `C.plateD()` (`2.34–2.20` across 640p–1440p) and `C.sheetD()` (`1.60 / (tan(FOV/2) * hypot(aspect, 1))`, `D ≈ 2.13–2.33` so the unrolled Lambert equal-area sheet fills 100% of the chart plate edge-to-edge with corner `rho ≤ 1.58`, safely inside the `rho = 1.90` / `dot(d, uT) = -0.92` bound), plus dynamic `C.maxD()` refreshed inside `flyTo()`.
2. **Complete engraved letter knockouts & summit-mark avoidance (`gl.js`, `labels.js`, `main.js`)**: lifted the `S == 0 || S == 8 || S == 12` gate on `FS_LINE`'s `uMask` knockout so record relation threads (`wrote`, `annotates`, `echoes`, `cites`, `recalls`, `drafts`, `inferred`) also break cleanly around lettering at ground level and when selected (`shots/04-selected.png`). Added merged summit-record marks (`isSummit`) to `labels.js`'s occupancy obstacle list so area labels at ground scale never touch summit marks.
3. **Zero console errors (`index.html`)**: added a local `data:,` icon link so standalone loads emit no `/favicon.ico` 404.

### Section B: Two new whole-image agent looks
Expanded `VERBS.plate` from `cosmos | vellum` to `cosmos | vellum | portolan | copperplate` (animated in `S.mood2`, tracked in `R.probe`'s contrast cache key, reversible in one `stepBack`, and respecting `D` decoration toggle without losing any real relationship or altering heights, positions, or year strata). Both new looks give Antigravity its own unmistakable printmaking & projection taste alongside Claude (`alpenglow`, `nocturne`) and Codex (`vellum`, `frost`).

#### 1. Antigravity — Florentine Verdigris Portolan Chart (`shots/16-agent-antigravity-portolan.png`)
Unrolls the planet onto a full-sheet Lambert equal-area chart filling 100% of the plate edge-to-edge (`C.sheetD()`, corner `rho ≤ 1.58` inside `rho = 1.90` / `dot(d, uT) > -0.92`) inside an engraved Florentine parchment-and-bronze alternating degree-scale border with vermilion cardinal ticks; oxidized verdigris-jade sea with coastal wave ripples, a decorative 16-wind warm-gold and vermilion rhumb rose (switched off by `D`), dark iron-gall ink lettering (`#1a110a` / `#3d1456`) with a thin opaque parchment knockout (`#efe4cc`) wherever bare ground contrast drops below 5.5:1 (≥ 6.5:1 measured on rendered pixels, 11.6:1–14.7:1 direct ink-vs-knockout across land, sea, and parchment), warm afternoon light, and ×1.6 vertical relief (declared in `#vscale`).

```json
[
  { "agent": "antigravity", "verb": "project", "params": { "as": "sheet", "over": 1.8 }, "reason": "Unrolled onto Lambert’s equal-area sheet." },
  { "agent": "antigravity", "verb": "orient", "target": { "massif": "Whiteness" }, "params": { "distance": "sheet", "heading": "route", "over": 1.8 }, "reason": "Equal-area portolan folio centred on Whiteness." },
  { "agent": "antigravity", "verb": "light", "params": { "az": 310, "alt": 34, "warmth": 0.45, "season": 0.1, "over": 1.5 }, "reason": "Warm Florentine afternoon light across the unrolled folio." },
  { "agent": "antigravity", "verb": "plate", "params": { "as": "portolan", "over": 1.6 }, "reason": "Full-sheet Florentine parchment portolan chart with verdigris sea, 16-wind rhumb rose and engraved degree-scale border." },
  { "agent": "antigravity", "verb": "exaggerate", "params": { "factor": 1.6, "over": 1.2 }, "reason": "Stood vertical relief up ×1.6 so lower terraces read clearly on the flat folio." },
  { "agent": "antigravity", "verb": "promote", "target": { "massif": "Whiteness" }, "params": {}, "reason": "Whiteness and its roads foregrounded." },
  { "agent": "antigravity", "verb": "name", "target": { "massif": "Whiteness" }, "params": { "kind": "range", "text": "the Escarpment of the White Whale" }, "reason": "Named from its own literary seam." },
  { "agent": "antigravity", "verb": "name", "target": { "sea": 38 }, "params": { "kind": "sea", "text": "the Strait of Holding" }, "reason": "Nearest unnamed open water." }
]
```

#### 2. Antigravity — Smoked Copperplate Mezzotint & Brass Orrery (`shots/17-agent-antigravity-copperplate.png`)
Sets the globe inside a matte smoked-obsidian mezzotint plate framed by an antique-brass astrolabe vernier bezel (5°/15°/90° ticks) and antique-brass 15° graticule, with burnished pewter seas ruled by horizontal copperplate burin hatching (switched off by `D`), champagne-silver bathymetry, and raking chiaroscuro side-light with ×1.5 relief.

```json
[
  { "agent": "antigravity", "verb": "orient", "target": { "massif": "Whiteness" }, "params": { "distance": "plate", "heading": "north", "over": 1.8 }, "reason": "Full hemisphere set inside the brass astrolabe bezel." },
  { "agent": "antigravity", "verb": "plate", "params": { "as": "copperplate", "over": 1.6 }, "reason": "Smoked copperplate mezzotint with burin-hatched pewter sea and brass astrolabe bezel." },
  { "agent": "antigravity", "verb": "light", "params": { "az": 245, "alt": 20, "warmth": 0.22, "season": -0.1, "over": 1.5 }, "reason": "Raking chiaroscuro side-light sculpting the terrain into chased relief." },
  { "agent": "antigravity", "verb": "graticule", "params": { "show": true }, "reason": "Antique-brass 15° graticule engraved across the copperplate." },
  { "agent": "antigravity", "verb": "exaggerate", "params": { "factor": 1.5, "over": 1.2 }, "reason": "Stood relief up ×1.5 for mezzotint depth." },
  { "agent": "antigravity", "verb": "promote", "target": { "massif": "Whiteness" }, "params": {}, "reason": "Whiteness and its roads foregrounded." },
  { "agent": "antigravity", "verb": "name", "target": { "massif": "Whiteness" }, "params": { "kind": "range", "text": "the Escarpment of the White Whale" }, "reason": "Named from its own literary seam." }
]
```

## Round 3D

### Fixes to the Round 3C review

1. **Fast wheel-in holds firmly at region height (A01–A03) and max zoom is a designed state**:
   - Raised the wheel region floor from `D_REGION_FLOOR = 0.24` (which was already a tight maroon hillside slice on large massifs) to a massif-scaled `regionFloorFor(d)` (`0.66–0.96`, `~0.83–0.96` on Whiteness) and gated it by gesture start distance (`wheelGestureStartD > regFloor * 1.08`). Any wheel-in gesture starting above region height—however fast or large (including eight `-350` notches at 50 ms apart)—holds cleanly at full-continent region height, steering gently off open sea or dark outer flanks onto the nearest massif so every fast flick lands with named continents, summits, coastlines and roads in view.
   - A deliberate second scroll gesture after pausing (> 320 ms) at region scale descends smoothly to the leaning ground landscape (`C.Dmin` raised slightly to `Math.max(W.sig[2] * 4.4, 0.088)` with record-web edge cap lowered to 48 and visible-massif area-name fallback so even close flanks and max zoom always orient the viewer).
2. **Ambient stays off close-up slopes and off the tangled "Mothers" web**:
   - Raised `actJourney()` and `ambientStep()` overland cruising altitude from `0.34` to archipelago/continent scale (`0.78–1.08`, climbing to `1.18–1.65` across straits) so journeys frame whole continents, coastlines and neighbouring shores rather than blank hillsides.
   - Replaced `arrive()`'s close-up ground dive (`Dfor('ground') * 1.6`, which triggered `S.wGround = 1` and drew 110 crossing arcs over Mothers) with whole-continent `frameMassif()` framing (`D ≥ 0.78`) plus gentle orbital drift, and disabled unfocused ground-web arcs while in ambient mode.
3. **Whole-image moves for Claude and Codex (and deepened Antigravity dusk)**:
   - Added two reversible, data-preserving appearance verbs to `VERBS` (`atmosphere`: `alpenglow | nocturne | frost | eclipse | clear`; `plate`: `cosmos | vellum`), animated smoothly in `ease()`, tracked in `R.probe`'s contrast cache key, and preserving every meaningful encoding (land = records, height = count, strata = 2011–2026 years, roads = real relations; `raise`, `lower`, `move`, `recolour`, `delete`, `connect` remain refused).
   - **Claude**:
     - *Golden Hour Alpenglow* (`present`, `sheet`, `waters`, `strata`): raking low south-west sunset, luminous apricot-rose limb corona, plum-violet valley shadows, molten golden sun-path specular glint across the straits, sunlit warm clouds, and unrelated neighbours veiled in twilight mist (`12-agent-claude-alpenglow.png`, `07-agent-claude-present-salt.png`).
     - *Lantern-Lit Nocturne* (`expedition`, `farside`): velvety midnight-indigo sky and sea with heightened golden 2025–26 writing-light constellations and soft silver-gold shorelines (`13-agent-claude-nocturne.png`).
   - **Codex**:
     - *Illuminated Swiss Vellum Atlas Plate* (`present`, `sheet`, `waters`, `farside`): dark starlit space transforms into warm ivory cartographic plate paper framed by an engraved double hemisphere neatline and 15° compass ticks; oceans become crisp cerulean Admiralty bathymetry with fine depth contours; north-up full hemisphere (`D = 1.98`) in crisp Alpine daylight with engraved 15° graticule and automatic dark-ink label contrast (`14-agent-codex-vellum.png`, `08-agent-codex-present-salt.png`).
     - *Arctic Polar Frost Survey* (`expedition`, `strata`): deep Prussian-blue polar atmosphere, glacial cyan-silver limb, icy bathymetric contours, and crisp silver-blue 15° graticule (`15-agent-codex-frost.png`).
   - **Antigravity**: preserved the unrolled Lambert equal-area sheet, ×2 vertical relief badge, and honest `raise` refusal, enriched with an *Amethyst Eclipse* dusk terminator and sparkling eastern writing lights (`09-agent-antigravity-errata.png`).
   - Curated summit labels above `D > 1.05` and shortened Codex's range name (`Survey Range I`) so agent views lead with whole-image atmosphere rather than text density.
4. **Full undo via `revert`, `stepBack`, and keyboard (`Backspace`)**:
   - `camState()` now records `{ T, N, D, selected, year, ownerProjection }`, and `agents.js` captures `G.baseCam` before the first applied directive.
   - `revertAll()` and a `stepBack()` that undoes the last remaining applied change restore exact camera `(T, N, D)` (with exact target snapping on `flyTo` completion), zoom, selection, year, owner projection, light, atmosphere, plate, morph, exaggeration, graticule, folds, published sheets, `untouched` state, and any refusal banner. `ease()` now snaps every eased channel cleanly to its target. Added `Backspace` as a keyboard shortcut for `stepBack` (documented in the legend).
   - Grouped each `direct(list)` call (bridge `graph.direct`, `window.graph.direct`, commission panel, and proposals) into a single undo batch in `G.batches` so one `stepBack`—whether via `graph.control`, `window.graph.stepBack()`, `Backspace`, or the Errata `Step back` button—undoes the entire last agent request and restores camera, zoom, selection, light, atmosphere, and plate to before that batch (`ok: false` when empty).
   - Holding/toggling `U` (`untouched` via key or `graph.control`) now also temporarily switches camera, zoom, selection, year, and projection to the pre-agent snapshot (`G.baseCam`) without altering `G.arr`, `G.batches`, or `G.log`, and restores the exact arranged camera and state on release.
5. **No always-on count statistics at rest**:
   - Removed record counts under massif names in orbit, beside summit names in region, beside pass marks (`)(`), and on merged ground summit records at rest. Counts now appear on hover, selection, legend open, or year scrubbing. Also flushed exiting label elements when moving or switching zoom modes to prevent Escape ghost labels.
6. **Route-clear lettering & engraved knockouts**:
   - Expanded clear-side candidate placement for `massif` (8 sides), `summit` (12 sides), `area` (11 slots), and `aname` expedition captions (perpendicular clear-side candidates along the route normal, with `S.inkScreen` included alongside `S.routeScreen` in `routeScreenPoints()`), weighting route avoidance above contrast tie-breaking.
   - Added engraved route knockouts in `FS_LINE` (`uMask[48]`, feathered glyph rects computed right after `L.position()` in `frame()`) so whenever no side around a summit or continent label is route-free, road and expedition strokes break cleanly under the letters to show the ground beneath.
   - Added side-switching hysteresis (`labels.js`: capped route penalty, `-24` stickiness on the current side, 700 ms post-switch cooldown, and 350 ms sustained-crossing lock while turning) so labels never flicker side to side as the globe turns. Retook `01-far.png`, `12-agent-claude-alpenglow.png`, `13-agent-claude-nocturne.png`, `14-agent-codex-vellum.png`, and `15-agent-codex-frost.png`.

## Round 3C

### Fixes to what the reviewer broke

1. **No featureless dead views (fast wheel, click, drag, ambient, max/min zoom)**:
   - **Fast wheel clamped to region scale**: rapid wheel-in bursts (`dt < 180 ms`, large delta) now floor cleanly at region scale (`D_REGION_FLOOR = 0.24`), landing on a rich terraced coastline with summits, works, and roads instead of a blank maroon hillside. A deliberate second gesture or slow wheel descends to the ground landscape ceiling, raised from `Dmin = 0.032` to `0.068` with softer max pitch (`0.92 rad` instead of `1.15 rad`) so maximum zoom is always a designed landscape; minimum zoom tightened to `Dmax ≤ 3.2` so fast wheel-out keeps the globe generous in frame. Wheel-in anchors over empty ocean or sparse low flanks steer gently toward the nearest massif/summit.
   - **Massif preferred over road on click**: `pickAt()` now checks land/massifs before routes at orbit and region scale, so clicking the centre of Whiteness descends onto Whiteness rather than picking a departing road. Clicking a road over open sea frames the strait with both endpoint continents in view instead of zooming into empty water; clicking open sea in orbit steers to the nearest massif.
   - **No-empty-sea drag guard**: when settled at region/ground zoom on the globe with no massif in view, the camera gently eases toward the nearest coastline.
   - **Ambient glides high across straits**: `actJourney()` weights against extreme open-ocean transits, and `ambientStep()` smoothly climbs to strait-framing altitude (`D = 1.08–1.65`) and accelerates (`0.18 rad/s`) whenever the path crosses water, keeping departure and arrival continents visibly in frame and eliminating the 20 s blank navy sea stretches.
2. **Hover cards cleared on wheel, drag, spin and flight**: `wheel`, `pointerdown`, and `updateHover()` immediately dismiss `#tip` whenever the camera is moving, eliminating stale cards floating over shrinking globes or open ocean.
3. **Label collisions & Escape doubled-label smear**:
   - `labels.js` now tracks fading-out labels by `id` and hides dropped labels immediately while the camera is moving or switching zoom modes (`orbit` ↔ `region`), eliminating the doubled ghost smear (`ARCHIVE, LEDGER, LOG`, `SALT`) after Escape. While moving, placement runs at ~20 Hz so zooming never lets labels converge mid-flight.
   - Agent range names (`aname` with `sub === 'range'`) now get vertical-priority placement with wider clearance padding and, in orbit mode, anchor cleanly onto the massif's lower/upper flank so they never merge across the summit triangle with the massif title. Region `area` names gained higher priority so the continent's own name always reads alongside the agent's range name.
4. **Antigravity name-quality guard**: replaced the hyphen-glued `the <neighbour>-facing Wall` template (which produced `"THE BLANK ON THE MAP-FACING WALL"`) with a literary topographic generator (`the Escarpment of the White Whale`, `the Headland of Rock Salt`, etc.) backed by `pickCleanKeyword()` and `guardPlaceName()` forbidding hyphen-joined compounds, clauses, and glued phrases. Sea naming no longer mutates shared state during `compose()` previews.
5. **Owner `O` key for Lambert sheet & 2560×1440 scaling**: wired `O` to toggle the Lambert equal-area sheet vs. globe (and added `O` to the legend key list). Added viewport-aware orbit distance `C.orbitD()` (`~2.19` at 2560×1440, `~2.38` at 1600×1000) and proportional label scaling `--ls` (`1.0` at 1280/1600, `1.42` at 2560) so the planet and its lettering fill 2560×1440 heroically.

### Arrangements strengthened to Claude's standard

- **Codex `present`**: now enters region scale cleanly for every massif (including Whiteness), swaps flat 78° overhead light for crisp Swiss north-west cartographic daylight (`az 135°, alt 36°, warmth 0.05`) that sculpts contours beside the 15° graticule, and shortens the range name to `Survey Range I · crest 1.10` with zero collision. Codex's **expedition** line uses a brighter survey-cerulean stroke with a stronger bone casing and bolder lozenge hairline so it reads unmistakably on Snow and ice.
- **Antigravity `present`**: removed the spherical atmosphere `rim` wash when `uMorph > 0` (which caused the pale empty slab on the left third of the flat sheet), framed at atlas scale (`D = 1.46`) in warm twilight (`alt 11°, az 145°`) with glowing 2025–26 night-side writing lights across the eastern massifs, poetic range name (`the Escarpment of the White Whale` / `the Headland of Rock Salt`), charming sea name (`the Strait of Holding`), honest `raise` refusal, and ×2 relief badge.
- **Claude `present`**: preserved intact (`the Heights of Bone-White`), with `WHITENESS` area priority restored alongside it.

### Text after agents act, hosted mode & bridge

- **Errata auto-collapse & commission target lock**: `#errata` collapses back to the one-line `#stamp` after 6.5 s of inactivity (paused on hover, in JSON view, or under `?errata=1`) and collapses when a new commission runs. `#commission` locks its target when opened so switching agents never drifts to another massif.
- **Hosted mode (`?embed=1&hosted=1`)**: hides all Planet chrome (`#title`, `#stamp`, `#btn-agent`, `#btn-legend`, `#column`, `#errata`, `#commission`, `#brief`, `#proposal`, `#flash`, `#vscale`, `#cartouche`) so only the globe, labels, and agent marks render inside the Alexandria shell. `?embed=1` without `hosted` is unchanged.
- **Common bridge reply & controls**: `graph.direct` accepts messages only from `window.parent` when embedded (or `window` when top-level) and replies with `{ type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }`. Added `graph.control` ops `stepBack` and `legend` alongside `revert` and `untouched`, replying `{ type: 'graph.controlled', op, ok }`. A `graph.direct` list arriving within 1 s of a revert settles instantaneously without replaying animation.

## Round three, second pass

### Text diet (137 words -> 4 words at rest)

- **Removed from the resting view** (measured in orbit, excluding data labels): dropped the italic subtitle ("The planet of a reading life"), the top-bar statistics line, the "AS SURVEYED · no agent has arranged this sheet · R commission" box, the "Heights ×1 · true to the count" badge, the bottom honesty sentence and key-hint row, and the 14 intermediate year labels + count footer on the right margin.
- **Kept at rest**: the title (`ALEXANDRIA`), the names on the globe, the Years colour ramp with only `2011` and `2026` labelled (intermediate years and record counts appear on hover or drag), one compact `Commission` button (`R`), and a quiet `?` button (`L`).
- **Conditional chrome**: the agent stamp appears only when an agent has arranged or proposed a view (or in `Untouched` mode); the vertical-scale badge (`Heights ×2 · Antigravity Ag`) appears only when heights are exaggerated and sits bottom-right so left panels never cover it.
- **Moved behind the legend (`L` / `?`)**: the archive statistics, the honesty rule (prominent at the top, reachable in one key press), and the full key list.
- **Errata**: dropped the introductory paragraph and tightened every agent directive's quoted reason to one short sentence.
- **Word count at rest in orbit (not counting data labels)**: **137 words before → 4 words after** (`ALEXANDRIA`, `Commission`, `2011`, `2026`, plus the `?` mark).

### Embed mode (`?embed=1`)

- Removes the title block, paper margins, and double neatline so the WebGL canvas fills the iframe edge to edge; tested at both 900×600 and 1600×1000.
- Keeps all interaction (pan, zoom, select, `Commission`, `?` legend, `U` untouched, slender floating Years ramp, and the floating agent-arrangement stamp when active).
- Accepts `{ type: 'graph.direct', list: [...] }` via `window.addEventListener('message', ...)` (ignoring any other shape) and replies with `{ type: 'graph.directed', ok, refused: [...] }`, queuing safely until boot completes.

### Loose ends fixed

1. **Agent & proposal controls exercised and fixed**: drove `View the JSON` / `Hide the JSON`, `Step back`, `Revert all`, and ambient proposal `Keep` / `Dismiss` via `shot.mjs`. Fixed three bugs found along the way: (a) moving the mouse over the canvas in ambient mode no longer dismisses an open proposal before the user can click `Keep` or `Dismiss`; (b) `ctx.cancel()` now cancels only `'agent'` timers instead of clearing the entire timeline, so dismissing a proposal in ambient no longer stalls ambient progression; (c) `revertAll()` clears any active proposal and `stepBack()` pops published sheets and pending queues cleanly.
2. **PBO readback console warning eliminated**: switched the quarter-res contrast probe PBO from `gl.STREAM_READ` to `gl.STREAM_COPY` (avoiding Chromium's spurious `READ-usage` shadow-copy warning while keeping async `fenceSync` + `getBufferSubData` readback) and cached the probe by scene state so idle frames do not re-render the probe FBO. Zero warnings at rest and during motion.
3. **Sea names fitted to water along basin axes**: `findSeas()` now computes a multi-source BFS coast-distance field on the sphere grid, fits each open-water basin's principal long axis via weighted tangent-plane PCA, and recentres along the channel. `labelSet()` aligns sea names to the basin's screen-space long axis and `labels.js` validates sampled points across the label footprint so no sea name ever lands on low land or hangs off the globe limb.
4. **Merged summit-and-record labels**: at ground level (and whenever a summit record is focused/selected), the summit count merges onto the single record label (`title + count + sentence`) instead of emitting two overlapping labels.
5. **Far edge-on hillside strata anti-aliasing**: `FS_LAND` now fades stratum ink lines, risers, contour form lines, and sharp inter-year colour steps with view distance, grazing angle (`dot(n, vSurf)`), and pixel band spacing at ground level (`uLift`), removing horizontal banding on distant hillsides while keeping foreground and orbit/region views crisp.
6. **Whole-continent framing**: precomputed a 24-sector shoreline hull per massif and added an iterative `frameMassif()` solver (used by `orient` at region distance and `frame`) that centres and sizes any massif inside the viewport with a margin, compensating for camera pitch and aspect ratio. Adjusted the orbit→region band threshold (`rel > 1.05`) so framed continents show their summits and passes.
7. **Full wheel descent & ascent verified at 5k and 20k**: verified orbit → region → ground → orbit by wheel at both 5,000 and 20,000 records with zero console errors or warnings, continuous camera pitch/scale transitions, and readable contrast-checked labels at every stage (5k: p50 8.5 ms, p95 16.8 ms, worst 33.3 ms; 20k: p50 12.4 ms, p95 20.8 ms, worst 48.8 ms in headless capture with screenshots).

### Still wrong / not changed

- **Scale ceiling**: the shared corpus generator (`design/shared/graph.js`) still stops at 20,000 records; `?n>20000` remains capped with a flash notice.

## Round three

The owner asked whether Relief's terrain could be a planet. This is that, as a new visualizer; `design/graphs/relief/` is untouched.

### What changed (from Relief)

- **A closed world.** The field lives on six cube-face texture layers with a margin, splatted on the GPU at three scales and read back for the CPU. There is no seam and no pole: no meridian, no pinch, nothing to see at ±90°.
- **Continents of motifs.** Massifs are laid out on the sphere by a force layout over their relations, so related subjects are neighbours. Land coverage grows slowly with N (`0.22·(N/5000)^0.16`, capped at 0.4), so 20k reads as more, larger, richer continents — 28 massifs and 306 summits against 25 and 104 — not a muddier map.
- **One continuous descent.** The camera is (target, north, distance). Pitch, terrain scale and patch radius follow log-distance on smooth steps. Orbit shows the globe with limb, atmosphere and terminator. Region leans and shows ranges, coasts, passes and works. Ground is a leaning landscape with a horizon and the records' sentences on their contours. Flights are Van Wijk on great circles. Drag keeps the grabbed ground under the pointer and spins on with inertia.
- **Relief's open faults.**
  - *The 150–270 ms hitch at 20k* is gone. Labels are capped at 28 new placements a pass, and the contrast probe is asynchronous (PBO + fence, collected a frame later). The worst frame in a full descent at 20k is 16.8 ms, and during two agents' performances it is 16.7 ms.
  - *The overprinted lettering at the zoom ceiling* is fixed. A record's sentence is its own block under the title, and a sentence the title already quotes is not repeated. The ceiling is now a landscape, not a close-up of one slope (`Dmin ≥ 0.032`).
  - *Reduced motion* gets cuts or 0.25 s fades for every flight and directive, and ambient shows stills.
- **Agents as surveyor and cartographer.** They speak a directive vocabulary `{agent, verb, target, params, reason}`, and every change goes through `window.graph.direct(list)`. Six requests come from the data; five work on any target. Three hands produce three surveys:
  - **Claude**: warm low sun, folds the unrelated neighbours, names from her words.
  - **Codex**: north up, overhead light, graticule, names by measurement.
  - **Antigravity**: unrolls the sheet, dusk, ×2, tries to raise land and is refused.

  The errata log supports step back, keep as named view (localStorage), revert all and JSON. There are also a live brief (B), a commission card (R), proposals with Keep/Dismiss, and an untouched view (U). Three honesty layers survive a screenshot: the siglum lozenge on every agent figure, the agent-coloured dashed neatline with "Arranged by …", and the legend/vertical-scale note when the encoding changed.

### Vocabulary

| Group | Verbs |
| --- | --- |
| Composition | `fold` / `unfold`, `promote` |
| Appearance | `light` (az, alt, warmth, season), `project` (globe / Lambert sheet), `exaggerate` (encoding change, always declared), `graticule` |
| Figures | `name` (sea, range, pass), `ink` (an expedition; every leg must be a real route), `annotate` |
| Camera and time | `orient`, `tour`, `wait`, `years` |
| Keeping | `publish` (a sheet with its own title block) |
| Refused, logged as REFUSED with the reason | `raise`, `lower`, `move`, `recolour`, `delete`, `connect` |

### Tried and dropped

- **Coverage.** 0.4+ land made a single super-continent with no sea between subjects. The layout now separates continents by `(ρa+ρb)·1.32 + 0.045`.
- **Night lights as a warm wash** over recent land read as a sunset, not as writing. They are now a stipple whose density is the 2025–26 record density, faded out below orbit.
- **Clouds at region distance** showed blocky value-noise cells. They are limited to orbit distances.
- **Relation arcs lifted by terrain scale** stood as vertical stakes into the sky at the ground. Lift is now bounded by the eye distance.
- **Interpolating a line toward a point beyond the horizon** drew lines into the sky. Lines are now broken at the horizon instead.
- **Sea naming by "furthest from any coast"** put every named sea on the far side. Seas are now any deep enough water, spaced 0.34 rad apart, so the near basins are candidates too.
- **Antigravity's longest-chain expedition** was a full DFS. It took 8.9 s at 20k. It is now bounded to the six longest roads per massif and takes 9 ms.

### Still wrong

- **Scale ceiling.** 50k could not be tried: the shared corpus generator stops at 20 000 records. `?n>20000` is capped and the page says so.
- **Sea names** are set at a point, not fitted to the basin. One can land on low dark land near a coast (Codex's "Basin 34" by Tides).
- **Summit and record labels overprint.** When a summit is itself a record (the snow-blind journal), its summit label and its record label sit almost on each other at the ground (03, 04).
- **Far hillsides seen edge-on** at the ground show tight horizontal strata banding. It is true to the data but busy.
- **Claude's present frame** can cut off the bottom of the continent it is presenting (07).
- **Console warning.** Chromium prints a "READ-usage buffer was written, then fenced, but written again before being read back" performance warning about the probe PBO, roughly twice a second. It is not an error, and the data reads back correctly.

### Shell control bridge (added 19 Dec 2026 by design/shell)

A second listener at the end of `js/main.js`. It takes `{ type: 'graph.control', op: 'revert' | 'untouched', on }`, only from the parent window, and calls `window.graph.revert()` or `window.graph.untouched(on)`. It replies `{ type: 'graph.controlled', op, ok }`. This lets the shell's Revert all and hold-U reach the graph over postMessage. The shell's Step back works by reverting and then sending again the lists that are still in force. Nothing else in the graph was changed.
