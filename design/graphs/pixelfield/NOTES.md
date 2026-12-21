# PIXELFIELD — notes

## Swarm pass (Section A hardening & Section B whole-image looks)

### A. Hold at every size, interaction, and setting

Tested standalone and `?embed=1&hosted=1` at `1024×640`, `1280×740`, `1600×1000`, `1920×1080`, and `2560×1440`, plus `?deco=0`, `prefers-reduced-motion: reduce`, `?n=20000`, and an interactive torture pass (rapid wheel bursts, simultaneous drag + wheel, clicks mid-flight, live viewport resize mid-flight and mid-arrangement, `untouched`/`O` from a zoomed-in pre-agent view, and rapid `#page` open/close across decoration toggles). Zero console or page errors in standalone and hosted runs.

1. **Full-continent framing margins (`js/main.js`).** `refreshGeometry()` now pads `world.mx0..mx1, my0..my1` to each continent's outer halftone skirt (`Math.max(c.r * 1.12, c.core * 1.55, 28) + 38`), and `fit()` reserves comfortable viewport margins in both standalone and hosted modes. `SIGNAL` at the top and `SNOW AND ICE` / `SHIPWRECK` / `TIDES` at the bottom no longer clip at any of the five viewports or at `?n=20000`.
2. **Label scaling, `#glass` exclusion, and trace avoidance (`js/main.js`).**
   - Added `#glass` to the overlay chrome exclusion list and clamped `#glass` inside the viewport so 1:1 node labels never print underneath the reading glass; shifted the 1:1 top-center motif header (`hy = 30` standalone) clear of `.reg`.
   - Minor motif labels (`Tiny5` 8 px) scale to `3×` (`15 px` cap height) at `Wc >= 2100` (keeping `2×` = `10 px` cap height at `1024–1920`), and `Departure Mono` labels scale cleanly (`11 px` → `13 px` at `1920` → `15 px` at `2560`).
   - Expanded minor-label search to all 30 pockets, added trace-overlap preference for `1:2` node labels, and strengthened `layoutFigures()` to prefer zero red-trace overlap.
3. **Smooth interaction & transition fixes (`js/main.js`).**
   - Replaced absolute `cam.anchor.w` overwrite with differential zoom-about-cursor (`1/prevZ - 1/nextZ`), so simultaneous drag + wheel composes smoothly without fighting, and clamped wheel bursts never lurch sideways; removed the abrupt 45% empty-sea wheel teleport in favour of settled-camera gentle easing.
   - Fixed mid-transition resolution reversal (`targetP === prevShownP`) so reversing zoom mid-Bayer-dissolve flips smoothly instead of binding the same FBO to both slots.
   - Fixed live window resize mid-flight (lands cleanly at the flight's relative zoom/destination) and stored relative zoom (`relZ`, `atHome`) in user snapshots so `stepBack` and `revert` remain accurate after resizing.
   - Fixed `#page` open/close interval race and blank-page bug when toggling decoration off after closing `#page`; cleared drag/keys/loupe on `pointercancel` and `blur`.
4. **Exact `untouched` (`showOriginal`) & `prefers-reduced-motion` (`js/main.js`).**
   - `showOriginal(on)` now binds flow/route/term buffers *before* `R.computeField()`, saves and restores exact camera, zoom, and selection (`ARR.baseSnap` ↔ `ARR.liveView`), and resets title placement memory.
   - Live `prefers-reduced-motion: reduce` listener makes `direct()`, wheel, pan, `flyTo`, dissolves, `stepBack`, and `revert` settle cleanly without sweeps (`direct()` settled in 17 ms vs 1,513 ms previously).
   - `graph.control` awaits `loadedPromise` before acting; `stepArrangement` restores `AGG.base` immediately when stepping back to a non-position-moving arrangement.
5. **Measured performance:** While rapidly wheel-zooming and dragging across `1:4 → 1:2 → 1:1 → 1:2` at `1600×1000` (5,000 particles, 17,520 edges), rAF averaged **4.21 ms** (p95 **4.3 ms**, 238 fps ceiling-limited, worst frame 25 ms during rapid drag+wheel transition).

### B. Two new whole-image agent looks

Added two new agent inks (`verdigris`, `amber` — keeping `gold` refused), two new density-honest land screens (`crosshatch`, `contour`) in `js/gl.js`, and a new whole-image `plate` verb (`none`, `relief`, `phosphor`) reversible in a single `stepBack`. Neither look draws figures or extra text over the graph; each signs itself in one line in `#stamp` (`ARRANGED BY CLAUDE · 3 CHANGES` / `ARRANGED BY ANTIGRAVITY · 3 CHANGES`).

#### 1. Claude — Intaglio Verdigris (`shots/16-look-intaglio-verdigris.png`)

Daylight copperplate etching on laid linen: oxidized pine-verdigris continents and sea currents, madder-crimson bridges, engraved 45°/135° cross-hatching across density tiers, and crisp 1-cell northwest/southeast letterpress relief with laid-paper mould and chain lines.

```json
[
  { "agent": "claude", "verb": "ink", "target": null, "params": { "ink": "verdigris" }, "reason": "Oxidized pine-verdigris continents and madder-crimson bridges on laid linen." },
  { "agent": "claude", "verb": "screen", "target": null, "params": { "screen": "crosshatch" }, "reason": "Engraved 45° and 135° intaglio cross-hatching across density tiers." },
  { "agent": "claude", "verb": "plate", "target": null, "params": { "plate": "relief" }, "reason": "Raking northwest letterpress impression with laid-paper chain lines." }
]
```

#### 2. Antigravity — Amber Nocturne Isobars (`shots/17-look-amber-isobars.png`)

Nocturnal bathymetric observatory plate: luminous amber-ochre continents and sea currents on smoked umber, cyan-turquoise bridges, crisp 1-px topographic elevation isobars at every density tier with honest interior stipple, and a warm darkroom optical vignette with 1-cell phosphor halation around bridges and marks.

```json
[
  { "agent": "antigravity", "verb": "ink", "target": null, "params": { "ink": "amber" }, "reason": "Luminous amber-ochre continents and cyan-turquoise bridges on smoked umber." },
  { "agent": "antigravity", "verb": "screen", "target": null, "params": { "screen": "contour" }, "reason": "Topographic elevation isobars at every density tier with honest interior tone." },
  { "agent": "antigravity", "verb": "plate", "target": null, "params": { "plate": "phosphor" }, "reason": "Nocturnal optical vignette with crisp 1-px phosphor halation on bridges and marks." }
]
```

## Round 3D follow-up (hosted laptop titles & 1:2 framing)

Fixes two faults caught at laptop hosted size (`1280×740`):

1. **Viewport-scaled serif titles in clear paper (`js/main.js`).**
   - Overlay canvas now runs at `1 CSS px` per overlay pixel (`K = v.P`, independent of `dpr`) so major serif titles scale strictly to `3.0%–3.5%` of `Math.min(Wc, Hc)` (never under `22 px`, ~22–26 px at `1280×740`, ~43–50 px at `2560×1440`) using `"Redaction 35"` rather than oversized ~55 px bitmap titles.
   - `hitCore(q)` is strictly enforced in both strict and relaxed placement passes (titles never cover any motif hub cell), `traceOverlap()` enforces zero-red-route preference (`pad = 1` buf px at `1:4`, `2` at `1:2`), `.reg` joins chrome exclusion, `cands()` searches 30 clear-paper pockets including lifted diagonals, and `SX = SPREAD * 1.5` matches widescreen proportions.
   - Verified across `1024×640`, `1280×740`, `1280×800`, `1600×900`, and `2560×1440` in standalone, `?embed=1`, and `?embed=1&hosted=1` (new still: `shots/hosted-1280x740.png`).
2. **Filled 1:2 regional view & full-sheet zoom-out floor (`js/main.js`, `js/gl.js`).**
   - `ZMIN` is clamped to full-sheet fit (`z0`) so zooming out never shrinks the plotted field into empty paper.
   - `1:2` (`flyCluster`, `?zoom=mid`, wheel 1:2 detent, and `#plate`/`+`/`−` steps) frames around `1.95×–2.35×` (`2.2×` default) so the target continent and 6–8 neighbouring real continents fill the sheet edge to edge.
   - Honest cross-motif sea currents (`flowW`, real inter-motif link bundles) remain softly printed through `1:2` before receding at `1:1`; `gl.js` keeps red bridge traces and stations visible on casual hover at `1:2` (only hiding them on active selection `selected >= 0`); `Departure Mono` node labels draw at crisp native `11 px` CSS at `1:2`. Decoration (`D`) still removes drifting sea dust cleanly without touching real links.
   - Retaken resting and `1:2` stills: `shots/00-hero-2x.png`, `shots/01-far.png`, `shots/02-mid.png`, `shots/06-decoration-off.png`, `shots/11-agent-untouched.png`, `shots/3d-pointer-02-region-1-2.png`.
   - Shell audits verified: `node design/archive/shell-audit/p4/onestep.mjs pixelfield` (`OK`), `node design/archive/shell-audit/p3/revert.mjs` (`before` and `reverted` stills match).

## Round 3D

Handling, pointer-first navigation, exact undo/revert, and resting-sheet print polish driven by the Round 3C independent review (`design/reviews/round3c-graphs.md`, section 5).

### What changed

1. **Subject title kept in every arrangement; nothing drawn over lettering.**
   - `drawOverlay()` now places motif titles *before* agent figure captions and elevates the primary agent-targeted motif (`develop`, `mask`, `moved`, or first figure) into the major serif tier with a relaxed-margin fallback, so **Whiteness** (and any other subject) never disappears under Claude or Codex arrangements.
   - `traceOverlap(q, v, sem)` scores title and agent-caption candidates against visible orthogonal red bridge segments so both titles and captions avoid traces; agent captions render on opaque `'plate'` slips, and both corner brackets (`agentStroke`) and the develop rim skip pixels over placed lettering (`letterOcc`).
   - Claude's `gather` and `compose` frame captions now carry record counts (`GATHERED · N RECORDS`, `DEVELOPED · N RECORDS`) instead of echoing the motif name beside its large title.
2. **Removed the always-on key-hint line.**
   - Dropped `#hint` (`SCROLL TO ZOOM · SHIFT LOUPE · J AGENTS`) from `#mast`. Keys live solely inside `#legend` (`?` / `L`).
3. **Wheel 1:2 detent & designed 1:1 reading state.**
   - Continuous wheel-in bursts (`< 240 ms` spacing) starting from `1:4` now stop cleanly at `1:2` (`ratio <= 3.15`); reaching `1:1` takes a second deliberate gesture.
   - At `1:1`, `#glass` activates immediately on settle (`ratio >= 4.75`), single edges ramp from `L2 = 1.7`, a top-center motif header keeps orientation, the halftone continent shelf stays subtly printed (`fieldW >= 0.24`, `fieldDim = 0.68`) with receded nodes printed quietly in field ink, `flyNode` lands at `6.4×` instead of `9.5×`, and node labels try all four sides around each mark (up to 22 focused / 32 free).
4. **One Backspace / `stepBack` undoes one request.**
   - `ARR.batches` records one entry per applied `direct(list)` call (whether from keys, UI, or `postMessage`). A single `Backspace` press or `{ type: 'graph.control', op: 'stepBack' }` undoes the entire last request.
5. **Removed duplicate ambient Codex caption.**
   - `plan('codex', 'isolate')` now labels each bracketed bridged neighbour with its own motif name (`<NEIGHBOUR> · N BRIDGES`) and raises mask floor to `34%` so bracketed neighbours remain clearly legible; `layoutFigures()` also deduplicates caption text.
6. **Mouse-first exploration (no standing instructions).**
   - Clicking a motif title or halftone continent at `1:4` flies smoothly into `1:2`; cursor shows `pointer` over clickable particles, titles, and continents.
   - An on-sheet `← 1:4` control appears beside the `1:2` / `1:1` badge whenever zoomed in or a node is selected (hidden at rest `1:4`), and clicking `Alexandria` also returns to the full sheet.
   - Replaced the lone `?` button with a quiet icon-only bottom-right strip `#tools` (`↖` when away, `−`, `+`, find, agents/press log, `?` — zero standing words, hidden in `hosted=1` and `ambient`).
   - `#panel`'s `ESC · CLOSE` is clickable; `#stamp` adds pointer hold-to-compare `ORIGINAL`, `BACK`, and `REVERT`; `#legend` adds clickable `INK`, `DECORATION`, and `AMBIENT` buttons.
7. **Resting sheet as a piece of printing (before: `shots/01-far-before-3d.png`, after: `shots/01-far.png`).**
   - Re-tuned `PROOF` inks from harsh RGB blue/neon red to archival ultramarine (`#1B369E`), cinnabar vermilion (`#D6331F`), and lampblack (`#141418`) on warm rag paper (`#F4F0E5`), while keeping Vellum, Blueprint, and Flare plainly distinct.
   - Capped sea-current AM halftone squares at `cs - 1` (`gl.js`) with softer `flowGF` (`0.72` at 1600 px, `0.56` at 2560 px), giving every current cell a 1-px paper gutter so currents read as an airy lattice while dithered continents command the eye first.
   - Expanded `fit()` margins around full motif extents (`mx0..mx1, my0..my1`) with optical horizontal centering so `SIGNAL`, `SNOW AND ICE`, `TIDES`, and `The art of memory` sit cleanly inside the sheet; strengthened major-title size hierarchy (`Whiteness` clearly largest), softened 1:4 landmark dots (`sizeMin = 1, sizeK = 1.6`), and inset edge ruler ticks in field ink.
8. **Undo and revert put everything back.**
   - Every applied request snapshots `{ camX, camY, logZ, selected, palI }` before acting (preserving the pre-press snapshot when `#press` shifts the plate, and `ARR.lastRevertSnap` across `< 1 s` bridge replays).
   - Both `revert` and `stepBack` (including `graph.control` over `postMessage`) restore camera position, zoom, selection (and `#panel`), inks, screen, develop/mask/figures/sort, particle positions, and cached `AGG.base` currents/traces identically.

### Verified & still weak

- **Verified (zero console/page errors):**
  - Reviewer step suites re-run in full: `P` (Claude/Codex/Antigravity on Whiteness), `A` (abuse: fast wheel stops at 1:2, drags, clicks, Esc, legend, search), `U` (commissioning + single-press Backspace to clean plate), `C` (85 s ambient, no duplicate Codex caption), `H` (`?embed=1&hosted=1`, zero chrome), and `X` (`host.html` postMessage bridge, exact reply shapes, sibling ignore, replay settle).
  - Pointer-only exploration recorded end-to-end (`shots/3d-pointer-01-rest.png` through `shots/3d-pointer-06-reverted.png`).
  - Full state-restoration assertions: 30/30 passed via `window.graph` (3 agents × 5 requests × `stepBack` & `revert` from zoomed-in selected state), 6/6 passed via real `postMessage` bridge (`host.html`) from zoomed-in Salt, plus keyboard `J → Tab → 1 → Backspace` from selected 1:1 hub.
  - Viewports & modes: `1280×800`, `1600×1000`, `2560×1440`, `?embed=1` (`900×600` & `1600×1000`), `?embed=1&hosted=1`, and `?n=20000`.
- **Not tested:** live window resize mid-session, touch/pinch trackpad gestures, `prefers-reduced-motion` emulation, `shots/ambient.webm` and `shots/tour-*.png` were not re-recorded, and the full Alexandria shell (`design/shell/`) was not edited or re-tested (note: `design/shell/js/graph.js` `stepsOf` still counts directives per Pixelfield entry, so stepping back inside the untouched shell may send extra harmless `stepBack` calls once Pixelfield undoes the whole request on the first call).
- **Still weak:** at 1:4 in Codex's full re-print (`compose`), `CODEX · SALT · 553` can still touch one short vertical trace segment below Salt when all nearby pockets around Salt are occupied by neighbouring cores; `1:1` free-zoom on the densest core of Whiteness remains visually dense by nature of the 1,009-record hub.

## Round 3C

Focused polish and bug-fix pass driven by the Round 3 independent review (`design/reviews/round3-graphs.md`, section 5) and hands-on abuse testing.

### Review fixes & feel-in-the-hand bugs

1. **Ambient flare blackout eliminated.** Previously, when Antigravity proposed Flare ink / promote while ambient was parked at 1:1 on Datum, the promoted motif moved away while the camera remained at 1:1 on empty obsidian sea for ~20 s. Proposals that change ink, promote/part/mask, or fire while zoomed past 2× now smoothly frame the full plate at 1:4 so every ambient proposal reads clearly; ambient 1:1 legs also pick well-connected core records at `z0 * 5.6` rather than sparse outliers at `z0 * 8`.
2. **Commissioning target locked & global Backspace.** Opening `#press` (`J`) now locks `ARR.lockedTarget` *before* `adjustForPress` shifts the plate, and `currentTarget()` measures the available viewport centre against motif centroids (honouring selection and `?focus=`). Switching agents with `Tab` no longer flips the target from Whiteness to The blank on the map. `Backspace` now works globally (even after `#press` closes), pops trailing non-visual `keep`/`look` directives along with one visual change so every step-back is visible, and flashes `"NOTHING TO STEP BACK — PLATE IS AS PRINTED"` when empty.
3. **Distinct passage locators (no repeated truncated labels).** `shortLabel(i, ctxNode)` strips the shared work prefix when a work is focused (on the plate, in `#panel`, and in `#page`), preserves `· <locator>` suffixes when truncating long labels, and deduplicates visible label text in `drawOverlay()`. Clicking *The Rime of the Ancient Mariner* now radiates distinct line/part locators (`Part IV, ll. 263–271`, `l. 242`, `l. 392`, …) instead of 14 identical truncated titles.
4. **No 3-second blanking during agent performances.** `arrQuiet()` now hides currents and red traces only during/into a histogram `sort` (where position no longer means motif). During non-sort animations (`gather`, `part`, `promote`, `fold`), motif centroids and red bridge traces interpolate live, currents stay rendered until re-bundling completes, and motif titles remain visible.
5. **No empty views, ghost titles, or mid-drag label collisions.**
   - Wheel bursts are paced (`±0.22` per event, max `±0.85` lead ahead of `cam.logZ`), `ZMAX` is designed at `12×` (instead of `24×`), `1:1` retains a subtle `0.14` core density floor and renders edges with at least one endpoint in view (stubbing long ones), `#glass` waits for the camera to settle, and `updateCamera` gently eases back toward the nearest record if a pan/zoom would rest on blank sea.
   - `titleFade` stays solid (`1.0`) throughout `1:4` and `1:2` and no longer halves on focus, eliminating stippled ghost titles on click (`A14`) and search (`T21`).
   - `drawOverlay()` checks every drawn label against chrome (`#mast`, `#panel`, `#stamp`, `#press`) and sibling labels every frame, eliminating mid-drag collisions.
   - Live window resizes preserve zoom and position instead of snapping back to `home`.
6. **Refined Cyanotype & 2560×1440 balance.** Cyanotype (`C`) is now Prussian blue and oxide on cool rag paper (`#EAEFF4`) rather than a full-bleed electric-blue ground. At 2560×1440, current cell size scales with viewport width (`cellCss` 14–26 px), `flowGF` softens to `0.78×`, sea current floor raises from `0.05` to `0.08`, and `#mast h1` scales cleanly with `clamp(36px, 2.4vw, 50px)`.

### Arrangements, figures, and hosted mode

- **Lead with full re-prints & strengthen every request.** `Full re-print` is now request #1. Every agent's requests (`compose`, `gather`, `develop`, `isolate`, `sort`) carry their signature whole-plate look (Claude: vellum + clustered dot; Codex: blueprint + line screen; Antigravity: flare + diagonal screen) with balanced framing and dark-ground-aware luminous agent colours (`agentCol`).
- **Quieter, collision-free figures.** Heavy full boxes and 9-px crosses were replaced with delicate 1-px corner brackets (Claude dotted, Codex registration ticks, Antigravity outer corner dots). Both the corner-bracket zones and agent-signed captions (`CLAUDE ·`, `CODEX ·`, `ANTIGRAVITY ·`) join the overlay occupancy list; singular/plural grammar (`1 BRIDGE` vs `N BRIDGES`) is fixed.
- **Auto-collapse & legend guide.** Expanded `#stamp` collapses back to one line after 6 s; untouched `#press` collapses to its slim strip after 7 s. `#legend` gained a plain-language 3-line guide explaining islands, blue sea currents, red bridges, and resolution zoom.
- **Hosted mode (`?embed=1&hosted=1`).** Hides all graph-owned chrome (`#mast`, `.crop`, `.reg`, `#helpBtn`, `#stamp`, `#press`, `#proposal`, `#flash`, `#colophon`), keeping only the plate, data labels, and in-picture agent marks; `#legend` opens on `{ type: 'graph.control', op: 'legend' }`.

### Bridge contract

- `postMessage({ type: 'graph.direct', list })` accepts only `window.parent` when embedded (or self when top-level) and replies with the common shape `{ type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }`.
- `graph.control` supports `revert`, `untouched`, `stepBack`, and `legend`, replying `{ type: 'graph.controlled', op, ok }`. Any `graph.direct` arriving within 1 s of a `revert` settles in a single instant frame (verified at ~3 ms, zero replayed animation) so shell step-back is seamless.

### Verified & still weak

- Verified with zero console/page errors across: `A` abuse suite, `P` mid-flight performance suite, `D` 75 s ambient suite, `U` commissioning + empty/active Backspace, `1280×800`, `1600×1000`, `2560×1440`, `?n=20000`, `?embed=1` (`900×600` & `1600×1000`), `?embed=1&hosted=1`, live Alexandria shell integration (`design/shell/index.html#graph`, including Codex, Antigravity gold-ink refusal, shell step-back instant settle, and `graph.control` legend), and a hands-on torture test.
- **Not tested:** `prefers-reduced-motion` emulation in headless Edge (checked in code), touch/pinch gestures, `shots/ambient.webm` and `shots/tour-*.png` were not re-recorded.
- **Still weak:** Inside the shell when the right-hand sidebar overlays the 1600 px iframe without resizing it, titles near the far right edge can sit under the shell's sidebar (the shell owns iframe sizing).

## Round three, second pass

Focused pass: text diet, `?embed=1` mode, and the five loose ends from Round three.

### Text diet (word count at rest in far view, excluding data labels)

- **Before:** 62 words (`Alexandria`, `A MIND, PRINTED AT 1:4 FAR — DENSITY ONLY`, the 25-word italic honesty sentence, the 17-word instruction line, and the 11-word bottom-right key bar).
- **After:** **2 words** at rest (`Alexandria`, `1:4`, plus the single `?` help button). On cold load before the first interaction, a 7-word first-visit hint (`SCROLL TO ZOOM · SHIFT LOUPE · J AGENTS`, 9 words total) appears once and stays dismissed for the session after the first pointer, wheel, or key interaction.
- **What moved where:**
  - The honesty rule and full key list moved into `#legend`, opened in one press (`L` or `?`) or by clicking the bottom-right `?` button.
  - The status tagline (`A MIND, PRINTED AT… · FAR — DENSITY ONLY`) was removed; only the scale badge (`1:4` / `1:2` / `1:1`) remains beside `Alexandria`.
  - `#stamp` (top right) shrank to a single line (`ARRANGED BY CLAUDE · 4 CHANGES ▾`) and expands on hover or click to the full encoding list and `HOLD O ORIGINAL · J PRESS LOG`.
  - Agent reasons in `plan()` and `encNotes()` were tightened to short plain single sentences. Refused directives now stay visibly logged inside `#press`.

### Embed mode (`?embed=1`)

- Hides `#mast` (title block and first-visit hint), `.crop` corner marks, `.reg` colour bar, and the overlay's edge ruler ticks so the plate fills the iframe edge to edge.
- Tightens `fit()` margins so the plate looks deliberate at both 900×600 and 1600×1000 (verified at 5,000 and 20,000 records).
- Keeps all interactions (pan, zoom, select, `J` press log, `O` original plate, `?`/`L` legend, and the compact `#stamp`).
- Adds a strict `window.addEventListener('message', …)` bridge accepting only `{ type: 'graph.direct', list: [...] }` from the parent window and replying with `{ type: 'graph.directed', ok, refused: [...] }`. Other message shapes are ignored.

### Loose ends fixed

1. **Readable far titles.** Large serif titles now render on a solid paper slip (`plate` mode in `makeBitmap`) instead of a 2-px halo, minor Tiny5 names render on a solid `tab`, the far major-title budget dropped from 7 to 4 (3 at 900–1280 px), placement scores candidate positions away from dense neighbouring cores, and outer-ring titles draw a quiet dotted leader toward their motif.
2. **Press log no longer covers a sorted plate at 1280 px.** `#press` narrowed from 440 px to 340 px, gained a collapse-to-strip button (`–`/`+`), and opening it at far zoom or on a sorted plate shifts and fits the plate cleanly into the space beside the log (`plateFit`).
3. **No duplicate motif names at 1:2.** `drawOverlay` tracks placed motif titles (`placedMotifs` / `placedMotifNames`) and skips matching motif-type particle labels while titles are visible, fixing duplicates in both ambient and normal 1:2 views.
4. **Skewed sorts (by hand/author) fill the sheet honestly.** When a sort is heavily skewed (`fill < 0.40` or `max / median > 4.5`), `layoutSorted` scales column widths proportionally (`count^0.62`) so every column fills the sheet while unit particle area remains constant (`area = count`), and prints `COLUMN WIDTHS SCALED TO FIT · AREA = COUNT` below the axis (and in the stamp/legend). Sort labels at 1:4 now render at half-grain (`K = 2`) so all column names and counts stay legible without colliding.
5. **Proposals on top of an existing arrangement.** Removed the empty-list gate in `proposeInAmbient`, added sort-compatible appearance previews when a sort is active, labelled layered previews clearly, and verified that `X` (or timeout / leaving ambient) slices back to `ARR.pendingFrom` and restores the exact prior arrangement.
6. **Bonus fix found while testing:** zooming out from 1:2 to 1:4 without moving the pointer could leave `focusNode` stuck on the hovered node and stipple far titles; `frame()` now clears hover focus whenever `shownP > 2`.

### Verified & still weak

- Verified zero console/page errors across normal mode, `?embed=1` (900×600 and 1600×1000, including `postMessage` valid + refused + ignored shapes), 5,000 and 20,000 records, 1280×800 press-log/sort, layered ambient proposals + dismiss, and intermediate frames during zoom, pan, and agent re-sort.
- **Still weak:** `shots/ambient.webm` and `shots/tour-*.png` were not re-recorded in this pass; dense hub cores at 1:2 remain crowded inside a single motif; developing a saturated core still shows most detail on its shelf rather than its solid centre.

## Round three

The owner: "Actually quite cool, but the demo you showed me is just not great and was quite buggy",
and later, "as a whole it just looked quite odd as I was messing with it." This pass: the bugs first
(weighted toward the states between set pieces), then the opening, then the agent's hand.

### How I hunted

Two scripts in Playwright/Edge, each frame inspected on contact sheets:
- **newcomer.** A cold load, then the same abuse at 1280×800, 1440×900, 1920×1080 and 2560×1440, and once more with reduced motion. The abuse: eight hard wheel notches in, twelve out, a fast drag, a click mid-flight, every legend key twice, search then Escape, search then go, selecting then zooming out, three Escapes, a resize in mid-flight, ambient toggled three times, then sitting and Home.
- **between.** Nine frames through a wheel-in, four through a pan and six through a wheel-out.
- **hand.** Every request from every agent, captured at 300, 700, 1200 and 2000 ms and at rest, plus O held, a revert, a timed re-sort, and ambient left long enough for a proposal.

All were also run at 20,000 particles. No console error or warning appeared in any run.

### Every fault found, and what I did

| Fault (where seen) | What I did |
|---|---|
| Far titles overprint each other at 1280×800 and at 20k ("Existence doubtful" across Whiteness; "Salt" and "Lighthouses" reading as one phrase) | The number of serif titles now scales with the square of sheet width (4 at 1280). Titles keep three times the margin sideways from anything else. Motif cores are padded 0.85× at far. Minor Tiny5 names print one grain finer (half size) at 1:4. |
| "Archive, ledger, log" dropped | Half-size minors make room; it now places at 1280 and 1440. |
| Eight wheel notches jumped straight to ×24 | Each wheel event is clamped to 0.3 in log-zoom; line-mode wheels are scaled. |
| Wheel out hard reached 1:8, with giant red squares, huge Tiny5 names, and the plate in a corner | 1:8 has no good state, so I **snap past it**: the floor is 0.8× the fit, which stays at 1:4. |
| A fast drag or a zoom-out about the cursor left the plate off screen | A new camera clamp. The view may slide at most 10% past the 1–99-percentile bounds, and it recentres when the whole plate fits. |
| Selecting a hub dropped you into a storm of ~80 labels (review 08) | Labels are capped at 16 while a node is held, 18 at 1:2 and 30 at 1:1 (were 20/70). Labels partly off the sheet are skipped, which also fixes near labels clipping the top edge. |
| Whiteness a knot or starburst at mid (review 08) | No single edges are drawn at 1:2; they come in only across the 1:2→1:1 step. Hub selection still draws its 40. |
| Entering 1:2 filled the sea with a mid-size halftone mesh | Currents print only at 1:4 and fade out before the step. |
| Dashed red traces everywhere at 1:2 | Pairs with one bridge stay unprinted at every level (minimum two). |
| Hover re-toned the whole plate at far, so the sheet flickered as the pointer moved | Hover focuses only at 1:2 and finer. Only a held selection dims the field. |
| The Home flight, and every flight, animated under reduced motion (review 08) | `flyTo` is a cut under reduced motion. Ambient drift is off. Ambient legs are cuts with dwells. Palette wipes and agent performances are cuts. A develop arrives fully formed. |
| Recency blink and dust blink separated only by colour (review 08) | The leaving dust now holds steady red for a second. A blink always means recency. |
| "Remains a busy working sheet" | The colophon (seed, buffer, zoom, resolved) is hidden unless P is on. The keys line is shorter. Titles are fewer at far. |
| A 404 in the console (probably the favicon) | A data-URL icon. Not reproduced since. |
| Particle labels and titles flew across the sheet while particles re-sorted | Both are suppressed while particles are travelling and return when they land. |
| An agent's frame label and a title printed on each other | Figure labels are laid out first and join the title occupancy list. Frame labels sit under the frame, since titles sit above. |
| Sort column labels collided ("CLAUDE CODECODEX") | Labels stagger onto up to three rows. |
| A re-sort happened while the camera was at 1:2, so it was seen as chaos | A sort request now looks at the whole plate first. A request closes the press log so the performance is seen. |

### The demo: what is the best thing about a pixel field?

**Zoom is resolution.** The plate re-prints itself at a finer grain as you approach, so I made the opening view and the first gesture show exactly that:
- The opening is a clean 1:4 plate with four to seven titles and no stats.
- The mast carries one line: SCROLL — THE PLATE RE-PRINTS ONE GRAIN FINER · HOLD SHIFT FOR A LOUPE · J HAND IT TO AN AGENT.
- The first wheel notches are clamped, so you watch the Bayer develop rather than jump past it.
- Every level between has a deliberate state, and 1:8 is skipped.

### The agent's hand

Everything goes through one executor: `window.graph.direct(list)`, with the envelope
`{agent, verb, target: {motif | record}, params, reason}`. Each change re-derives the whole arrangement from the list, from the original positions. That makes step back exact and makes revert trivial.

**The vocabulary** (also in meta.json `directives`):

| Kind | Verbs |
|---|---|
| Composition | `gather`, `part`, `promote`, `fold`, `sort` (year, hand or kind) |
| Appearance | `ink` (vellum, blueprint, flare, or proof to restore), `screen` (bayer, line, dot, diagonal), `develop`, `mask` |
| Figures | `frame`, `note` |
| Camera and time | `look`, `tour`, `hold` |
| Keeping | `keep` |

An unknown ink is **refused** with a message.

**What each verb does on the plate:**
- **Sort** turns the plate into a histogram made of its own particles: bottom-aligned columns, motifs stacked inside each, the count above, the key below.
- **Develop** composites the next finer level inside a disc that comes up in twelve Bayer steps.
- **Mask** thins non-paper ink outside a disc by Bayer threshold.
- **Screen** swaps the land threshold matrix.

**Five requests**, generated from the data (counts, real records, years, bridge neighbours, quotes):
1. gather;
2. develop;
3. isolate (mask);
4. re-sort the whole field;
5. make it extraordinary.

Requests 1, 2, 3 and 5 work on any motif or record. The target is the selected particle, else the motif nearest the centre.

**Three hands:**

| Agent | Colour and pattern | Temperament |
|---|---|---|
| Claude | orange `#D97757`, chequered strokes | gentle gathers, slow develops, vellum ink, a clustered dot, a line of her prose beside a region, a short tour |
| Codex | green `#0E8F6E`, solid line with registration marks | counts in every frame, line screen, parting for room, blueprint, sort by hand |
| Antigravity | violet `#7C4DFF`, outer hatch | promote to the centre, tight gathers, flare ink, diagonal screen, a wide fast develop, sort by kind |

**Honesty.**
- **The sign.** The arrangement's sign is the stamp, top right in the agent's colour. It reads ARRANGED BY (or PROPOSED BY), with one plain line for every encoding changed: position, ink (naming the new colours, e.g. "bridges in blue"), screen, mask ("nothing is removed"), develop and figures. It survives any still.
- **The legend.** It gains a CHANGED BY AN AGENT section.
- **Currents and traces.** They are withdrawn while position no longer means motif.
- **Records.** No record is ever removed or invented.
- **Figures.** They are drawn only in agent colours, never in the inks of relations.
- **Hold O.** It shows the plate exactly as printed: original positions, base currents and traces, base ink and screen.

**The record (J, the press log).**
- An order card: the target, the agent chips (Tab cycles them) and requests 1–5.
- Every directive in plain words with its reason, in the agent's colour.
- Step back (Backspace), keep as a view (localStorage), revert all, the JSON, and WHAT THE MODEL IS GIVEN. That last is a 25-line live brief: counts, view and motifs in view, the selection, the top twelve motifs with counts, bridges and years, the current encodings, the recent directives, and the verbs and rules.

**Initiative.** In ambient, about twelve seconds in and then every thirty to forty, an agent (taken in turn) proposes a request on the motif in view. It is applied as a preview, signed PROPOSED BY, with a card giving the reason and K KEEP · X DISMISS. Ambient holds still while it stands, and it dismisses itself after sixteen seconds. Nothing is ever applied silently.

**Performance.** Measured while 5,000 particles re-sort: 4.2 ms median and 4.6 ms worst. At 20,000 the median is the same, with one 16 ms frame when the geometry is rebuilt on landing.

### Tried and dropped

- **The develop rim drawn in the shader.** Its chequer swam against the overlay grid, so it is drawn on the overlay.
- **Framing a motif by its full extent.** The tree layout's outliers made the frames sheet-sized. Frames use the 4–96% quantiles. That is still large for hubs (see below).
- **Gathering Whiteness hard.** It made the blot the review complained about. Claude gathers a motif of over 600 particles only gently (k 0.86).
- **A "mid" look at 1:2 for a motif.** A develop is then invisible, because both grains are fine. Agents' mid looks now stay at the top of 1:4, where developing a region visibly prints it finer than the plate around it.

### Still wrong

- **Develop on a saturated core** shows almost nothing, because a solid disc printed finer is still solid. It reads best on a motif's shelf and on smaller motifs.
- **Claude's chequered frame strokes are faint at 1:4**, and a hub's frame is very large.
- **Hand sort** has one dominant column (Ines Varley, 1,779 particles). That is honest, but the plate becomes mostly empty paper. Sorting by year is the better picture.
- **The far plate** is still busy at 1280×800 where the Whiteness currents run under its title. It is better, but it is not calm.
- **Labels at 1:2 in ambient** sometimes repeat a motif name as both a minor title and a particle label ("PRESERVATION Preservation").
- **The press log** is a fixed 440 px panel. At 1280×800 it covers the left third of a sorted plate until you close it.
- **Proposals** arrive only while nothing is arranged, and one at a time.


## Concept (written first)

**The image.** A proof sheet pulled from a machine that can only print a few inks at a coarse grain:
Ines Varley's mind as a 1-bit star chart. From far away there are no nodes at all, only *tone* —
twenty-five continents of ordered halftone on paper, their cores solid ultramarine, their shelves a
thin lattice of dots, and between them white sea with a faint drifting dust. A handful of crisp red
lines cross the sea: the bridges, the rare discoveries that join one motif to another. Names sit on
the continents in a big serif that is visibly made of pixels.

**The signature: zoom is resolution.** The whole scene is rendered into a low-resolution buffer and
enlarged by a whole number of device pixels. Far away the buffer is 1:8 or 1:4; zooming in does not
only enlarge, it *re-prints at a finer grain* — 1:4 → 1:2 → 1:1. Each step "develops" in Bayer order:
the coarse cells split into finer ones in the order of the 8×8 threshold matrix, at twelve frames a
second, like a progressive scan. Halftone gives way to individual particles, particles grow shapes,
then labels, and finally a real passage set in a fine continuous-tone serif — the one place on the
screen where the grain is allowed to disappear. Zooming out de-rezzes back to the map.

**What would make someone stop.** The moment the coarse continents split into their thousands of
particles; a red bridge drawn as a single exact pixel staircase across empty paper; a title that is
legible as Century-style serif only because your eye forgives the stairs.

**Honesty rule.** *Every solid mark, every line and everything that moves along a line is data — a
line is a real edge, solid if a person or a book asserted it, dotted at its own confidence if an
agent inferred it, red if it is a bridge, with marching ants running source → target; every tone is a
count of real nodes; the drifting single-pixel dust, its flicker and the develop/scan transitions are
the only decoration, and `D` removes all of them.*

## Technique

Plain WebGL2, no build step, no network (fonts and corpus come from `design/shared/`).

- **Index-colour scene buffers.** Every pass writes a palette *index* (paper, field, ink, agent, red,
  dust) into an R8 target at 1:8, 1:4, 1:2 or 1:1 of the device. One composite pass enlarges by an
  exact integer and maps indices to inks, so nothing is ever antialiased and every palette is a
  three-to-five-ink print. Changing the ink (`C`) is a stepped scan wipe down the sheet.
- **Density as dither tone.** Once per layout every node is splatted (instanced quads, additive,
  RGBA16F) into a 1024² world-space field at two radii. The field pass turns it into
  `1 − exp(−(g1·near + g2·wide))`, quantises to seven tiers (0, 1/16, 1/8, 1/4, 1/2, 3/4, 1) and
  thresholds with Bayer-8. The dither index is *world-anchored*: the camera is snapped to whole
  buffer pixels and the matrix is indexed by pixel − half + anchor, so the halftone pans as one rigid
  sheet. It never swims, and a still camera never shimmers. Tier 1 gets a dotted coastline.
- **Particles.** `gl.POINTS`, odd sizes, snapped to pixel centres. Shape encodes kind and fill encodes
  whose: book hollow, hers solid ink, agents in the agent ink with a screen (Claude checker, Codex
  line screen, Antigravity diagonal). Each mark sits in a paper halo. At 1:4 and coarser every
  particle is a plain square.
- **Edges.** `gl.LINES` drawn into the low-res buffer, which makes them 1-px Bresenham staircases.
  Inferred edges are dotted by a 1-D Bayer threshold *at their own confidence*. Marching ants are a
  phase `(step − tick·speed) mod period` that runs source → target. Edges stop short of glyphs. (Round
  two) A single edge prints only when both its ends are on the sheet, plus the held node's own
  relations; everything else is carried by the aggregates below.
- **Aggregates (round two).** One bundle per pair of motifs, relaxed by force-directed edge bundling
  and splatted into the field's third channel; over the sea it prints as an AM halftone whose square
  size counts relations. Bridges are red orthogonal staircases with stations on the motifs they join.
  See "Round two" for the details.
- **Layout.** The generator's seeds are spread anisotropically. A strongest-structural-neighbour tree
  then arranges hubs in phyllotaxis fans, opening each fan away from its grandparent. While the plate
  "develops" (1:32 → 1:16 → 1:8 → level), 64 iterations of grid-bucketed relaxation run during
  loading.
- **Type.** A 2D overlay canvas sits on the same pixel grid. Labels are Departure Mono at its native
  11-px grid, rasterised once and thresholded at 170/255 to hard bitmaps, with greedy declutter and
  hysteresis. Cluster titles are bold Redaction set *one step finer than the plate*: 4, 2, 2, then 1
  css px per type pixel as you zoom in. That makes them progressively pixelated, never blurred. Minor
  names are Tiny5 caps. Every fade of type is a Bayer mask, never alpha. Reading text (the reading
  glass at 1:1, the detail panel) is Literata, the only continuous-tone thing on the sheet.
- **Dissolves.** The panel, search, legend and loading slip appear and disappear through CSS
  `mask-image` Bayer tiles stepped at 12 fps.
- **Dust.** 500–1600 single pixels advected on CPU curl noise, stepped at 12 fps. They are spawned
  into noise "clouds" and appear only on the sea; the shader discards them over land. They flicker
  aperiodically from a hash, never in a line.

## Honesty rule

Printed on the sheet itself, under the masthead: "Printed honestly: every dot of tone counts real
particles or real relations, every line is a real relation, and only the loose dust is ornament."

Every solid mark, every line and everything that moves along a line is data: a line is a real edge,
solid if a person or a book asserted it, dotted at its own confidence if an agent inferred it, red if
it is a bridge, with marching ants running source → target. Every tone is a count: fine dither counts
particles, a current's halftone squares count the relations between two motifs, a red trace's weight
counts its bridges. A generated record is half-printed (every other pixel of its mark is paper). The
drifting single-pixel dust, its flicker, and the develop/scan transitions are the only decoration, and
`D` removes all of them. The only blink that stays on with `D` is recency, which is data: an item added
this week blinks twice a second, this month once a second, this quarter every other second.

## Semantic zoom = resolution

| ratio to home | plate | what prints |
|---|---|---|
| < 0.55 | 1:8 | density map, full-strength currents, red traces for pairs with two or more bridges, stations, names |
| 0.55 – 1.75 | 1:4 (home) | dithered continents in a sea of currents, red traces and stations, Redaction titles and Tiny5 names placed without collision |
| 1.75 – 4.6 | 1:2 | currents recede to a quiet ground; red traces only between motifs on the sheet, a stub where one end is off it; particles get shapes; single edges only with both ends in view; up to 20 labels |
| > 4.6 (to ×24) | 1:1 | full glyphs, single bridges, up to 70 labels, density gone; past ×8 a reading glass prints the nearest real passage; zoom stops at ×24 |

Level changes use 7% hysteresis. Both levels are rendered for 460 ms, and the composite reveals the
new one cell by cell in Bayer rank, in six steps at 12 fps. With decoration off the change is
instant. The number of particles, edges and bridges shown grows continuously with log-zoom inside a
level, so there is no pop.

## Ambient

`A` or `?ambient=1` hides the chrome. A seeded camera flies forever along legs between
bridge-connected clusters, mixing far, mid and near holds with van Wijk flights. A new leg is
planned from wherever the camera is, so there is no loop seam. A caption develops in with the
cluster's name and a real quoted passage with its provenance. Any key or pointer movement returns
control; the key that ends ambient is swallowed.

## Controls

Drag or arrows/WASD to pan. Wheel or `+`/`-` zooms about the cursor (inertial). `0`/Home resets.
Click a node to select it, holding up to 40 relations with ants and opening the detail panel. At far
zoom, clicking a continent flies to it. Enter or double-click falls into the page of the selected or
hovered particle. Hold Shift for the loupe. `/` searches and flies there. Esc backs out (page →
search → selection → zoom). `D` toggles decoration, `L` the legend, `C` the ink (PROOF / NIGHT / CYANOTYPE), `P` the
timing HUD, `A` ambient.

URL: `?n=` (up to 20,000; anything larger is clamped and the sheet says so) `?from=<ref>` `?seed=` `?zoom=far|mid|near` `?focus=<ref|cluster>` `?select=<ref>` `?ambient=1`
`?hud=0|1` `?theme=proof|night|cyan` `?deco=0` `?legend=1`.

## Measured performance

Measured with `design/tools/shot.mjs` in headless Edge on this machine's GPU. Headless rAF is capped
at 240 Hz, so the frame figure is a ceiling-limited 4.17 ms everywhere. The real costs are the
per-frame JS time (performance.now around the frame body) and the GPU time
(`EXT_disjoint_timer_query_webgl2`, around all draw and composite calls), both read from the `P` HUD.
Each condition ran a 3 s `--fps` window at far, after a wheel to mid, after a further wheel to 1:1,
and then 4 s of ambient flight.

| N (E) | viewport | rAF avg / p95 | JS per frame | GPU per frame |
|---|---|---|---|---|
| 5,000 (17,520) | 1600×1000 | 4.16 / 4.3 ms (240 fps) | 0.21–0.69 ms | 0.97–2.7 ms |
| 5,000 | 2560×1440 | 4.16–4.23 / 4.3–4.4 ms | 0.21–0.71 ms | 0.06–2.6 ms |
| 10,000 (35,040) | 1600×1000 | 4.16 / 4.3 ms | 0.26–0.54 ms | 0.02–3.0 ms |
| 10,000 | 2560×1440 | 4.16 / 4.3 ms | 0.27–0.43 ms | 0.18–2.8 ms |
| 12,000 (42,048) | 1600×1000 | 4.16 / 4.3 ms | 0.22–0.42 ms | 0.03–2.4 ms |
| 12,000 | 2560×1440 | 4.16 / 4.3 ms | 0.24–0.49 ms | 0.6–1.9 ms |

Worst single frame in any window was 8.5 ms. The GPU timer's spread is real noise from the headless
driver: the same view can read 0.05 ms or 2.4 ms. The ceiling never moved. Loading (layout +
relaxation + develop) finishes in under 3 s at 12,000.

## Unresolved (round one; see Round two for what is still weak)

- Dense hubs at mid (Salt, Whiteness) are still a knot of overlapping glyphs. Stubs help, but the
  tree layout puts too many leaves in one fan.
- A selected node whose neighbours are all far away reads at 1:1 as one point with lines running off
  the sheet; there is no off-sheet arrowhead that names where they go.
- Major titles can sit on top of their neighbours' continents at far zoom. The placement only tries
  four positions.
- The reading glass can cover its own node's label.
- The GPU timer is noisy; numbers are honest but not tight.

## Next round

An off-sheet edge index, with the names of where long edges go printed at the sheet margin. A
per-cluster label budget at mid. Title placement solved as a small annealing problem. A print-ready
export: the 1:1 plate as an actual PNG at 300 dpi. A real 1-bit mode, ink only, no field colour.

## Round two

The creative director's note was that the mechanism is right and the picture is timid. The
commission's first reference was pixelation, dither and saturated colour, so this round prints in full
ink. The sea between continents is no longer empty paper: it carries the relations between motifs as
big halftone currents. Bridges are red orthogonal traces, as in `mockups/graph-visions/04-dither.png`.
The two typographic failures the critic named are fixed: far titles no longer collide, and red lines
no longer drown the mid view. Zoom is still resolution, developed in Bayer order, and every tone is
still a count.

### What changed and why

1. **Currents: the aggregate, printed as tone.** Every pair of motifs gets one bundle, built from all
   the real non-bridge relations between them.
   - **Bundling.** Bundles start as arcs bowed to the right of their net direction, then relax by
     force-directed edge bundling (Holten & van Wijk compatibility above 0.42, 28 interior points,
     5 cycles).
   - **Printing.** Each bundle is splatted into the field texture's blue channel. Its cross-section
     integral is proportional to its count: σ = 4 + 2.2·√n and amplitude ∝ n/σ.
   - **Halftone.** Over the sea the field pass prints the channel as an AM halftone on a constant
     ~16-css-px cell, with square side = √tone × cell. A big square is many relations; a gap is none.
   - **Why tone.** This answers "dithered tone at scale" and "flow" in one honest mark. Pairs whose
     bundles run together merge into a wider current, which reads as a sea current.
   - **Zoom.** The currents are at full strength at 1:8 and 1:4. They recede to a quiet ground at 1:2
     (86% weaker by ×3), and are gone at 1:1, where single edges take over.
   - **Cost.** Bundling is time-sliced at 6 ms a frame, so it never makes a long task.
2. **Red traces and stations: bridges aggregated.**
   - **Traces.** One un-bundled orthogonal staircase per bridged pair of motifs, with its elbow at a
     hashed point 30–70% of the way. The trace is 1 px for one or two bridges and 2 px from three.
     Ants run the way most of its bridges point. Traces are hidden over land, where the particles
     take over.
   - **Thresholds by zoom.** At 1:8 and 1:4 only pairs with two or more bridges print. At 1:2 a trace
     prints whole only if both motifs are on the sheet, as a stub leaving the visible motif if one
     is, and not at all otherwise. At 1:1 the individual bridges print instead, under the same
     in-view rule.
   - **Stations.** A red square sits on each motif that sends or receives bridges, larger from seven.
   - **Effect.** The mid view went from a dozen red lines crossing the whole screen to a few traces
     and short stubs (compare `shots/02-mid.png` with the archive).
3. **Typography that does not fight itself.** Titles are placed against one occupancy list.
   - **What is on the list.** The chrome (mast, colophon, keys, panel, legend, search, and the
     caption in ambient), with a 10-px margin. Every placed title and name. The core of every motif,
     the title's own included: its full core radius at 1:2, so a hub never overprints its title.
   - **Placement.** Each major title tries 12 candidate positions at three sizes (1, 0.84, 0.7). It
     then falls back to the small caps name (Tiny5 at far, Departure Mono at mid), and is otherwise
     omitted until the zoom makes room.
   - **Stability and legibility.** The last placement is tried first, so names do not hop while you
     pan. Major titles get a 2-px paper knock-out, and render one grain finer than the plate.
   - **Check.** No collisions in any capture at 1440×900, 1600×1000 or 2560×1440, at 5k, 10k or 20k.
4. **Selection that stays readable.**
   - **On the plate.** Selecting a node draws at most 40 of its relations, chosen by bridge, then real
     neighbour, then weight. The panel says "DRAWN ON THE PLATE: k OF n" and lists them.
   - **The rest.** The remaining relations are listed in a table by kind and destination ("ECHOES ·
     within Whiteness · 201"); clicking a row flies to that motif.
   - **Off the sheet.** Drawn relations whose far end is off the sheet are named at the margin,
     grouped by motif with a count. This is the off-sheet index promised in round one.
5. **Falling into the page.**
   - **Opening.** Enter (or double-click, or the panel button) opens the particle's square to the full
     sheet in seven stepped frames. A page then develops in, laid out as:
     - a kicker;
     - a Redaction 50 title;
     - the passage, gloss or note in Literata at a 37.5-em measure;
     - its provenance;
     - beside it, its true relations (60 shown) with kind and whose hand made each.
   - **Closing.** Esc closes the page in five frames back into the square.
   - **Generated records.** A generated record's page says plainly what it is and why it has no text.
   - **Nothing held.** Enter with nothing held now answers ("point at a particle or click one first")
     instead of doing nothing.
6. **Enter from where you were.** `?from=<ref>` opens at ×12 on the node just read, with its
   neighbourhood held. After 1.4 s it pulls back to the whole plate.
7. **The loupe (from `studies/derez`).** Holding Shift composites the next finer level inside a 120-px
   disc around the pointer, ringed in dotted ink. Attention develops the plate one grain finer.
8. **Decoration as a visible event.** Pressing D blinks the dust red for about a second before it
   leaves, and the flash says so.
9. **Smaller fixes.**
   - Zoom ceiling at ×24.
   - `?n=` up to 20,000; anything larger is clamped, with a flash saying so.
   - Ambient labels capped at 8 (1:2) and 12 (1:1).
   - Reduced motion makes the develop, the level changes and the page instant.
   - Spread 1.12 → 1.6, so continents have sea between them for the currents.
   - The legend gained current, trace, station and generated swatches.

### Each Must, and my answer

- **Aggregates between far and near, one bundle per pair, thickness = count; no haze, no hairball.**
  Done, as currents (tone = count) and red traces (weight = count). Bundles from different pairs may
  merge where they run together; I kept that, because a wider current then truly carries more
  relations. Single edges print only with both ends on the sheet, plus the held node's.
- **Hub selection readable: about 40 edges, grouped rest listed.** Done (40, plus the table by kind
  and destination).
- **Real vs generated told apart at mark level; Enter on a generated node answers.** Done. Generated
  marks are half-printed, and their page explains them.
- **Enter from where you were, leave by falling into a page.** Done (`?from=`, and the page leaf).
- **Ambient says something true.** It already captioned real quotations. Labels are now capped, and
  titles avoid the caption.
- **Params: `?n=` (10,000), `?zoom=`, `?focus=`, `?ambient=1`, `?hud=0`.** All work; `?n=` was tested
  at 5k, 10k and 20k.
- **The honesty rule on the graph in one sentence.** It is printed under the masthead.
- **Transitions under ~900 ms, interruptible, reduced motion respected.**
  - Level develop 460 ms; page open 7 × 83 ms, close 5 × 83 ms; dissolves 300–320 ms.
  - Reduced motion was verified with Playwright `reducedMotion: 'reduce'`: the page is fully open
    60 ms after Enter.
- **Use something from `design/studies/`.** The loupe comes from the de-rez study. The page leaf
  follows the passage-node study's idea that the node *is* the page you fall into.
- **Close the gap to my own mockup.** Saturated blue fields, dithered tone at scale, red orthogonal
  routes and stations are now the picture.
- **No agent answer in a box.** There is none. The panel and the page are record slips: who made
  each relation, and with what confidence.
- **Protect what reviewers said to protect.**
  - Zoom = resolution and the world-anchored dither are untouched.
  - The reading glass and the TRUE RELATIONS list remain, and the page extends that list.
  - The long-edge stubs survive in a new form, as red trace stubs at 1:2.
- **Route names, files, meta schema; shots and tour current.**
  - Routes, files and the meta.json schema are kept.
  - All shots were recaptured. The stale tour images were deleted and replaced by 18 new ones.
  - Captions were checked against their images.

### Declined or changed from the critic's wording

- **Edge stubs at 1:2.** "Show a bridge only if one end is in view, and as a stub otherwise" is
  applied to the aggregated red traces rather than to single bridges. At 1:2 single bridges no longer
  print at all; their pair trace does, whole or as a stub. Single bridges return at 1:1 under the
  both-ends rule.
- **Destination name at the stub tip.** Not done. Around a held node, the off-sheet index names each
  destination and its count at the margin instead. A free stub at 1:2 still does not say where it goes.
- **Kind as line texture (loom).** Not taken. Dotting already encodes inferred confidence, and I
  judged that a second texture code would fight it at 1-px line weight. This is untested.

### Verified, and how

- Every view was captured with `design/tools/shot.mjs` (headless Edge, real GPU), opened and
  criticised, then fixed and recaptured: far, mid, near, hub selected, page, generated page, loupe,
  D flash, legend, ambient, NIGHT, CYANOTYPE, `?from=`, at 1440×900, 1600×1000 and 2560×1440, and at
  n = 5k, 10k and 20k.
- `shots/tour.json` runs clean (exit 0, no page errors).
- Frame time 4.16 ms average and 4.3 ms p95 at 240 Hz (the headless ceiling) at 5k, 10k and 20k; worst
  frame 5.9 ms.
- Bundling costs 330 / 400 / 700 ms in total at 5k / 10k / 20k, spread over frames in 6-ms slices. The
  plate is developed in 4.0 / 5.2 / 8.6 s.

### What is still weak

- **The hub at mid is still a knot.** At 1:2 a dense hub (Salt, Whiteness) is still a black cluster
  of overlapping particles. The currents now carry the per-destination summary the critic asked for
  between motifs, but inside a motif nothing summarises the hub's own fan.
- **The heavy currents are near Whiteness.** The far view is dominated by the big currents around the
  biggest motifs. That is true, since most relations run there, but it makes the centre heavy and the
  edges sparse.
- **Bundling depends on the layout.** A different seed can merge different pairs into a shared current.
- **Hovering at far stipples the titles.** Hovering a particle there holds its neighbourhood, so the
  titles fade by half and the traces hide. It is honest, but abrupt at that scale.

### Shell control bridge (added 19 Dec 2026 by design/shell)

A second listener at the end of `js/main.js`. It takes `{ type: 'graph.control', op: 'revert' | 'untouched', on }`, only from the parent window, and calls `window.graph.revert()` or `window.graph.original(on)`. It replies `{ type: 'graph.controlled', op, ok }`. This lets the shell's Revert all and hold-U reach the graph over postMessage. The shell's Step back works by reverting and then sending again the lists that are still in force. Nothing else in the graph was changed.
