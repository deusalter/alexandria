# Glossa (`07-gloss`) — Signature Non-CSS Slots

Glossa's CSS defines its warm paper ground, strict provenance typography, and hairline rules, but four structural mechanisms in the prototype rely on imperative JavaScript, Canvas/SVG metrics, or WebGL2 shaders that cannot be expressed in pure CSS.

## 1. Library picture — Flowing Multi-Column Catalogue Around a Title-Page Window & Measured Drop Initial

A six-to-eight-column continuous typographic catalogue flows around a central double-ruled title-page window and an adjacent carved well holding a giant italic initial sized to its exact ink bounding box.

- **Source files & symbols:**
  - `design/directions/07-gloss/js/library.js`: `geo()` (carves slot exclusions for `.tpage` and `.cat-well`), `entries()` (builds continuous catalogue runs across manuscripts, glossators, works, and memories), `titlePage(id)` (renders the active entry's typographic title page), `initial(id)` (measures glyph ascent/descent/ink width via Canvas 2D and emits an exact-baseline `<svg><text>` initial), `enter(args, st)`.
  - `design/directions/07-gloss/js/set.js`: `Typeset.flow()`, `Typeset.paint()`, `Typeset.justify()` (line-breaking around the non-rectangular carved column slots).
  - `design/directions/07-gloss/style.css`: `.cat`, `.cat-well`, `.cat-init`, `.tpage`, `.tp-*`.
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), `window.Typeset` (`js/set.js`), `window.Hyph` (`js/hyph.js` + `vendor/hyph-en-us.js`), `window.App` (`js/app.js`), HTML5 2D Canvas (`measureText`), and loaded web fonts (`Newsreader`, `Alegreya`, `IBM Plex Sans`, `IBM Plex Mono`, `Bricolage Grotesque`).

## 2. Ornament / background layer — Concentric Ring Dial, Travelling Hairline Frame, Eversion & Full-Sheet Folio Flash

Glossa refuses decorative background textures and instead uses functional typographic scale and structural hairline geometry as its sole ornament: a concentric nested-rule ring dial, a travelling ghost frame, a gloss-to-island eversion swap, and oversized display chapter/folio numerals.

- **Source files & symbols:**
  - `design/directions/07-gloss/js/app.js`: `drawDial()` (constructs the 6 nested hairline ring buttons `.rg0`–`.rg5`), `App.ghost(from, to)` (420 ms travelling hairline rectangle `#ghost`), `App.evert(box, hash)` and `runEvert(toEl)` (760 ms Web Animations API clone-and-swap between ring gloss and centre island in `#evert`).
  - `design/directions/07-gloss/js/reader.js`: `show(n, quiet)` (injects `.folio-big` 92vh leaf-turn numeral flash and measures left-margin white space via `getBoundingClientRect` to size `.chap-big` chapter numeral up to `60vh`).
  - `design/directions/07-gloss/style.css`: `#dial`, `#ghost`, `#evert`, `.folio-big`, `.chap-big`.
- **Dependencies:** Web Animations API (`Element.prototype.animate`), `window.matchMedia('(prefers-reduced-motion: reduce)')`, DOM layout measurement (`getBoundingClientRect`), and loaded `Newsreader` italic display master (`opsz` 72).

## 3. Reader page furniture — Knuth–Plass Total-Fit Compositor, Paginated Leaf Make-Up, Ring Geometry & Live Quotation Resolver

Each chapter is paginated into discrete leaves (never scrolled) using a custom Knuth–Plass total-fit line-breaker with TeX Liang hyphenation, optical margin protrusion, baseline-anchored multi-ring commentary columns (including Antigravity's three-column eyebrow that turns the corner), two-column waterline footnotes, printer catchwords, and corpus-wide quotation source resolution.

- **Source files & symbols:**
  - `design/directions/07-gloss/js/set.js`: `Typeset.flow()`, `Typeset.paint()`, `Typeset.justify()`, `Typeset.invalidate()`, `tokenize()` (Knuth–Plass dynamic-programming breaker with strict stretch/shrink ladder and margin protrusion).
  - `design/directions/07-gloss/js/hyph.js` & `design/directions/07-gloss/vendor/hyph-en-us.js`: `Hyph.points()`, `Hyph.breaks()` (Liang pattern trie + corpus exception dictionary).
  - `design/directions/07-gloss/js/page.js`: `Page.geo()`, `Page.bandSlots()`, `Page.stack()`, `Page.openAnswer()`, `Page.noteParas()`, `Page.glossParas()`, `Page.composer()`.
  - `design/directions/07-gloss/js/reader.js`: `build()`, `show(n, quiet)`, `paintNotes()`, `paintGlosses()`, `parallels()`, `sourceRuns()`.
  - `design/directions/07-gloss/js/app.js`: `App.sourceOf()`, `App.runs()`, `App.baseline()`, `fitFoot()`.
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), `window.HYPH_EN` (`vendor/hyph-en-us.js`), `document.fonts` readiness API, hidden DOM measurement container `#ts-measure`, and all seven vendored fonts in `design/shared/fonts/fonts.css`.

## 4. Knowledge graph — "The Plain": WebGL2 Forme of Wood-Type Great Letters Filled with Critical-Sign Sorts

Ring V renders 4,000–10,000 archive records as instanced critical-sign glyphs (`¶ § † * ‡ ※ ⁂ ÷ ☞`) packed on a hexagonal screen inside Newsreader-800 wood-type cluster initials arranged by an ordered treemap, connected by solid asserted rules and confidence-spaced dotted inferred rules.

- **Source files & symbols:**
  - `design/directions/07-gloss/js/graph.js`: `prepare()`, `layout()`, `chain()`, `impose()` (relation-ordered treemap), `letterMask()` (Canvas 2D raster mask of stretched Newsreader-800 initials), `screen()` (hexagonal point packing), `atlas()` (8×8 glyph texture atlas), `initGL()`, `build()` (instanced sort + superior-figure + quadratic-Bezier edge VAOs), `VS_N`/`FS_N` and `VS_E`/`FS_E` (GLSL ES 3.00 shaders), `draw()`, `frame()`, `pick()`, `enter()` / `window.Plain`.
  - `design/directions/07-gloss/index.html`: `<canvas id="plain">`.
  - `design/directions/07-gloss/style.css`: `body.plain`, `.g-initials`, `.g-host`, `.g-lab`, `.g-card`, `.g-legend`, `.g-scrub`, `.g-caption`.
- **Dependencies:** WebGL2 (`webgl2` context with instanced rendering and `OES` standard GLSL 300 es), HTML5 2D Canvas (glyph atlas + letter rasterisation), `ALEXANDRIA.makeGraph()` (`design/shared/corpus.all.js`), `requestAnimationFrame`, and loaded `Newsreader` (weight 800 + italic) and `Noto Sans Symbols 2`.
