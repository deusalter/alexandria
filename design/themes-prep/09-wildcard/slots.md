# Selvedge (`09-wildcard`) — Signature Non-CSS Component Slots

Four components in `design/directions/09-wildcard/` cannot be expressed dynamically in CSS alone because they synthesize data-driven multi-filament silk geometry, compute live text-range coordinates, or render WebGL2 geometry.

## 1. Library picture — Hanging dyed-silk hanks on a continuous rod
- **Description:** Renders all works and manuscripts in acquisition order along one draggable horizontal iron rod as procedurally woven Canvas 2D silk skeins whose dye family, length, filament fullness, head wraps, marigold binding tie, frayed cut, twist, and rod slip encode real corpus metadata.
- **Source files & functions:**
  - `design/directions/09-wildcard/room.js`: `library()`, `facts(w)`, `hankParams(w, i)`, `openWork()`
  - `design/directions/09-wildcard/silk.js`: `loom(canvas, w, h, seed)`, `yarn(rail, col, n, ...)`, `hank(canvas, o)`, `dyes`, `kindDye(k)`, `dyeFamilies`
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), HTML5 Canvas 2D, `IntersectionObserver` (lazy canvas painting/eviction along the horizontal scroll track), `app.js` helpers (`visit()`, `pop()`, `directions()`, `sign()`, `snapshot()`, `land()`).

## 2. Ornament / background layer — Woven selvedge, chapter warp strip, memory fringe, and tension catenaries
- **Description:** Paints the right-edge warp-faced navigation selvedge, the left-edge interactive chapter warp strip (with horizontal weft picks at note positions, movable marigold reading binding, and raw-linen uncommitted-edit bands), the hanging memory fringe with greyscale end-shapes, the agent hypothesis catenary curves, and the multi-strand discovery knot.
- **Source files & functions:**
  - `design/directions/09-wildcard/silk.js`: `selvedge(canvas, sections)`, `strip(canvas, col, marks, seed)`, `binding(canvas)`, `hanging(canvas, human, color)`
  - `design/directions/09-wildcard/app.js`: `paintEdge()`, `loose(n)`, `sectionDyes`, `marks`, `stitch(v)`
  - `design/directions/09-wildcard/reader.js`: `raw()`, pointer scrub/pull-aside handlers inside `readPage()`
  - `design/directions/09-wildcard/room.js`: `human()` (fringe canvas + `recordClass()`, `endGlyph`), `agent()` (tension catenary canvas + `hypMark()`), `discovery()` (`knot()`, `knotGlyph()`)
- **Dependencies:** HTML5 Canvas 2D, inline SVG `<symbol>` definitions (`#st-*`), Web Animations API (`carry()`, `land()`), `window.ALEXANDRIA`, `matchMedia('(prefers-reduced-motion: reduce)')`.

## 3. Reader page furniture — Selection needle, margin weft thread, and live passage anchors
- **Description:** Aligns marginal notes to their exact prose lines, marks human and agent passages via CSS Custom Highlight ranges, opens a deliberate selection needle (`@ summon` / `note`), and draws a dynamic SVG weft thread from the underlined words across the gutter and down the margin beside streaming agent replies—tautening, kinking, or falling slack on verdict.
- **Source files & functions:**
  - `design/directions/09-wildcard/reader.js`: `readPage()`, `blockHTML(b)`, `margins()`, `findRange(quote, ref, offset)`, `locate()`, `needle()`, `unneedle()`, `compose()`, `snapWords(r)`, `openVisit()`, `redrawThread()`, `recorded(who)`, `answer()`, `smarten(e)`, `tween()`, `action.{keep, contest, release, reopen}`
  - `design/directions/09-wildcard/app.js`: `pop()`, `fly()`, `action.{choose, history, focus, night}`
- **Dependencies:** CSS Custom Highlight API (`CSS.highlights`, `Highlight`), DOM `Range` / `TreeWalker` / `Selection` APIs, inline SVG `<svg class="weft">` + `<use href="#st-*">`, native `<dialog>` element (`showModal()`), `window.ALEXANDRIA`.

## 4. Knowledge graph — WebGL2 silk-room installation and near-zoom embroidered stitches
- **Description:** Arranges motif clusters as Canvas-baked silk hank textures on a seriated rod linked by WebGL2 spliced-filament knotted cords (thick by relation count, lower by inferred share, gold-wrapped for human bridges), transitioning at near zoom onto a linen ground where each record is embroidered in its hand's provenance stitch (solid if real, tacked if grown).
- **Source files & functions:**
  - `design/directions/09-wildcard/graph.js`: `graph()`, `cordGeo(p)`, `rope()`, `knot()`, `lineMesh()`, `thread()`, `paintSome()`, `route(e)`, `embroider(n, x, y)`, `labels()`, `choose(n, fly)`, `fall(n)`, `caption(now)`, `renderFrame(now)`
  - `design/directions/09-wildcard/silk.js`: `hank(canvas, o)` (baked into WebGL2 textures via `paintSome()`), `dyes`, `random(seed)`
- **Dependencies:** WebGL2 (`#weave` with 3 custom GLSL ES 3.00 shader programs: `LP` lines/dashes, `PP` point sprites, `TP` swaying hank textures), HTML5 Canvas 2D (`#letters` label/embroidery overlay with `Path2D`), `window.ALEXANDRIA.makeGraph()`, `app.js` navigation (`visit()`, `marks`, `stitch()`).
