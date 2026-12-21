# Porting Report — Habitus (`02-tafel`)

**Verdict: `ports with loss`**

Habitus translates surprisingly cleanly into a pure CSS theme—its lithographic stone ground, inset reading leaf, eight-face provenance system, cut-paper determination slips, solid-vs-dotted epistemic grammar, and bright-field/dark-field split all survive on `specimen.html` with unmistakable character and high reading comfort. It still **ports with loss** because its central premise—that every book, chapter, memory, and hypothesis has a deterministic microscopic body grown from real data—lives entirely in JavaScript (`morph.js`, `morph2.js`, `bodies.js`, `graph.js`). As a shared-shell theme, Habitus is immediately viable and distinctive on CSS alone, provided the shell eventually exposes the four component slots documented in `slots.md`.

---

## Driving the Original Prototype (`index.html`)

To check real navigation and findability before porting, `design/directions/02-tafel/index.html` was driven end-to-end at `1600×1000` via `node design/tools/shot.mjs --steps` across three tasks.

### 1. Finding a book and opening it
Landing on `#library` (*The Cabinet*) presents 92 wordless radiolarians, diatoms, and siphonophores arranged about a vertical axis, numbered `1`–`92` in small oldstyle figures. There is **no search box or text filter** (`input` absent). Unless you already recognize a work by its morphological silhouette, finding *Moby-Dick* requires scanning the 430 px right-hand *Erklärung* ledger (`5 · Melville, Moby-Dick`) or cycling the three sort orders with `S` (*by use*, *as acquired*, *as written*). Clicking a work does not open the reader directly; it first opens the `×10` specimen plate (`#library/w-moby-dick`), where the organism inks in over 840 ms beside six motif-kin. Reaching `#reader/t-moby-dick-42` requires a second step: locating the bordered `"Open the leaf · Chapter 42 · ×40"` button halfway down the right column (or knowing to press `Enter`). Books without anchor texts have no leaf button, which is honest to the corpus but initially feels like a dead end if you click an unquoted title.

### 2. Reader to her notes / memory and back
Within 2.6 seconds of arriving on `#reader/t-moby-dick-42`, the bottom stage scale automatically retracts (`#scale.away`), leaving only millimeter tick marks and a tiny carmine index triangle along the bottom rim. Until you move the pointer into the bottom 64 px (or memorize keys `1`–`8`), navigation labels are invisible. Once revealed, every station uses an in-world naturalist name (`Haul ×1`, `Cabinet ×4`, `Leaf ×40`, `Bench ×40`, `Slip ×100`, `Core`, `Dark field`, `Lieferung`); nothing says "Her memory" until you hover `Core` (`"human memory — key 6"`). Clicking `Core` cleanly mounts `#human-memory` in fixed bright field on *Snow-blind (dictated)*. However, pressing `Esc` from `#human-memory` did nothing (`memory.js` defines no `back()` handler, contradicting the mental model that `Esc` steps back). Returning to the reader required clicking `Leaf ×40` on the bottom scale (or pressing `3`), which restored *The Whiteness of the Whale* at the top of the chapter rather than the prior scroll position.

### 3. Finding the graph and returning
The graph sits at the far left of the bottom scale as `Haul ×1`—discoverable only by hovering (`"everything dredged — key 1"`) or grasping the `×1` objective metaphor. Clicking it shifts the viewport to dark field (`#07090b`) and runs a dramatic 2.6 s *Rise* pullback from `Moby-Dick · ch. 42` into 5,000 specimens. Pressing `Esc` on `#graph` stays on `#graph` (`back()` only dismisses ambient survey, closes an open node card, or refits the slide). Returning to reading requires clicking `Leaf ×40` (or `3`), or clicking a held node and pressing `Enter` for the 720 ms *Descent*.

---

## What Keeps vs. What Loses as a Theme

- **Keeps in pure CSS:** The lithographic stone (`#DDDCD4`) + inset cream leaf (`#EFEEE8`) architecture; calm long-form typography (`Old Standard TT` reader, `Literata` studio, `Special Elite` human notes); greyscale-surviving cut-paper agent slips pinned across the leaf fore-edge (Claude hatched scissor-cut, Codex torn perforated roll, Antigravity Prussian cyanotype); dotted-inference vs. solid-observed rules; bright-field Core vs. fixed dark-field Agent memory; and the ruled *Erklärung* ledger with solid/dotted reading bars. Moving to standard shell labels ("Library", "Reader", "Her memory", "Graph") actually fixes the prototype's main findability friction without diluting the look.
- **Loses without JS slots:** The entire computed-morphology visual language—the 92-body Cabinet, the live *Chaetoceros* paragraph scroll chain in the gutter, the growing Bench siphonophore, the 2011–2026 foraminifer Core scrubber, snapped-spine hypothesis skeletons, live slip-pinning/stacking, and the WebGL2 Haul with its Rise/Descent camera choreography.
