# Porting Report — Paper Engine (`05-machina`)

**Verdict:** `ports with loss`

Paper Engine is one of the strongest visual and typographic identities in Alexandria, and its reading, provenance, and epistemic grammar survive remarkably well as a pure CSS theme. At the same time, its deepest signature moments are physical paper mechanisms (turning volvelles, scroll-coupled wheels, animated engraved emblems, and a WebGL2 star-plate) that CSS alone can only evoke statically. Porting it as a theme works — and actually improves day-to-day navigation — provided the shell accepts that static engraved geometry replaces turning mechanics unless the four slots in `slots.md` are also mounted.

---

## Live driving test (`design/directions/05-machina/index.html`)

I drove the live prototype interactively via headless Edge (`shot.mjs --steps`) across three core workflows without jumping directly to URLs:

1. **Finding a book and opening it (Plate A — *The Theatre*):**
   The prototype opens on `#library` with no search box, no alphabetical list, and no conventional navigation bar. Eighty-nine books stand radially around a semicircle ordered strictly by acquisition year (`1989`–`2026`), and 19 of the 89 spines are too thin (`< 10.5 px`) to print titles at all (`70/89` titled). Finding a specific book requires either knowing its acquisition year or turning the two concentric motif rings until matching spines rise. Once I located *Hydriotaphia, Urn-Burial* (`w-urn-burial`), a **single click on the spine did not open it** — despite `DESIGN.md` §15 saying *"↵, or a click on a spine, opens the book"*, `library.js` binds single-click only to select and requires a double-click, `Enter`, or clicking `↵ Open Hydriotaphia, Chapter V` in the top-right spandrel card. Clicking that action smoothly flew the spine into `#reader/t-urn-burial-5`.

2. **Reader → Her memory (*The Loci*) → back to Reader:**
   Inside the Leaf there is no visible nav bar — only a 36 px quarter-circle arc labelled `B` in the bottom-left corner and a vertical `Esc · the quadrant` edge hint that fades out after five seconds. Clicking `#q-btn` swung out the Quadrant, and clicking `D · Her memory` opened `#human-memory/h-2019-03-17` (*Snow-blind (dictated)*) cleanly. **Where I got lost:** pressing `Esc` and clicking `B · Reader` to return **silently dropped *Hydriotaphia, Chapter V*** and reset Reader to bare `#reader` (*Moby-Dick*, ch. 42) because `reader.js` defaults missing route args to `t-moby-dick-42` rather than remembering the last open text.

3. **Finding the Graph (*The Planisphere*) and returning:**
   From Reader, `Shift+G` opened an iris directly from the current paragraph into `#graph/t-moby-dick-42:1`, flying onto its star with the left-hand detail card open. **Where I got lost:** pressing `Esc` to reopen the Quadrant and return **did nothing to the Quadrant** — Plate G intercepts the first `Esc` to deselect the active star card (which also dismisses the `↵ Open it where it lives` return link), stranding any user who expects `Esc` to be the universal navigation key until they press `Esc` a second time or spot the tiny `G` corner arc.

---

## What keeps vs. what loses as a portable theme

**Keeps cleanly in CSS (see `specimen.png`):**
- **Color, paper, and calm reading ergonomics:** Warm rag ground (`#EFECE3`), quiet leaf aperture (`#F6F4EC`), intaglio ink (`#1A1916`), `Junicode` 20 px / 1.6 at `560 px` (~62 ch), old-style figures, zero grey fills, zero drop shadows.
- **Greyscale-proof provenance & epistemic grammar:** Flipped 3-column margins (agents left, prose center, Ines right behind a solid `#9A2417` pale rule), Petra Sancta top hatch bands (horizontal azure, dotted or, diagonal vert), three distinct agent typefaces (`IBM Plex Sans`, `IBM Plex Mono`, `IBM Plex Sans Italic`), solid-vs-pecked rules separating recorded fact from inference, hatched confidence gauges, and level Loci vs. pecked Intelligences memory registers.
- **Static copperplate framing:** Concentric wheel crescents peeking outside the Leaf (ink in Reader, gules in Studio), graduated index bar ticks, Theatre tier arc, and double-ruled Planisphere reticle frame.
- **Navigation actually improves:** Putting Paper Engine's engraved index aesthetic on a standard visible shell nav bar solves the hidden-Quadrant discoverability problem, the `Esc` conflict on the Graph, and lost reading position on return.

**Loses without the non-CSS slots (`slots.md`):**
- **Tactile volvelle interaction:** Scroll-coupled wheel rotation, clickable paragraph rim seeking, counter-rotating Llullian letter/chapter rings, and inertial `E.Rotor` detents.
- **Combinatorial querying & live key-cutting:** Turning two motif rings in *The Theatre*, the 38 × 38 *Table* matrix, the `@`-summoning three-agent dial that cuts lettered keys live into prose, the Studio *Arca* sentence-slat recombinator, and animated Prism/Linkage/Orrery mechanisms.
- **The WebGL2 Planisphere:** Polar star-plate rendering, shader-computed burin density hatching, and semantic zoom bundling.

---

## Why `ports with loss`

Paper Engine should **not** be rejected as a theme: even stripped of all JavaScript, its CSS theme produces a uniquely legible, scholarly, unmistakably engraved Alexandria that passes greyscale provenance and reading-comfort tests effortlessly. Yet calling it `ports well` would be dishonest — roughly half of what makes the original prototype feel like a Kircher *paper machine* lives in turning SVG rings, live key-cutting, and WebGL burin hatching. As a CSS theme it is a handsome engraved folio; paired with its `slots.md` components it becomes the full Paper Engine.
