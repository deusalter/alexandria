# Relief: the archive as landscape

Model: claude-opus-5-5. Target image: `design/mockups/graph-visions/08-relief.png`.

## Concept
The corpus is surveyed as terrain, and the terrain is computed from the data.
- Every record raises the ground by `1 + ½·relations^0.62`, smoothed at three scales (a league, a furlong and a chain).
- Motifs are massifs. A massif's spot height is its real record count.
- The works that anchor a massif are its summits. A summit's number is the count of records on its slopes, shown only where the climb reached a true local maximum.
- Ground with few records sinks into basins. Basins deeper than a contour step hold lakes, named "the water between X and Y".
- Relations between massifs become vermilion routes. Each takes the least-cost line over high ground and crosses at the lowest point on the way, the pass, which carries a `)(` mark and the number of relations crossing there.
- Routes with a large share of discoveries (`bridges`) are ticked.

## Technique
- **WebGL2**, with `EXT_color_buffer_float` required. `EXT_float_blend` is used if present; otherwise splats go to RGBA16F.
- **GPU splat**: records are gaussian splats at three scales into R32F targets (¼, ½ and full resolution), then a composite pass writes `e = sqrt(H/Href)` into a 2048-wide R32F texture. Splats are weighted by year, so the time-lapse is just a re-splat.
- **Terrain shader**:
  - A 16-tap cubic B-spline gives smooth elevation and its analytic gradient.
  - Hillshade, with vertical exaggeration that rises with zoom.
  - Hypsometric ramp from deep viridian to bone.
  - Four contour levels (I0 and three halvings). Each fades in with zoom and fades out where its lines would crowd on screen.
  - Every 4th contour is an index contour, with a carved riser emboss.
  - The sea has water-lining and soundings.
- **Lakes**: a CPU priority-flood (Barnes) on a 640×400 analysis grid. Lakes keep a minimum area and depth, and the water stands 0.3 × depth (at most 0.012) below the spill point. That keeps the shoreline on the fine surface instead of running out along the outlet saddle, which used to give straight shore edges.
- **Routes**: Dijkstra on a half-resolution cost grid that penalises low ground, sea and lakes. Paths are Douglas–Peucker simplified and Chaikin-smoothed ×3.
- **Relations**: instanced capsules. The pattern is the kind:
  - contains: solid
  - wrote: double
  - annotates: short dash
  - echoes: dots
  - cites: dash-dot
  - recalls: long dash
  - drafts: dash-dot-dot
  - inferred: rings spaced by confidence
  - bridges: ticks
  
  The colour is the hand: book ink, her vermilion, Claude ochre, Codex cobalt, Antigravity violet. Agents' strokes are open (hollow), so they stay distinguishable in greyscale. A bone halo sits under every line.
- **Survey marks**: instanced SDF shapes, one per record type. Real records are solid with a rim and a dot; generated records are open rings.
- **Labels**: DOM, placed by an occupancy grid.
  - It accounts for the chrome, open panels (book, search, legend, ambient caption), summit triangles, and route paths as a soft penalty.
  - Labels already on screen get hysteresis.
  - Each kind has several placement candidates. At most 150 labels.

## Honesty rule
"Every height here is a count of records and every line that ends on a mark is a relation someone made; the moving light, the grain of the land and the traveller are the surveyor's hand, and D takes them away."
- Decoration is the world-anchored grain, the water glint, the moving sun in ambient, and the traveller.
- Pressing D removes them and flashes a note saying that no contour moved. Compare `shots/02-mid.png` with `shots/06-decoration-off.png`.
- Hillshade at a fixed sun is data, because it is the gradient of the counts.

## Semantic zoom
`rel = log2(zoom / z0)`, where z0 fits the land.
- **Far (rel < 1.5)**: massif names in caps with their real counts, the top 30 routes, lakes and sea. Labels never collide, and in the first view all 25 massifs are named.
- **Mid (1.5–3.0)**:
  - Summits are works with their counts.
  - Tracks join summits of the same massif: at most 2 per summit and 30 in total.
  - Pass counts, lake names and faint area lettering.
  - Survey marks appear as dots coloured by hand.
- **Near (> 3.0)**:
  - Survey points with real titles, typed and coloured relations, at most 120 of the shortest in view.
  - Hover shows the type, hand, year and relation count, plus whether the record is real.
  - Click opens the field book: real text or an honest statement for generated records, then the drawn relations grouped by kind, then a "not drawn" summary by kind and destination.
- **Selection**: draws at most 40 relations, ordered bridges, other massif, real, inferred, then degree. The view is framed so the record and 85% of its relation ends fit beside the field book. Labels for records that are not neighbours are hidden.
- **Zoom limits**: z0·0.92 to z0·2^5. Zooming in over open water leans the anchor toward the nearest records.

## Ambient (`?ambient=1`, or A)
A seeded state machine.
1. **The years**: the land rises from 2011 to 2026 (12 s the first time, 28 s later). Year captions quote her own records from that year; when no quote is available, the caption gives that year's count.
2. **Journeys**: the camera flies to a massif's real route, chosen by weight from its relation count. A traveller walks it at a fixed pace with the camera following, the caption names the road and its relation kinds, and at the pass a caption gives the crossing count. On arrival the camera settles on a real record from that massif and shows its quotation, with the mark pinned and labelled.
3. **Wide**: every 4th leg pulls back to the whole sheet with her gloss on a massif.

Throughout, the sun circles slowly (decoration) and the camera drifts within bounds. Any key or deliberate pointer move exits.

## Controls
- Mouse: drag (inertial pan), wheel (zoom about the cursor), click, hover.
- Keys: arrows, `+`/`-`, `0`/Home, `/` search, Enter, Esc, D, L legend, P timing HUD, A ambient, Y replay years. There is also a year scrubber.
- URL parameters: `?n ?seed ?zoom=far|mid|near ?focus=<node id|ref|massif|motif> ?select=<id|ref> ?ambient=1 ?hud=1|0 ?decor=0 ?year=YYYY ?intro=0`.

## Measured performance
Headless Chromium on a 240 Hz display, dpr 1. Measured with the P HUD (GPU via `EXT_disjoint_timer_query_webgl2`) and the `--fps` rAF sampler.
- Frames stay at the 4.17 ms vsync in every case: 5k, 10k and 20k, at 1600×1000 and 2560×1440 (p95 4.3–4.5 ms, worst 8.4 ms).
- GPU time per frame, far / mid / near (single timer samples, noisy):

  | Records | Size | Far | Mid | Near |
  |---|---|---|---|---|
  | 5k | 1600×1000 | 0.7 ms | 1.9 ms | 0.1 ms |
  | 5k | 2560×1440 | 0.3 ms | 0.9 ms | 0.5 ms |
  | 10k | 1600×1000 | 0.3 ms | 1.4 ms | 0.8 ms |
  | 10k | 2560×1440 | 0.6 ms | 1.1 ms | 1.0 ms |
  | 20k | 1600×1000 | 0.1 ms | 0.8 ms | 0.9 ms |

- Build in the browser: 1.0–1.45 s at 5k, 1.05–1.25 s at 10k, 1.4–1.7 s at 20k. Land analysis and routes dominate.
- `?n=30000` is capped at 20,000 and the page says so.
- Zero console errors in the tour, in the ambient runs, and at 5k, 10k, 20k and 30k (capped).

## Unresolved
- **The near view is the weakest band.** At high zoom the land becomes a smooth green slope with faint contours, so most of the interest comes from the marks and lines, and the carved quality of far and mid is lost.
- **Selections of records with long cross-massif relations still send some lines off-screen.** The framing helps but cannot fit everything beside the field book.
- **Between rel 1.1 and 1.55, massif and summit labels cross-fade**, so for a moment both sets are half-transparent and the map looks ghosted.
- **At 20k, 3–5 small massifs lose their names to collisions**, leaving bare triangles.
- **Massif and summit labels sometimes sit on a route at far zoom** (e.g. "Surveying"). Route avoidance is a soft penalty, not a rule.
- **The `D` proof is quiet.** Grain is subtle, so the decoration-off still looks almost the same, which is the point but not dramatic.
- **GPU timer samples are single readings**, not averaged.
- **No tilt.**

## Next round
- Make the near view richer: show the slope as hachures or form lines, and give each survey point a spot elevation.
- Use edge bundling for long selection lines that leave the screen, ending in an arrow with the destination massif's name at the screen edge.
- Add a sticky label hierarchy across the cross-fade band, a gentle tilt with true 3D hillshade, and averaged GPU timing.
- Give lakes depth-tinted bathymetry.

## Round two

Round one is archived, untouched, at `design/archive/round1/graphs/relief/`. The things the coordinator asked me to protect are all kept: heights are counts, passes are relations, the land rises by year before the walk, the field book's tables of real numbers are unchanged, and the build still takes about 1.0–1.2 s at 5k (it was 1.0–1.45 s).

### What changed and why, Must by Must
1. **A look only this terrain could have: the strata are the years.**
   - *What I built:* For every massif I computed how high its summit stood at the end of each year, 2011–2026. Any piece of ground takes the colour of the year its massif first rose that high. The colours run from oxblood (2011) at the foot of every slope to bone (2026) on the youngest crowns. Layers are edged in ink with cut-paper risers.
   - *What you can read from it:* A steep face reads as a history. An old massif is banded from foot to crown. A young one is pale all the way down. A massif that grew fast in one year shows a single wide band.
   - *The rest of the look:* Imhof's light is warm in the sun and violet in shade, with no green anywhere. The sea is Tharp's ink-blue floor with water-lining. Roads are indigo. Leonardo's air pales the far land when the eye leans, and that haze counts as decoration.
   - *Why this and not the other sources:* Only this idea makes the colour carry data that the height does not already carry. Imhof and Tharp just set the palette around it.
2. **Tilt.**
   - The camera leans as it comes closer: flat at far, about 36° by early mid, about 56° at full mid, and about 68° near. Mid and near now have a horizon, sky and distance haze.
   - Lines and marks are depth-tested against the land, so hills hide what lies behind them. Labels behind a hill are suppressed.
   - When the eye leans, a fine mesh is drawn over the ground in front of it, so shores and ridges stay smooth.
3. **A near view worth staying in.**
   - Form lines are drawn at four intervals.
   - Steep ground carries rock drawing: Lehmann-style dashes down the fall line, heavier where it is steeper. Each dash is placed by its own cell, so no stripe pattern swims as you move.
   - Summits keep their spot heights.
   - Each real record's first sentence (20–86 characters, in its own words) is set at 15 px along the contour it lives on, rotated to the slope (at most ±38°).
   - Lettering and marks thin out toward the horizon, so the foreground is the subject.
4. **Labels: ink or light, measured.**
   - Every 0.12 s the land is rendered at quarter size and read back.
   - Each label takes the 10th and 90th percentile luminance of the ground under its box and chooses ink (#1e140e) or light (#faf4e6), whichever gives the higher worst-case ratio.
   - Among its candidate positions it prefers one where that ratio reaches 4.5:1.
   - Where neither does, it gets a tight halo stroke of the opposite tone. The letter is then read against the halo, at about 15:1.
   - The P HUD shows how many labels were placed, the minimum ratio among those standing on bare ground, and how many are haloed.
   - Nothing meant to be read is under 13 px.
5. **Margin, not boxes.**
   - The map is an inner sheet with a double neatline and graticule ticks.
   - The top margin carries ALEXANDRIA, *The relief of a reading life* and the counts.
   - The bottom margin carries the honesty sentence and the keys.
   - The right margin carries the Years column: one band per year, sized by records and coloured as its stratum. It is also the year scrubber.
   - The field book and the legend are paper leaves laid on the sheet.
6. **Off-screen relations and the cross-fade.**
   - Relations of the held or hovered record whose far end is off the sheet are gathered by destination massif. Each group becomes a chip at the neatline, naming the massif and the count with an arrow (for example "↑ Fathers 2").
   - The far and mid lettering now switches with hysteresis (to mid at rel 1.38, back to far at 1.22), so the two sets are never half-transparent together.
   - The far→mid switch is also the moment the camera begins to lean, so it reads as one designed transition.
   - A second transition is the water coming in at the end of the years (see Ambient below).
   - Both transitions respect `prefers-reduced-motion`: there is no rise on arrival, and a flight becomes a 0.25 s change of place.
- **Ambient.**
  - The lakes drain while the years rise, because they are the basins of the land as it stands now. They fill again in the last year.
  - Year captions now name the layer they laid down ("2013 · the third layer up", with its swatch). The land keeps rising past a caption, so a caption that named the moment would stop being true.
- **Fixes found along the way.**
  - Label elements leaked: a pooled element could be released twice and then shared, leaving stale copies on screen.
  - A NaN in the rock-stroke shader showed as black pixels along the shores.
  - The tour's hover step now finds its record under the leaning camera.

### Graph needs (ITERATION-BRIEF)
All of these are kept from round one:
- aggregate bundles (routes, then tracks between summits) between far and near
- at most 40 drawn relations for a selection, grouped by kind, with the rest listed
- real and generated records told apart at mark level, and with "· generated" in the lettering
- Enter on a generated record opens a field book that says it is generated
- entering from where you were
- true ambient captions
- `?n` (tested at 10k and 20k, capped at 20k), `?zoom`, `?focus`, `?ambient=1`, `?hud=0`
- the honesty rule set on the sheet in one sentence

### Verified
- **Tour:** `shots/tour.json` runs clean, with zero console errors.
- **Views:** far, mid, near, selected and ambient were checked at 1600×1000. Mid was also checked at 1440×900, and near at 2560×1440.
- **Scale:** 10k and 20k are vsync-bound, and 20k builds in 1.6 s.
- **Lettering stats:** at 5k far, all 25 labels are placed and on bare ground the minimum ratio is 4.6:1, but 17 of the 25 are haloed. At mid, 18 of 36 are haloed (bare-ground minimum 4.5:1). Near, 10 of 17 are haloed (bare-ground minimum 5.2:1).
- **Video:** `ambient.webm` was re-recorded (15 s, with the loading screen trimmed).

### Still weak
- **Too many labels need halos.** The middle strata (ochres, luminance 0.1–0.35) are the zone where neither ink nor light reaches 4.5:1. At far, most massif names straddle several layers, so about two-thirds of them are haloed. The halo is measured and legible, but a quieter ground under the lettering (Imhof's *Freistellung*) would be better.
- **The zoom ceiling (rel 5) looks down a dark lower slope** under a very steep lean. The near view is at its best around rel 4–4.5.
- **The tilt is honest but gentle.** The vertical scale is 7.5% of the land's width, so the leaning view only gains real occlusion near the big massifs.
- **Strata in the far view are dominated by 2011 oxblood on the lower slopes.** That is true (most massifs were already standing in 2011), but it makes the far sheet warm and heavy.
- **Two rows in the footer.** The keys wrap to two lines at 1440 and 1600 px wide.
- **A doubled label.** A hovered record can show its label twice for a moment: once as the hover and once in the lettering.
