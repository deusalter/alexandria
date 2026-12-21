# Cloisonné — the archive as a leaded window

*claude-opus-5-5 / gemini-4-neon · design/graphs/cloisonne/ · open `index.html` (served from the repo root)*

## Round 4 (Glass craft looks & Section A polish)

### Two new whole-image craft looks (Section B)

Extended `light` (`weather`) and `GLASS_FS` / `SEAM_FS` / `STUD_FS` / `COMP_FS` with a dedicated `uCraft` shader medium so agents can transform the physical glass, glaze, metal, and light through glass rather than recolouring panes or drawing overlays. Both looks preserve every motif colour family, keep all real gold seams legible, stamp who arranged the window in the existing single-line `#plaque` (no other new text), strip cleanly to flat enamel under **D**, and reverse in a single `stepBack` (including under `prefers-reduced-motion`).

1. **Annealing Kiln (`kiln`) — Antigravity's kiln-fired cloisonné look (`shots/16-look-kiln.png`)**
   - Radiant furnace-hearth backlight glowing hottest near the lower-center hearth (or targeted bloom), deep volcanic basalt/firebrick kiln-bed replacing plain dark glass, viscous pooled Beer–Lambert jewel glaze with glossy molten-arch speculars and fine vitreous kiln-crazing crackle up close, and forged blackbody-heated metal cloisons glowing cherry-copper along bloom/lot walls while drawn 24k gold relation wires gleam cleanly along the seams.
   - Exact `graph.direct` directive JSON:
     ```json
     [
       {
         "agent": "antigravity",
         "verb": "light",
         "target": { "all": true },
         "params": { "hour": 21.4, "weather": "kiln" },
         "reason": "Draws the window from the annealing kiln: molten pooled glaze, thermal crazing, and forged glowing cloisons over a dark basalt hearth."
       }
     ]
     ```
2. **Sunlit Clerestory Crown-Glass (`clerestory`) — Codex's high-daylight cathedral bench look (`shots/17-look-clerestory.png`)**
   - Inverts the interstitial ground into bright sunlit frosted antique crown-glass quarries (warm limestone-ivory daylight with concentric spun bullseye rings and lighter pewter quarry leading), leaving the 25 motif blooms blazing like backlit cathedral stained glass with chromatic amber/cyan bevel caustics, cool moonstone-silver opalescence on Whiteness, stark backlit silhouetted wrought-lead armature around blooms, and widened dark lead-cased channels around every solid, beaded, twisted, and broken white-gold relation seam.
   - Exact `graph.direct` directive JSON:
     ```json
     [
       {
         "agent": "codex",
         "verb": "light",
         "target": { "all": true },
         "params": { "hour": 12.2, "weather": "clerestory" },
         "reason": "Sets the window in sunlit clerestory daylight: frosted spun crown-glass quarries, silhouetted wrought-lead armature, and prismatic bevel caustics."
       }
     ]
     ```
   - Agent taste summary: **Claude** owns diagonal cathedral afternoon `shafts` & rose dawn `mist` (copper foil); **Codex** owns sunlit `clerestory` crown-glass & `rain` / `grisaille` north light (tin foil); **Antigravity** owns `kiln` annealing hearth & `nightlamp` twilight plating (verdigris foil). Updated `VERBS.light` so whole-window `{ all: true }` atmosphere moves always sign `#plaque` cleanly and replace prior lighting tags rather than stacking.

### Section A fixes & verification

- **Richer mid-zoom semantic labels (`shots/02-mid.png`):** Allowed title-only mid-zoom inscriptions (where no quotation is shown) to use `86%` of their pane box height with gentle font step-down (floored at `10.5 px`), raising Whiteness mid-zoom inscriptions from `6` to `15` (now naming *The Rime of the Ancient Mariner*, *Interaction of Color*, *The Measure of All Things*, *shroud linen*, *the white whale*, *the white steed*, etc.) with 0 overlaps.
- **Zero lines through letters at near zoom (`shots/03-near.png`):** Shortened seam cell spurs (`Math.min(d * 0.24, W.meanR * 0.65)`) so brass studs seat near each pane's bevel shoulder instead of stabbing behind central inscriptions, and deepened `.ins-card` smoked-glass opacity (`0.82` / `0.88`) with a subtle rim.
- **Zero console errors:** Added `<link rel="icon" href="data:,">` to `index.html`, eliminating the standalone `/favicon.ico` 404.
- **Verified across all 5 sizes (standalone & hosted), reduced motion, `D`, `?n=20000`, `onestep.mjs`, and `holdall.mjs`:**
  - `1024×640` through `2560×1440` (standalone & hosted): 25/25 bloom names, `10–33.6 px`, 0 overlaps, 0 clipped, dark ground margin on all four sides, 0 errors.
  - Pan/zoom smoothness at `1600×1000` (5k): resting `226.2 fps` (`p50 4.2 ms`, `p95 8.3 ms`, `worst 12.5 ms`); `kiln` `226.0 fps` (`p50 4.2 ms`, `p95 8.3 ms`, `worst 12.5 ms`); `clerestory` `203.1 fps` (`p50 4.2 ms`, `p95 8.4 ms`, `worst 12.6 ms`).
  - `node design/archive/shell-audit/p4/onestep.mjs cloisonne`: `steps left in graph 1 expected 1 OK`.

## Round 3D

Addressed every remaining item from the Round 3C review and the follow-up batched step-back requirement:

- **Close-zoom hover no longer hides other panes’ labels (Fix #1).**
  - `placeInscriptions()` now only suppresses receding panes’ labels during explicit selection (`state.selected >= 0`) or ambient seam pairs, never on hover.
  - Added pointer-movement gating (`state.hoverMoved`, reset on wheel/drag/fly) so a resting pointer after wheeling in never triggers hover-dimming; after a deliberate pointer move and 750 ms dwell at mid/near zoom, non-neighbour inscriptions dim softly via `.ins.on.hdim` (`opacity: 0.62`) and glass softens gently (`fT = 0.32`) without ever removing labels.
- **Whiteness stays luminous pearl-white under every agent light (Fix #2).**
  - In `GLASS_FS`, neutralized opal backlight (`L`), opal tint, room-lamp speculars, cathedral shaft `beamTint` and `rayAir`, and added a post-weather chroma guard for low-saturation opal cells so Claude’s afternoon sun-shafts, dawn mist, and 18:36 evening light tint surrounding blooms and glow without turning Whiteness peach.
  - Tapered warm copper foil hairlines on dense tiny inner cames (`inPx < 16`, `clsNear < 1.5`) of Whiteness at far zoom while keeping full copper foil on bloom/lot perimeters and close-up panes.
- **Conservation record auto-collapses regardless of resting pointer (Fix #3).**
  - Removed `!rest.recordHover` from the post-action collapse check in `frame()`, collapsing `#record` to the one-line `#plaque` stamp 4.8 s after an agent finishes acting even while the pointer rests where the user clicked.
  - Clicking non-agent controls inside `#record` cancels the countdown; moving the pointer freshly onto `#plaque` (after a 300 ms close cooldown) or clicking `#plaque` re-opens `#record`.
- **Brighter `T` relight by year (Fix #4).**
  - Replaced muddy dark unglazed shading in `GLASS_FS` with luminous frosted antique glass that preserves dome bevels, surface shading, and soft motif hue, paired with a warm ignition gleam along the year frontier so every mid-relight frame reads clearly as a still.
- **Complete undo & batched one-request step back (Fix #5 & follow-up).**
  - Grouped every `direct(list)` call (and every `graph.direct` message and panel commission) into one undoable batch on `rest.stack`, capturing exact pre-batch state (`cx`, `cy`, `zoom`, `selected`, `hour`, `hourFixed`, `weather`, `weatherVec`, `year`, `yearTarget`, `yearRate`, `yearPinnedByAgent`) before pre-easing light.
  - `frame`, `tour` (made non-blocking and cancellable), and `time` now participate in the undo stack; `revert` and `stepBack` (through `graph.control`, `window.graph.stepBack()`, and `Backspace`) undo one full agent request per call and restore camera, zoom, selection, light, weather, year scale, figures, and glass identically to before the request.
  - Verified with `node design/archive/shell-audit/p4/onestep.mjs cloisonne` (`steps left in graph 1 expected 1 OK`), 33 direct undo checks (all 15 agent moves + 3 stacked requests from Claude, Codex, Antigravity), and 12 bridge undo checks.
- **Removed the 117–125 ms performance hitch (Fix #6).**
  - Isolated two causes: (1) first-time Skia/D3D11 compositor shader compilation (~100 ms) triggered by `.foil`’s 3-stop `linear-gradient` + dual `inset box-shadow` + `border-radius` when `#plaque` first rendered; simplified `.foil` and `#plaque.on` to crisp flat metallic borders; (2) main-thread re-lead handoff (~58 ms at 5k): pre-packed GPU buffers (`eData`, `cData`, `vb`), flattened `cvOff`/`cvData`/`cvNb`, pre-computed `bloomRoutes` in `worker.js` with zero-copy `Transferable` buffers, staged WebGL uploads across 3 frames via `R.stageUpload()`, pre-sized `#figs` in `resize()`, batched `paint()` per `direct(list)`, and deferred `#legend` rebuilds when closed.
  - Re-measured `steps-F-fps.json`: 5k perform `p50=4.2 ms / p95=4.3 ms / worst=29.2 ms` (was 125.0 ms); 20k perform `p50=4.2 ms / p95=4.3 ms / worst=12.4 ms` (was 116.6 ms).
- **Proportional 2560×1440 scaling & clean far view (Fix #7 & #8).**
  - Scaled bloom names, proportional `em` nameplate padding, inscription thresholds (`minPx`, `tfs`, `qfs`, quote radius), and figure cartouches linearly with `state.W / 1600` up to 2.0×, preventing the tiny stray `"Salt"` inscription at 2560 far zoom and ensuring names read at 2560 as they do at 1600. Confirmed zero explanatory or count text on screen at rest across standalone, `?embed=1`, and `?embed=1&hosted=1`.
- **Whole-window contain fit at laptop and wide aspect ratios (follow-up).**
  - Switched `computeFit()` from `Math.max` (cover) to `Math.min` (contain) with a 2.5% horizontal / 3.2% vertical dark-ground margin (`gl.clearColor` matched to `--ground`) so the full leaded window and every bloom sit cleanly inside the viewport with visible dark ground on all four sides at `1024×640`, `1280×740`, `1280×800`, `1600×900`, and `2560×1440` across standalone, `?embed=1`, and `?embed=1&hosted=1`.
  - Floored bloom nameplate size at `10 px` (`11 px` minimum at `1280×740`, 0 overlaps) and updated `setUntouched()` so the "as it was" hold (`O`) restores the pre-agent resting view cleanly alongside `revert` and `stepBack`. Added `shots/hosted-1280x740.png` and retook `shots/01-far.png`.

## Round 3C

Addressed every bug and aesthetic fault from the Round 3 review, elevated glass light as Cloisonné’s signature differentiator, replaced Codex’s broken "quieter" arrangement, added chromeless hosted mode, and unified the postMessage bridge.

- **Maximum zoom redesigned as close-up stained glass craft (Fixes #1 & #5).**
  - Capped `maxZoom` one step shallower (`185 / W.meanR`, down from `300 / W.meanR`) and clamped per-event wheel zoom jumps so fast 8-notch flicks glide cleanly without cutting.
  - Replaced the coarse low-frequency sinusoidal normal map on Ines’s rippled glass (`prov=1`) and Codex’s reeded glass (`prov=3`) with zoom-adapted fine hand-blown cylinder striae, elongated occasional air seeds, crisp architectural fluted reeds, multi-scale pinhead kiln seeds (Claude and clear antique glass), and fine ice-glass crackle with subtle refracted edge glints (Antigravity). Zero corrugated moiré at any zoom.
  - Upgraded close-up lead cames (`gD < 0.7`) with richer architectural widths, subtle longitudinal draw/milling tool marks along the pewter shoulder, and a dark glazing-putty channel where glass meets flange.
  - Removed the giant dark circular smudge (`length(uv * vec2(0.9, 1.05))`) from `GLASS_FS`; replaced it with gentle HDR highlight compression in the shader plus a tight, text-hugging `.ins-card` smoked-glass backing on DOM inscriptions with whole-word width checks so short titles never split mid-word.
- **Uniqueness through light, weather, lamp, and animated glazier’s hand (Job 2 & Fixes #2, #4, #5).**
  - Added behind-the-glass weather and lighting atmospheres to `GLASS_FS` and the `light` directive (`weather`: `clear`, `shafts`, `rain`, `overcast`, `mist`, `nightlamp`; `lamp` intensity; radial backlit lantern halo `uSpot`), all pure decoration turned off by **D**.
  - Fixed Whiteness opal glass and evening sun tints so warm light never recolours Whiteness peach — Whiteness stays luminous moonstone/pearl-white in every hour and arrangement.
  - **Animated agent work:** `gather` and `order` immediately light up the moving blooms in the agent’s foil and draw a live chalk-and-foil glazier’s guide while the worker cuts the new lead, then sweep the newly cut glass radially into place over ~1.15 s with a glowing soldering frontier (`uSweep`). `refire`, `fold`, and `light` sweep smoothly across the panes over ~1.35 s, and hour/weather/lamp/lantern ease smoothly rather than hard-cutting. Reduced motion (`prefers-reduced-motion`) and instant shell replays settle in one frame.
  - **Replaced Codex’s "Make the window quieter":** dropped the speckled provenance rash; Codex now refires unrelated blooms into calm architectural `grisaille` (keeping subtle hue memory) under diffused north `overcast` skylight while leaving the target bloom and its two closest blooms by relation count in full jewel glass.
  - **Stronger whole-image moves for all three agents:** Claude uses diagonal cathedral afternoon sun-shafts (and morning rose mist for `quiet`); Codex uses glistening rain-washed north skylight for `gather`/`light` and calm overcast grisaille for `quiet`; Antigravity’s night window is brightened with deeper indigo twilight, warm room-lamp bevel reflections, twilight-slate plating, and a radial moonstone lantern halo so it reads richly even at 2560×1440.
  - **Finer figures, natural language names, clear agent marks:** thinned figure double-rules, added progressive trace-in, passed both bloom names and inscriptions into `drawFigures` so cartouches never overlap labels or panels, added each agent’s lozenge emblem directly on cartouches, and rewrote Codex’s `"X + top 4 by relation count"` to `"X and its four closest blooms"`.
- **Interaction & text-diet fixes (Jobs 1 & 3).**
  - Removed hover dimming at far zoom (`zf < 1.65`) and added a 380 ms dwell before hover dimming at mid/near zoom; wheel and drag immediately clear hover.
  - Made **T** (relight by year) a clean toggle at brisker speed (2.2 yr/s), lifted unglazed glass slightly above pitch black, and restored full year lighting on **Home** / search / **Escape** so **T** never leaves later views dark.
  - Scaled bloom names and inscriptions proportionally for 2560×1440 viewports.
  - Locked the Conservation Record (`R`) target when opened so camera drift cannot hijack a request; auto-collapsed `#record` back to the clickable one-line `#plaque` stamp 5.5 s after an agent finishes acting; clarified "Colour is motif" at the top of the legend rule while keeping rest chrome at 5 words.
- **Far-view pewter nameplates & collision-proof placement (follow-up pass).**
  - Removed the soft black `nameMask` smudge from `GLASS_FS` and the stacked blurry text-shadow from `.bname`. Bloom names now sit on compact, crisp-edged engraved pewter/lead tablets soldered into the leading (dark burnished lead matching the cames, thin bevelled pewter rim, 0px-blur lead outline, crisp ivory-gold lettering readable on every glass colour including white Whiteness and in flat enamel **D**). `SEAM_FS`, `STUD_FS`, and `COMP_FS` use exact rectangular cutouts matching each nameplate with no soft halo. Placed `#names` and `#ins` at `z-index: 2` (above `#figs`) so inlaid figure lines never slice across a nameplate.
  - Rewrote `placeNames()` to calibrate pixel-exact DOM dimensions per bloom (1-line and balanced 2-line wrapped) once fonts load, automatically wrap multi-word names onto two lines when wider than their bloom or colliding, search both hub and bloom centroid plus inner ring offsets inside the bloom, step font size down cleanly when needed, and clamp strictly inside viewport margins with a 5 px gutter — zero overlaps and zero edge clipping even after `gather`/`order` moves blooms at 900×600, 1280×800, 1600×1000, and 2560×1440.
- **Unmistakable whole-image light for Claude and Codex (follow-up pass).**
  - Moved Claude’s cathedral shafts and Codex’s rain-washed skylight to post-soft-knee lighting passes in `GLASS_FS` so ACES tone mapping never flattens them back to the untouched view.
  - **Claude (`shafts`):** two bold diagonal shafts of warm champagne-gold cathedral sunlight (~34°) crossing the gathered blooms (with subtle golden ray atmosphere over glass and plain dark glass, and pearl-neutral Whiteness), while the glass between and outside the shafts drops ~2 stops into deep, quieter cool-velvet cathedral shade.
  - **Codex (`rain`):** cool silver-blue northern storm skylight calming lower-ranked blooms into quiet storm-slate glass while the top five blooms glow with clear studio precision, overlaid with organic jittered wind-slanted rain rivulets, droplets, and wet silver lead sheen. Captured in `shots/15-agent-codex-gather.png`.
- **Hosted mode & unified bridge protocol (Jobs 3 & 4).**
  - Added `?hosted=1` (`body.hosted`): hides all internal chrome (`#frame`, `#title`, `#keybtn`, `#plaque`, `#scrub`, `#flash`, `#hud`, `#record`, `#proposal`, `#loading`), keeping only the glass, labels, agent marks on the glass, detail ticket, and on-demand legend. `?embed=1` without `hosted=1` is unchanged.
  - Unified `graph.direct` replies to `{ type: 'graph.directed', ok, applied, refused: [{ index, verb, reason }] }`, accepting only from `window.parent` when embedded.
  - Extended `graph.control` with `op: 'stepBack'` and `op: 'legend'` alongside existing `revert` and `untouched`, and made `graph.direct` lists arriving within 1 s of a `revert` settle instantaneously without replaying animation.

## Round three, second pass

A focused pass to quiet the chrome, add an iframe embed mode, and fix the four visual loose ends left after round three.

- **Text diet (63 words → 5 words at rest in the far view, excluding data labels).**
  - Removed from the stone surround: the record/bloom/relation count line under the title, the full row of key hints at top-right, and the two-line italic honesty sentence at bottom-left. All three already live in the key (**L**), which is now opened by a single quiet **L key** button at top-right (or pressing **L**).
  - Kept at rest: `Alexandria`, `L key`, the 25 motif bloom names on the glass, and the `2011`–`2026` year slider.
  - The top restoration plaque is now strictly one line (`Restored by Claude · O as it was`, or `Restored by Codex (whole window refired) · O as it was`, and `As it was · O return` when untouched).
  - Cut agent reasons in `requestsFor`, refusals, record subtitle, proposal cards, flashes, and ambient record captions to one short plain sentence.
- **Embed mode (`?embed=1`).**
  - Removes the stone frame (`FRAME` set to 0) and title block so the glass fills the iframe edge to edge; trims the key button to a compact corner `L`, compacts the year slider into a translucent corner pill, and keeps the single-line agent plaque, panels, and all keyboard/pointer interactions working at both 900×600 and 1600×1000 (minimum bloom-name font size steps to 11.5 px below 1100 px wide so names remain legible at 900×600). Skips the glazing intro so embedded frames open directly onto lit glass.
  - Adds a strict `window.addEventListener('message', …)` bridge for `{ type: 'graph.direct', list: [...] }` (queuing until the worker finishes if needed) that replies with `{ type: 'graph.directed', ok, refused }`, ignoring messages of any other shape.
- **Loose ends fixed.**
  1. **Tight region outlines.** Replaced the loose convex hull in `figGeom`/`drawFigures` with exact boundary loops traced from `W.polys` and `W.cellVerts` (discarding shared interior edges between target cells, keeping real excluded-bloom holes, simplifying closed rings, and offsetting the inner dashed rule along true screen-space vertex normals). Gathered blooms are hugged closely—individually when separated, merged where touching—without enclosing unrelated blooms.
  2. **Scoped and lighter foil.** Added a per-pane foil weight channel (`uArr.a` in `render.js`). Focal changes (`gather`, `light` lantern, partial `refire`) carry full foil on only the changed panes. Whole-window `refire` (≥60% of panes) and `order` are declared once on the plaque (`whole window refired` / `reordered`) and use a lighter treatment (subtle foil along bloom perimeters, faint whisper on inner cames). Plated-over (`fold`) panes mute their foil edges so folded regions recede cleanly.
  3. **Panel-safe labels and non-overlapping inscriptions.** Added `openPanelRects()` covering `#detail`, `#legend`, `#record`, `#proposal`, `#search`, `#caption`, and active top overlays. Figure cartouches actively shift clear of open panels; bloom names and inscriptions avoid all open panels; `placeInscriptions` now checks inscription-to-inscription overlap and snap-hides/tracks fading inscriptions (`insFading`) instead of recycling DOM nodes on `setTimeout(0)` during ambient flights.
  4. **View-aware ambient proposals.** Replaced fixed modulo rotation in `propose()` with `chooseProposalForView()`, which targets the record in view during ambient record/seam acts (or the bloom in view otherwise) and scores requests from zoom level, ambient act, off-screen related blooms, active encodings, and recent proposal history.
- **What remains.**
  - In `09-agent-record.png`, a figure cartouche that dodges the open record panel can still sit over a bloom name on the glass (cartouches avoid open panels and each other, not yet bloom names).
  - The one ~100 ms upload frame on re-leading and the weak raw adjacency ratio (~11%) are unchanged from round three.

## Round three

The owner's verdict was "Decent, not sure if it's unique enough though." This round went after the two things only glass and metal can do here: light that passes through from behind and changes with the hour, and metal that catches it. It also gave the agents a hand of their own, a restorer's hand, marked the way conservators mark their work.

**What changed**
- **The hour.** The light behind the window follows the real clock where you open it (`?hour=` overrides; **H** steps dawn → noon → evening → night).
  - Dawn comes in low and rose from the left, noon is white and high, and evening is amber from the right.
  - At night no sun comes through. The window is seen by the room's lamp reflected off its bevels: warm speculars, warm sheen on the lead, and gold that holds the light.
  - A glint travels along the gold seams.
  - Ambient plays the day as a time-lapse, with nights going by faster.
  - All of this is decoration: **D** puts it out.
- **The agents' hand.** One executor, `window.graph.direct(list)`, takes tool-call envelopes `{agent, verb, target, params, reason}`. The verbs are below.
  - Re-leading (gather, order) runs in the persistent worker from cached bloom-local positions. Only whole blooms move, and no area changes.
  - The new glass swaps in under a 0.25 s dimming.
- **The sign of the arrangement is conservation practice.** Every restoration stays distinguishable from original work:
  - Panes an agent re-leaded, refired, plated or lit are set in **foil instead of lead**, in that agent's metal: Claude copper, Codex tin, Antigravity verdigris. The foil survives **D** and a still screenshot.
  - Each such pane carries a restorer's **lozenge**, visible close to.
  - A **plaque** on the top stone names the hands and what they changed.
  - The **key** gets a "Changed by …" paragraph for every encoding an agent changed: nearness after gather or order, colour after refire, brightness after a lantern, plating after fold.
- **The conservation record** (**R**) has five parts:
  - **Ask an agent:** six requests generated from the data for whatever is held, or for the bloom in view, in three hands.
  - **The record:** in plain words, with reasons and refusals. Nothing in it is ever deleted.
  - **Actions:** Step back, Keep as a view (localStorage, replayed on restore), Revert all, As it was, JSON.
  - **What the agent is given:** a live `graph.context()` of about 35 lines (encodings, light, view, the held record, every bloom with its size, real count, date and most related blooms, and the current arrangement).
- **O** shows the window exactly as the glazier made it, instantly. It removes the agents' glass, colours, foil and figures, and brings back the glazier's hour.
- **Unasked initiative.** In ambient an agent proposes something every 50 s as a card with Keep and Dismiss. Keep runs it and Dismiss records the dismissal. Nothing changes silently.
- **Three hands.** The same request gives visibly different windows:
  - **Claude:** evening light, a gentle gather of three blooms, and rounded figures with her own words beside them.
  - **Codex:** noon, every bloom re-leaded into ranked order, rectangles and counts, colour by year or by maker.
  - **Antigravity:** night, seven blooms pulled in, the rest plated over, one lantern, and a bold hull.
- **Requests** (any target): Gather what belongs with X · Light X · Draw the figure of X · Show me the years of X · Make the window quieter around X · Keep this arrangement as a view.
- **Reduced motion** (`prefers-reduced-motion: reduce`, or `?rm=1`) is honoured throughout:
  - Every flight is a cut, including Home.
  - There is no glazing intro, and the cartoon is not eased.
  - Ambient shows stills: cuts, no drift or push-in, seams laid at once.
  - The sun, glints, clouds and clock are held still.
  - The year scale steps by whole years, decoration toggles instantly, and CSS transitions drop to 0.12 s.
  - Arrangements apply as a short dimming.
  - The review's probe now reads idle 0 and Home 0.
- **Review 08 items:**
  - **D enamel muted.** It was saturation ×1.25. It is now ×0.8, so the 25 hues are no longer a rainbow in D. With decoration on, "quieter" is offered as a request.
  - **Ambient quotations** sit on a darker, wider ground.
  - **Night glass** brightened so near views at night keep their colour.

**Vocabulary** (also in `meta.json` → `directives`, and `graph.verbs()`)
- gather · order · fold · refire (quiet | year | provenance) · light (hour, lantern) · inlay · annotate · frame · tour · time · keep · restore.
- **Refused**, with the reason in the record: promote/enlarge/resize (area is relations), relate/link (gold is reserved for real relations), delete/remove (fold instead), move one pane (agents re-lead whole blooms).
- Targets: `{motif}`, `{motifs:[]}`, `{record}`, `{relatedTo}`, `{provenance}`, `{year}`, `{type}`, `{selection:true}`, `{all:true}`.

**Tried and dropped**
- A tin foil as bright as the round-one white gold. It made Codex's whole window read as white lines and competed with the agent's broken white-gold seams. It is darker now.
- Gathering by relation pull alone. The blooms barely moved in a packed window, so each partner is now also led toward a goal beside the core, from the side it already stands on.
- Separate figure strokes dashed like seams. Dashes are the agents' inferred-relation sign, so figures are a double rule with lozenges, off the lead.
- A flash message on O. The plaque already says it.

**Still wrong**
- **One slow frame on every re-leading.** When the new glass is uploaded there is one frame of about 100 ms, hidden under the dimming. Re-leading takes 1.2 s at 5k and about 6 s at 20k in the worker, and the plaque says it is under way.
- **The convex-hull figure is too big.** Round a gathering whose partners stay far apart, it covers unrelated blooms. A union of per-bloom outlines would be truer.
- **Foil shows what was touched, not by how much.** After a quiet refire or an order, the whole window is in foil. That is honest, but it is loud at far zoom.
- **Adjacency is still easy to misread as relation.** The key says so, and after a gather it says that nearness is the agent's. Nothing in the glass itself says it.
- **Labels can be hidden.** Cartouches can sit under the detail ticket. In ambient fly-throughs, inscriptions can briefly overlap while they fade.
- **Proposals rotate requests rather than reading the view.** They are generated from the bloom in view, but they do not choose the most useful request.

## Concept

Every record in Alexandria owns one pane of coloured glass, and the panes are cut as an exact
weighted Voronoi (power) diagram, so a pane's size is its weight in the archive and its colour
says which motif it belongs to. Motifs are **blooms** of related colour; inside a bloom, a work
or motif-head gathers its passages and notes into a **lot**; lead of three weights divides
bloom from bloom, lot from lot, pane from pane. Relations are **gold seams laid along the lead**
— only gold is relation.

## Technique

- **Raw WebGL2**, one full-screen pass for the glass, one instanced pass for seams and studs,
  RGBA16F HDR target, bright pass + separable blur bloom, ACES composite.
- **Geometry is computed on the CPU, exactly**: power diagram by half-plane (Sutherland–Hodgman)
  clipping with early-out on bisector distance (5k: ~0.2 s). Each cell's convex polygon goes into
  an RGBA32F edge texture; the fragment shader finds its site through a site grid and evaluates
  the exact polygon SDF per pixel (log-sum-exp smooth min for rounded glass corners). Lead is
  the SDF band, with half-widths by class (frame / bloom / lot / pane / plain) clamped in pixels
  so it reads at every zoom.
- **Layout**: lots packed per bloom (phyllotaxis of members round their head), per-bloom collision
  relaxation with springs to the head, blooms circle-packed in a 1.6:1 window, global relax,
  then plain dark glass seeded into the gaps so the window is continuous. A weight-legalisation
  pass stops any record cell from being swallowed by a heavy neighbour (0 empty cells at 5k, 10k, 20k).
- **Seams** are routed along the actual lead network (Voronoi vertices welded into a graph) by
  multi-source Dijkstra with penalties (prefer plain glass and own bloom; avoid crossing other
  blooms), Chaikin-smoothed for aggregate cables, drawn as instanced capsules with a per-seam
  parameter texture: heavy wire, fine wire, beaded, twisted cable, stranded aggregate; yellow gold
  (book), red gold (Ines), white gold (agent, always broken, gaps widen as confidence falls).
- **Glass** (decoration): Beer–Lambert body colour, pour mottling, bevel rim light, refracted edge
  light, lensing hot spot, seeded bubbles, a moving sun, opal for Whiteness, bloom. **Maker
  texture is data** and survives D: clear (book), rippled (Ines), seeded (Claude), reeded (Codex),
  fractured (Antigravity).
- **Text** is DOM: bloom names with an occupancy grid that also blocks the chrome; titles and real
  quotations *set inside* the glass when a pane's inscribed circle is big enough, with the glass
  behind darkened to an ink ground for contrast.

## Honesty rule (on the graph)

> Only gold is relation — solid where a book or Ines made the link, beaded for an echo, broken where
> an agent inferred it. Cells and lead are placement; the light is the glazier's, and D puts it out.

**What adjacency means, said plainly:** two panes touching is *not* a relation. Layout puts related
things near each other where it can (lots round their work, blooms round their motif), but at 5k
only ~11% of touching pairs are related and ~9% of relations join touching panes; every other
relation travels along the lead as gold. The legend prints these percentages from the live build.
Area grows as relations^0.86 (a little more for motifs and works); for a handful of crowded panes
the legalisation pass trims weight, so area there is approximate.

Real vs generated is visible before clicking: a **pearl** (small white stud) marks a real record
with text behind it; no pearl = generated to give the archive its true scale. Enter on a generated
cell opens a page that says so.

## Semantic zoom

- **Far** — 25 blooms, motif names in caps, 22 strongest bloom-to-bloom cables (one per pair,
  width = relation count; a broken agent strand beside it).
- **Mid** — a bloom opens: lot heads named (Moby-Dick, Arthur Gordon Pym, The Rime…), lot-to-lot
  cables inside the bloom, pane titles where they fit.
- **Near** — panes carry their real titles and quotations, legibly, set in the glass.
- **Selected** — the glazier's ticket: kind groups with seam samples, ≤40 seams laid in gold
  (bridges, real, inferred, cross-bloom first), the rest listed by kind and bloom; the pane gets a
  pewter rim; unrelated glass recedes (desaturated, not blacked out).

## Ambient (`A`, or `?ambient=1`)

A cycle of true acts: travel along a real bloom-to-bloom cable to a neighbouring bloom (caption =
the motif in her words, size, year it entered her notes); fly into a real record and read its text
in the glass; **lay a seam** — a real relation between two real records, gold drawn along the lead
over ~5 s with both ends quoted and who made the link; every seventh act the window goes dark and
**relights in year order 2011–2026** with a dated memory from that year as caption. The camera
never stops dead (slow drift and push-in, which is not data).

## Controls

drag / wheel pan & zoom about cursor (inertial; clamped: never zooms out past the window, never in
past a pane ~300 px across) · arrows/WASD pan · + − zoom · 0/Home whole window · `/` find ·
click hold a pane · Enter fall into its page · Esc back · D decoration · T relight by year ·
year scrubber bottom-right · A ambient · L legend · P timing HUD.
URL: `?n=` (500–20000; more is capped with a message), `?seed=`, `?zoom=far|mid|near`,
`?focus=<ref or bloom name>`, `?ambient=1`, `?hud=1|0`, `?decor=0`, `?year=`.

## Measured performance

Headless Edge (GPU, ANGLE/D3D11), rAF capped at 240 Hz; GPU time from EXT_disjoint_timer_query.

| records | viewport | build (once) | GPU / frame | rAF p50 / p95 |
|---|---|---|---|---|
| 5,000 | 1600×1000 | 1.8–1.9 s | 0.2–2.4 ms | 4.2 / 4.3 ms |
| 5,000 | 2560×1440 | 2.0 s | 1.5–2.1 ms | 4.2 / 8.2 ms |
| 10,000 | 1600×1000 | 3.6–3.8 s | 0.2–0.4 ms | 4.2 / 4.3 ms |
| 10,000 | 2560×1440 | 3.4 s | 0.8–2.7 ms | 4.2 / 4.3 ms |
| 20,000 | 1600×1000 | 8.6–9.2 s | 0.3–1.2 ms | 4.2 / 4.4 ms |
| 20,000 | 2560×1440 | 9.0 s | 4.3–4.7 ms | 4.2 / 12.5 ms |

Build at 5k: layout ~0.65 s, power ~0.18 s, inscribed circles ~0.25 s. Routing 40 seams from a
hub: ~13 ms (5k), ~29 ms (20k). Above 20,000 the page caps and says so.

## Unresolved

- **Load time.** Layout is O(n · iterations) on the main thread; 20k takes ~9 s behind a loading
  card. Should move to a worker and stream.
- **Adjacency is weak evidence.** Only ~11% of touching panes are related; the window is honest
  about it but a reader's eye still wants touching to mean something.
- **Far-view cables** sometimes run under bloom names (THE BLANK ON THE MAP, EXISTENCE DOUBTFUL);
  names have shadows but are not routed around.
- **Ambient's bloom act** is still mostly a slow push-in on a static window; the record and seam acts
  carry the hour.
- Generated cells repeat titles ("The Voyage of the Beagle · ch. 19 · ¶29"), which crowds a
  selected work's list.

## Next round

Worker-side layout with progressive reveal; optimise layout for adjacency (Lloyd-like moves that
reward related neighbours, report the gain); route far cables around names; an ambient act that
follows a chain of three seams; lead that thickens with age (year of the older end).

---

## Round two

*claude-opus-5-5. Round one is archived at `design/archive/round1/graphs/cloisonne/`. Concept, cutting, glass
textures and the gold rule are unchanged.*

**1. Bloom names are fired into the glass.** Each placed name has a stadium of grisaille matt painted on the panes
behind it in the glass shader. That is how glass painters letter windows: dark paint with the letters scraped out
so the light comes through. The matt is tone-compressed before it is applied, so bright HDR glass such as opal
Whiteness or yellow Salt cannot shine through it. Gold cables, studs and bloom glow are cut out under every name, so
a cable runs into the paint and out the other side and never through a letter. Its alpha follows the name's own fade,
and it is not drawn in ambient, where names are hidden.
*Measured, not eyeballed:* `__cloisonne.contrast()` redraws the frame, reads back the canvas pixels under each
name's text box (glass only, without the text or its shadow), and reports the WCAG ratio of the letter colour
against the 90th-percentile background luminance. Round one's worst case was Whiteness at 3.97:1. Every name now
measures 14:1 or better at far zoom (5k, 1600×1000: Theuth's gift 14.1, Whiteness 14.2, the rest 15–16).

**2. The words live on stone.** The window is now set in a stone surround with a lead came at its rebate: 48 px at
the top, 62 px at the bottom, 14 px at the sides. Title, counts, key hints, the honesty rule and the year scale sit on
the stone, never on glass, at every zoom. The camera's fit, pan clamp and the label occupancy all use the glass inside
the stone. Everything meant to be read is now 13 px or more: chrome, legend, ticket, tip, search, inscriptions
(titles and quotations used to go down to 10.5 px), HUD and bloom names.

**3. Receding panes carry no words.** When something is held or hovered, panes outside its neighbourhood keep their
glass but lose their inscriptions. The ink ground under words was also rebuilt: it used to be a plain multiply,
which bright HDR glass shone through. It is now compressed first and widened to the inscription's box, so small
titles on bright yellow sit on a dark ground.

**4. Pot glass, not primaries.** Inside each pane the hue now drifts about the grey axis (luminance kept) along
streaks, with a warmer and a cooler side, as colour does in a sheet from the pot. Each sheet also gets its own small
offset, so neighbouring panes of one motif differ. A soft knee on the brightest channel, weighted by saturation,
keeps strong yellows, reds and blues from flattening into sRGB primaries after tone mapping. Opal and pale glass are
left alone. Enamel (D) is unchanged: the drift is part of the glass's light, so D removes it.

**5. Loading is the first thing worth watching.** Layout, cutting and leading run in a module worker
(`js/worker.js`). While it works, the main thread draws the glazier's cartoon from what the worker streams:
- every record as a chalk circle of its true size;
- real records as chalk dots;
- each bloom settling, then the blooms packing into the window, then the window settling;
- a caption naming each stage (drawing the cartoon, packing the blooms, settling the window, cutting the glass,
  running the lead).

The circles are in the same world coordinates the glass is cut in, so the cartoon eases onto the opening camera.
The glass comes up through it unglazed, with dull panes and visible lead, then glazes in the order the archive was
made, 2011 to 2026. Deep links (`?zoom`, `?focus`, `?ambient`) skip the glazing. The worker sends back everything
except the graph object and the lead-class function: the main thread rebuilds the graph deterministically and
re-makes the function. If a worker can't be made, the build falls back to the main thread.

**Measured (round two).** Headless Edge, GPU, rAF capped at 240 Hz. This machine was shared with other agents'
browsers during measurement (about 29 Edge processes): identical runs varied by 2× in worker time and showed
intermittent stalls, so these are best-of figures.
- Main thread free during layout: the cartoon animates throughout.
- Time to glass: 1.7 s at 5k (worker 1.0 s), 3.2–3.5 s at 10k (worker 2.5 s), 8.6–9.1 s at 20k (worker 7.6–7.9 s).
- GPU per frame at far zoom: 1.9 ms at 5k (1600×1000 and 2560×1440), 1.4–4.2 ms at 10k, 2.5 ms at 20k (2560×1440).
  The grisaille adds a 32-iteration loop to four passes, measurable but small.
- In calm runs every size holds 4.2 ms p50 / 4.3 ms p95.

**Still unresolved after round two**
- The matt reads as a dark plaque, not as brushwork. More texture would be less legible, so legibility won.
- Name and inscription grounds are drawn in D as well. They aid legibility and are declared as such in the legend
  ("grisaille"), but they are not data.
- At 20k the hand-over after the worker costs about 1 s on the main thread (structured clone of about 24k polygons,
  upload, graph rebuild). Transferable typed arrays for the polygons would remove most of it.
- Cables are broken under names, not re-routed around them.

### Shell control bridge (added 19 Dec 2026 by design/shell)

A second listener at the end of `js/main.js`. It takes `{ type: 'graph.control', op: 'revert' | 'untouched', on }`, only from the parent window, and calls `window.graph.revert()` or `window.graph.untouched(on)`. It replies `{ type: 'graph.controlled', op, ok }`. This lets the shell's Revert all and hold-U reach the graph over postMessage. The shell's Step back works by reverting and then sending again the lists that are still in force. Nothing else in the graph was changed.
