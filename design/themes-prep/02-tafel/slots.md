# Habitus (`02-tafel`) — Signature Non-CSS Component Slots

Four non-CSS subsystems carry the structural and visual identity of Habitus beyond `theme.css`. All four run on vanilla browser APIs and `/design/shared/corpus.all.js` with zero third-party packages.

---

## 1. Library picture — *The Cabinet & ×10 Specimen Plate*

A bilaterally symmetric lithographic specimen plate that deterministically grows all 89 works and 3 manuscripts as marine-organism bodies (radiolarians, nassellarians, pennate/centric diatoms, and siphonophore colonies) from real corpus metadata, then lifts and vector-inks a chosen specimen beside six motif-kin on its facing *Erklärung* sheet.

- **Source files & symbols:**
  - `design/directions/02-tafel/js/library.js` — `mountCabinet()`, `pack(L, W, Hh)`, `ordered()`, `setSort(s)`, `mountSpecimen(id, sub)`, `kinOf(w)`, `passageHTML(p, flashId)`
  - `design/directions/02-tafel/js/bodies.js` — `H.body(id, lod, opts)`, `H.bodySVG(...)`, `H.classOf(w)`, `workParams(w, lod)`, `colonyParams(ms, lod, aliveId)`, `H.legend(id)`
  - `design/directions/02-tafel/js/morph.js` — `MORPH.Drawing`, `MORPH.radiolarian(p)`, `MORPH.nassellarian(p)`, `MORPH.centric(p)`, `MORPH.pennate(p)`
  - `design/directions/02-tafel/js/morph2.js` — `MORPH.colony(p)`
  - `design/directions/02-tafel/js/app.js` — `H.inkIn(el, total)`
  - `design/directions/02-tafel/css/plates.css` — `.ps-cab`, `.sp`, `.ps-spec`, `.erkl`
- **Dependencies:** Inline SVG DOM generation, Web Animations API (`Element.animate`, `Element.getAnimations`), optional View Transitions API (`document.startViewTransition`), and `window.ALEXANDRIA` (`/design/shared/corpus.all.js`).

---

## 2. Ornament / background layer — *Procedural Stipple Morphology & Stage Micrometer*

Habitus refuses background paper grain behind prose; its procedural visual layer consists of deterministic scientific stippling and stroke-by-stroke vector inking inside SVG specimens, a dynamic SVG bottom stage-micrometer scale, and an optional out-of-focus WebGL2 marine-snow layer on the Haul.

- **Source files & symbols:**
  - `design/directions/02-tafel/js/morph.js` — `MORPH.Drawing` (`dot`, `smooth`, `poly`, `inner`, `svg`), `stipple(...)`, `stain(...)`, `lip(...)`, `crescent(...)`, `hash(str)`, `rng(seed)`
  - `design/directions/02-tafel/js/morph2.js` — `MORPH.foram(p)`, `chamber(...)`
  - `design/directions/02-tafel/js/app.js` — `drawScale()` (generates `#scale .rule` tick geometry and active carmine index), `H.inkIn(el, total)`
  - `design/directions/02-tafel/js/graph.js` — `VS_SNOW`, `FS_SNOW` (260 parallax bokeh motes toggled via `S`)
  - `design/directions/02-tafel/css/base.css` — `svg.morph` ink classes (`.mk`, `.mh`, `.mf`, `.md`, `.ms`, `.mt`, `.mb`, `@keyframes inkin`)
- **Dependencies:** Inline SVG (`pathLength="1"`, `vector-effect: non-scaling-stroke`), CSS keyframe stroke animations, and WebGL2 for marine snow. No raster textures or external assets.

---

## 3. Reader page furniture — *Chaetoceros Gutter Chain, Cut-Paper Slips, Forceps & Bench Colony*

Alongside the prose column sits a live vertical *Chaetoceros* diatom chain (one cell per paragraph, red setae for Ines's notes, dotted blue buds for agent slips, acting as scroll indicator and jump rail), paired with deterministically cut `clip-path` determination slips pinned across the leaf fore-edge, selection forceps, and a live siphonophore colony on the Bench.

- **Source files & symbols:**
  - `design/directions/02-tafel/js/leaf.js` — `class Leaf` (`buildChain()`, `onScroll()`, `layout()`, `renderLabels()`, `renderForeign()`, `summon()`, `showForceps()`, `bracketLive()`, `pinholes()`), `H.rangesHTML(...)`
  - `design/directions/02-tafel/js/morph.js` — `MORPH.chain(p)`
  - `design/directions/02-tafel/js/slips.js` — `class Slip` (`build()`, `run()`, `stream()`, `keep()`, `lift()`, `reply()`, `contest()`, `unpin()`), `H.cutOf(agent, key)`, `H.slipsFor(...)`, `H.scriptFor(...)`
  - `design/directions/02-tafel/js/reader.js` — `config(tid)`, `blocksOf(t)`, `replay(which)`
  - `design/directions/02-tafel/js/studio.js` — `H.colonyWidget(ms, width, o)`, `benchConfig(chId)`, `sync()`, `toggleFair()`
  - `design/directions/02-tafel/js/bodies.js` — `H.sigil(agent, lod)`
  - `design/directions/02-tafel/js/app.js` — `H.travel(fromEl, stationId, cls)`, `H.store`
  - `design/directions/02-tafel/css/leaf.css` — `.gutter`, `svg.chain`, `.slip` (`.a-claude`, `.a-codex`, `.a-antigravity`), `.forceps`, `.leaf.typing`
- **Dependencies:** DOM Selection/Range API, `contenteditable="plaintext-only"`, SVG, Web Animations API (`H.travel`), `sessionStorage`, `window.MORPH`, and `window.ALEXANDRIA`.

---

## 4. Knowledge graph — *The Haul (×1 WebGL2 Dark-Field Plankton Tow)*

A GPU-instanced WebGL2 dark-field slide plotting 5,000 archive bodies from two dynamically rasterized SVG morphology texture atlases (held records crisp, generated names stippled through a dot screen) joined by hierarchically bundled cubic fibre tracts, dotted confidence-scaled inferred edges, a 2.6 s rise / 720 ms descent camera transition, and an ambient colony survey.

- **Source files & symbols:**
  - `design/directions/02-tafel/js/graph.js` — `mount(root, args)`, `VS_NODE`, `FS_NODE`, `VS_EDGE`, `FS_EDGE`, `VS_TRACT`, `FS_TRACT`, `VS_SNOW`, `FS_SNOW`, `buildAtlas(st)`, `buildReal(st)`, `specimen(type, v)`, `relax(P, R, N)`, `take(i, fly)`, `descend(i)`, `answerNamed(i)`, `survey(now)`, `layoutLabels()`, `frame(now)`
  - `design/directions/02-tafel/js/bodies.js` — `H.body(key, 2)` (supplies ~330 unique held specimen drawings to `buildReal`)
  - `design/directions/02-tafel/js/morph.js` & `js/morph2.js` — vector generators rasterized onto offscreen 2D canvases
  - `design/directions/02-tafel/css/plates.css` — `.ps-haul`, `.haul-labels`, `.haul-rule`, `.haul-card`, `.haul-cap`
- **Dependencies:** WebGL2 (`webgl2` context, instanced arrays, mipmapped RGBA textures), HTML5 2D `<canvas>` + `Image.decode()` for SVG-data-URI atlas baking, `A.makeGraph` / `A.graphToTyped` (`/design/shared/corpus.all.js`), and `window.MORPH`.
