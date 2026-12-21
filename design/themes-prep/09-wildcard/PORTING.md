# Porting Report — Selvedge (`09-wildcard`)

**Verdict: `ports with loss`**

## Hands-on navigation walkthrough (`index.html`)

Driving `design/directions/09-wildcard/index.html` through the three core tasks exposed both the craft of the room and where its refusal of standard navigation chrome causes friction:

1. **Finding a book and opening it.** The prototype lands on `#library` with *Moby-Dick* selected along the horizontal rod. Typing `"Urn-Burial"` into `.find input` dimmed 91 of 92 hanks cleanly and focused *Urn-Burial*; clicking `.draw` (`Enter draw aside Chapter V`) carried the silk straight into `#reader` (*Hydriotaphia, Chapter V*). Searching `"Montaigne"` selected *Montaigne, Essays*, whose button read `draw aside its marked passages` and opened a slide-out `<dialog class="leaf">` over `#library` rather than entering `#reader`, because Montaigne has no full anchor text in the corpus. Finding works is fast once you spot the understated `.find` input below the rod, though nothing on the hanks themselves signals which books open a full reading room versus a short passage leaf.
2. **Reader to her notes/memory and back.** This is where a first-time reader gets lost. The right-edge `.selvedge` shows a vertical woven label (`opacity: 1`) *only* for the current route; all seven other destinations render as pale, veiled warp stripes with both `.legend` and `.tag` at `opacity: 0`, and neither `M` (unroll selvedge) nor `1–8` appears in the bottom-left `.directions`. Leaving `#reader` for Her memory therefore requires sweeping the pointer blindly down the right edge until hovering band 5 reveals `5 Her memory`. Once inside `#human-memory` (landing on *2019 · Snow-blind (dictated)*), returning works well: clicking the left-column cross-reference (`Moby-Dick · ch. 42 · ¶26 ↗`) jumps straight back into `#reader` scrolled to the exact passage (`scrollTop: 9077`), and clicking the second selvedge band returns to your prior book and scroll position.
3. **Finding the graph and returning.** From `#reader`, `.directions` explicitly offers `G FIND IN THE ROOM`—note that the interface never uses the word "graph" (calling it "the room" or "The whole cloth"). Clicking it opens `#graph` already zoomed onto the stitch for *Moby-Dick · ch. 42* with the inspector open and an `Enter fall into the page` button, which drops you cleanly back into `#reader`. If you clear the selected stitch or arrive via the unlabelled bottom selvedge band, however, returning again relies on memorizing which dark-indigo stripe is Reader.

## What keeps as a portable theme

Selvedge's visual identity translates into CSS far more strongly than expected for a canvas-heavy wildcard:

- **Palette and reading calm:** Daylight (`#F3F4F1`) with blue-black book ink (`#1C2030`), undressed linen (`#F1EFE8`), cream woven-label paper (`#F5EAD4`), marigold accent (`#E88800`), and saturated dyestuff provenance hues (`#AD174E`, `#096554`, `#214AC1`, `#7737A7`) yield an effortless, high-contrast reading field with zero texture competing behind body prose.
- **Four-voice typography:** `Jacquard 24` mixed-case woven labels, `Crimson Pro` for book prose, sturdy `Vollkorn` for Ines (italic in margins, upright in Studio and Memory), and narrowed `Archivo` (`wdth 90`) for agents create unmistakable voice separation without boxes or cards.
- **Greyscale-surviving provenance and epistemic grammar:** The exact SVG stitch silhouettes (two-ply book, crossing human, Claude loop, Codex square-step, Antigravity zigzag), underline variations, frayed manuscript hem, and taut-versus-slack thread geometry survive monochrome and express fact vs. inference clearly.

## What loses without custom slots

What cannot move into CSS alone is Selvedge's literal thesis that *the cloth is the interface*: procedural multi-filament Canvas 2D hanks encoding live corpus counts, direct-manipulation scrubbing and pull-aside focus on the left warp strip, live SVG weft threads connecting exact text selections to streaming margin visits that physically tighten or kink on verdict, and the WebGL2 silk-room graph.

## Why `ports with loss`

Selvedge deserves to live as a shell theme: even in pure CSS, its woven right-edge selvedge (with always-legible labels fixing the prototype's discoverability gap), stitched marginalia, linen loom frame, and textile colour discipline give Alexandria a wholly distinct, restful literary identity. It earns `ports with loss` rather than `ports well` because its defining tactile physics—live silk weaving, draggable warp navigation, and dynamic tension threads—remain locked behind the four runtime slots documented in `slots.md`.
