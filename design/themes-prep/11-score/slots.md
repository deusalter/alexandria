# TACET (`11-score`) — Signature Non-CSS Slots

TACET refuses decorative shaders, grain, and boxed widgets; its four non-CSS components are all structural engraving and spatial-temporal rendering engines built on browser SVG, Canvas 2D, and WebGL2.

---

## 1. Library Picture

**Description:** Renders all 89 works and 3 manuscripts as vertical orchestral parts running from 1989–2010 (collapsed into an engraved multi-bar rest) down to today's double barline, with Gaussian vermilion swells showing reading attention, spine-weighted stems, finished double bars, abandoned *al niente* tapers, and an *attacca* column-widening launch into the Reader or Studio.

- **Source files:**
  - `design/directions/11-score/js/library.js`
  - `design/directions/11-score/js/app.js`
- **Functions & classes:**
  - `library.js`: `mount(sec)`, `parts()`, `yMap(H)`, `swell(dates, Y, ya, yb, sigma)`, `polygon(pts, x, base, gain, cap)`, `draw()`, `pick(e)`, `highlight()`, `showInfo(id)`, `open(p)`, `key(e)`
  - `app.js`: `sv(tag, attrs, parent)`, `yearFrac(iso)`, `attacca(from, color, then, to)`
- **Dependencies:**
  - Corpus API: `window.ALEXANDRIA` (`design/shared/corpus.all.js` — `works`, `manuscripts`, `annotations`, `memories`, `agents`, `get`, `meta.today`)
  - Web APIs: SVG DOM (`http://www.w3.org/2000/svg`), `ResizeObserver`, Web Animations API (`Element.animate` inside `attacca`)
  - Theme tokens: `--ground`, `--page`, `--ink`, `--ink-2`, `--rule`, `--ines`, `--claude`, `--codex`, `--ag`

---

## 2. Ornament / Background Layer

**Description:** Replaces decorative paper texture or shader grain (both explicitly refused by TACET) with an engraved score-notation vector layer that draws translucent vertical part bands, dotted year/revision roll guides, paragraph system brackets, voice-specific SVG articulations (legato, slur, staccato, glissando), and animated rehearsal-mark travel barlines between surfaces.

- **Source files:**
  - `design/directions/11-score/js/app.js`
  - `design/directions/11-score/js/score.js`
- **Functions & classes:**
  - `app.js`: `articulation(svg, part, x, y0, y1, opts)`, `travel(from, to, fromRoute, toRoute)`, `attacca(from, color, then, to)`, `reducedMotion()`
  - `score.js`: `ScoreView.draw()` (`.layer svg.marks` staff bands, vermilion roll field, `.sysbr` mitered brackets, and mark placement)
- **Dependencies:**
  - Web APIs: SVG DOM, Web Animations API (`Element.animate`), `window.matchMedia('(prefers-reduced-motion: reduce)')`
  - Theme tokens: `--ground`, `--page`, `--ink`, `--rule-2`, `--ines`, `--claude`, `--codex`, `--ag`, `--corr`, plus motion tempers `--settle`, `--depart`, `--crit`, `--over`
  - Zero third-party or shader dependencies

---

## 3. Reader Page Furniture

**Description:** Measures exact text-range bounding rectangles (`y0..y1`) for every annotation, reading, and summon so marginal marks match their quoted span's vertical duration, drives the scroll-linked `tacet` / `reduction` (38% cue line) / `tutti` dynamic modes and miniature movement overview scrubber, and dynamically re-composes the grid when an agent answers or plays *divisi*.

- **Source files:**
  - `design/directions/11-score/js/score.js`
  - `design/directions/11-score/js/reader.js`
  - `design/directions/11-score/js/summon.js`
  - `design/directions/11-score/js/studio.js`
- **Functions & classes:**
  - `score.js`: `ScoreView` (`constructor`, `setDyn`, `geom`, `measure`, `relayout`, `placeCue`, `draw`, `drawOverview`, `updateOverview`, `setAnswering`, `morph`, `update`, `noteFor`, `scrollToY`)
  - `reader.js`: `mount(sec)`, `heads(g)`, `render(id)`, `itemsFor(id)`, `glossItem(s)`, `toGraph()`, `stepBar(d)`
  - `summon.js`: `Summoner` (`fromSelection`, `openComposer`, `submit`, `demo`), `Answer` (`reposition`, `drawMark`, `tick`, `keep`)
  - `studio.js`: `mount(sec)`, `render(id)`, `itemsFor(id)`, `onInput()` (nine-state revision roll and live session marks)
- **Dependencies:**
  - Corpus API: `window.ALEXANDRIA` (`texts`, `annotationsOn`, `summons`, `agent`, `get`, `backlinks`)
  - Web APIs: DOM `Range.getClientRects()`, `document.createTreeWalker`, `ResizeObserver`, `requestAnimationFrame`, CSS Custom Highlight API (`CSS.highlights` / `Highlight`, progressive enhancement), SVG DOM

---

## 4. Knowledge Graph

**Description:** Renders 5,000–10,000 archive records as a three-layer graphic score of 25 kinship-seriated vertical motif streams across 2011–2026, combining Canvas 2D solid streams, written maker-hand ties, and middle-distance bundles under WebGL2 filled/hollow notehead points and an overlaid Canvas 2D label, rehearsal-year, and ambient conductor-cue engine.

- **Source files:**
  - `design/directions/11-score/js/graph.js`
  - `design/directions/11-score/js/app.js`
- **Functions & classes:**
  - `graph.js`: `mount(sec)`, `build(N)`, `sampleAt(arr, wy)`, `initGL()`, `shader(type, src)`, `program(vs, fs)`, `setPalette()`, `resize()`, `fit(anim)`, `frame(now)`, `render()`, `under()`, `figure(u, F, a, prog)`, `tie(u, e, a, w)`, `overlay()`, `pick(mx, my)`, `select(i)`, `enter()`, plus GLSL ES 3.00 shaders `VS_N` and `FS_N`
  - `app.js`: `attacca(from, color, then, to)` (falling from a real note into its reading page)
- **Dependencies:**
  - Corpus API: `window.ALEXANDRIA.makeGraph({ nodes })` (`design/shared/corpus.all.js`), `A.get`, `A.dateOf`, `A.meta.alexandriaSince`
  - Web APIs: WebGL2 (`canvas.gl`), HTML5 Canvas 2D (`canvas.un` under-layer, `canvas.ov` overlay), `ResizeObserver`, `requestAnimationFrame`, Pointer Events (`setPointerCapture`), `getComputedStyle` for live day/night palette sync
