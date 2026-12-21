# Uranographia — a celestial atlas of one mind

## Round 3D (20 Dec 2026)

Addressed all eight review items from `design/reviews/round3c-graphs.md` (§1 Celestial) and the shell-navigation undo review.

1. **Collapsed errata stamp off the title**: moved `#errata-stamp` to top-right beside `#legend-btn` (`right: 58px; top: 16px`, `right: 74px; top: 20px` at `≥ 2100 px`, hidden when `#legend` is open or in `?hosted=1`), completely clear of `#title` (`Uranographia`), `#hud`, `#commission`, and the plate rim at 900, 1280, 1600, 2560, and `?embed=1`.
2. **Agent rim lettering & seal through unified occupancy**: moved agent rim arc, inscription, and inline seal (placed along the rim band just left of the inscription) to Priority 0.5 in `drawOverlay()`, claiming all rotated glyph boxes and seal box in `occ` and passing them into `planNames()` (with rim key in `namePlan`'s cache key and dynamic `curFlip` during zodiac reordering). Codex's and Claude's rim inscriptions no longer collide with `TIDES`, `THE FOOTNOTE`, `DATUM`, or `FATHERS`.
3. **Undo restores camera and full pre-agent state**: `hand.js` now records a `baseView` snapshot (`q`, relative zoom `relLogS`, `dome`, `lst`, `epoch`, `focusCluster`, `sel`) before the first agent batch acts and a per-batch `activeBatches` stack of `{ preView, preArr }`. `revert` (`graph.control`, `window.graph.revert()`, `#revert-btn`) and `stepBack` (`graph.control`, `window.graph.stepBack()`, `Backspace`, `#step-btn`) restore the exact camera, relative zoom, dome, epoch, selection, focus, ink, and light state (keeping `lastBaseView` across <1.2 s shell replay). Verified in both `host.html?g=celestial` and the live host shell (`design/shell/index.html#graph`) at 1280×800.
4. **Wheel zoom frame time**: profiled to Skia/DirectWrite per-frame glyph rasterization from `strokeText` / continuous fractional `fs.toFixed(1)` during zoom, plus per-frame `getComputedStyle`/`getBoundingClientRect` layout reads and `planNames()` firing during wheel reversals. Added 2× canonical-size glyph (`charSpriteCache`) and label (`labelSpriteCache`) offscreen sprite caches with baked halos, quantized font sizes, cached `uiExclusionBoxes()` / `errata.offsetWidth`, gated DOM updates, replaced wheel-ceiling `fm.sort()` with O(n) top-10 selection, and guarded `planNames()` during active wheel gestures.
   - **5k (`steps-F-fps.json`, 1600×1000 scale 2)**: wheel p50 / p95 / worst **16.8 / 33.5 / 50.2 ms → 4.2 / 4.4 / 29.1 ms**; perform p95 **20.8 → 4.3 ms**.
   - **20k (`?n=20000`)**: wheel p50 / p95 / worst **16.5 / 29.1 / 45.9 ms → 4.2 / 8.5 / 33.4 ms**; perform p95 **16.7 → 8.4 ms**.
5. **Hosted & all-size fit**: changed `scaleFar()` to reserve `rimPad = round(50 * uiScale())` for the outer neat line and Roman hour numerals (`XII`–`XXIV`), and made `resize()` preserve relative zoom (`cam.logS`, `cam.logST`). The complete disc and hour numerals now fit cleanly with margin at rest from 900×600 up, including inside the 1280×800 host shell.
6. **Embed 900 & fast-drag constellation labels**: upgraded `arcGlyphBoxes()` to exact rotated glyph AABBs with inter-glyph bridge boxes, separated top vs. bottom focused-title edge clamping and added bright-star disc penalty so `THE LEAD AND LINE` stays clear of star labels at 900×600, and added a dedicated title-to-title separation margin (`titleRects`) plus 8 candidate arch angles so neighbouring constellation titles after a fast drag never read as run-together pairs.
7. **Lifted Claude's sepia night**: reworked `TINTS.sepia` (`sky [4.2, 1.75, 0.30]`, `milk [3.2, 1.80, 0.44]`, warm antique-brass `lines` and burnished `figInk`, leaving star provenance colours untouched) and raised Claude's night exposure/bloom (`1.16–1.22` / `0.62–0.68`) so it reads as luminous candlelit amber-vellum night rather than dim brown.
8. **Asterism statistics on hover/selection only**: unnamed asterism pills (`θ asterism · 29 · 79% echoes`) no longer print at rest; they appear only for the hovered asterism hull or the selected/hovered star's asterism, while agent-named asterisms remain visible.
9. **Follow-up (Hold `U` camera & Revert ring labels)**: `togglePristine` (`graph.control` `untouched` and key `U`) now saves the active view (`pristineSavedView`), snaps to `hand.baseView` while held, and restores `pristineSavedView` on release without altering the arrangement or log; `turnTo` now synchronises `cam.k` with camera flight and `drawOverlay()` caches the clean opening flat-plate `namePlan` (`cleanPlanCache`, keyed by `orderBy || 'year'` instead of monotonic `orderVersion` and requiring `cam.k < 1e-3`), so Revert all, last Step back, and Hold `U` reproduce the exact opening ring labels even when returning from Antigravity's dome view. Verified via `host.html?g=celestial` at 1280×800, standalone keys at 1600×1000, and `onestep.mjs celestial` (`OK`, zero console errors); confirmed Antigravity partial refusal replies exact `{ ok: false, applied: 4, refused: [{ index: 4, verb: 'ink', reason: ... }] }`.
10. **Follow-up 2 (Reduced-motion / idle-turn ring-label invariance)**: `planNames()` previously built its 8 px star-density grid in screen pixels at whatever instantaneous `cam.q` existed when it ran and checked glyph spacing with `pad = 6` while `drawOverlay()` enforced `titleFree` at `pad = 10`, causing idle sky rotation or panel resizes (normal vs. `prefers-reduced-motion`) to flip placements or silently drop `TIDES` / `FOG AND WHITE-OUT`. `planNames()` now uses a pole-centred grid, evaluates clean flat plates in the canonical opening pole frame (`basePos`/`baseCentre` at `lookQ([0,0,1])`) keyed by `['clean', scale, uiScale, mirror]`, pre-claims `Whiteness`, and checks `pad = 11` (matching `titleFree` with rotational headroom) while preserving `(side, kr)` for dynamic `curFlip` in `drawOverlay()`. Verified identical ring labels and positions across `before`, `stepBack`, `revert`, and Hold `U` with and without `prefers-reduced-motion` at 1280×800 and 1600×1000, plus `onestep.mjs celestial` and `holdall.mjs`.

## Round 3C (19 Dec 2026)

Fixed every review fault from `design/reviews/round3-graphs.md` (§1 Celestial), tightened the agent figures and whole-plate moves, added auto-collapsing errata, hover-revealed commission controls, `?hosted=1` mode, and the unified bridge protocol.

**Label collision pass & 20k legibility**
- Replaced the separate per-layer collision lists (`placed`, `asterisms`, `compass`, `star acc`, `notes`) with one unified spatial occupancy grid (`occ`) in `drawOverlay()` evaluated in strict priority order: (0) visible UI chrome & agent figure seals → (1) constellation titles & subtitles (claimed per-glyph along their arcs, with the `|| zl > 1.2` bypass removed and multi-angle/radius placement that steers away from agent figure segments) → (2) agent margin notes → (3) compass card tags (top 8 with radial/tangential nudging) → (4) star names (4-position candidate search with padded boxes, bright-star disc avoidance, and rapid non-overprinting fade-out) → (5) asterism tags (multi-anchor hull search with long→short fallback) → (6) Bayer Greek letters → (7) ecliptic years, declinations, and bundle counts.
- At `?n=20000`, scaled density splat gain (`uDensGain` by `(5000/n)^0.80`), faint-star brightness (`uStarThin` in `STAR_VS` for mag 3.2–5.2 at far/mid), and non-constellation edge thinning (`(5000/n)^0.65`), eliminating the washed-out milky haze on Whiteness while keeping labels collision-free.

**Camera, wheel easing, minimum zoom, and 2560×1440**
- Capped fast wheel bursts to ~2 powers per continuous gesture (`maxGesture = log(4.15)`) with smooth velocity-limited zoom easing (`maxStep = 2.55 * dt`), so an 8-notch fast wheel-in glides cleanly to opera-glass power instead of jumping straight to telescope.
- Raised minimum zoom from `0.6 × scaleFar()` to `0.88 × scaleFar()` (and `scaleFar()` to `0.468·H`), so the plate always fills ≥ 82% of the short side at full wheel-out.
- Cleared stale hover state on wheel and drag start; avoided van Wijk pull-out lurches in `frameDirective()` by using direct slerp (`turnTo`) when already near the target constellation/power.
- Added `@media (min-width: 2100px)` chrome scaling and canvas `uiScale()` so 2560×1440 controls and lettering are proportional.

**Agents’ hand: finer figures, real names, whole-plate moves, and readable marks**
- **Claude’s serpent**: dropped the rasterised capsule glow band (`rasterTile(c, [])`) and engraved a fine tapering double hairline (outer stippled burin, inner whole line, delicate cross-ticks, open lozenge stations, head seal); strengthened Claude’s `recompose` and `light` with rich candlelit sepia-amber night tint (`exposure 1.12, bloom 0.56`) so her whole-plate move is visibly warmer and richer than untouched.
- **Codex’s surveyor’s frame & names**: dropped the bloated blue capsule tubes in favour of a crisp double-rule triangulation frame with crosshair bench marks and alpha seal; replaced catalogue-code sky names (`Whi·1009 (36% echoes)`) with philological atlas words (`the Double Chord`, `the Resonance Meridian`, `the Ledger Table`, etc., plus readable asterism names like `α Resonance (247)`), keeping the catalogue codes in the Errata log.
- **Paper cross-dissolve**: night ↔ chart swaps now snapshot the outgoing frame onto `#dissolve` and cross-dissolve smoothly over 620 ms (holding `cam.off` steady during the dissolve so there is zero double-image shift; instant under `prefers-reduced-motion` and instant replay).
- **Antigravity’s comet & violet night**: kept the translucent comet veil and sharpened the pearl-rose coma hood and cool-rose Type-I ion vs curved rose Type-II dust separation; tuned `TINTS.violet` (`sky [0.92, 0.52, 1.72]`, `milk [1.45, 0.82, 2.20]`, `exposure 1.12, bloom 0.72`) for crisp jewel contrast instead of muddy purple.
- **Agent readings unmistakable in a still**: renamed constellations carry the agent’s sigil seal beside the title arc and `"in the record, <Name> · renamed by <Agent>"` beneath; agent-named asterisms carry both the agent’s sigil seal and 2-letter glyph (`Cl`, `Cx`, `Ag`); explained in the Legend (`L`).

**Ambient route, chrome diet, hosted mode, and bridge**
- Reordered ambient `ACTS` to `['open', 'legs', 'years', 'dome', 'legs']` with a 9 s opening (including falling discovery meteor) so ambient visits constellations at opera-glass power within 10–45 s, and surfaces proposals directly on the motif in view (pausing dwell while shown; auto-dismissing after 22 s).
- Collapsed `#commission` at rest to a quiet single-word `Commission` chip (bottom-right, expanding on hover/focus/click with target locked while open), reducing resting non-data words from 12 to 3.
- Auto-collapsed `#errata` to a compact one-line top-left stamp (`Errata · N changes [E]`, plus refusal count if any) 2.8 s after an arrangement settles; pressing `E` or clicking the stamp opens/pins the full log on demand. Added `stepBack()` (with `"Nothing to step back."` toast when empty).
- **Hosted mode (`?embed=1&hosted=1`)**: hides all graph chrome (`#title`, `#legend-btn`, `#commission`, `#errata`, `#errata-stamp`, `#brief`, `#proposal`, `#toast`) and suppresses the bottom-left cartouche while keeping the plate, labels, agent figures/marks, and `{type:'graph.control', op:'legend'}`.
- **Bridge**: `graph.direct` replies `{ type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }` (parent-only when embedded) and settles instantaneously with no animation replay when arriving within 1 s of a revert; `graph.control` now handles `revert`, `untouched`, `stepBack`, and `legend`.

## Comet figure pass (19 Dec 2026)

Replaced Antigravity’s rasterised capsule-field comet (which clipped bluntly into an opaque three-lobed pink blob with a dashed scalloped outline) with a dedicated two-layer astronomical engraving:
- **WebGL translucent veil (`COMET_VS` / `COMET_FS` in `js/shaders.js`, drawn behind stars and relation lines in `js/main.js`)**: clears the constellation’s `agentFieldTex` tile so no iso-contour blob is drawn, and instead renders an analytical spherical patch anchored at the constellation’s `α` star (`sky.brightest[c][0]`) — a small bright coma + leading parabolic hood, a slender straight Type-I ion beam, and a gently curved, widening Type-II dust plume that fades smoothly to zero (additive radiance in night mode; Beer–Lambert optical density in chart mode).
- **Copperplate linework (`drawComet()` in `js/main.js`, drawn behind constellation and star lettering)**: concentric parabolic coma hoods (outer broken in Antigravity’s burin, inner whole), a delicate open sunward reticle around `α`, a straight ion spine with a broken-burin trace and flanking hairlines, curved dust striae of varied natural lengths (continuous near the core, pecked on the wings), deterministic copperplate stipple dust dissolving into the sky, and Antigravity’s sigil seal tucked beside the leading edge of the coma.
- **Data-driven geometry (`cometFrame()`)**: direction follows the exact great-circle tangent from the `α` star toward the target constellation (`sky.centre[toward]`), angular length scales with shared relations (`bundles`) bounded by separation (`om`) and constellation reach so the fading tip stays on screen without blunt clipping, and curvature sign follows the spherical ecliptic drift (`cross(ECL_POLE, H)`). Honours `U` (record untouched), `D` (decoration off), and `prefers-reduced-motion` (static, byte-identical over 1.5 s). Retook `shots/08-agent-antigravity-redraws-salt.png`.

## Round three, second pass (19 Dec 2026)

**Text diet**
- Removed the right-hand text column (`#column`) from the default view so the plate sits centred and fills the window.
- Kept at rest: the title `Uranographia` (top left, hides on zoom or when errata is open), one quiet legend button `L` (top right), the constellation names on the plate, and a compact two-row `Commission` strip (bottom right).
- Moved the archive description, the four live statistics (`Stars`, `Constellations`, `Epoch`, `Instrument`), the honesty rule, the full marks key, and the full key list (including `U`, `E`, `B`, `K`/`X`) behind `L` (`#legend`), with a close button (`Esc`). Shortened agent reasons in the errata and proposal slip to one brief sentence each.
- Visible non-data UI words at rest in the far view (1600×1000, excluding constellation names and the commission target name): **148 before → 12 after** (11 in embed mode).

**Embed mode (`?embed=1`)**
- Adds `body.embed`, hides the title block and loading subtitle, removes any margin/frame so the plate runs edge-to-edge, and fits cleanly at both 900×600 and 1600×1000 (`scaleFar()` scales to `min(W, H) * 0.5 - 46` so rim numerals never clip).
- All controls keep working (pan, zoom, select, commission strip, `U`, `D`, `L`, errata, agent rim and cartouche).
- Listens on `window` for `{ type: 'graph.direct', list: [...] }` from `window.parent` (ignoring all other message shapes), runs `hand.direct(list)`, and replies `{ type: 'graph.directed', ok, refused }`.

**Loose ends fixed**
1. **Commission strip & label clearance**: Redesigned `#commission` as a legible, frosted two-row strip (`Redraw · Focus · Asterisms · Years · Recompose`), and pre-claimed all visible UI boxes (`#commission`, `#errata`, `#proposal`, cartouche) in the star-label, Bayer-letter, asterism, and compass collision lists so labels stay clear of controls.
2. **Errata panel overlap**: Narrowed `#errata` to `min(296px, 28vw)` with an `E` fold button, and smoothly shift the plate/constellation right when `#errata` is open so it never hides the top-left of the plate or the constellation being arranged.
3. **Previewed proposal rim & cartouche**: While a proposal is only being previewed (`hand.proposal` active, not yet kept), the plate rim reads `PROPOSED BY … · PREVIEW, NOT YET KEPT` with a dotted arc and the bottom-left cartouche reads `Proposed by …` with a dashed frame, instead of `EMENDED BY …`.
4. **Antigravity’s comet figure**: Capped comet tail rays inside the constellation’s local radius (`<= 0.86`) with tapering opacity/width, moved `drawAgentSkeletons()` before constellation lettering, and added a subtle halo behind zoomed/renamed constellation titles so the name always reads cleanly.
5. **Weak / no-op proposals**: `nameFor('claude', c)` and asterism naming now skip records whose normalized title matches the constellation’s existing name (preferring distinct works/passages, e.g. *Bible (KJV)* for Salt, *The Piazza Tales* for Existence doubtful); `propose()` filters out no-op directives via `isNoOp()` and skips any proposal that changes nothing.
6. **Constellation nebula washes**: Fixed a root-cause WebGL vertex-attribute offset bug in `figInst` (`aIdx` was read at byte offset 64 instead of 52, forcing `vC = 0` for every constellation—making all night washes mauve, all chart washes pink, and hiding non-pole agent figures and fold dimming!). Packed `figInst` to 14 floats (stride 56, offset 52) and tuned eight pale, desaturated nebular washes clearly paler than provenance star colours; they still vanish completely under `D`.

**Remaining / not changed**
- At 900×600 embed mode, the compact commission strip sits cleanly in the bottom-right corner and stays clear of the plate interior, brushing only the outer edge of Roman numeral `XXII`.
- Wheel p95 frame time at 20k and dome-mode name planning were outside this pass’s scope.

## Round three (19 Dec 2026)

A sky has always been redrawn by whoever charted it. Here the stars and their relations are
fixed in the record; an agent redraws figures, renames constellations and asterisms, reorders the
zodiac, inks and lights the plate, chooses what is above the horizon. Three agents, three atlases
of one sky.

**What changed**

- *The agent's hand* (`js/hand.js`, one executor, `window.graph`). Directives are
  `{agent, verb, target, params, reason}`; requests (redraw, light, name, years, recompose) are
  turned into directive lists from the data, differently per agent:
  - Claude Code, the close reader: redraws a constellation as a serpent through her *real* records,
    joined by date; names it in her own words (from its brightest record); pins a note where it is
    least sure; lowers the light. Declines to reorder the zodiac when asked to recompose (her years
    are the ecliptic), and says why.
  - Codex, the philologist-engineer: engraved cyanotype chart; a surveyor's minimum spanning frame
    over the 16 brightest stars; catalogue names with counts ("Sal·553 (36% echoes)"); weights the
    dominant kind; recomposes by size and folds the four smallest below the horizon.
  - Antigravity, the associative researcher: borrowed names (the Datum Plane, Fresnel Lens,
    Isobath…), a comet streaming toward the strongest neighbour, promotes the pair, dome horizon,
    order by kinship; and about half its ideas fail: "stars: violet" is refused and logged
    (star colour is provenance).
- *The sign of an agent-drawn figure*: the agent's ink (amber / blue / rose; chart variants), a
  double burin whose outer line is broken (stippled) and whose inner line is whole, open lozenge
  stations, the agent's sigil seal at the head of the figure; the record's figure for that
  constellation fades out under it. Agent names are in its ink with "in the record, <name>" under
  them. The plate rim gets an agent arc and "EMENDED BY … · 19 DECEMBER 2026 · N ERRATA"; a
  cartouche in the bottom-left corner at every power ("Arranged by Codex · zodiac by size · 4
  folded, not removed · U shows the record"), so any crop of a still says whose hand it is.
- *Errata* (top left): each directive as a line in the agent's voice with its reason; refusals
  in red with the rule that refused them; step back to any entry, keep a named view
  (localStorage), revert all (itself an entry), JSON. *B* shows what the agent is given: a
  33-line description generated live from the plate.
- *Proposals in ambient*: every ~48 s (first at 26 s; `?propose=1` at 6 s) an agent, round-robin,
  proposes one emendation, previewed with its seal and a slip: K keeps, X sets aside. Never silent.
- *U*: the plate exactly as the record has it, instantly, and back. Revert takes everything off.
- *Encodings protected*: no verb can change star colour, magnitude, position on the sphere other
  than a rigid turn of a whole constellation (order), and order rewrites the ecliptic lettering
  ("NOT HER YEARS: BY SIZE, AS CODEX ORDERED IT") and withdraws the year labels.
- *Critic's items*: the held constellation's out-of-view bundles are now a compass card on a
  dotted ring around it (lozenges, length and width by count, labelled) instead of ~20 bands to
  the plate rim; bands are only drawn when both ends are in view. The interior has form: asterisms,
  cells around the brightest stars by distance × (1 + 0.45 × relation hops), each a dashed hull in
  its dominant kind's line with a light wash and a label ("β asterism · 187 · 59% echoes"). Data,
  so they stay under D.
- *Reduced motion*, honoured fully: Home and every fly/turn cut; no idle turning, no twinkle, no
  engraving sweep, no fades (focus, decoration, scope, chrome transitions); meteors are static
  stills; ambient acts step between stills; agent performances apply instantly. Probed with
  Playwright `reducedMotion: 'reduce'`: idle plate byte-identical over 1.5 s; after Home, the
  screen at 120 ms equals the screen at 1.6 s; an agent's recompose is settled before 3 s.
- *Far view*: figures carry coloured nebular washes at the far power (fading as you go in), more
  saturated night washes.
- *Frame rate while things move*: the name planner no longer re-runs while the camera or an
  arrangement moves; agent figures upload only their atlas tile. 5k: drag 223 fps p95 4.5 ms,
  wheel 179/12.5, during a recompose 181/12.5; 20k: wheel 147/16.7, recompose 163/12.4.

**Vocabulary** (meta.json `directives`): order, promote, fold, ink, light, weight, redraw, rename,
annotate, frame, epoch, horizon, pause, keep, revert.

**Tried and dropped**: asterisms as a plain breadth-first flood from the brightest stars (one hub
swallowed half of Whiteness, hulls overlapped into a second lattice); an agent figure shown only
as a recoloured field (at the opera glass it was indistinguishable from the record's figure in a
still, so the skeleton is now engraved over it); rays to the plate rim for out-of-view bundles.

**Still wrong**: the far-view nebular washes read mostly mauve rather than eight distinct hues;
the commission line is a strip of small italic buttons in the bottom-right and crowds labels at
mid power; the errata panel covers the top-left of the plate when open (E folds it); proposals
can be weak (a name proposal for Existence doubtful that equals one of its own record titles), and
while a proposal is only previewed the rim already says "EMENDED BY … · 6 ERRATA", which overstates it;
Antigravity's comet tail can leave the constellation and cross the name; agent ink is checked
against the provenance palette by eye only; the wheel at 20k drops to p95 16.7 ms.

## Concept

One engraved plate of a night sky that belongs to one person. Fifteen years of Ines Varley's
reading, writing and remembering are set as the fixed stars of a true celestial sphere. The
largest constellation, WHITENESS, sits at the celestial pole, so the whole sky turns about it. The
other motifs lie in a zodiac along the ecliptic, in the order in which they entered her notes, so
the band of densest stars (the Milky Way of the archive) is also the path of her years: you read
her life round the plate the way you read the months round a zodiac. Each constellation has a
figure grown from its own skeleton of real relations and engraved faintly behind the stars, the
way Cellarius, Bayer and Hevelius drew their beasts.

What should stop someone: at far zoom the plate reads as a picture before it reads as data (a
bright pole, a ring of quiet, the zodiac band of creatures, the engraved rim with its hour
numerals), and then the discovery that every constellation line is a real sentence of the archive.

Two conditions: **deep night** (emitted light, bloom, ACES) and **the engraved, hand-coloured chart**
(`T`, or `?theme=chart`): ink on laid paper, Beer–Lambert ink density, watercolour washes on the
figures. A third way of looking, the **dome** (`V`, `?view=dome`), puts you under the sky at Leith
(55° 59′ N) at the current sidereal time, with a horizon, a low skyline and Arthur's Seat.

## Technique

- **Renderer**: raw WebGL2, no libraries. One RGBA16F scene target with additive blending for every
  pass; in the night condition the sum is light, in the chart condition it is optical density and
  the composite computes `paper · exp(−D)`, so both are order-independent and need no sorting.
  Night adds a 13-tap downsample / tent-upsample bloom chain and ACES; chart adds paper fibre,
  laid lines and foxing in the composite.
- **Sphere and projection**: every node is a unit vector in an equatorial frame. Projection is in
  the vertex shaders: azimuthal-equidistant (the flat chart, θmax 118°) morphing continuously to
  gnomonic (the dome) by one uniform; a mirror uniform flips sky view (default, as seen from inside)
  to globe view (`G`). The camera is a quaternion; drag pins the world point under the cursor;
  wheel zooms about the cursor; inertia; van Wijk & Nuij smooth zoom-and-pan for fly-to
  (in angle/width space); slerp for chart↔dome turns.
- **Layout** (`js/layout.js`, ~200 ms at 5k, ~450 ms at 10k, ~520 ms at 12k): community per motif
  cluster; largest cluster at the pole, the others placed on the ecliptic by the year their motif
  begins, then cap-overlap relaxation; inside each cluster a 2D force layout (hubs anchored on a
  spread phyllotaxis so bright stars do not all collapse to the centre), mapped onto the sphere by
  the exponential map at the cluster centre.
- **Stars**: one instanced quad per node. Magnitude 1–6 from global weight rank; spectral colour
  from provenance (A the book's, G hers, K Claude's, B Codex's, M Antigravity's); type glyph SDFs
  cross-fade in at opera glass; epoch visibility from `year`.
- **Lines**: instanced great-circle strips (slerped in the vertex shader, 8 segments for edges, 48
  for bridges), trimmed short of the star discs, cut at the plate rim both per-vertex and per
  fragment. Constellation lines = a minimum spanning forest of the cluster's asserted edges, pruned
  to the subtree joining its brightest stars; every other intra-cluster asserted edge is an
  asterism link (opera glass); agent-inferred edges are dotted with dot size and spacing from
  confidence; `bridges` are meteor arcs, thin at the source, full at the head.
- **Figures**: per cluster a scalar field (gaussian capsules along the constellation tree, radius
  by subtree mass, curling tendrils on some leaves, a head) rasterised into an R16F atlas once;
  drawn on tessellated sphere patches with `fwidth` iso-contours for outline and form lines,
  screen-constant hatching (octave blended so it never swims), and in the chart a watercolour wash
  with a tide line.
- **Lettering**: a canvas-2D overlay: constellation names set along parallels at far (inside or
  outside the ring, flipped on the lower half), arched over the figure when nearer; Bayer Greek
  letters; star names decluttered on a 64 px grid with star discs claimed first and hysteresis
  (labels fade in/out, never pop); hour numerals at the rim; declination figures; ecliptic and
  equator lettered along their paths; years along the ecliptic.
- **Density / Milky Way**: stars are splatted to a quarter-resolution density target; the band
  brightness is that real density (data), its dust lanes and mottling are decoration.

## Honesty rule

Constellation lines, asterism links, dotted agent links and meteor bridges are real edges of the
archive, and nothing else is ever drawn as a line between two stars. The engraved figures,
twinkle, diffraction spikes, the dust in the band, the bridge glint, the paper foxing, the dome's
skyline and the turning of the sky are decoration: drawn in a different ink (figures are a cool
contour wash, never a straight stroke between stars) and removed by `D`. The honesty sentence is
the first line of the legend (`L`). Things that are data even though they look decorative: star
size (weight), colour (provenance), glyph (type), the band's brightness (real star density),
position on the ecliptic (motif year), constellation membership (cluster).

## Semantic zoom (instruments)

The zoom level is named after the instrument it imitates, shown in the title column:

1. **Naked eye** (the whole plate): constellations as figures with their real backbones, names
   along the parallels, α β γ, the hour ring, magnitudes, the band. Only constellation lines and
   bridges.
2. **Opera glass** (one or two constellations): asterism links fade in, dotted agent links,
   star names (brightest first, decluttered), type glyphs, Bayer letters to μ, figure detail
   recedes so the stars read.
3. **Telescope** (a star field): every star named that fits, the faint companions, relations
   between constellations faintly. Selecting a star opens the eyepiece: the field is stopped down
   to a round aperture with position-angle figures, and the catalogue entry on the right gives the
   designation (Greek letter + constellation abbreviation, or a catalogue number), class,
   provenance, type, magnitude, date, the real passage text from the corpus, and its companions,
   each with a sample of the line style, click to fly.

Cross-fades are continuous functions of `log2(scale)`; nothing switches on a threshold.

## Ambient

`A` or `?ambient=1`: all chrome fades; the camera travels constellation to constellation along the
strongest affinities between clusters, every fifth leg pulling back to the whole plate, with a
slow drift between. A caption names the constellation with the motif's own gloss, and on the next
visit a real quotation from a passage in it (first sentences of a real text, attributed), keeping
its own patch of sky clear of star names. Any key or pointer returns control where you are.

## Controls

drag turn the sphere · wheel / `+` `-` power (about the cursor) · arrows pan · `W` `S` also pan
up/down (A and D are taken by ambient and decoration, as the brief requires) · click a star to open
it (at naked eye a click on a constellation flies to it) · hover shows the neighbourhood, selection
holds it · `/` seek (type, arrows, Enter) · `Esc` back out one step · `0` / `Home` the whole plate
· `D` decoration · `L` explanation of the marks · `T` night / chart · `V` chart / dome · `G` sky /
globe (mirror) · `[` `]` step the epoch back and forward a year · `A` ambient · `P` timings.

URL: `?n=` (300–20000, default 5000; above 20000 the column says "20,000 of N asked") `?seed=` `?zoom=far|mid|near` `?focus=<ref or cluster>`
`?select=<ref>` `?ambient=1` `?hud=1` (HUD is off by default; `?hud=0` is the default) `?legend=1`
`?theme=chart` `?view=dome` `?deco=0` `?mirror=1` `?t=<seconds>` (pin time for stills) `?still=1`
(skip the opening engraving sweep) `?turn=0` (no idle turning, for reproducible pointer tours) `?from=<ref>` (arrive from a page: open on that star, then pull back) `?act=open|years|legs|dome` (start ambient at an act).

## Measured performance

Measured with `design/tools/shot.mjs` in headless Chromium, ANGLE / D3D11 on an NVIDIA RTX 6000
Ada. Headless rAF runs at 240 Hz, so the frame interval (4.17 ms) only shows we never miss a
vsync there; the honest numbers are the JS work per frame (`performance.now()` around the whole
frame callback: camera, focus, projection of all nodes for picking/labels, overlay lettering, GL
submission) and GPU time from `EXT_disjoint_timer_query_webgl2` around the whole render (only
measured while the HUD is on). Idle sky (the sky is still re-rendered every frame because it turns).
Values are averages over 3 s; p95 in brackets.

| n | viewport | zoom | frame interval | JS work / frame | GPU (timer query) |
|---|---|---|---|---|---|
| 5,000 (17,520 edges) | 1600×1000 | far | 4.17 ms (4.3) | 1.26 ms (1.6) | 1.7 ms |
| 5,000 | 1600×1000 | mid | 4.18 ms (4.3) | 1.27 ms (1.6) | 2.3 ms |
| 5,000 | 1600×1000 | near | 4.17 ms (4.3) | 0.62 ms (0.9) | 3.7 ms |
| 5,000 | 2560×1440 | far / mid / near | 4.25 / 4.18 / 4.25 ms | 1.45 / 1.43 / 1.08 ms | 1.7 / 2.6 / 2.6 ms |
| 10,000 (35,040 edges) | 1600×1000 | far / mid / near | 4.55 (8.4) / 4.17 / 4.17 ms | 1.68 / 1.63 / 1.02 ms | 0.7 / 2.3 / 2.6 ms |
| 10,000 | 2560×1440 | far / mid / near | 5.12 (8.4) / 4.20 / 4.17 ms | 2.26 / 1.68 / 1.44 ms | 1.8 / 2.6 / 2.4 ms |
| 12,000 (42,048 edges) | 1600×1000 | far | 4.18 ms (4.3) | 1.53 ms (1.9) | ~0.5–2 ms |

Layout (one-off, main thread): 5k ≈ 200 ms, 10k ≈ 370–480 ms, 12k ≈ 520 ms. The timer-query
numbers are noisy (exponentially smoothed, disjoint-checked) and should be read as "a few ms";
at 10k far the frame-interval p95 of 8.4 ms means an occasional missed 240 Hz vsync, not a 60 Hz
one. On a much weaker GPU the costs that matter are the figure patches (28×28 tessellated per
constellation with derivative contouring) and the bloom chain at 2560×1440.

## Unresolved

- At the telescope, a hub with 150+ relations still lights a fan of long lines; it is quieter
  than it was (highlight strength now falls with √degree) but a hub is still a hairbrush.
- Agent-inferred `bridges` all run between constellations along the zodiac, so at opera glass
  their dotted arcs make strong parallel tracks; they are real, but they compete with the
  constellation lines.
- The figures are creature-like, not figurative: they are fields grown from a tree, so they read as
  beasts-in-general, not as named animals. A Hevelius would want a lion.
- Constellation names at 12k sometimes sit over dense stars on the lower half of the ring.
- The canvas-2D overlay re-lays labels every frame (JS cost ~1 ms); fine here, the first thing to
  move to a glyph atlas on the GPU on a weak machine.
- Picking and labels project all nodes on the CPU each frame (cheap at 12k, would want a GPU pick
  buffer at 100k).

## Next round

- Figures with intent: let each motif choose a body plan (serpent, bird, vessel, figure) from its
  own shape statistics and draw it with proper engraved line work rather than hatching a field.
- Precession: a real slow precession of the pole over the years, so scrubbing the epoch also moves
  the pole star from motif to motif, as it has moved through her life.
- A printed state of the plate: an SVG/PDF export of the chart condition at A1.
- Occultations: when a passage cites another, a small moon crossing in the ambient tour.
- Move labels to an SDF glyph atlas; GPU picking.

## Round two

The critic ranked the plate second of eight and asked me to keep its engraved restraint and the
eyepiece. So the far view looks almost the same. Most of the work went into the middle distances,
into how the lines are drawn, into the sky that turns while nobody is touching it, and into the way
out to a page.

### What changed and why

1. **Each relation kind has its own engraved line** (`EDGE_FS` `kindLine`). *contains* is a heavy
   rule. *wrote* is beaded. *annotates* is a hairline ticked on one side like a ruled margin.
   *echoes* is a double hairline. *cites* has chevrons pointing at the thing cited. *recalls* is
   long dashes, *drafts* is dash and dot, and *inferred* is dotted by confidence. When an agent
   asserted a line with confidence below 1, the line breaks, and it breaks more the less sure the
   agent was. The styles fade in at the opera glass, so the naked-eye plate keeps its plain
   backbones. The same line sample sits beside each group in the eyepiece list, in the column's
   quiet key, in the legend (`L`) and on the leaf, so a kind can be read without the panel.
2. **Aggregates between far and near.** At the opera glass, each pair of constellations gets one
   engraved band: two hairlines with hatching between, its width set by the number of real
   relations, and the count lettered at the middle. A band is drawn only when both constellations
   are in view. The exception is the held constellation: its bands may run off the plate, and they
   end in "→ Name · n" at the edge of the field. A single relation is drawn only when both its stars
   are on screen, or when it belongs to the held star. In a crowded constellation, the relation
   between two faint stars waits for the telescope, and intra-cluster lines are thinned by
   √(5000/n). Whiteness at 20,000 stars now shows its backbone and stars at mid, where in round one
   it was a white blot (`shots/10-hub-20k-mid.png`).
3. **A hub stays readable.** A held star draws at most 40 relations, picked round-robin over
   (kind × destination constellation) groups, strongest first. The eyepiece and the leaf list all of
   them grouped by kind, then by constellation: four per group, then "and N more", with "40 drawn on
   the sky, the rest listed". A held star's neighbours outside the eyepiece are named at the rim of
   the field ("→ label · Abbr"), which was the critic's "destination star name at the rim".
4. **Real and generated stars differ at the mark.** A generated star's disc is stippled on a fine
   lattice. A real record's disc is solid. This shows in the quiet key and the legend. Enter on a
   generated star opens a leaf that says what it is: no record stands behind it, its name is
   plausible and not true, and what is real about it is its constellation, magnitude and relations.
5. **Leave by falling into a page; enter from where you were.** Enter (or the "Enter · fall into
   the page" line in the eyepiece) grows a circle from the eyepiece rim to the full window in
   720 ms. The circle becomes a reading leaf: the field the star fell from, as a round engraved
   plate, then the designation, title, the full real text in EB Garamond and the companions. Esc
   reverses it, and the star stays held. Under `prefers-reduced-motion` it is a 200 ms fade.
   `?from=<ref>` opens the sky on that star in the eyepiece. After a moment it closes the entry,
   keeps the star's neighbourhood lit and pulls back to its constellation.
6. **Constellation names are planned rather than placed.** At the naked eye, each name scores
   candidate placements: inside or outside the ring, five radii, seven offsets along the arc. The
   score counts the stars under the letters (star-disc occupancy grid) and the alpha of the figures
   (the figure field sampled on the CPU, own figure cheap, other figures dear). Names may arch
   outside the ring. If no placement is clear, the name is left off at that power rather than
   collide. It returns when you come nearer. Year labels on the ecliptic are drawn after the names,
   and only where they are free. Checked at 1440×900, 1600×1000 and 2560×1440.
7. **No overshoot into blank sky.** The zoom ceiling follows the sky. Before each wheel step, the
   zoom is limited so that at least ten visible stars stay in the field. There is also a hard
   ceiling (×40 the plate). Over empty sky, the wheel anchor leans towards the nearest bright star.
   In the tour, ten notches over empty sky stop with 32 stars in view. Round one went to one lonely
   star.
8. **The ambient sky does true things over minutes** (acts: *open → years → legs → dome → legs*).
   - **A meteor that is a real discovery.** It falls along the real bridge between two
     constellations and is named as it falls. The caption shows "A DISCOVERY FALLS", the
     discovery's sigil (the ornament study's `sigil.js` engine, keyed on its id), its title and
     thesis, and then the agent, date, status, strength and from → to.
   - **Precession through the years.** The epoch rewinds to 2011 and runs forward, about 3.6 s a
     year. A small engraved sun walks the ecliptic, which is the order of her years. Each figure and
     name appears only when its motif enters her notes, and its stars when their notes are written.
     Captions give the motif entering, in her own gloss, or a real quotation from that year. The
     act ends on "14 December 2026".
   - **Risings and settings.** The dome over Leith turns at one sidereal day per 90 s. As a
     constellation crosses the horizon, the caption says "FATHERS SETS in the west, over Leith" with
     its gloss and the year it entered her notes.
   - **Legs.** Constellation-to-constellation travel along the strongest affinities. Dwell is capped
     at 11–14 s, which answers the critic's 15 s cap. Captions alternate gloss, real quotation and
     the occasional meteor.
   - In ambient the plate shifts right, so the caption sits on clear sky behind a soft backing.
9. **The honesty rule is on the plate**, in one sentence under the column's key: "Every line drawn
   from star to star is a relation in her archive. The figures behind them, the glints and the
   turning of the sky are only engraving, and D lifts them off."
10. **Picking and turning.** The hit radius is at least 10 px or the star's halo. The sky stops its
    idle turn while the pointer is within 40 px of a star, so a star can be reached for.
11. **Scale.** `?n=` now goes to 20,000 and is tested there. Above that, the column says "20,000 of
    30,000 asked" instead of clamping silently.

### Each Must, and the answer

- **Encode the kind in the line, and show the same sample in the eyepiece list.** Done (1). Each
  kind has its own line language in the shader, and the identical sample is drawn as SVG beside each
  kind group in the eyepiece, the leaf, the quiet key and the legend.
- **Run ring-name placement against star discs and figures' alpha; allow arching outside the
  ring.** Done (6). This is a scoring planner against the star occupancy grid and the CPU-sampled
  figure field, with outside placements allowed and skipping preferred over collision.

Shoulds: hit radius ≥10 px and freeze the turn near a star (done, 10). Cap ambient dwell around
15 s (done, 11–14 s). Clamp zoom and bias wheel anchoring towards the nearest cluster over empty
field (done, 7). Worth exploring: the destination star's name at the eyepiece rim (done, 3).
Hevelius body plans: **declined this round**. The figures were praised as they are, and body
plans would change the far view the director asked me to protect. They remain the first thing
for a round three.

From the brief: aggregates (2); hub cap (3); real vs generated at the mark, and Enter answering
(4); enter from where you were and leave into a page (5); a true ambient (8); `?n=` 10k and 20k,
`?zoom`, `?focus`, `?ambient`, `?hud=0` (the timing HUD is off by default, so `?hud=0` is the
clean capture state; `?hud=1` shows it); honesty sentence (9); the studies (the sigil engine from
`design/studies/ornament/engines/sigil.js`).

### Verified, and how

With `design/tools/shot.mjs` (headless Edge, ANGLE/D3D11, RTX 6000 Ada), looking at every capture:

- The tour (`shots/tour.json`, 15 shots) runs clean twice in a row with no page errors. Hover and
  click land on The Odyssey, Enter opens its leaf, Esc returns with the star still held, ten wheel
  notches over empty sky stop with 32 stars in view, search, D, chart, dome, legend, timings,
  ambient, and pointer returns control. The tour starts at the far plate, then reloads at
  `?zoom=mid&focus=salt&turn=0`. `turn=0` stops the idle turning so the pointer steps land on the
  same star every run. The opening drag's inertia made them land differently each time.
- The far plate at 1440×900, 1600×1000 and 2560×1440 (`01`, `13`, `14`), in night and chart, with
  the legend.
- `?n=10000` and `?n=20000` at far and mid. `?n=30000` reports "20,000 of 30,000 asked".
- Enter on a generated star answers. The leaf field snapshot is taken from the eyepiece or the
  star's neighbourhood.
- Every ambient act was captured (`05`, `11`, `12`), plus `ambient.webm` (14 s: the plate, the
  meteor "Midway" falling from Fathers to Snow and ice, and its caption).

Performance, JS work per frame / GPU timer query, 1600×1000, idle sky:

| n | far | mid |
|---|---|---|
| 5,000 (17,520 edges) | 1.45 ms / 0.4–2.9 ms | — |
| 10,000 (35,040 edges) | 1.50 ms | 2.17 ms |
| 20,000 (70,079 edges) | 1.98 ms | 2.81 ms |

Frame interval stays at 4.2 ms (240 Hz headless) with p95 4.3 ms. Layout takes 0.2 s at 5k,
0.37 s at 10k and 0.75 s at 20k. The extra JS since round one is the name planner, which is cached
per view, and the bundle overlay.

### Still weak

- At the opera glass, a held constellation's bands to every other constellation fan out across
  the plate. They are labelled and quiet, but Whiteness has 24 of them.
- In the dome view, names arched over neighbouring figures can still collide ("The footnote" /
  "Archive, ledger, log"). The planner only runs for the flat plate.
- The rising/setting caption can name a constellation that has just left the frame.
- Intra-constellation lines inside dense clusters at mid are thinned, not bundled. Inside
  Whiteness at 20k you see a backbone and a lattice, not structure by kind.
- The leaf is a reading surface for one record. It has no margins, history or agent answers. That
  is the reader's job, but it is the place a graph hands over to the reader.
- The figures are still beasts-in-general (see Hevelius above).

### Shell control bridge (added 19 Dec 2026 by design/shell)

A second listener at the end of `js/main.js`. It takes `{ type: 'graph.control', op: 'revert' | 'untouched', on }`, only from the parent window, and calls `window.graph.revert()` or `window.graph.pristine(on)`. It replies `{ type: 'graph.controlled', op, ok }`. This lets the shell's Revert all and hold-U reach the graph over postMessage. The shell's Step back works by reverting and then sending again the lists that are still in force. Nothing else in the graph was changed.

## Swarm hardening & two new whole-image looks (20 Dec 2026)

### Section A fixes
- **Viewport fit & large-screen typography:** Raised `rimPad()` from `50 * uiScale()` to `58 * uiScale()` so outer Roman numerals keep 17–25 px vertical breathing margin at every size (`1024×640`, `1280×740`, `1600×1000`, `1920×1080`, `2560×1440`, both standalone and `?embed=1&hosted=1`). Raised `uiScale()` cap from `1.26` to `1.44` so plate labels scale proportionally on `2560×1440`.
- **Zero label overlaps & no lines through letters:**
  - Pole title (`WHITENESS`) is now scored in the canonical pole-centred frame in `planNames()` and placed identically in `drawOverlay()`, clearing its upper-left figure limb cleanly while preserving ring-label stability.
  - Added ecliptic proximity cost in `planNames()` and clean background halos (`cl.halo`) on far-view ring titles and star names so graticule/ecliptic/relation lines break cleanly behind letters.
  - Deferred `THE ECLIPTIC` and `THE EQUATOR` `pathText` rendering until after Priority 6 with full `occ` + `titleRects` + bright-star-disc collision checks (`pathTextLayout` / `pathTextDraw`), eliminating equator/ecliptic collisions with constellation titles (`Theuth’s gift`, `Datum`, `Lighthouses`) and mid-zoom compass tags (`Forgetting · 14`).
  - `drawCompass()` now pauses its dashed ring and skips compass-point lozenges across `titleRects` (including constellation subtitles), eliminating compass needles stabbing through subtitles at mid zoom (`Salt`, `Whiteness` at 20k).
- **Decoration off (`D` / `?deco=0`):** `drawAgentSkeletons()` now multiplies by `st.decoShown` so pressing `D` lifts all figures (record and agent) and aurora weather without removing any real link.
- **Reduced motion & zero console errors:** Star label fades and ambient captions snap under `prefers-reduced-motion: reduce`; added `<link rel="icon" href="data:,">` in `index.html` to eliminate standalone favicon 404s.
- **Measured frame time (1600×1000, headless Edge D3D11):**
  - `n=5,000`: idle `4.18 ms` avg (`4.3 ms` p95), CPU `1.42 / 1.8 ms`; drag CPU `1.43 / 1.9 ms`; wheel rAF `4.32 ms` avg (`4.3 ms` p95), handler `0.125 ms`, CPU `2.16 / 4.5 ms`.
  - `n=20,000`: idle `4.17 ms` avg (`4.3 ms` p95), CPU `2.15 / 2.5 ms`; drag CPU `2.16 / 2.5 ms`; wheel rAF `4.60 ms` avg (`8.3 ms` p95), handler `0.242 ms`, CPU `3.14 / 5.7 ms`.

### Section B: Two new whole-image looks

Extended `ink` in `js/hand.js`, `js/main.js`, and `js/shaders.js` with whole-image parameters (`tint`: `'vellum' | 'boreal'`, `plate`: `'folio' | 'astrolabe'`, `weather`: `'aurora'`, `depth`: `0..1`, `projection`: `'equidistant' | 'stereographic'`). Both looks preserve star provenance colours and all real relationships, carry attribution only in the existing agent stamp (`Arranged by …` / rim inscription), and reverse cleanly in one `stepBack` or Hold `U`.

#### 1. Claude Code — Cellarius Vellum Folio (`shots/15-look-claude-vellum-folio.png`)
Warm daylight antique laid vellum paper, wiped copperplate plate-tone inside the disc, blind-debossed intaglio plate-mark bevel outside the Roman numerals, sepia-umber graticule, rubricated vermilion-chestnut rim, gilded ecliptic, and gentle `echoes` ink emphasis.

```json
[
  {
    "agent": "claude",
    "verb": "frame",
    "target": null,
    "params": { "power": "far", "over": 1.2 },
    "reason": "Whole plate as a hand-rubricated vellum folio."
  },
  {
    "agent": "claude",
    "verb": "ink",
    "target": null,
    "params": { "condition": "chart", "tint": "vellum", "plate": "folio", "depth": 0.72 },
    "reason": "Warm laid vellum paper, copperplate bevel, and vermilion-gilt rim."
  },
  {
    "agent": "claude",
    "verb": "weight",
    "target": null,
    "params": { "kind": "echoes", "emphasis": 1.45 },
    "reason": "Gave echoes a gentle ink emphasis across the folio."
  }
]
```

#### 2. Antigravity — Boreal Twilight Planisphere (`shots/16-look-antigravity-boreal-twilight.png`)
Obsidian-teal astronomical dusk with luminous sea-glass horizon airglow, subtle emerald-teal boreal aurora veil behind the stars (lifted by `D`, frozen under reduced motion), oxidized silver-verdigris astrolabe rim, and a radius-normalized stereographic planisphere projection (`2 tan(θ/2)` normalized at `118°` so viewport margins remain identical).

```json
[
  {
    "agent": "antigravity",
    "verb": "frame",
    "target": null,
    "params": { "power": "far", "over": 1.4 },
    "reason": "Whole plate as a nautical twilight planisphere."
  },
  {
    "agent": "antigravity",
    "verb": "ink",
    "target": null,
    "params": { "condition": "night", "tint": "boreal", "plate": "astrolabe", "weather": "aurora", "depth": 0.85, "projection": "stereographic" },
    "reason": "Obsidian-teal astronomical dusk, boreal airglow, oxidized silver rim, and stereographic lens curvature."
  },
  {
    "agent": "antigravity",
    "verb": "light",
    "target": null,
    "params": { "exposure": 1.16, "bloom": 0.70 },
    "reason": "Crisp twilight starlight and soft optical bloom."
  }
]
```
