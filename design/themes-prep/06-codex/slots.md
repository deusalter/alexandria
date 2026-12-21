# Signature Non-CSS Slots — Legenda (`06-codex`)

Four dynamic canvas, SVG, and WebGL2 modules carry the parts of Legenda's identity that cannot be expressed in static CSS alone.

## 1. Library picture

Draws all 89 books to physical millimetre scale as coloured-pencil standing spines grouped into seven genera (coloured upward only as far as Ines has read, with asemic spine titles that resolve on proximity) alongside a generative *Corpus libri* biological specimen plate per book and a 14-column specimen tray.

- **Source files & symbols:**
  - `design/directions/06-codex/js/library.js`: `LG.surfaces.library.mount()`, `GENERA`, `genusOf()`, `renderEntry()`
  - `design/directions/06-codex/js/bodies.js`: `LG.Bodies.draw()`, `LG.Bodies.plate()`, `LG.Bodies.key()`, `LG.Bodies.dataOf()`, and the seven genus body plans (`plan.piscis`, `plan.vermis`, `plan.concha`, `plan.nux`, `plan.scarab`, `plan.raia`, `plan.nautilus`)
  - `design/directions/06-codex/js/specimens.js`: `LG.Spec.Kit()`, `LG.Spec.letter()`
  - `design/directions/06-codex/js/pencil.js`: `LG.Pencil.sheet()`, `LG.Pencil.hatch()`, `LG.Pencil.contour()`, `LG.Pencil.pig()`
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), `js/util.js` (`LG.rng`, `LG.hash`, `LG.el`, `LG.css`), `js/asemic.js` (`LG.Asemic.svgLine`, `LG.Asemic.svgBlock`, `LG.Asemic.numeral`), `js/margin.js` (`LG.Margin.ranges`, `LG.Margin.lead`), HTML5 Canvas 2D (`Path2D`, `DOMMatrix`), inline SVG, and the CSS View Transitions API (`document.startViewTransition` for carrying a book's specimen plate into the reader).

## 2. Ornament / background layer

Supplies procedural paper-tooth canvas rendering (applied strictly inside pencil strokes rather than behind body prose), canvas-to-dataURL pencil underline/highlight tiles, hand-specific SVG ductus margin rules, fore-edge bleed-mark canvases with protruding unread slips, and the four-hand generative asemic writing and base-36 fathom numeral engine.

- **Source files & symbols:**
  - `design/directions/06-codex/js/pencil.js`: `makeTooth()`, `LG.Pencil.sheet()`, `LG.Pencil.hatch()`, `LG.Pencil.contour()`, `LG.Pencil.ellipse()`, `LG.Pencil.pathOf()`, `LG.Pencil.pig()`
  - `design/directions/06-codex/js/asemic.js`: `LG.Asemic.HANDS`, `LG.Asemic.word()`, `LG.Asemic.line()`, `LG.Asemic.svgLine()`, `LG.Asemic.svgBlock()`, `LG.Asemic.veil()`, `LG.Asemic.resolve()`, `LG.Asemic.write()`, `LG.Asemic.unveilNow()`, `LG.Asemic.numeral()`, `LG.Asemic.numeralPath()`
  - `design/directions/06-codex/js/app.js`: `LG.makeTiles()` (`--s-line`, `--s-zig`, `--s-dots`, `--s-band`, `--s-agent`, `--s-tick`), `drawMark()`, `LG.refreshEdge()`, `LG.toggleNight()`
  - `design/directions/06-codex/js/margin.js`: `ductusURL()`, `ductus()`, `siglum()`
- **Dependencies:** `js/util.js` (`LG.rng`, `LG.hash`, `LG.noise1`, `LG.css`, `LG.ink`, `LG.reduced`), HTML5 Canvas 2D (`toDataURL`, `destination-out` compositing), inline SVG DOM, CSS custom properties (day/night palette tokens), and `requestAnimationFrame`.

## 3. Reader page furniture

Manages the open-leaf reading apparatus: dynamic dictionary-style running-head guide words, fathom-numeral article headers, scroll-linked unread-paragraph decipherment, collision-avoiding dual-margin layout with automatic `Zeyada` lead-word injection, text-selection specimen labels, and live inline agent summoning with dotted pencil leader lines and keep/contest/rub-out residue animations.

- **Source files & symbols:**
  - `design/directions/06-codex/js/reader.js`: `LG.surfaces.reader.mount()`, `numberKeys()`, `rangesFor()`, `blockHTML()`, `blockEl()`, `updateHead()`, `guideWord()`
  - `design/directions/06-codex/js/margin.js`: `LG.Margin.human()`, `LG.Margin.lead()`, `LG.Margin.slip()`, `LG.Margin.layout()`, `LG.Margin.ranges()`, `LG.Margin.offsetIn()`, `LG.Margin.wire()`
  - `design/directions/06-codex/js/summon.js`: `LG.Summon.compose()`, `LG.Summon.run()`, `LG.Summon.abort()`, `LG.Summon.improvise()`, `LG.Summon.isLive()`
  - `design/directions/06-codex/js/app.js`: `LG.setHead()`, `LG.quiet()`, `LG.openContents()`, `LG.follow()`, `MutationObserver` (`leadHands`)
- **Dependencies:** `window.ALEXANDRIA` (`design/shared/corpus.all.js`), `js/util.js`, `js/asemic.js`, `js/bodies.js` (`LG.Bodies.plate` for the outer-margin chapter specimen), `js/pencil.js`, `IntersectionObserver`, `ResizeObserver`, `MutationObserver`, Selection/Range API, and `document.startViewTransition`.

## 4. Knowledge graph

Renders *Book VII · The Folding Plate* as a hybrid WebGL2 + 2D Canvas zoomable encyclopedia spread of 5,000+ corpus and idiom-grown records where far zoom depicts 25 semantic clusters as counted biological bodies (*Corpus campi*) joined by relational ducts, mid-to-near zoom dissolves bodies into angle-hatched phyllotaxis clusters with left-to-right blue-pencil deciphering labels, and ambient mode performs automated quotation tours.

- **Source files & symbols:**
  - `design/directions/06-codex/js/graph.js`: `LG.surfaces.graph.mount()`, `grow()`, `LG.toGraph()`, `LG.graphDebug` (`fit`, `fly`, `select`, `open`, `showField`, `pickField`, `foldKey`, `runningHead`, WebGL2 instanced mark renderer + 2D bundle/body/label overlay)
  - `design/directions/06-codex/js/fields.js`: `LG.Fields.stats()`, `LG.Fields.sprite()`, `LG.Fields.card()`, `LG.Fields.KIND`, and the eight field body plans (`bell`/`Medusa`, `pod`/`Capsula`, `flabellum`/`Flabellum`, `crinus`/`Crinus`, `rota`/`Rota`, `isopus`/`Isopus`, `radix`/`Radix`, `whale`/`Leviathan`)
  - `design/directions/06-codex/js/specimens.js`: `LG.Spec.Kit()`
  - `design/directions/06-codex/js/pencil.js`: `LG.Pencil.sheet()`, `LG.Pencil.pig()`
- **Dependencies:** `window.ALEXANDRIA.makeGraph` (`design/shared/corpus.all.js`), `js/util.js`, `js/asemic.js` (`LG.Asemic.word`, `LG.Asemic.numeral`, `LG.Asemic.veil`), `js/library.js` (`LG.GENERA`, `LG.genusOf`), `js/margin.js` (`LG.Margin.NAMES`), WebGL2 (`WEBGL_lose_context`), HTML5 Canvas 2D, and `requestAnimationFrame`.
