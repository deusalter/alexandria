# Theme Preparation Report — Alexandria (`design/themes-prep/`)

Eight competing visual identities from `design/directions/` were extracted into portable CSS/JSON theme packs and tested against one frozen semantic page ([specimen.html](_specimen/specimen.html), documented in [README.md](_specimen/README.md)), without modifying any prototype or touching `design/shell/` or `design/graphs/`.

Visual comparison and live stylesheet switching: [index.html](index.html) ([index.png](index.png)).

---

## Summary of the eight identities

| id | Name | Owner | Porting | Mode | One-line judgement as a theme | Pack |
| --- | --- | --- | --- | --- | --- | --- |
| `02-tafel` | Habitus | keep | `ports with loss` | light | Distinct atlas look—stone plate, inset cream leaf, `Special Elite` carmine hand, pinned cut-paper slips, bright/dark memory split—comfortable and strong on CSS alone, though computed specimen bodies (`morph.js`, `bodies.js`) and the WebGL2 Haul require slots. | [look.json](02-tafel/look.json) · [theme.css](02-tafel/theme.css) · [slots.md](02-tafel/slots.md) · [PORTING.md](02-tafel/PORTING.md) · [specimen.png](02-tafel/specimen.png) |
| `05-machina` | Paper Engine | keep | `ports with loss` | light | Unmistakable copperplate identity—engraved black/gules concentric wheel crescents, flipped left-agent / right-human margins, Petra Sancta hatch bands—gains major usability from a real nav bar, while losing turning volvelles and live mechanisms without JS slots. | [look.json](05-machina/look.json) · [theme.css](05-machina/theme.css) · [slots.md](05-machina/slots.md) · [PORTING.md](05-machina/PORTING.md) · [specimen.png](05-machina/specimen.png) |
| `06-codex` | Legenda | keep | `ports with loss` | light | Crisp salt-pan white encyclopedia aesthetic with wet Admiralty-blue `Zeyada`/`Alegreya` inner notes, fore-edge bleed swatches, ductus-ruled asemic slips, and partially coloured library spines; loses generative asemic decipherment and counted bestiary bodies without JS slots. | [look.json](06-codex/look.json) · [theme.css](06-codex/theme.css) · [slots.md](06-codex/slots.md) · [PORTING.md](06-codex/PORTING.md) · [specimen.png](06-codex/specimen.png) |
| `08-chart` | Fair Sheet | keep | `ports with loss` | light | Immediately reads as an Admiralty chart—repeating minute-bar neat line, buff/shoal-blue flanks, quiet `STIX Two Text` water, magenta pecked/dotted/dash-dot rules—comfortable and disciplined, but static SVG coastlines replace live hydrographic plots and the polar Index. | [look.json](08-chart/look.json) · [theme.css](08-chart/theme.css) · [slots.md](08-chart/slots.md) · [PORTING.md](08-chart/PORTING.md) · [specimen.png](08-chart/specimen.png) |
| `11-score` | TACET | keep | `ports with loss` | light | Striking orchestral score—cool paper, left rehearsal spine `A`–`G`, boxed `Bodoni Moda` bar numbers, curved system brackets, `Cl / Cx / Ag` coloured ribbons, double-barline memory split—high reading comfort, losing dynamic scroll-coupled `tacet`/`tutti` alignment and SVG/WebGL2 scores. | [look.json](11-score/look.json) · [theme.css](11-score/theme.css) · [slots.md](11-score/slots.md) · [PORTING.md](11-score/PORTING.md) · [specimen.png](11-score/specimen.png) |
| `12-nocturne` | Lucubration | keep | `ports with loss` | dark | The sole dark-first identity—indigo mezzotint plate, raking warm lamplight, calm `#15120E` cast-shadow prose wells, flame/moon/slit/phosphor seals—very legible and atmospheric, losing live WebGL2 burr lighting, moving shadows, and beam dust without slots. | [look.json](12-nocturne/look.json) · [theme.css](12-nocturne/theme.css) · [slots.md](12-nocturne/slots.md) · [PORTING.md](12-nocturne/PORTING.md) · [specimen.png](12-nocturne/specimen.png) |
| `07-gloss` | Glossa | maybe | `ports with loss` | light | Quietest and purest type-only option—zero boxes, shadows, or grain, 5-column Talmudic ring spread, Wuxing inks, "person is serif / machine never is", confidence as font weight—sharp and restful, losing Knuth–Plass justification, pagination, eversion, and WebGL2 wood-type Plain. | [look.json](07-gloss/look.json) · [theme.css](07-gloss/theme.css) · [slots.md](07-gloss/slots.md) · [PORTING.md](07-gloss/PORTING.md) · [specimen.png](07-gloss/specimen.png) |
| `09-wildcard` | Selvedge | maybe | `ports with loss` | light | Most vivid departure on the page—dyed-silk hanging hanks, left indigo/raspberry warp strips, right woven selvedge nav, `Jacquard 24` headings, greyscale-safe stitch borders, catenary memory threads—richer than expected as CSS alone, though dynamic hank synthesis and live weft threads require slots. | [look.json](09-wildcard/look.json) · [theme.css](09-wildcard/theme.css) · [slots.md](09-wildcard/slots.md) · [PORTING.md](09-wildcard/PORTING.md) · [specimen.png](09-wildcard/specimen.png) |

All eight packs passed structural validation (exact 5 files each, valid `look.json`, verified local font paths under `design/shared/fonts/`, zero remote URLs, zero references to `design/shell/`, zero console/HTTP errors on capture). All eight look unmistakably like eight different products on the identical DOM in [index.png](index.png).

Every pack landed on `ports with loss`: each identity keeps its palette, typography, greyscale-surviving provenance grammar, epistemic distinction, reading comfort, and signature spatial feel in pure CSS—while gaining easier navigation from a visible shell bar—yet each also depends on canvas/SVG/WebGL2 runtime systems documented in its `slots.md` for its deepest premise.

---

## What was hard

1. **Keeping eight paper-based directions visually distinct on one frozen DOM.** Seven of the eight are light-mode themes (`02-tafel`, `05-machina`, `06-codex`, `07-gloss`, `08-chart`, `09-wildcard`, `11-score`). Avoiding "same layout in eight colourways" required exploiting CSS Grid placement over the shared siblings (`.reader-notes-human`, `.reader-body`, `.reader-notes-agents`), including flipped 3-column spreads (`05-machina`), `display: contents` split outer margins (`07-gloss`, `02-tafel`), vertical edge navigation (`09-wildcard` right selvedge, `11-score` left rehearsal spine), and strong perimeter framing (engraved wheels, Admiralty neat line, stone+leaf, indigo warp).
2. **Expressing data-driven geometry without JS.** Library progress bars, confidence gauges, silk hanks, hairline coastlines, engraved wheel arcs, and margin-to-paragraph alignment had to be built with pure CSS gradients, `clip-path`, `data-*` selectors, and inline SVG data URIs—meaning margin vertical alignment in several themes relies on static offsets tuned to the specimen's five paragraphs rather than measured DOM rects.
3. **Minimal copy vs. original prototype colophons.** `specimen.html` itself has zero taglines or subtitles. However, when reproducing each original prototype faithfully, several extracted `theme.css` files carried short colophon/legend strings via CSS `::before`/`::after` `content:`—most noticeably `08-chart` (`PLATE STIX Two Text · SOUNDINGS left gutter · ...`, `SURVEYED BY I. VARLEY · ...`), `11-score` (`— the chapter, read downward; the book and its parts`, etc.), `02-tafel` (`Erklärung · solid read · dotted unread`, `CORE · BRIGHT FIELD · GROUND FIXED`), `05-machina` (`PLATE D · THE LOCI · DATED, VERBATIM, LEVEL`, etc.), `06-codex`, and `07-gloss`. Phase 2 should move any explanatory colophon text out of CSS `content:` behind an info toggle to honor the owner's minimal-copy rule. (`09-wildcard` added zero long CSS prose.)
4. **Full-page PNG size for procedural film/mezzotint grain.** `12-nocturne/specimen.png` is **24.98 MB** (`3200×12714`) compared to 1.94–3.22 MB for the other seven, solely because the fixed `feTurbulence` mezzotint burr makes lossless PNG compression ineffective across the full-height capture. In [index.html](index.html), `decoding="async"` caused the last two tiles (`Glossa`, `Selvedge`) to miss the initial screenshot until switched to `decoding="sync"` and awaited via `img.decode()`.
5. **Reproducible PowerShell quoting.** Passing inline JSON to `shot.mjs --steps` failed in Windows PowerShell 5.1 (quote stripping) and UTF-8 BOM from `Set-Content -Encoding utf8` broke `JSON.parse`; writing step files via Node without BOM resolved both cleanly.

---

## Anything a subagent could not do (and prototype navigation issues found)

No subagent needed to edit `specimen.html`—all eight packs fit the frozen markup without missing hooks. What pure CSS could not reproduce across the set (detailed file-by-file in each pack's `slots.md`):

- **Computed per-record bodies & charts:** Habitus's stipple morphology (`morph.js`, `morph2.js`, `bodies.js`), Legenda's specimen drawings (`bodies.js`, `fields.js`), Fair Sheet's computed coastal headlands and 32-point motif rose, Paper Engine's turning volvelles and mechanical emblems, TACET's chronological SVG swells/ties, Selvedge's data-driven multi-filament hanks and catenaries, and Lucubration's lamplit canvas stacks (`canvas.lb-cv`).
- **Dynamic reader apparatus & layout engines:** Glossa's Knuth–Plass + Liang hyphenation/pagination (`js/set.js`, `js/page.js`), Legenda's four-hand asemic veiling and decipherment (`js/asemic.js`), Selvedge's live passage-to-margin weft threads, TACET's `Range.getClientRects()` alignment and `tacet`/`reduction`/`tutti` transitions, Paper Engine's scroll-coupled wheel and *Arca* recombinator, and Lucubration's WebGL2 raked `#ground` + DOM `updateWells` cast shadows + drifting `#dust`.
- **Interactive knowledge graphs:** All eight standalone WebGL2/Canvas graph views (represented on the specimen only by the empty 16:10 `.graph-slot`).
- **Real prototype navigation defects observed via live `shot.mjs` drives:**
  - `02-tafel`: retracting bottom scale, no Cabinet search box, opaque in-world labels (*Core*, *Haul*), `Esc` fails to exit `#human-memory` or `#graph`.
  - `05-machina`: no search/list in Theatre, single-click selects rather than opens, returning from Loci via Quadrant resets the open book to *Moby-Dick*, first `Esc` on Graph deselects the star instead of opening the Quadrant.
  - `06-codex`: unlabelled fore-edge swatches, Contents menu hidden behind running head, `Open` button pushed below the fold at `1600×1000`.
  - `07-gloss`: 4–6 px concentric dial ring hit slivers, hidden Library/Memory/Graph affordances, `App.lastPage` overwriting the Reader return path.
  - `08-chart`: diagonal Reader↔Graph wayfinding friction and ambiguous openable-work state in the Library.
  - `09-wildcard`: 7 of 8 selvedge bands unlabelled until hovered; non-anchor works open a `<dialog>` instead of Reader.
  - `11-score`: hover-only spine labels, no search/filter across 92 rotated 19-char titles, Reader scroll resets to `0` returning from Memory.
  - `12-nocturne`: no nav bar/tabs on Reader, unlabelled `2.6 px` bottom-left `#chart` dots, non-clickable margin links.
- **Note on `09-wildcard` `look.json`:** `typography.mono` is `null` because Selvedge intentionally uses no monospace face (`Crimson Pro`, `Jacquard 24`, `Vollkorn`, `Archivo` only).
- **Note on `05-machina` `PORTING.md`:** slightly over the ~700-word guideline at 832 words (`11-score` 726, `07-gloss` 713; others 665–698).

---

## What was not checked

- **Integration with `design/shell/`:** per instructions, `design/shell/` was never read or referenced; Phase 2 must map these `look.json` tokens, `theme.css` selectors, and `slots.md` components onto the shell's actual DOM and theme contract.
- **Responsive widths:** captures were taken only at `1600×1000` (specimens) and `1920×1080` (`index.png`). Behaviour at `1280px`, `1440px`, `2560×1440`, narrow windows, or touch viewports was not tested.
- **Prolonged human reading comfort:** typography metrics (58–68ch, 1.55–1.66 leading, ~19–21px body) and contrast were checked visually from stills, not through hours-long live reading (especially `12-nocturne`'s dark wells and `08-chart`'s buff/shoal flanks).
- **Quantitative greyscale/contrast audit:** provenance greyscale legibility and WCAG contrast ratios were assessed visually against captures and source notes, not re-measured programmatically across every rendered micro-label in `specimen.html` (e.g., CSS-generated pseudo-element text).
- **Dynamic motion, focus states, reduced motion, and keyboard accessibility:** all specimen captures are static resting frames; hover states, focus rings, scroll coupling, and `prefers-reduced-motion` were not exercised on `specimen.html`.
- **Browser compatibility:** tested only in headless Edge (Chromium) via `design/tools/shot.mjs`.


---

## Phase 2 — Porting into `design/shell/`

All eight identities were ported into `design/shell/themes/<id>/{theme.css,theme.js}` and registered in `design/shell/index.html` (8 `<link>` + 8 `<script>` lines only; no edits to `js/*`, `css/shell.css`, the three original themes, or `design/graphs/*`). `10-chroma` was excluded as instructed.

- Theme menu listing all 11 themes: [switcher-02-all-eleven.png](../shell/shots/switcher-02-all-eleven.png)
- Contract/skeleton limitations encountered: [CONTRACT-GAPS.md](CONTRACT-GAPS.md)
- Side-by-side comparison (Phase 1 specimens + Phase 2 shell captures): [index.html](index.html)

### All eleven themes in `design/shell/`

| `id` | Name | Origin | Conditions | Default graph | Day contrast (`--ink` / `--leaf`) | Night contrast (`--ink` / `--leaf`) | Assessment |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `mordant` | Mordant | `04-illuminated` | `day`, `night` | `mordant-plant` | 13.84:1 (`#24201C` / `#F3EDDD`) | 10.96:1 (`#D8C8AC` / `#1C1512`) | existing |
| `zwischenraum` | Zwischenraum | `03-atlas` | `day`, `night` | `atlas-wall` | 13.53:1 (`#1e1c19` / `#ebe5d6`) | 10.12:1 (`#cbc4b4` / `#1a1917`) | existing |
| `proof` | Progressive Proof | `01-dither` | `day`, `night` | `pixelfield` | 12.84:1 (`#22232A` / `#E9E9E3`) | 12.44:1 (`#D4D1C6` / `#0F1014`) | existing |
| `habitus` | Habitus | `02-tafel` | `day`, `night` | `haul` | 14.66:1 (`#1D1C19` / `#EFEEE8`) | 12.20:1 (`#D2CEC0` / `#0C0F12`) | **strong** |
| `engine` | Paper Engine | `05-machina` | `day`, `night` | `engine-planisphere` | 15.96:1 (`#1A1916` / `#F6F4EC`) | 11.99:1 (`#D8D1C0` / `#161513`) | solid (strong look, static mechanics) |
| `legenda` | Legenda | `06-codex` | `day`, `night` | `legenda-bestiary` | 13.97:1 (`#24232B` / `#F3F3EE`) | 11.32:1 (`#D3CCBD` / `#17151C`) | **strong** |
| `glossa` | Glossa | `07-gloss` | `day`, `night` | `glossa-plain` | 15.27:1 (`#1B1A17` / `#F3F0E7`) | 10.86:1 (`#CFC8B8` / `#171614`) | solid (pure type, loses layout engine) |
| `fairsheet` | Fair Sheet | `08-chart` | `day`, `night` | `fairsheet-chart` | 14.35:1 (`#17212B` / `#F3F1E2`) | 10.88:1 (`#D4CEBC` / `#101D27`) | **strong** |
| `selvedge` | Selvedge | `09-wildcard` | `day`, `night` | `selvedge-room` | 14.65:1 (`#1C2030` / `#F3F4F1`) | 11.43:1 (`#D8D6D2` / `#1E1D2B`) | **strong** |
| `tacet` | TACET | `11-score` | `day`, `night` | `tacet-score` | 14.09:1 (`#121419` / `#DDE2E3`) | 13.36:1 (`#E3DFD3` / `#14181F`) | solid (strong look, graph inset gap) |
| `lucubration` | Lucubration | `12-nocturne` | `night`, `day` (night-first) | `lucubration-night` | 14.39:1 (`#1F1D1A` / `#F1EDE4`) | 11.47:1 (`#D3CAB7` / `#15120E`) | **strong** (night boot needs Gap #2) |

All 8 ported themes keep body contrast inside `7.0–16.0` in both day and night, pass zero console/page/HTTP errors across all seven places, respond cleanly to keys `1`–`7`, `Alt+ArrowLeft`, `T`, `D`, `?` (`manifest.reading` shown only in Help), `prefers-reduced-motion: reduce` (`--dur: 0ms`), and `window.alexandria.direct` (`theme.switch` to/from `mordant`, `tokens.tune` accept and refusal below 7:1). Zero standing explanatory copy remains at rest; Phase 1's CSS colophon strings were removed or moved into `manifest.reading`.

---

### Stage D Visual QC fixes applied

Every capture (`72` theme shots + `switcher-02-all-eleven.png`) was inspected at full size via `read_file`. Three defects were caught and fixed before sign-off:

1. **`lucubration-06-discovery.png` (`.conf .bar i` empty):** `lucubration/theme.js` lacked the `.conf` `--c` hydration workaround required by [CONTRACT-GAPS.md](CONTRACT-GAPS.md) #1. Added in `decorate()`; re-shoot verified crisp ~94% luminous moonlight bar beside `confidence 0.94`.
2. **`fairsheet-01-library.png` (compass rose label touch):** `"Keats."` and `"Moby-Dick"` slightly touched on the inner ring. Updated `slots.shelf` to prioritize `ctx.selected` in `byPrio`, widen label collision boxes, and reserve the selected work's fallback box; re-shoot verified zero label overlap (`Moby-Dick`, `Datum`, `Pensées`, `Canti` all clear).
3. **`tacet-07-graph.png` (embedded legend visible):** `11-score/js/graph.js:690` reads `hud=0` from the hash query (`#graph?hud=0`), not `location.search`. Updated `tacet-score` URL to `../directions/11-score/index.html#graph?hud=0`, activating `11-score`'s built-in `.nohud` rule; re-shoot verified the standing `"How to read it truly..."` legend and `.gctl` bar are completely hidden.

---

### Per-theme port notes

#### `habitus` — Habitus (`02-tafel`, default graph: `haul`)
- **Came across:** Stone plate ground with inset cream leaf, cabinet/specimen shelf (`shelf` slot), `Special Elite` carmine hand on right margin, pinned cut-paper agent slips with circular steel pin heads (`clip-path: circle(50%)`), bright/dark memory split, `haul` graph (`state="ready"`), day (`bright field`) and night (`dark field`).
- **Lost to skeleton and why:** Computed per-work stipple morphology (`morph.js`, `morph2.js`, `bodies.js`) and interactive cabinet drawer physics are replaced by static/lightweight plate presentation; top nav replaces `02-tafel`'s retracting bottom scale.
- **Still wrong:** Circular pins rely on `clip-path: circle(50%)` workaround (Gap #8); confidence bar relies on `.conf` hydration (Gap #1). No visible layout defects in `habitus-01` through `09`.
- **Not tested:** Prolonged reading session, dynamic `haul` controls, widths outside `1600×1000` and `1280×800`.

#### `engine` — Paper Engine (`05-machina`, default graph: `engine-planisphere`)
- **Came across:** Engraved copperplate rag paper (`day`) and white-line lantern (`night`), Theatre arc shelf with radial year ticks, black Great Wheel on Reader and gules Great Wheel on Studio (`furniture` slot), Petra Sancta hatch bands, `engine-planisphere` burin graph.
- **Lost to skeleton and why:** Turning volvelles, scroll-driven *Arca* recombinator, and animated escapement mechanisms do not run on the shell's fixed DOM; shell keeps top nav and fixed margin sides (her notes right, agents left), reversing the specimen's experimental margin flip to obey `THEME-CONTRACT.md` §5.
- **Still wrong:** In `engine-01-library.png`, radial tick label `2010` sits directly under *Moby-Dick* (acquired 2011) — minor polish item. Studio scroll progress requires a local passive `.scroller` listener (Gap #5).
- **Not tested:** Scroll-coupled Studio wheel playback in real-time video, widths outside `1600×1000` and `1280×800`, touch/screen-reader interaction.

#### `legenda` — Legenda (`06-codex`, default graph: `legenda-bestiary`)
- **Came across:** Salt-pan white ground (`day`) and `carta nera` (`night lamp`), standing pencil spines + *Piscis fabularis* library shelf, wet blue `Zeyada`+`Alegreya` inner notes, ductus/asemic sigla for agents, tomato-red double-ruled Book IV ledger on Studio, aubergine Book V styling, *Leviathan albus* bestiary graph.
- **Lost to skeleton and why:** Generative four-hand asemic veiling/decipherment (`js/asemic.js`) and live counted bestiary specimen drawings (`bodies.js`, `fields.js`) cannot run inside CSS/`decorate()` alone without duplicating the prototype runtime.
- **Still wrong:** In `legenda-07-graph.png`, `06-codex`'s hidden edge rail leaves a `36px` right dead gutter inside the embedded iframe (Gap #4).
- **Not tested:** Extended reading of wet-blue `Zeyada` notes at long lengths, keyboard focus rings, widths outside `1600×1000` and `1280×800`.

#### `glossa` — Glossa (`07-gloss`, default graph: `glossa-plain`)
- **Came across:** Quietest pure-type ledger — zero shadows or grain, giant drop-initial `M` on Library, razor Talmudic hairlines + `42` + concentric ring icon on Reader, "person is serif / machine never is", confidence mapped to font weight, Eusebian arcade on Discoveries, wood-type-initial `The Plain` graph, night leaf condition.
- **Lost to skeleton and why:** Loses more structural premise than the others: Knuth–Plass justification, Liang hyphenation/pagination (`js/set.js`, `js/page.js`), interactive eversion, and the concentric dial navigation ring are not expressible in the shell's shared scrolling DOM.
- **Still wrong:** Static hairline positioning relative to long scrolling chapters; no visible overlap or contrast failures in `glossa-01` through `09`.
- **Not tested:** Multi-chapter typography fatigue, widths outside `1600×1000` and `1280×800`, dynamic pagination edge cases.

#### `fairsheet` — Fair Sheet (`08-chart`, default graph: `fairsheet-chart`)
- **Came across:** Admiralty double neat line with repeating minute bars (`ornament` slot), 32-point motif compass rose + sounding table (`shelf` slot), flat `STIX Two Text` water, coastal flank washes and bathymetric depth-section strip (`furniture` slot), Admiralty magenta pecked/dotted/dash-dot agent rules, sticky Leadline marigram, Surveyor's Coast 3-lighthouse header, Notice-to-Mariners cross-bearings fix SVG, General Chart graph, navy `night chart`.
- **Lost to skeleton and why:** Live computed coastal headlands and chart panning/zooming inside the reader/library are replaced by static/procedural SVG flanks; Studio's progress cursor needs a local scroll listener (Gap #5).
- **Still wrong:** Compass rose label collision fixed in Stage D (`fairsheet-01-library.png` verified clean). Residual minor note: `shell.css` global `border-radius: 0 !important` requires inline SVG circles for soundings/fixes (Gap #8).
- **Not tested:** Dynamic Find filtering across all 92 rose stations on hover, widths outside `1600×1000` and `1280×800`.

#### `selvedge` — Selvedge (`09-wildcard`, default graph: `selvedge-room`)
- **Came across:** Hanging dyed-silk skeins on iron rod (`shelf` slot), indigo/raspberry warp threads and woven weft picks with silent right selvedge (`ornament`/`furniture`), `Jacquard 24` headings, greyscale-safe stitch borders, horizontal tensioned confidence thread with red knot on Discoveries, loom-dusk night mode, Silk room graph.
- **Lost to skeleton and why:** `09-wildcard`'s vertical right-edge navigation tabs do not come across (navigation stays at top per `THEME-CONTRACT.md` §5, echoed visually as woven thread selvedge). Dynamic multi-filament hank synthesis and live passage-to-margin catenary threads are simplified.
- **Still wrong:** On `selvedge-09-reader-1280.png`, Codex's left-margin card sits close to the left warp column (crisp, zero overlap, minimal breathing room).
- **Not tested:** Touch/narrow viewports under `1280px`, interactive drag/tension motion, screen-reader announcement of woven borders.

#### `tacet` — TACET (`11-score`, default graph: `tacet-score`)
- **Came across:** Cool score paper (`house lights up`) and indigo stage (`house lights down`), boxed rehearsal-mark styling along the top nav bar (replacing the left spine rail per `THEME-CONTRACT.md` §5), 3-column score shelf, curved system brackets + vertical `Cl/Cx/Ag`/Ines ribbons, double-barline memory split, full-score 25-motif graph.
- **Lost to skeleton and why:** Loses left vertical rehearsal spine (`A`–`G` moved into top bar styling), `Range.getClientRects()` live scroll-coupled `tacet`/`reduction`/`tutti` divisi transitions, and full-bleed graph layout.
- **Still wrong:** Embedded legend prose fixed in Stage D (`#graph?hud=0`). However, `11-score`'s CSS still reserves `78px` left and `46px` top (`#stage { inset: var(--head) 0 0 var(--spine); }`) because `js/graph.js` `g.hide` cannot inject inset resets (Gap #4).
- **Not tested:** Dynamic scroll coupling across long chapters, audio/ambient playback inside the embedded `tacet-score` graph, widths outside `1600×1000` and `1280×800`.

#### `lucubration` — Lucubration (`12-nocturne`, default graph: `lucubration-night`)
- **Came across:** Indigo mezzotint plate raked by warm lamplight (`lamp`, night) and limewash north-light glazing bars (`north light`, day), Lambert-shaded lamplit stacks with blackbody afterglow ember hairlines (`shelf` slot), calm `#15120E` flat cast-shadow wells + flame-wick rail (`furniture` slot), moon/slit/phosphor agent seals, `The open night` graph.
- **Lost to skeleton and why:** Live WebGL2 raked `#ground` burr lighting, moving cursor-coupled shadows, and drifting `#dust` beams are replaced by static CSS/SVG layers so the reading well stays quiet and fast.
- **Still wrong:** Confidence bar bug fixed in Stage D (`lucubration-06-discovery.png` verified ~94% fill). However, `AX.boot()` and `AX.setTheme()` still open `lucubration` in `day` (`north light`) unless `?light=night` is passed or toggled with `D` (Gap #2).
- **Not tested:** Initial boot without `&light=night`, prolonged dark-well reading fatigue, software-rendered scroll performance over the fixed mezzotint burr layer, widths outside `1600×1000` and `1280×800`.

---

### Cross-cutting items not tested in Phase 2

- Live `graph.direct` message round-trips against the five standalone graphs (`celestial`, `cloisonne`, `murmuration`, `pixelfield`, `planet`) from within each of the 8 new themes.
- Prolonged human reading fatigue across dark (`lucubration`, night modes) and tinted (`fairsheet`, `tacet`, `habitus`) grounds.
- Viewport widths outside `1600×1000` and `1280×800` (e.g. `1440×900`, `2560×1440`, narrow/mobile, touch).
- Screen readers, full keyboard focus-ring contrast traversal, and cross-browser rendering outside headless Edge (Chromium).
- Live scroll/motion choreography (frame timing, transition feel, `tokens.tune` slider sweeps across all 7 places simultaneously).
