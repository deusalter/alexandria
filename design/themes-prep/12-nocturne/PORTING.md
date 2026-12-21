# Porting Report — `12-nocturne` (Lucubration)

**Verdict:** **`ports with loss`**

Lucubration is one of the strongest visual and typographic identities in Alexandria, and its static reading grammar transfers into CSS with remarkable fidelity. Yet its deepest thesis — that *attention itself is a physical light raking an indigo mezzotint plate and casting moving shadows behind text* — lives in WebGL2 shaders, DOM shadow masks, and custom canvas instruments that CSS alone cannot reproduce.

---

## Live Usability Drive (`design/directions/12-nocturne/index.html`)

Driving the prototype at `1600×1000` with `shot.mjs --steps` exposed a sharp split between its atmospheric poise and its real-world findability.

### 1. Finding a book and opening it
Landing on `#reader` shows no navigation bar, tabs, or menu. At the bottom-left sits `#chart`: seven tiny `2.6 px` dots where only the active region (`the desk`) shows a label; the other six sit at `opacity: 0` until hovered. Each SVG `<g class="pt">` wraps both its dot and a bottom `<text y="124">` with a transparent `r="9"` hit circle over the `r="2.6"` dot, making casual clicking finicky unless you notice `THE WHOLE NIGHT N` at the bottom-right.

Pressing `N` (`#overview`) immediately clarifies the spatial map: all seven pools appear with titles, subtitles, and dotted compass paths, and clicking *the stacks* carries the lamp west to `#library`. Once in the stacks, however, **finding a specific book among 89 volumes is genuinely hard**. There is no search or filter field (`hasSearchInput: false`), only three sort toggles (`as she shelved them`, `by author`, `by last lit`). Because spines outside the lamp cone fall into near-black without visible titles, you must sweep or arrow blindly through dark spines. Stepping two books left of *Moby-Dick* landed on *On the Nature of Things*, which has no open button (only `1 passage carried in the archive`); returning to *Moby-Dick* showed a minor label bug (`open  at the desk →`), though `Enter` opened Chapter 42 smoothly via the spine-to-column FLIP transition.

### 2. Going from Reader to Her Memory and back
Inside `#reader`, Ines's marginal notes display cross-references such as `→ journal, 17 Mar 2019 — Snow-blind (dictated)`, which look like links but are plain non-interactive `<div>` elements (`.mn-l`). You cannot click from a note into her memory. Leaving via `#chart` (the south-west dot, or key `5`) arrives cleanly at `#human-memory` (*A long exposure*, opening on *Snow-blind*), where `←`/`→` steps chronologically across the 16-year blackbody spiral. Returning to `#reader` via the center dot (or `2`) worked cleanly and preserved both scroll depth (`~1993 px`) and focused paragraph (`t-moby-dick-42:4`).

### 3. Finding the Graph and returning
Once you know key `8` or the north dot on `#chart`, the Reader ↔ Graph round-trip is the prototype's finest interaction. Pressing `8` from *Moby-Dick* ¶4 flew directly into `#graph` focused on `Moby-Dick · ch. 42 · ¶4` (`t-moby-dick-42:4`, middle zoom, 21 rays drawn at ~127 fps), and pressing `Enter` triggered the dive-back transition directly into *Moby-Dick* at the same paragraph (`scrollTop: 1975`). Without knowing `8` or `N`, though, the graph is just another unlabelled dot.

---

## What Keeps vs. What Loses as a Theme

- **What keeps cleanly in CSS (`theme.css`):** The indigo-dyed plate (`#10132E`) raked by warm lamplight; calm lamp-black `#15120E` cast-shadow wells behind prose; the anti-halation type system (`Literata` 360, `Roboto Serif` `GRAD -30`, `Cormorant Garamond` 500, `Newsreader` italic, `Commit Mono`, `Archivo` `wdth 108`); greyscale-safe voice seals (flame, phase moon, five-bar slit, nine-grain stipple); underlit highlights; blackbody afterglow dates; and clear separation between human and agent memory. A conventional shell navigation bar even *improves* on the unlabelled night-chart dots.
- **What is lost without runtime slots:** The live WebGL2 heightfield shader (`js/ground.js`), moving DOM cast shadows (`updateWells`), beam-lit dust motes, streaming per-agent arrival signatures, the 89-spine Lambert shelf, the 16-year spiral exposure, and the photographic agent-memory light curves.

## Why `ports with loss`

Even stripped of WebGL2, Lucubration remains a deeply comfortable, immediately recognizable dark-first literary theme — far too strong to discard (`should not be a theme`), yet genuinely diminished when its living optics become static CSS gradients and shadows (`ports with loss`). Pairing `theme.css` with the four runtime slots documented in `slots.md` recovers its full optical magic while letting the host shell fix its discoverability gaps.
