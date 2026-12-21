# Paper Engine (`05-machina`) — Non-CSS Signature Slots

The four interactive/graphical mechanisms in `design/directions/05-machina/` that CSS alone cannot express and that a themeable Alexandria shell must supply as dedicated component slots.

---

## 1. Library picture — *The Theatre* (Plate A)

**Description:** A semi-circular engraved SVG memory theatre where 89 thickness- and height-scaled book spines stand radially on a single chronological tier above two counter-rotating concentric motif rings (`any` plus 38 motifs) whose fixed red alignment window drives live single-motif or two-motif Llullian combinatorial queries and launches a spine-to-leaf opening transition.

- **Source files & symbols:**
  - `design/directions/05-machina/js/library.js` — `PE.plates.library` (`mount`, `enter`, `key`), `build`, `layoutBooks`, `drawBook`, `drawRing`, `turn`, `query`, `drawStage`, `drawAnswers`, `drawCard`, `select`, `pin`, `openBook`.
  - `design/directions/05-machina/js/engrave.js` — `PE.E.Rotor` (inertial spring-detent wheel physics), `PE.E.arc`, `PE.E.sector`, `PE.E.radialHatch`, `PE.E.textArc`, `PE.E.tinctFill`.
  - `design/directions/05-machina/css/plates.css` — `.lib`, `.bk*`, `.ring*`, `.lib-answers`, `.lib-card`, `.lib-stage`.
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js` — `A.works`, `A.motifs`, `A.byMotif`, `A.annotations`, `A.memories`), `PE.E` (`js/engrave.js`), `PE.go` / `PE.open` / `PE.fly` (`js/app.js`), SVG DOM, Pointer Events (`setPointerCapture`), Wheel events.

---

## 2. Ornament / background layer — *The Great Wheel, Corner Quadrant & Engraved Emblems*

**Description:** Programmatically engraved SVG mechanical apparatus — a full-viewport concentric scroll-coupled wheel framing the reading and writing aperture (with burin rays, paragraph ticks, red/tinctured margin cuts, and counter-rotating Llullian letter or chapter rings), a bottom-left corner navigation Quadrant with an inertial red alidade, and three animated Petra Sancta agent mechanisms (Prism, Linkage, Orrery) whose autonomous motion stops globally when `.` is pressed.

- **Source files & symbols:**
  - `design/directions/05-machina/js/engrave.js` — `PE.E` engraving primitives (`E.swell`, `E.swellLine`, `E.swellArc`, `E.ticks`, `E.arcHatch`, `E.radialHatch`, `E.rectHatch`, `E.lineHatch`, `E.textArc`, `E.textRadial`, `E.tinctFill`, `E.emblem`, `E.Rotor`).
  - `design/directions/05-machina/js/leaf.js` — `Leaf.prototype.buildWheel`, `turnTo`, `turnWheel`, `wheelClick`.
  - `design/directions/05-machina/js/app.js` — `buildQuadrant`, `drawQuadrantRest`, `openQuadrant`, `closeQuadrant`, `drawObjects`, `PE.tick`, `PE.makeEmblem`, `PE.fly`.
  - `design/directions/05-machina/css/style.css` (`#quadrant`, `#q-btn`, `#q-objects`, `.emblem`, `.band`), `design/directions/05-machina/css/leaf.css` (`.lf-wheel`, `.lf-aperture`).
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), `PE.E` (`js/engrave.js`), `requestAnimationFrame` central clock (`PE.tick`), `ResizeObserver`, SVG DOM, `matchMedia('(prefers-reduced-motion: reduce)')`.

---

## 3. Reader page furniture — *The Leaf Apparatus*

**Description:** A shared HTML-and-SVG reading/writing controller (`PE.Leaf`) that pairs a 560 px prose column with collision-resolved left/right anchored marginalia, dynamic SVG leader and pecked summoning tubes, a whole-word selection pop-up index, an `@`-summoning three-agent dial that cuts lettered keys live into the quoted text, whole-line-snapping top/bottom aperture bands, and (in Studio) the *Arca* sentence-slat recombinator and commit-state log.

- **Source files & symbols:**
  - `design/directions/05-machina/js/leaf.js` — `class Leaf` (`PE.Leaf`: `load`, `rangesFor`, `markup`, `renderBlock`, `renderNote`, `renderGloss`, `renderLeader`, `layout`, `snapBands`, `onScroll`, `selectionInfo`, `showIndex`, `beginSummon`, `submitSummon`, `verb`, `followLeader`).
  - `design/directions/05-machina/js/reader.js` — `PE.plates.reader`, `buildDoc`, `PE.quoteSpan`, `PE.cutCf`, `play`, `toGraph`.
  - `design/directions/05-machina/js/studio.js` — `PE.plates.studio`, `buildDoc`, `index`, `arcaFor` (TF-IDF retrieval of Ines's past sentences), `splitPara` (paragraph splitting on Enter + hyperfocus recession).
  - `design/directions/05-machina/css/leaf.css` (`.sheet`, `.col`, `.mg-l`, `.mg-r`, `.tubes`, `.slip`, `.dial`, `.lf-index`, `.lf-band`, `.arca`, `.states`).
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js` — `A.texts`, `A.annotationsOn`, `A.summons`, `A.discoveries`, `A.locate`, `A.backlinks`, `A.manuscripts`, `A.memories`), `PE.E` (`js/engrave.js`), `PE` (`js/app.js`), DOM Selection & Range APIs (`getClientRects`, `elementsFromPoint`), `ResizeObserver`, `document.fonts`.

---

## 4. Knowledge graph — *The Planisphere* (Plate G)

**Description:** A WebGL2-plus-SVG polar star-plate rendering 300–20,000 archive nodes by motif sector (angle) and entry year (radius, 2011 at the pole to today at the limb), using fragment-shader octave-blended burin density hatching, three semantic zoom bands (faint lines → year-ring bundled chords → viewport-clipped lines with 24 px stubs), stippled-vs-solid real/grown node encoding, a fixed west-radius red index, and a hollow drifting SVG rete.

- **Source files & symbols:**
  - `design/directions/05-machina/js/graph.js` — `PE.plates.graph` (`mount`, `initGL`, `uploadColors`, `setHi`, `reDensity`, `view`, `toScreen`, `toWorld`, `zoomAt`, `flyTo`, `frame`, `render`, `band`, `buildBundles`, `chordPath`, `overlay`, `drawRete`, `drawQuery`, `ambient`), `buildModel`, `densityTex`, `compile`, `vao`, and GLSL ES 3.00 shaders `HATCH_VS`/`HATCH_FS`, `LINE_VS`/`LINE_FS`, `NODE_VS`/`NODE_FS`.
  - `design/directions/05-machina/css/plates.css` — `.planis`, `.pl-gl`, `.pl-ov`, `.pl-margin`, `.pl-query`, `.pl-key`, `.pl-card`, `.pl-chord`, `.pl-honest`, `.pl-amb`.
- **Dependencies:** WebGL2 (`HTMLCanvasElement.getContext('webgl2')`), `window.ALEXANDRIA.makeGraph` & `A.graphToTyped` (`design/shared/corpus.all.js`), `PE.E.Rotor` & `PE.E` (`js/engrave.js`), `PE` (`js/app.js`), SVG overlay DOM, `URLSearchParams` (`?n=`, `?zoom=`, `?focus=`, `?ambient=1`, `?hud=0`).
