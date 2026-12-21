# Signature Non-CSS Slots — `12-nocturne` (Lucubration)

Four runtime visual components give Lucubration its dynamic optical character beyond what static CSS (`theme.css`) can carry.

---

## 1. Library picture — The lamplit stacks (`canvas.lb-cv`)

A continuous horizontal shelf of 89 books and 3 self-lit manuscript boxes rendered on 2D Canvas, where every rounded spine is Lambert-shaded live against a movable desk lamp with Purkinje desaturation in shadow, titles appearing only where the light reaches, and blackbody afterglow lines underneath marking last-opened age.

- **Source files & symbols:**
  - `design/directions/12-nocturne/js/library.js`: `library` (`build`, `enter`, `lights`, `onKey`), `items()`, `draw()`, `drawMs()`, `spineX()`, `hit()`, `detail()`, `spineRect()`, `openSel()`
  - `design/directions/12-nocturne/js/app.js`: `flip()` (640 ms spine-to-column FLIP opening transition)
  - `design/directions/12-nocturne/js/core.js`: `afterglow()`, `seal()`
  - `design/directions/12-nocturne/css/surfaces.css`: `.lb-cv`, `.lb-head`, `.lb-detail`, `.lb-foot`
- **Dependencies:** HTML5 2D Canvas (`ctx.createLinearGradient`, `ctx.rotate`, `ctx.letterSpacing`), `window.ALEXANDRIA` (`A.works`, `A.manuscripts`, `A.get`), `window.LUC.ground` (updates the WebGL2 plate lamp as the shelf lamp moves), Web Animations API (`Element.animate` for `flip`).

---

## 2. Ornament / background layer — Indigo mezzotint plate, DOM cast shadows, and beam dust (`#ground`, `#dust`)

A single-pass WebGL2 heightfield shader renders an indigo-dyed rocked mezzotint plate raked by up to eight physical light kinds (lamp, flickering flame, silver moonlight, spectral slits, sea-phosphor grains, converging rays, burning focus), dynamically masked by real cast shadows computed from DOM text blocks and accompanied by 240 drifting dust motes visible only inside lit beams outside reading wells.

- **Source files & symbols:**
  - `design/directions/12-nocturne/js/ground.js`: `createGround()`, `KIND`, GLSL `VS` / `FS` (`burr`, `hgt`, `lampCol`, night/day lighting and well luminance cap `Y <= 0.020`)
  - `design/directions/12-nocturne/js/app.js`: `CASTERS` (`lamp`, `moon`, `slit`, `phosphor`), `casterOf()`, `wellTargets()`, `rebuildWellList()`, `updateWells()`, `watchWells()`, `agentLights()`, `lightsOf()`, `dust()`
  - `design/directions/12-nocturne/css/base.css`: `#ground`, `#dust`
- **Dependencies:** WebGL2 (`#ground` full-viewport triangle pass + dynamic `uMask` texture), 2D Canvas (`#dust` + three downsampled offscreen canvases `mk`/`mb`/`mu` using `ctx.filter = 'blur(...)'`, `roundRect`, and `getImageData` readback), `MutationObserver`, `Range.getBoundingClientRect()`, and `design/studies/shaders/common.glsl.js` (`COMMON` noise, rotation, sRGB/linear, and deband GLSL utilities).

---

## 3. Reader page furniture — Margin rays, age-coloured wick, lamp-stand, and night-chart

A coordinated set of optical reading instruments flanking the book column: an SVG annotation-age wick tracking scroll position and blackbody mark dates, curved SVG rays linking anchored passages to agent answers, a floating selection lamp-stand for notes/summons, a live CPL colophon measurer, and a lower-left compass night-chart with full-screen lamp-carrying overview.

- **Source files & symbols:**
  - `design/directions/12-nocturne/js/reader.js`: `reader`, `geometry()`, `buildWick()`, `trackScroll()`, `buildLegend()`, `drawRays()`, `measure()`, `onMouseUp()`, `openStand()`, `pickStand()`, `lampOn()`, `setFocus()`, `step()`
  - `design/directions/12-nocturne/js/core.js`: `seal()`, `sealEl()`, `afterglow()`, `bus`
  - `design/directions/12-nocturne/js/app.js`: `buildChart()`, `markChart()`, `buildFurniture()`, `overview()`, `bus.on('carry', ...)`
  - `design/directions/12-nocturne/css/reader.css`: `.rd-desk`, `.rd-wick`, `.rd-legend`, `.rd-rays`, `.rd-stand`, `.rd-colophon`
  - `design/directions/12-nocturne/css/base.css`: `#chart`, `#furniture`, `#overview`
- **Dependencies:** Inline SVG DOM (`svg.rd-rays`, `.rd-wick svg`, `#chart svg`), browser `Selection` / `Range` APIs (whole-word snapping and `getClientRects`), `window.ALEXANDRIA` (`A.annotationsOn`, `A.get`), `requestAnimationFrame`, and `Element.animate` (for compass-direction region travel).

---

## 4. Knowledge graph — The open night (`canvas.gr-cv`, `canvas.gr-lab`)

A 5,000–12,000-node WebGL2 starfield and ray renderer paired with a 2D Canvas overlay for curved inter-cluster bundles and collision-avoided labels, encoding provenance by light emission at far zoom (flames, moons, spectral slits, phosphor grains), distinguishing real records (crossed stars) from grown density (plain grains), capping hub clutter at 40 grouped rays, and diving smoothly into or out of the currently read passage.

- **Source files & symbols:**
  - `design/directions/12-nocturne/js/graph.js`: `graph` (`build`, `enter`, `leave`, `lights`, `onKey`), `init()`, `frame()`, `labels()`, `pick()`, `select()`, `chooseRays()`, `enterNode()`, `fall()`, `routeFor()`, `setAmbient()`, `stepWalk()`, `quoteOf()`, GLSL `VS_N` / `FS_N` (nodes & far lights) and `VS_E` / `FS_E` (confidence-dashed rays)
  - `design/directions/12-nocturne/css/surfaces.css`: `.gr-cv`, `.gr-lab`, `.gr-key`, `.gr-info`, `.gr-cap`, `.gr-walk`, `.gr-zoom`
- **Dependencies:** WebGL2 (`canvas.gr-cv`, `gl.POINTS` + `gl.LINES` with additive night / alpha day blending and DPR-scaled line/point passes), 2D Canvas (`canvas.gr-lab` for quadratic bundles and haloed multi-face labels), `window.ALEXANDRIA` (`A.makeGraph`, `A.graphToTyped`, `A.entry`, `A.textOf`, `A.label`), `js/core.js` (`seal`, `afterglow`, `bus`), and `window.LUC.ground` (syncing plate lamplight to the graph's moving lamp).
