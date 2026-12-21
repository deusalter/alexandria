# Fair Sheet (`08-chart`) — Signature Non-CSS Slots

CSS alone can express Fair Sheet's Admiralty neat line, flat day/night palette, six-voice provenance typography, and broken-versus-firm rule grammar, but the following four components are procedurally computed from the archive and require JavaScript, SVG, or WebGL2 slots in a host shell.

---

## 1. Library Picture — *The Index (Polar Rhumb-Line Chart)*

- **Description:** Renders all 89 library works as survey stations plotted at computed bearings and unlikeness distances around the active work on a 32-point motif rose, overlaid with marching-squares density isobaths, flat shoal tints, buff corner coasts, and interactive graphite bearing lines that swing smoothly when the user re-centres position on another book.
- **Source files & symbols:**
  - `design/directions/08-chart/js/library.js`: `orderMotifs()`, `compute(cid)`, `draw()`, `bearingLine(id)`, `select(id, fromList)`, `recentre(id)`, `cartouche()`, `FS.library` (`FS.view('library', view)`).
  - `design/directions/08-chart/js/engrave.js`: `E.bearing()`, `E.fmtBearing()`, `E.polar()`, `E.densityField()`, `E.isolines()`, `E.chaikin()`, `E.pathD()`, `E.coast()`, `E.noise()`.
  - `design/directions/08-chart/css/sheets.css`: `.lib`, `.lib-chart`, `.cartouche`, `.lib-list`.
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js` — `A.works`, `A.motifs`, `A.annotationsOn`), `window.E` (`engrave.js`), `window.FS` (`app.js`), SVG DOM, `requestAnimationFrame` for the 900 ms re-centring interpolation.

---

## 2. Ornament & Background Layer — *Procedural Hydrographic Engraving & Live Graduated Neat Line*

- **Description:** Generates all coastlines (buff land, inked shore, inland hachures, offshore water-lines, and drying stipple) from deterministic fractal value noise and annotation-density fields, while dynamically redrawing the outer double neat line with per-surface graduated minute bars, scroll-position scales, and collision-free margin numerals.
- **Source files & symbols:**
  - `design/directions/08-chart/js/engrave.js`: `E.noise(seed)`, `E.coast(W, H, land, opts)`, `E.densityField()`, `E.isolines()`, `E.hachures()`, `E.chaikin()`, `E.curveD()`, `E.smoothSeries()`.
  - `design/directions/08-chart/js/app.js`: `FS.border(spec)` (draws `#border` SVG double neat line, alternating bars, ticks, and labels with bounding-box avoidance), `drawIndex()` (3×3 sheet-index thumbnail with pencilled route polyline).
  - `design/directions/08-chart/js/reader.js`: `drawSea()` (left/right reader coasts with headlands pushed outward at latitudes where Ines's annotations cluster).
  - `design/directions/08-chart/js/studio.js`: `drawSea()` (single outer coast terminating past the last written paragraph).
  - `design/directions/08-chart/js/agents.js`: `drawChart()` (Surveyor's Coast + Chart of Dangers SVG sectors, light beams, and dotted danger rings).
  - `design/directions/08-chart/js/memory.js`: `drawSection()` (Leadline depth axis and monthly reading/writing marigram).
- **Dependencies:** `window.E` (`engrave.js`), `window.FS` (`app.js`), SVG DOM (`#border`, `#index`, `.sea`, `.ll-sec`), CSS custom properties from `css/sheet.css` (`--paper`, `--land`, `--shoal`, `--shoal-2`, `--isob`, `--ink`, `--m`, `--mb`), resize/scroll listeners.

---

## 3. Reader Page Furniture — *Soundings Gutter, Chapter Section, Summons Light & Swell Knots*

- **Description:** Measures live text geometry to hang Ines's dated depth soundings in the left gutter, align her pencil notes and agent reports with hairline SVG leader lines in the right margin, plot the chapter's annotation-depth section diagram at the top, drop a selection lead for underlining/sounding/summoning, stream agent reports in their own light-character rhythms (`Oc. 12s`, `Iso. 4s`, `Fl(2+1) 15s`), and draw outer-margin crossing-wavefront knots for reported discoveries.
- **Source files & symbols:**
  - `design/directions/08-chart/js/reader.js`: `renderUnits()`, `marksOn()`, `renderSection()`, `buildMargin()`, `knot(d)`, `anchorY(it)`, `layout()`, `drawGutter(lh)`, `measure()`, `onScroll()`, `readSelection()`, `FS.view('reader', view)`.
  - `design/directions/08-chart/js/summon.js`: `FS.Summons` constructor, `FS.scriptFor(ref, quote, agent)`, `concordance()`, `fromInterpretation()`, `plainClaude()`, `plainAnti()`.
  - `design/directions/08-chart/js/engrave.js`: `E.snd()`, `E.lights`, `E.flare()`, `E.charStrip()`, `E.lit()`, `E.sym`.
  - `design/directions/08-chart/css/plan.css`: `.plan`, `.gutter`, `.margin`, `.outer`, `.leaders`, `.section`, `.lead`, `.summons`, `.swell`.
- **Dependencies:** `window.ALEXANDRIA` (`A.texts`, `A.annotationsOn`, `A.summons`, `A.discoveries`, `A.agents`, `A.locate`), `window.E`, `window.FS`, Range / Selection API (`getClientRects`), SVG DOM, `requestAnimationFrame` / timers for light-character token streaming.

---

## 4. Knowledge Graph — *The General Chart (WebGL2 Bathymetric Density Field)*

- **Description:** Splats 5,000–10,000 archive soundings into a live RGBA16F GPU density texture so a fragment shader engraves flat shoal tints, labelled logarithmic isobaths, buff confirmed banks, and hachures in real time, paired with a 2D canvas overlay for semantic zoom (curved bank names, weighted stick-chart swell ribs, bundled/ruled provenance edges, and hollow grown soundings), a year re-survey scrubber, and animated zoom-into-page transitions.
- **Source files & symbols:**
  - `design/directions/08-chart/js/graph.js`: `build()`, `vAt(x, y)`, WebGL2 shaders (`VS_SPLAT`, `FS_SPLAT`, `VS_QUAD`, `FS_SEA`, `VS_LINE`, `FS_LINE`, `VS_DOT`, `FS_DOT`), GPU splat/render pipeline, 2D overlay renderer (`ov` / `ctx`), year re-survey strip (`.gc-survey`), natural scale bar (`.gc-scale`), hub notice panel (`.gc-note`), ambient autopilot, and `FS.view('graph', view)`.
  - `design/directions/08-chart/css/sheets.css`: `.gc`, `.gc-gl`, `.gc-ov`, `.gc-cart`, `.gc-note`, `.gc-scale`, `.gc-survey`, `.gc-log`.
- **Dependencies:** WebGL2 with `EXT_color_buffer_float` (or RGBA16F renderable texture support), HTML5 2D Canvas, `window.ALEXANDRIA` (`A.makeGraph`, `A.graphToTyped`, `A.get`), `window.E` (`E.densityField`, `E.bearing`, `E.clamp`, `E.hash`), `window.FS` (`FS.border`, `FS.go`, `FS.arrival`), pointer/wheel/keyboard handlers, `requestAnimationFrame`.
