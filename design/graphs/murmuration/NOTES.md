# Murmuration — notes

## Round 3E (20 December 2026)

### Less plain without drawn figures — sky, weather, water & flock behaviour

- **Richer resting dusk (`js/shaders.js`, `js/choreo.js`, `js/main.js`):** Deepened the twilight zenith and western apricot-ember horizon, added subtle physical crepuscular dusk rays fanning upward from behind the Fife hills, upgraded the stratocumulus deck with directional sun-edge lighting (dark slate cloud bellies against glowing coral-amber undersides), and added a quiet periodic headland lighthouse gleam along the near Fife ridge alongside twinkling harbour lights.
- **Luminous Firth of Forth mirror (`COMPOSITE_FS`):** Added per-mood deep water trough colour (`uWaterDeep`), crisper anisotropic wave-crest shading, stronger golden western sun-path glitter facets, and clearer, longer undulating flock reflections across the water.
- **More organic, wind-coupled flock behaviour (`flightPos`, `BIRD_VS`):** Coupled flock wander, curl lobes, and perimeter wisp filaments to `uWind`, varied silhouette personality per flock (sweeping ribbons, hooked crescents, vortex curls), added a secondary harmonic shimmer ripple to banking waves, scaled bird size gently by viewport area (`uVpScale`) so flocks stay lush and velvety on 1920×1080 and 2560×1440 displays, and widened the timeline layout (`SPAN_X = SIDE * 1.94, SPAN_Y = SIDE * 0.88`) with slightly higher horizon clearance (`el 13.3°`, `bot 23.6%`) so the lowest flocks (`Fathers`) stay clear above the Fife treeline.

### Section A polish across sizes, zoom, decoration off & reduced motion

- **Responsive scaling & margins (`index.html`, `js/main.js`, `js/choreo.js`):** Added `--ui-scale` (`clamp(min(W/1440, H/900), 0.86, 1.38)`) across captions, node labels, shore ruler, colophon, and canvas notation so typography grows cleanly on 1920×1080 and 2560×1440 (`capFontAvg` 18.8 px at 1024×640 → 24.2 px at 1600×1000 → 30.0 px at 2560×1440) while enforcing a strict `≥ 11 px` minimum everywhere (including `.ag-g` glyphs).
- **No missing captions, no overlaps, no lines through letters (`placeCaptions`, `labelPass`, `drawNotation`, `index.html`):**
  - Capped the caption outlier skip at `min(5, floor(own.length * 0.02))` (fixing the bug where `Whiteness` at 1,009 birds skipped 40 birds and then rejected its own caption), added four outer cardinal fallback anchors, and scaled occupancy ink thresholds by `max(1, N / 5000)` for `?n=20000`.
  - Punched padded `destination-out` gaps in `#notation` behind every visible caption and title box so rank/arc tracks never strike through letters.
  - Added `paint-order: stroke fill` knockout halos (exact `#e6e3dd` on flat paper `D`, sky-matched translucent halos in sky/night modes) and 4-side label placement (`right/left/above/below`) in `labelPass()`.
- **Reduced motion (`js/main.js`):** Snapped `ui.flat`, `focusOn`, `k.feat`, `yearsVisible`, camera zoom easing, and caption anchor placement when `prefers-reduced-motion: reduce` (or `?rm=1`) is active, and included `WX.wind` in the static-sim dirty signature. Measured `0.00%` idle pixel change before and after `graph.direct` + `stepBack`.
- **Zero console errors:** Added `<link rel="icon" href="data:,">` in `index.html`.
- **Pan & zoom performance (1600×1000, headless Edge ANGLE/D3D11):** 5k actively panning/zooming **238.6 fps** (`p50 4.2 ms, p95 4.3 ms, worst 8.4 ms`); 20k actively panning/zooming **208.1 fps** (`p50 4.2 ms, p95 4.3 ms, worst 29.2 ms`).

### Two new whole-image agent looks (zero drawn figures)

Both looks are pure whole-image atmospheric moves (sky, weather, time of day, water reflection, ink depth, tempo, real streams) with no drawn contours or floating notes, keep every flock and real relationship readable, sign themselves in the one-line agent stamp, and revert cleanly in a single `stepBack`.

#### 1. Claude Code — *Silver Sea-Haar* (`haar`, `shots/13-look-claude-haar.png`)

High-key pearl-and-oyster Scottish sea mist rolling up the Firth of Forth: ghostly sumi-e Fife ridges, strong atmospheric depth separation across near/far flocks (`uMist`), glassy pewter reflection, and hushed slow drift (`tempo 0.58×`).

```json
[
  { "agent": "claude-code", "verb": "light", "target": null, "params": { "sun": -1.15, "mood": "haar", "with": true }, "reason": "Pale silver sea-haar rolling up the Forth." },
  { "agent": "claude-code", "verb": "weather", "target": null, "params": { "cloud": 0.22, "haze": 0.92, "wind": 0.06, "mist": 0.90, "with": true }, "reason": "Still pewter water and drifting coastal mist." },
  { "agent": "claude-code", "verb": "tempo", "target": null, "params": { "rate": 0.58, "with": true }, "reason": "Hushed, unhurried drift." },
  { "agent": "claude-code", "verb": "frame", "target": "all", "params": { "over": 1.6 }, "reason": "The whole firth in silver mist." }
]
```

#### 2. Antigravity — *Firth Borealis* (`aurora`, `shots/14-look-antigravity-aurora.png`)

December solstice northern lights over Fife: sinuous emerald-jade and violet aurora curtains restrained behind dense velvet-black flock silhouettes over a luminous northern twilight airglow floor (`uAurora`), twinkling stars and Fife harbour lights, rippled emerald-obsidian Firth mirror, brisk wheeling tempo (`1.38×`), and two continuously flying starlight-gold real cross-flock relation streams (`Whiteness → Mothers` and `Whiteness → Fog and white-out`). Hosted `1280×740` still at `shots/14-look-antigravity-aurora-hosted-1280x740.png`.

```json
[
  { "agent": "antigravity", "verb": "light", "target": null, "params": { "sun": -7.6, "mood": "aurora", "with": true }, "reason": "Winter solstice northern lights over Fife." },
  { "agent": "antigravity", "verb": "weather", "target": null, "params": { "cloud": 0.14, "haze": 0.08, "wind": 0.62, "aurora": 1.0, "with": true }, "reason": "Clear northern sky and wind-rippled emerald water." },
  { "agent": "antigravity", "verb": "tempo", "target": null, "params": { "rate": 1.38, "with": true }, "reason": "Brisk wheeling under the curtains." },
  { "agent": "antigravity", "verb": "stream", "target": { "from": "Whiteness", "to": "Mothers" }, "params": { "with": true }, "reason": "Long-range real ties luminous against the aurora." },
  { "agent": "antigravity", "verb": "stream", "target": { "from": "Whiteness", "to": "Fog and white-out" }, "params": { "with": true }, "reason": "Distant archival crossings lit against the aurora." },
  { "agent": "antigravity", "verb": "frame", "target": "all", "params": { "over": 1.6 }, "reason": "Wide under the northern lights." }
]
```

## Round 3D (20 December 2026)

### Fixes for every Round 3C review fault

1. **Bounded camera & ease-back on fast drags (`clampCamera`, `pointermove` in `js/main.js`):** Inset the camera's allowed envelope by viewport half-extents (`0.72×` horizontal, `0.44×` lower / `0.68×` upper vertical, collapsing smoothly to `(FIT_X, FIT_Y)` at far zoom) and tightened the nearest-flock-near-centre invariant to `0.36` of the half-viewport at rest (`0.48` soft rubber-band while dragging), bleeding outward fling inertia (`τ ≈ 0.05 s`) and easing back (`τ ≈ 0.09–0.10 s`) on overshoot. Synced `cam.anchor` whenever clamping adjusts the camera during wheel zoom. Re-running the reviewer's fast drag (`A10`, `A11`) and slow drag (`A12`) keeps 18–20 flocks filling the sky with no empty half-frame.
2. **Flock name contrast floor across all skies (`placeCaptions`, `isDarkAt` in `js/main.js`, `drawNotation` in `js/choreo.js`, `index.html`):** Raised folded-flock caption opacity floor from `0.46` to `0.72` with stronger multi-pass sky halos, switched `body.night` to full night (`sunEl < -5.5°`) and added per-caption sky-luminance contrast (`isDarkAt(y)` / `.on-dark` + `body.dark-top` below `-4.0°`) so Antigravity's blue-hour `squall` uses cream ink in the dark cobalt upper sky and dark ink over the bright rose-apricot lower sky. Tightened caption fade-in/out (`0.09 s / 0.08 s`), raised transient bird-crossing tolerance, dropped captions instantly on hard chrome overlap, and handed off flock captions to roost labels earlier (`2.5–3.4×` fit) so no faint ghost names linger.
3. **No orphan or drifting record labels (`labelPass`, `placeLabels`, `evictLabel` in `js/main.js`):** Fixed the `requestAnimationFrame` race where an evicted label returned to `pool` still received `.on` on the next frame and stayed frozen at its pre-drag coordinates in empty sky. Pooled elements are now hidden (`display: none`), the rAF callback checks `shown.get(i) === el && nodeLanded(i)`, stale hover clears immediately on `pointerdown` and `wheel`, and `placeLabels()` evicts any unlanded or offscreen node every frame without clamping labels away from their birds.
4. **Ambient mode — no empty-sky travel frames and no ghost-only proposals (`updateAmbient`, `nextFlock`, `updateProposal` in `js/main.js`, `V.fold`, `compose`, `propose` in `js/choreo.js`):** Raised van Wijk flight curvature `rho` from `1.1` to `1.58` (capped at `0.94×` fit width) so departing, arriving and intervening flocks remain in frame mid-flight; weighted `nextFlock` toward richer roosts (`≥ 95` birds, `≥ 12` real). Raised `fold` density floor (`dim 0.42`, `mass 0.52`, `scale 0.82`), reordered Claude's `light` arrangement so `afterglow` light, weather, `promote` and `gild` bloom together while keeping the top five ties full-bodied, dropped `clear` from ambient proposal cycling, fixed `propose()` headline selection, and fixed `dismissProposal()` truncation order so 85 s ambient sessions complete with zero page errors.
5. **Roost label collision pass after fast wheel-in (`labelFont`, `labelWidth`, `labelPass` in `js/main.js`, `index.html`):** Aligned `labelFont` with the CSS cascade (`p-human` Caveat over `t-motif` small-caps, removing stray `letter-spacing` on Caveat), cached live rendered DOM widths/heights (`lw`, `lh`), widened collision margins (`±10 px` horizontal, `±7 px` vertical), added right-then-left side placement so left-edge roost nodes fan outward into open sky, and ordered the single collision pass by priority (`focus` → `roostHubs` → real records → generated stand-ins). Re-running the fast 8-notch wheel-in (`A03`) and `03-near.png` yields zero colliding labels.
6. **Score panel collapse in 3–4 s (`frame`, `changed` in `js/main.js`):** Replaced clamped-`dt` `scoreIdleT` accumulation with wall-clock `performance.now() - scoreLastActAt >= 3500` so the score reliably collapses to its one-line stamp 3.5 s after the agent finishes acting (`U3` open at 6 s while finishing, `U4` collapsed at 9 s).
7. **Exact undo & "as it was" (`U`) framing (`captureBaseline`, `setCursor`, `stepBack`, `stepForward`, `revertAll`, `toggleUntouched` in `js/choreo.js`, `snapshotView`/`restore` in `js/main.js`):** Grouped each `direct(list)` / `graph.direct` / commission call into a single batch with its pre-batch `{ x, y, zoom, sel }` snapshot so one `stepBack` (through `graph.control`, `window.graph.stepBack()` or `[`) undoes the whole last agent request and restores camera, zoom, selection, sky, weather, flocks, streams and tempo verbatim (`stepBack` returns `false` when nothing remains; `]` steps forward by batch; `revert` / `Z` restores everything to the initial baseline). Holding or toggling `U` (`graph.control` `untouched` `on: true/false`, or standalone `U` hold/tap) now saves the arranged camera/zoom/selection, eases smoothly under ~500 ms (`0.38 s` camera fly, `0.11 s` sky/flock easing) to the pre-agent resting view (`baseline`), and eases back to the exact arranged view on release. Verified with `node design/archive/shell-audit/p5/holdall.mjs design/archive/shell-audit/p5 murmuration`, `node design/archive/shell-audit/p4/onestep.mjs murmuration` (`steps left in graph 1 expected 1 OK`), three stacked agent requests (`Claude → Codex → Antigravity`), standalone hold/tap `U`, and the parent-frame bridge suite (`0` failures).
8. **No always-on counts or explanatory text at rest (`compose`, `V.note`, `drawNotation` in `js/choreo.js`, `updateMarks`, `placeYears` in `js/main.js`):** Shortened Claude and Codex `light` notes from bird/archive counts to concise signed attributions (`C · evening subject — Claude`, `Cx · measured subject — Codex`) with full counts surfaced on hover; removed raw tie counts from Codex's `gather` rank title and moved-flock counts from the shore line (`off her years · arranged by …`); gated agent-sent stream relation counts on hovering either endpoint flock.

### Verified

- Re-ran the reviewer's step suites (`steps-A-abuse.json`, `steps-U-commission.json`, `steps-C-ambient.json`, `steps-X-bridge.json`) redirected to scratch, plus exhaustive undo tests (all 18 moves × `revert` & `stepBack`, `Z` & `[` keys with active selection, and 10 bridge undo cases via `host.html`), hosted mode (`Claude`/`Codex` `light`, `Antigravity` `gather`), `1280×800`, `1600×1000`, `2560×1440`, `?embed=1`, `?embed=1&hosted=1`, and `?n=20000`. Zero console or page errors.
- Retook the 11 changed stills in `shots/` (`01-far`, `hero@2x`, `03-near`, `05-ambient`, `07`–`11`, `embed-900x600`, `embed-1600x1000`).

### Still open

- Kept views in `localStorage` still store directive lists rather than snapshots.
- Live window resize mid-session, touch/trackpad pinch, and real-hardware GPU feel were not tested in headless Edge.

## Round 3C (20 December 2026)

### Resting beauty — from dark blobs to sculptural starling ribbons

- **Calligraphic flock silhouettes (`js/shaders.js`, `flightPos`):** Replaced the uniform circular sheet projection with tapered crescent/S-ribbon warps, feathered outer-rim wisps where perimeter birds trail off the mass, and a 3-D silk-scarf fold whose local surface normal drives edge-on darkening (`gEdge`): edge-on folds compress into velvet-black bands while face-on veils open into translucent smoky lace so the glowing dusk sky shines through.
- **Layered depth & low-light wing glints:** Assigned each flock a natural depth plane (`k.zBase`, modulated by `promote`/`fold` into `clu(c, 4).w`). Distant and folded flocks pick up cool twilight slate-violet atmospheric perspective in Beer–Lambert space, while nearer flocks stay velvet charcoal with subtle backlit sunward rim glints on turning wings.
- **Luminous dusk sky, clouds, Fife ridges & shimmering Forth (`COMPOSITE_FS`):** Upgraded the single stratus band into two cloud layers (high windswept cirrus wisps plus sculpted stratocumulus lit coral-apricot from underneath), added a third receding Fife hill ridge with coastal mist and twinkling shore lights as dusk deepens, centred the western sun azimuth gently to 16°, and added a broken golden sun-path glitter track and elongated flock reflections across the Forth. Faint stars appear overhead at night.
- **Stream wisps:** Restored `shape = 3` on crossing stream birds with softer absorbance (`0.54`) and shorter wisps so inter-flock streams read as delicate gossamer threads instead of heavy dashes.

### Whole-image agent moves & quieter figures

- **Three unmistakable atmospheres (`MOODS` in `js/choreo.js`, wired across all six requests):**
  - **Claude (`afterglow`):** Velvet plum-indigo zenith, rich rose-ember sunset glow behind Fife, low backlit stratus, warm gilded wing-rims.
  - **Codex (`frost`):** Crystalline alpine silver-cobalt winter air, zero haze, glass-still mirror water for sharp architectural contrast.
  - **Antigravity (`squall`):** Dramatic cobalt-violet blue-hour storm break, parted clouds, twinkling Fife harbour lights, wind-sculpted water glitter, and luminous arcing flocks.
- **Quieter figures & readable labels above birds:** Thinned figure strokes (`0.80–0.95 px`), turned Claude's `one body` loop into a delicate broken contour, and added bird-avoiding placement (`inkIn`) plus soft multi-pass sky-toned halos and strict viewport clamping for all figure titles, marginal notes and stream counts. Each figure title and primary arranged flock carries the agent's glyph (`C`, `Cx`, `Ag`) in its colour so agent readings are legible in a still without opening the legend.
- **Rank corridor clearance (`V.gather`):** Added full horizontal corridor clearance for `rank` figures (matching `arc` clearance), parting non-member flocks cleanly above or below so Lighthouses and Islands no longer brush Codex's rank track.

### Fixes for every review fault (Section 4)

1. **Camera bounds & no empty sky (`clampCamera`, `updateCamera`, `zoomAt`):** Clamped camera movement inside the live flocks' envelope and ensured at least one flock sits comfortably inside the central viewport at all times; capped fling inertia so fast and slow drags can never leave an empty sky.
2. **Wheel easing, zoom bounds & lift-off (`zoomAt`, `updateSettle`, `labelPass`):** Eased fast wheel bursts (`±0.26` per event, capped target lead), steered zoom-in anchors toward the nearest flock or bird, raised `ZMIN` to `0.92×` fit and tuned `ZMAX` to `1.15×` near, accelerated lift-off (`0.36 s`) below `1.55×` so fast wheel-out never shows stamped sunflower rosettes, briskened mid/near landing (`1.25 s`), and added viewport clamping with left-flip on node labels so no label clips at screen edges.
3. **Search panel & settled landing (`#search`, `goResult`):** Put `#search` (and `#conduct`) on a crisp translucent warm paper panel so results never overprint birds; selecting a flock starts landing it immediately and flies to its true roost centre (`k.hx, k.hy`) so Enter lands on a centred, settled flock with full-opacity labels.
4. **Ambient framing (`updateAmbient`, `nextFlock`, `#ambcap`):** Raised small-flock ambient zoom ceiling to `6.8×` fit and centred on roost centres (`k.hx, k.hy`), preferring richer flocks and lowering bottom ambient captions to `6.5vh` so quotes rest cleanly on the water below the shoreline.
5. **No repeated per-flock captions & collapsible score (`updateMarks`, `renderScore`, `#score`):** Removed repeated `"folded away by …"`, `"ordered by …"`, `"moved aside by …"` and `"placed by …"` sub-lines at rest; folded flocks now recede visually into distant mist with fainter, smaller captions (full wording appears on hover), ordered/parted states appear once on the shore, and `#score` automatically collapses after 5 s of inactivity into a single bottom-right stamp (`Arranged by X · S score · U untouched`), expanding on hover, click or `S` tap (with `#arr-mark` suppressed while `#score` is active so there is never a duplicate stamp). Fixed dark-ink contrast inside paper panels during `body.night`. Locked `conductTarget` when `C` opens, and added `"nothing to step back"` toast when `[` is pressed at bar 0.
6. **Newcomer legend gap (`#legend`):** Added an explicit first row under *In flight* with a drawn murmuration swatch explaining that each dark flock is one theme in the archive.
7. **Hosted mode (`?embed=1&hosted=1`):** `body.hosted` hides all graph chrome (`#colophon`, `#arr-mark`, `#hints`, `#score`, `#conduct`, `#proposal`, `#toast`), leaving only the sky, birds, flock names, shore axis, in-picture arrangement tracks/notes, and bird detail/page; `#legend` opens on `{ type: 'graph.control', op: 'legend' }`.
8. **Unified bridge protocol (`js/main.js`):** Strict `ev.source === window.parent` check on both `graph.direct` and `graph.control`; `graph.direct` replies `{ type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }`; added `graph.control` ops `stepBack` and `legend`; and any `graph.direct` arriving within 1 s of a revert settles immediately (`{ instant: true }`, measured 31 ms for 7 directives) without replaying animations.

### Verified

- Re-ran the reviewer's abuse gestures (fast 8-notch wheel-in, fast 14-notch wheel-out, fast drag, slow drag, Home, legend, Search `"Snow"` + Enter, Codex `order`), all three agent `gather` arrangements, score collapse after 5 s, hosted mode (`?embed=1&hosted=1`), embed mode (`900×600` and `1600×1000`), `1280×800`, `2560×1440`, `?n=20000`, `?ambient=1`, `?rm=1` (`0.00%` pixel change over 1 s), and bridge `delete` refusal / `stepBack` / `legend` / instant replay. Zero console or page errors.
- Frame rates at 1600×1000 (headless Edge, ANGLE/D3D11): **5k: 228 fps** (`p50 4.2 ms, p95 5.0 ms, worst 13.3 ms`); **20k: 194 fps** (`p50 4.2 ms, p95 4.4 ms, worst 37.4 ms`).
- Retook all 15 stills in `shots/` at matching dimensions and updated `meta.json`.

### Still open

- Kept views in `localStorage` still store directive lists rather than snapshots.
- Live window resize mid-session and touch/trackpad pinch were not tested in headless Edge.

## Round three, second pass (19 December 2026)

### Text diet

- **Moved behind `#legend` (`L` or `?`, or click `L legend`):** the archive subtitle and statistics line (`The archive of Ines Varley, at dusk over the Forth · 5,000 birds…`), the italic honesty sentence (already present in the legend, removed from `#colophon`), and the full key list (moved from the two-row `#hints` block into a `Keys` section in `#legend`).
- **At rest in the far view:** only the title (`Murmuration`), flock names (without the second count line; counts appear on hover or when a flock is selected), the year ruler on the shore, and the single quiet `L legend` control bottom-right.
- **Word counts at rest in the far view** (excluding flock names and shore year numbers, measured on the live DOM at 1600×1000):
  - **Before:** 78 chrome words (50 in `#colophon`, 28 in `#hints`) plus 30–72 words from visible flock count lines (`79 birds · 20 from the archive`) = **108–150 words** (78 chrome-only).
  - **After:** **3 words** total (`Murmuration` + `L legend`), **0** flock count-line words.
- **Score panel (`#score`):** removed the repeated agent name (and redundant verb repetition) from every directive bar when a single agent arranged the view (still prefixed if multiple agents are in the same score or on refusals); shortened every agent reason in `choreo.js` to one short sentence; tightened the score key row to one line.

### Embed mode (`?embed=1`)

- `body.embed` hides `#colophon` and `#hints`, tightens fit margins (`computeFit` and `frameBox`), and scales captions and panels down below 1050 px so both 900×600 and 1600×1000 read deliberately edge-to-edge.
- All interaction (`pan`, `zoom`, `select`, `C`, `U`, `Z`, `L` / `?`, `D`, `A`) and the top-left agent arrangement mark remain active.
- `window.addEventListener('message', …)` accepts `{ type: 'graph.direct', list: [...] }` strictly from `window.parent`, executes it through `choreo.direct`, and replies with `{ type: 'graph.directed', ok, refused }`. Messages of any other shape are ignored.

### Loose ends fixed

1. **Crowded "moved aside" labels:** `markOf()` no longer puts `moved aside by …` onto individual flock captions (still kept in `graph.describe()` for agents); instead `offAxis()` counts parted flocks and folds them into the single shore line (`off her years · N flocks moved aside by …`).
2. **Solid-bronze gilded large flock:** `BIRD_VS` / `BIRD_FS` now keep bird ink dark and apply warm catchlight only to individual turning real birds (weighted toward nearer/rim birds) and a sparse ~5% of outer-rim followers, rather than adding uniform emission across all 22,000 followers in Whiteness's core.
3. **"What the agent reads" cutoff:** `#score.wide` is now a full-height flex column (640 px wide, 10.5 px monospace) so all 33 lines of `describe()` fit without cutoff at 1600×1000; on shorter viewports it scrolls with styled scrollbars, preserves scroll position across live 1 s refreshes, and displays a `scroll for more ↓` cue when overflowed.
4. **Uneven water reflection:** `COMPOSITE_FS` now sweeps the reflected sky and absorbance sample across the full sky height above the horizon (`hUv` to `0.88`), uses a 5-tap ripple blur, and compresses reflected absorbance (`Am / (1 + 0.85·Am)`) with subtle surface ripple modulation so the whole Forth reads as one mirrored surface without heavy black smears under the lowest flocks.
5. **Always-visible arrangement mark:** added `#arr-mark` (top-left under the title, or top-left edge in embed mode) showing which agent arranged the sky (or `showing untouched sky`) and a clickable `U` toggle whenever any arrangement is active — including light-only, gild-only, weather-only or tempo-only changes, and at any zoom.
6. **Antigravity's arc path clearance:** `V.gather` now clears non-member flocks out of the full arc corridor (both flock body and flight line) and spreads parted flocks gently below the arc so the swing flies through open sky.

### Still open

- Kept views in `localStorage` still store directive lists rather than snapshots.
- At 20,000 records, initial arrival takes ~1–2 s longer before all flock captions finish settling.

## Round three (19 December 2026)

The owner kept Murmuration but called it "one of the more plain ones". This round does two things: it gives the sky mass and depth, and it gives the agents a hand. In this graph, that hand is choreography.

### What changed: the look

- **Mass.** About 110,000 followers now give the flocks their bodies: `K = round(110000 / N)` per record, at most 22, so about 125,000 particles at 5k. Followers are an even disc in the flock's sheet, slightly denser at the core. Each is faint, so density shows as ink building up: the core reads dark and the edges are birds.
- **Depth and dark bands.** The flight sheet now outputs a depth, and a travelling compression band. Nearer birds are larger and darker. Every few seconds a band of banking birds sweeps across each flock: the birds crowd into it and darken. Whiteness shows one in `01-far.png`.
- **Sky and ground.** At far, the camera now looks lower, so the Forth takes the bottom fifth of the frame:
  - The water is a rippled Fresnel mirror. It reflects the sky, the Fife shore and the flocks (the flocks' absorbance is sampled along the mirrored ray).
  - A procedural stratus deck is lit from below by the sun under the hills.
  - The year ruler now sits on the shoreline, and captions stay above the water.
  - The far fit reserves the water.
- **Caption audit after the change** (20 samples over a minute at 1600×1000): no caption-on-caption overlaps, no captions on the masthead or key line, no birds in them, and no ambiguous names. Parts with more than 3 birds under them: 4 in all. Names shown: 19.6 on average.

### The agents' hand: choreography

`js/choreo.js` holds the vocabulary and the executor. `window.graph.direct(list)` runs a list of directives of the form `{ agent, verb, target, params, reason }`. Every scripted performance, every request and every ambient proposal goes through the same executor.

**Vocabulary** (19 verbs; also in `meta.json` as `directives`):
- **Composition:**
  - `gather` (figures: one body, rank, arc, ring);
  - `part`, `order`, `promote`, `fold`, `home`;
  - `land` (brings a flock down to its true roosts).
- **Appearance:** `light` (sun depth or an hour), `weather` (cloud, haze, wind), `gild`, `weight`.
- **Figures:**
  - `stream`: real relations only. It is refused when two flocks share fewer than 4 relations, or none.
  - `name` and `note`.
- **Camera and time:** `frame`, `tempo`, `hold`.
- **Keeping:** `keep` (a named view in localStorage) and `revert`.

**Requests** are generated from the data for whichever flock is in focus:
- the selected record's flock;
- else the hovered flock;
- else the ambient flock;
- else the featured one.

There are six requests:
- "gather what belongs with X";
- "make X the evening's subject";
- "show how X reaches the rest";
- "clear the sky for X";
- "set the sky in another order";
- "let the night come".

The first four work on any flock. A sweep ran every request for every agent on every one of the 25 flocks: 450 runs and 1,966 directives, with no errors and no refusals.

**Three hands.** Each follows the temperament the earlier rounds established.
- **Claude (the close reader)** uses few flocks: only ties at least a quarter as strong as the first. It draws them into one body, slows the tempo and lets the evening go on. It moves on a critically damped spring. It says which tie it is least sure of.
- **Codex (the philologist-engineer)** clears the weather and sets a measured rank, giving the counts and the method. It moves in quantised steps (a third of the way every 0.42 s).
- **Antigravity (the associative researcher)** reaches for flocks years away that still answer the target, on an arc. It sends their streams, brings wind and gilds the target. It moves on an underdamped spring that swings.

**How a still says it was arranged:**
1. The figure is drawn as a notation track in the agent's colour, with beat ticks like a dancer's floor plan. An arc is drawn as a flight line with an arrowhead. The track carries the figure's name and the agent's name ("— Claude", or "— Antigravity, a proposal").
2. Every moved flock's caption ends "placed by Claude", "moved aside by Codex", "folded away by …", and so on, in the agent's colour.
3. When flocks stand off her years and the agents' share, the shore says so and names who moved them. An `order` relabels the ruler: "west to east: ties to Whiteness, not her years · ordered by Codex", with the end values.
4. Streams an agent sent are labelled with their real count: "6 relations · sent by Antigravity".
5. The score panel names who arranged the sky.

Agent colours are the ones the reading layer already uses for each hand. The form is different: a track, a caption suffix or a shore note, never a dotted line, which remains the mark for inferred relations.

**The record never moves.** An arrangement moves only flight centres, the flock's size and mass, and the sky. Landed birds always go to their true roosts, and `land` says so. Moved flocks carry their birds as one body: a per-frame carry offset in the simulation means they travel rather than smear.

**The score** (bottom right) is the log in plain words: one numbered bar per directive, its verb in small capitals, and the agent's reason in italics. Refusals are logged with their reason. The keys are:
- `[` and `]` step; the state is recomputed from the bars, so a step is exact;
- `U` shows the sky untouched, in one frame, from any arrangement;
- `Z` reverts everything;
- `K` keeps the arrangement as a view (kept views are listed and can be clicked);
- `J` shows the JSON;
- `I` shows "what the agent reads": about 33 lines from `graph.describe()`, generated live. It covers the counts, the untouched encoding, the view, the selection, the arrangement, every flock (size, real records, year, agents' share, top three ties, in or out of view, mark), the streams flying and the verbs.

**The summons.** `C` opens one typeset line, "@claude gather what belongs with Whiteness", filtered as you type. It is not a panel and not a chat.

**Unasked initiative.** In ambient, about 20 s in and then every 48 s, an agent proposes an arrangement of its own:
- the card gives its reason in one line;
- the proposal is performed as a preview and signed as one on the track and on every caption;
- `K` keeps it and `Esc` lets it go; if ignored, it dissolves after 22 s.

### Defects from review 08

- **The ambient caption over a roost and its birds.**
  - Flocks are now composed into the upper right, at a smaller size.
  - The caption tests the occupancy grid every frame. If birds stay under it for half a second, it fades to the clearest corner, and the view steps away.
  - Over 70 s of ambient, the shown caption never had more than 2 real birds under it (sampled every 2 s).
  - At far and mid the caption now usually sits on the water.
- **Idle motion under reduced motion.**
  - Under `prefers-reduced-motion` (or `?rm=1`) the simulation clock stops. The simulation runs only when something changes: 300 steps in one frame, so the change is a cut.
  - Landing, focus, arrangements, ambient legs and Home are all cuts. The ambient hour changes between stills. Grain and ripples are frozen.
  - Measured: 0.00% of pixels change over 1 s of idle, with or without ambient (19.6% without reduced motion).
  - Flocks stay full bodies in the still.

### Performance

1600×1000, headless Edge, ANGLE D3D11:

| Nodes | Idle | While an arrangement plays | p95 | Worst frame |
|---|---|---|---|---|
| 5k | 233 fps | 239 fps | 4.3 ms | — |
| 20k | 186 fps | 184 fps | 4.4 / 8.4 ms | 42 ms |

The 20k idle figure is lower than round two's 211, because of the follower mass.

### Tried and dropped

- **Full-opacity followers.** These turned every flock into a black blot, which is the one thing this graph must never be. Followers are now faint, and density builds up.
- **Gilding as strong emission.** It made a flock a flat golden stone. Gilding is now a faint sheen on some wings, changing turn by turn.
- **Parting every flock round a figure's centroid.** This marked twenty flocks "moved aside". Now only flocks that would overlap a member are moved.
- **Drawing an arc as a hull.** It read as a polygon over half the sky. It is now a flight line.
- **Near-horizon stratus.** It aliased into bright streaks. The deck now fades out low.

### Still wrong

- Codex's rank, and any large figure, still moves several flocks aside, and their "moved aside" suffixes crowd the far view.
- A gilded big flock (Whiteness at 1,009 birds) still reads as a solid bronze shape rather than lit birds.
- When an arrangement is only appearance (gild or light alone), the sign in a still is the score panel and the hour, not the shore or the captions. A caption's second line, which carries the mark, can be dropped by the placer when there is no room.
- Antigravity's arc does not part flocks in its way, so other flocks can sit inside the swing.
- The stratus is subtle at default weather. It shows best under `weather` with cloud ≥ 0.7.
- "What the agent reads" is cut at about 30 lines in the panel unless scrolled.
- Kept views store the directive list, not a snapshot. If the generator changes, a kept view replays differently.
- The 20k frame rate is about 185 fps, with a worst frame of about 40 ms.


## The image

Leith, a December dusk, looking west up the Firth of Forth. The sun has just gone under the hills of
Fife; the sky is a real atmosphere, apricot at the horizon, a pale band of lemon-green above it,
cooling into slate blue. Against it, twenty-five murmurations: each thematic cluster of Ines
Varley's archive is a flock of starlings, dark as ink, wheeling, stretching, folding and pouring,
each holding its own patch of sky. Every node is one bird. When you look closer — hover, hold
`Space`, or zoom in — a flock comes down to roost: the birds spiral onto their true places in the
graph, fold their wings into the node marks, the fine ink lines of the real relations draw
themselves between them, and the names surface. Let go and they lift off again.

What should make someone stop and stare: the dark bands that sweep through a flock when its sheet
folds edge-on; the sudden collective turn that runs across a flock like a shiver; the long calm
glides between; a thin ribbon of birds pouring from one distant flock to another along one of the
rare discovered bridges; and the landing itself, which turns a weather system into a diagram
without a cut.

## The honesty rule

**Only fine ink lines are relationships, and they are drawn only between birds that have landed on
their true positions; everything that flies — the flock shapes, wingbeats, the pale followers,
the bird-ribbons that trace (only) real bridges — and the sky, its light and its grain are
decoration, and `D` removes all of it, leaving the true layout on flat paper.**

Proximity in flight is never a relation: nothing is ever drawn between two birds in the air. The
edge shader tests both endpoints every frame (settle ≥ 0.999 *and* within ~2 px of home) — an edge
cannot appear between birds that are still moving.

## Technique

**Layout (CPU, once, ~120 ms at 5k / ~190 ms at 10k).** Generator seed positions; cluster centres
spread anisotropically to fill a 16:10 sky; then 90 iterations (60 above 8k) of grid-accelerated
relaxation — short-range repulsion, intra-cluster springs whose rest length grows with √degree
(hubs get room), weak gravity to the cluster centre. These are the *true* positions; the only
positions an edge is ever drawn at.

**Simulation (GPU).** One RGBA32F ping-pong texture holds position + velocity of every bird:
real nodes `[0,N)`, then K = clamp(28000/N, 1, 6) followers per node, then 24–90 ribbon birds per
bridge. A fragment shader integrates a fixed 1/120 s step (accumulator, ≤8 steps/frame). Each bird
is held by a critically damped spring to a target

    target = mix(flightPos(cluster, sheetUV, t − delay), home, settle)

`flightPos` is a deformable 3-D sheet per flock, orthographically projected: stretch, a travelling
compression wave (the density bands), bend/fold in z (edge-on folds read as dark bands), pitch/roll/
yaw keyframes with sudden turns (smoothstep over the last fraction of each period), internal
circulation, and a per-bird time delay along a flock axis so every turn sweeps across the flock as
a wave. Flock centres wander on Lissajous paths and lean toward the flock they share most edges
with. Curl-noise jitter in flight; a perpendicular "roosting vortex" while landing (the spiral);
a speed clamp; a final snap to home at settle ≥ 0.999.

**Settle.** Per flock, a linear ramp S (land 2.6 s, lift 2.0 s), eased per bird with a stagger so
hubs land first. A per-node pin channel in a focus texture lets the neighbours of a hovered/selected
node peel out of *other* flocks and land too. Zoom past ~2× fit settles everything.

**Rendering (WebGL2, instanced, 4 passes).**
1. *Sky*: physical single-scattering Rayleigh + Mie + ozone atmosphere with Earth's-shadow test,
   sun 2.2° below the horizon; 18 view samples × 6 light samples, at ⅓ resolution, only re-rendered
   when the sky camera moves (pan tilts it a little, zoom is a gentle telephoto).
2. *Edges*: instanced quadratic-bezier strips (8 segments), drawn into an absorbance buffer; dotted
   by agent confidence; bridges are vermilion arcs.
3. *Birds*: instanced quads with an analytic wing-beat silhouette that morphs, as it lands, into the
   node disc with provenance ink and rings — all accumulated as Beer–Lambert absorbance (RGBA16F,
   additive), so overlapping birds darken like real ink/silhouettes rather than saturate.
4. *Composite*: full-res two-ridge shoreline silhouette with aerial haze, ACES on the sky, then ink
   `exp(−A)` applied to the print, lens fall-off, film grain; in `D` it cross-fades to flat paper.

**Async readback.** Real birds' positions are read back every 0.12 s through a PBO + fence (no
stall) to place flock captions under each flock's *actual* shape (occupancy grid, six candidate
anchors, hysteresis), and for picking flocks in flight.

## Semantic zoom

- **Far** (fit): calligraphic masses against the dusk, captions set like photo captions — italic
  name, mono count line ("137 birds · 59 from the archive").
- **Mid** (~2–5×): flocks come down; individuals; real edges as fine lines; hub spokes thinned by
  1/√degree so a hub doesn't paint a black star.
- **Near** (≥ ~8×): DOM labels (decluttered on a grid with hysteresis, importance threshold by
  zoom, max 150), and on click the real text of the node on a paper slip.
All three cross-fade continuously (edge gains, caption opacity, bird → node morph are functions of
log-zoom).

## Ambient (`A` or `?ambient=1`)

No chrome. The camera arrives over the shore as the flocks pour in from the lower right, then flies
(van Wijk) to a middling flock rich in real passages; as it arrives the flock comes down, its
relations ink in more strongly, and a real passage from it is set as a caption (with source and
provenance). After the dwell it lifts off and the camera travels along an inter-cluster relation to
the next flock, whose name is captioned on the way; every fourth leg is a wide view. Sun sinks
slowly over a 15-minute cycle. Any key, wheel or pointer move returns control.

## Controls

drag / wheel (inertial, about the cursor) · arrows / WASD pan · `+` `-` zoom · `0` / `Home` fit ·
hover a flock to bring it down · hover / click a landed bird (selection holds its neighbourhood) ·
`Space` hold: everything lands · `/` search ("Find a bird") · `Esc` · `D` decoration off (tap) ·
`L` legend · `A` ambient (tap) · `P` frame-time HUD.
URL: `?n=` `?seed=` `?zoom=far|mid|near` `?focus=<ref|id|label|cluster name>` `?ambient=1` `?hud=0`
`?deco=0`.

## Measured performance

Machine: this Windows 11 box, headless Chromium (ANGLE/D3D11), 1600×1000, DPR 1. Display-capped
at 240 fps in every case (frame 4.17 ms, p95 4.30 ms, worst 4.4 ms over 1,200 frames). GPU time
from `EXT_disjoint_timer_query_webgl2` (whole frame: sim + sky + edges + birds + composite), CPU
from `performance.now()` around the frame:

| nodes | edges | birds | far GPU | mid GPU | near GPU | D (paper) | CPU/frame |
|---|---|---|---|---|---|---|---|
| 5,000 | 17,520 | 41,000 | 0.15 ms | 0.15 ms | — | — | 0.2 ms |
| 10,000 | 35,040 | 45,959 | 0.25–0.65 ms | 0.40 ms | 1.48 ms | 1.04 ms | 0.2–0.3 ms |
| 12,000 | 42,048 | 41,995 | 0.28–0.8 ms | 0.23 ms | — | — | 0.2–0.3 ms |

(Higher early numbers are the arrival with the sky re-rendering every frame.) Graph generation
29/46/53 ms, layout 116/194/245 ms for 5k/10k/12k. The bird budget is held near 42k by scaling
followers down as N grows. These are from a fast desktop GPU; a laptop iGPU will be several times
slower, most likely limited by fill in the bird pass at near zoom.

## Unresolved

- A settled flock is a fairly uniform disc: the relaxation gives each cluster an even, isotropic
  texture, so landed flocks look alike; the structure is carried by the edges, not the shape.
- Flock captions are placed well most of the time but can still sit on another flock's birds when
  the sky is crowded (10k), and a name can be ambiguous about which flock it belongs to.
- The ribbon birds read as dotted streams rather than a dense river; at far zoom they are subtle.
- The largest flock (Whiteness, ~1,000 birds) lands into a dense dot-screen at mid zoom.
- First second of the ambient video is empty sky while the flocks are still off-frame.

## Another round

Give each landed flock an organic internal structure (sub-community layout, so roosts differ in
shape); make the bridge ribbons a true stream with their own density waves and a short "pour" when
first discovered; a second time of day (`?sun=`) that darkens to near-night where landed nodes glow
faintly; WebGPU compute for the sim so N can go to 50k with real boids-style neighbour coupling
rather than the sheet model; and a real nearest-flock leader line for captions.

---

# Round two

Everything above describes round one. Where it disagrees with this section, this section is
current. Round one is archived at `design/archive/round1/graphs/murmuration/`.

## What changed and why

The creative director asked me to keep the dusk and the landing, and to make the flocks mean
something. Round two leaves the sky, the ink, the spring tether and the landing test alone. It
changes what the flocks are made of and where they are.

**1. The flocks carry measured properties, in flight.** Everything comes from the records of
each cluster (books are excluded from "her years"):

| Property | Measure | Visual |
|---|---|---|
| Place in the sky, west to east | Mean year of the records she and the agents made | x position. Half rank, half value, so the many flocks from 2020–21 get room. The year ticks on the shore use the same curve. |
| Altitude | Agents' share of those records | y position: the agents' flocks fly higher. |
| Tightness | Relations inside the flock per bird | Flight scale: densely bound flocks fly tight. |
| Stretch | Share of its relations that leave it | The flock is drawn out along the bearing of the flock it shares most with. |
| Restlessness | Share of its records from 2025–26 | Turn period: recent flocks turn more often. |

The legend says all of this in one sentence. The far view now reads as a timeline of her
attention rather than a scatter.

**2. Birds that cross between flocks are real relations.** For each flock's three strongest ties
there is one stream. It carries as many birds as there are real relations between the two flocks
(4–7 birds per relation, depending on N; the legend states the rate). Each stream bird flies from
the relation's actual source bird to its actual target bird. All birds of a pair share two guide
points between the flocks, so the stream gathers into one thin wisp in open sky and frays only
where it meets each flock. It is a solid line of birds, not a dotted line, so dotted now means
only "inferred". Bridges are tinted vermilion.

**3. Landed flocks roost in a readable structure.**
- Each flock is split into 2–12 **roosts**. A capacity-limited multi-source BFS grows them from
  the best-connected records, skipping seeds adjacent to an earlier seed.
- Each roost is a **sunflower** (phyllotaxis): the hub at the centre, then works, authors and
  motifs, then everything else in order of year, oldest nearest the centre.
- Inside a flock, roosts are packed by the same grammar as the sky: earlier to the west, the
  agents' higher.
- In flight a bird keeps its roost's bearing within the flock. Bearing and radius are each
  replaced by their rank, so the flock is still one continuous murmuration with no holes.

At mid zoom, Whiteness lands as twelve labelled roosts: Moby-Dick, the Rime, Pym, White-Jacket,
In Praise of Shadows, Interaction of Color, white paper, the white steed, whitewash, bone-white,
Opticks, and her list "Things that are white". Its name sits clear of its own birds.

**4. Aggregates between far and near.**
- **Bands.** Between two landed roosts there is one tapered band, its width the number of real
  relations, drawn as fine parallel strokes. The same goes between two landed flocks, for each
  flock's three strongest ties.
- **Where bands are drawn.** A band is drawn only while at least one of its ends is on screen,
  and long bands fade. Counts ("24 relations") are set on the strongest bands, in open sky only.
- **Single relations.** Inside a roost they are drawn once it lands. Across roosts or flocks they
  are drawn only while both ends are in view *and* the line is short on screen. Longer ties stay
  in the band.
- **Kind as texture** (borrowed from loom):

  | Kind | Texture |
  |---|---|
  | contains | double rule |
  | wrote | heavier rule |
  | echoes | hairline |
  | annotates | beaded |
  | cites | ticked |
  | recalls | long dash |
  | drafts | dash-dot |
  | inferred | dotted, sparser as the agent is less sure |
  | bridges | vermilion |

**5. The selected hub stays readable.** A selection draws at most 40 relations, chosen
round-robin across (kind × destination flock) groups. The slip carries a lettered relation leaf
(from neural): kind in small capitals, destination, count, "N drawn", and per relation its
direction, its target and the hand that made it. Her hand is set in Caveat, the agents in tinted
italics, books in roman. Everything else is listed, never drawn: "365 relations — 40 drawn on the
sky, the rest listed".

**6. Real and generated marks differ before any click.**
- In flight, a generated stand-in is a paler, smaller bird.
- Landed, it is grey and 0.72× size, with no hand's colour.
- Its label is grey.
- `Enter` on a generated bird opens a page that says plainly there is no page: "No record stands
  behind …".

**7. Enter from where you were; leave by falling into a page.**
- `Enter` on a landed bird is the first transition. The paper opens as a circle from the bird
  (clip-path, 760 ms, `cubic-bezier(.16,1,.3,1)`) while the camera dives toward it. The slip's
  title travels to become the page title (FLIP).
- `Esc` is the second transition. It folds the page back into the bird (460 ms,
  `cubic-bezier(.5,0,.9,.4)`).
- Both are interruptible. Both curves are the settle and depart curves from
  `design/studies/motion`. Under `prefers-reduced-motion` both become 180 ms dissolves.
- `?from=<ref>` starts on that record's page. After 0.9 s the page closes into its bird, and the
  camera pulls back to its flock.

**8. The light changes over the ambient hour.** The sun sinks from −0.8° to about −9.6° over 60
minutes (`?hour=` jumps to a minute). Exposure follows the light down only partly, so the hour
really does get dark.
- **After dark:** landed real records glow like small windows, generated ones do not, the ink
  catches a little of the remaining light, and the far coast shows a few lights.
- **Type:** the chrome switches to lamplight type once the sky is darker than it.
- **Captions:** ambient captions alternate a flock's name with a true fact ("10 relations cross
  to it from Shipwreck"), or with a real quotation from a landed flock. Every fourth leg is a wide
  view captioned with the encoding.
- **Opening:** the arrival is pre-warmed so the first frame is not empty sky.
- **Pacing:** legs travel for 6–9 s and dwell for 9–12 s.

**9. One occupancy model for type.**
- Chrome is measured first: colophon, hints, slip, legend, ambient caption, search, HUD, and the
  year band.
- Flock captions then avoid the chrome, each other, and the ink of real birds (from the async
  readback). They have 14 candidate anchors and hysteresis.
- Labels avoid all of the above.
- In ambient, the flock being captioned does not also get its small caption.

**10. Type.** Source Serif 4 and IBM Plex Mono are gone:
- **Spectral** for everything that is read.
- **Instrument Serif** for titles and flock names.
- **Caveat** for her own hand.

Nothing that is meant to be read is under 13 px. The page sets 19 px Spectral on a 34 em
measure, about 66 characters per line. The slip body is capped at 62 ch.

**11. Smaller fixes.**
- The zoom ceiling is near × 1.6.
- The zoom anchor drifts toward the nearest bird, so zooming into empty sky still arrives
  somewhere.
- `?n=` accepts 500–20,000. Anything outside that range is clamped *with a toast that says so*;
  it is no longer silently clamped at 12,000.

## The Musts, and my answers

- **Bridge ribbons become a solid stream, or get a non-dotted legend sample.** Done, both ways.
  Ribbons are now continuous streams of birds, one stream per strong tie and as many birds as
  relations. The legend sample is a drawn wisp of birds, not dots.
- **Captions use an occupancy grid that includes the ambient caption band and the title block.**
  Done. It is one model, with the order chrome → captions → labels, and it includes the year
  band.
- **Aggregates between far and near (one bundle per pair, thickness = count; no haze, no
  hairball).** Done, with one choice to flag: flock-to-flock bands are drawn for each flock's
  three strongest ties, not for every pair. All pairs made a hairball at 25 flocks. Roost-to-roost
  bands are drawn for every pair with at least 3 relations.
- **Hub selection readable (≤40 edges, grouped, the rest listed).** Done.
- **Real vs generated at mark level; Enter on generated answers.** Done.
- **Enter from where you were; leave by falling into a page.** Done (`?from=`, Enter / Esc).
- **Ambient says something true.** Done: facts and real quotations.
- **URL support.** `?n=` was tested at 10,000 and 20,000. `?zoom=`, `?focus=`, `?ambient=1` and
  `?hud=0` all work. `?hour=` and `?from=` are new.
- **Honesty rule in one sentence, on the graph.** It is in the colophon and the legend: *"A bird
  in flight is only a likeness; a bird that has landed stands where the archive puts it, and only
  landed birds are joined by lines."*
- **Set-wide rules.**
  - The font recipe is changed.
  - The measure is 58–72 characters.
  - Body text is ink on paper at about 14:1. Secondary text on paper is #4a4542, about 7.7:1.
    The generated grey is #66615c, about 5:1.
  - Nothing that is read is under 13 px.
  - No agent answer is set in a box.
  - There are two designed transitions.
  - The motion studies' curves are used.
- **Declined:** none outright. "Year-ordered placement" is done at flock level (x) and roost level
  (rings), not per node.

## Verified, and how

- **Tool.** Every claim below was checked with `design/tools/shot.mjs` (headless Edge, GPU).
- **Tour.** `shots/tour.json` runs end to end with exit 0 and no page errors:
  - arrival, zoom-in landing, pan;
  - flying to Whiteness (S = 1);
  - search for Moby-Dick and select it: 40 drawn of 365;
  - `Enter` to its page, `Esc` back;
  - a generated bird's page ("There is no page here…");
  - `D`, `L`, `P`, and ambient on and off.
- **Viewports.** Looked at 1600×1000, 1440×900 (legend and 20k), and 2560×1440 (10k far).
- **The hour.** Looked at minutes 0, 25, 40, 52 and 58.
- **Performance.** Headless, ANGLE/D3D11, display-capped at 240 fps in every case:

  | Case | GPU per frame |
  |---|---|
  | 5k | 1–2 ms (whole frame, including a 41k-bird sim) |
  | 10k near | 2.3 ms |
  | 10k far | 0.27 ms |
  | 20k mid | 3.3 ms |

  Layout takes 14–22 ms at 5k and 50 ms at 20k, down from round one's grid relaxation.

## Still weak

- **Captions in a crowded sky** (fixed; see "Caption fix" below). At the far view, flock captions sometimes overlap a neighbouring
  flock's birds. With 25 flocks, a few always crowd each other near 2021.
- **Streams in the busiest part of the sky.** Several streams converge in the middle and read as a
  light dust rather than separate lanes.
- **The night glow.** It is a little soft and blobby at mid zoom when nodes are large.
- **The 14 s ambient video** only shows the first moments of the hour (sun −0.8° → −2.2°). The
  darkening is in `07-night.png` and at `?ambient=1&hour=52`.
- **The near view of a 1,000-bird flock** is still dense with labels. The importance threshold
  keeps it legible, but it is busy.
- **Roost seeds come from the degree ranking.** One roost can be dominated by generated stand-ins
  whose names echo real works (the grey "Opticks" roost in Whiteness).

## Caption fix (after round two)

The first view had colliding captions: Surveying with Preservation, The art of memory with Tides,
lines running through birds, a flock under the masthead, and Whiteness and Theuth's gift far from
their birds.

**What changed** (`placeCaptions` and `computeFit` in `js/main.js`):

- **The fit.** The far view is fitted to the flocks' flight extents inside a frame that starts
  below the masthead (about 17% of the height) and ends above the year band and key line. No
  flock flies under the masthead now.
- **Push-out anchors.** For each flock, twelve bearings are tried. On each bearing the caption is
  pushed out to the least distance at which it clears all but the outer 4% of the flock's own
  birds. The score prefers below, then the sides, then above, and penalises other flocks' birds
  under the text (8 px cells).
- **Reservations.** Captions are placed largest flock first. A placed name, and its line, become
  hard obstacles for every later caption, as do the masthead, the honesty line, the key line and
  the year band. A smaller flock's caption from the previous frame is a soft obstacle: it does
  not block a bigger flock, but a smaller caption fades out at once when a bigger one needs the
  room. A new caption appears only where nothing is reserved, so no two captions are ever
  visible over each other, including mid-fade.
- **Order of giving way.** When there is no room, the second line goes first, then the name of
  the smaller flock fades. Lines also give way immediately to passing birds. A shown name
  tolerates a bird crossing it for 0.4 s before it fades. A caption changes side only when
  another side has been clearly better for about 2.5 s, and it jumps only while invisible.
- **Leaders.** If a name sits more than 12 px from its nearest bird, a hairline joins it to that
  bird. The hairline has its own row in the legend and is "not a relation".

**Audit.** `MURM.capAudit()` reads the DOM boxes of every visible caption part (opacity > 0.04).
It was sampled 20 times, 3 s apart, over a minute at `?zoom=far`. The counts below are summed
over the 20 samples.

| size | caption∩caption | caption∩chrome | birds in masthead/key | parts with >3 birds under them | names shown (avg, min) | lines (avg) | leaders (avg) | ambiguous names |
|---|---|---|---|---|---|---|---|---|
| 1600×1000 | 0 | 0 | 0 | 3 | 21.4, 18 | 13.9 | 13.3 | 0 |
| 1440×900  | 0 | 0 | 0 | 4 | 19.9, 17 | 12.2 | 11.3 | 0 |
| 2560×1440 | 0 | 0 | 0 | 6 | 22.4, 16 | 14.5 | 11.6 | 0 |

A name is counted as ambiguous if it has no leader, is more than 30 px from its own birds, and
another flock is nearer. Churn, measured as names mid-fade per sample, fell from about 3 to 0–1.
`01-far`, `hero@2x`, `05-ambient`, `ambient.webm` and the tour were recaptured; the stills were
taken at a moment when no name was mid-fade.

**Still weak.** About a dozen leaders show at the far view, which is more hairline than I would
like. A few names are always absent at any moment; Existence doubtful and The blank on the map
lose most often in the dense middle. The fit leaves some empty sky to the right.

## A later touch by the creative director

At dusk the key line and the years were white on a yellow sky and hard to read. They are now in ink by day and dusk (`body:not(.night)` in `index.html`) and return to lamplight at night. `01-far.png` and `hero@2x.png` were retaken.

### Shell control bridge (added 19 Dec 2026 by design/shell)

A second listener at the end of `js/main.js`. It takes `{ type: 'graph.control', op: 'revert' | 'untouched', on }`, only from the parent window, and calls `window.graph.revert()` or `window.graph.untouched(on)`. It replies `{ type: 'graph.controlled', op, ok }`. This lets the shell's Revert all and hold-U reach the graph over postMessage. The shell's Step back works by reverting and then sending again the lists that are still in force. Nothing else in the graph was changed.
