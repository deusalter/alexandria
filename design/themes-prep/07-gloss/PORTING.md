# Porting Report — Glossa (`07-gloss`)

**Verdict:** `ports with loss`

Glossa's visual discipline — flat warm paper (`#F3F0E7`), zero boxes or shadows, Wuxing attribution inks, "a person is a serif; a machine never is" typography, and a Talmudic multi-ring reader spread — transfers onto a shared shell cleanly and even benefits from explicit navigation chrome. Yet much of Glossa's distinctive feel lives in bespoke JavaScript layout, pagination, and eversion engines rather than CSS, so porting it as a pure theme pack keeps its editorial poise while losing its custom typesetting and spatial mechanics.

## Live Test-Drive of `design/directions/07-gloss/index.html`

Driving the prototype cold via `node design/tools/shot.mjs` across the three core journeys exposed both its elegance and real orientation friction:

1. **Finding a book and opening it (`#reader` → `#library` → *Hydriotaphia, Urn-Burial*).**
   A cold open lands directly on `#reader/t-moby-dick-42/1` (Ring III). The word "Library" does not appear anywhere on screen — only the top-left `Moby-Dick · Herman Melville` running head (no link affordance until hovered), the footer hint `0–5 rings`, and the top-right concentric ring dial. Clicking `#dial .rg4` timed out because `.rg3` (`52×32 px`) sits directly atop `.rg4` (`64×40 px`), leaving only a 4–6 px perimeter sliver to hit Rings 4 or 5 (`DESIGN.md` notes larger dial hit targets were deferred). Clicking `#rh-left b` (`Moby-Dick`) or pressing `4` opened `#library/w-moby-dick`. Inside the catalogue, clicking *Hydriotaphia, Urn-Burial* updated the central title page and carved `H` initial, and clicking `Enter open at ch. V, Hydriotaphia, Chapter V` opened `#reader/t-urn-burial-5/1` cleanly.

2. **Going from Reader to her notes / Her Memory and back.**
   No visible link leads from `#reader` to `#human-memory`. Clicking Ines's note `a` on leaf 1 of *Moby-Dick* did nothing (`.nt` itself has a `0×0` box because its `.ln` lines are absolutely positioned; clicking `.nt .ln` stayed on `#reader/t-moby-dick-42/1` since annotation `a-001` has no outbound `links`). Reaching Her Memory required pressing `4` (Library), spotting `Memory` under `The hand` in column 1, clicking it, and opening `#human-memory/h-2019-03-17`. Returning to *Moby-Dick* was where I genuinely got lost: `Esc` cancels only and never navigates; `3` stayed on `#human-memory` (already a page surface); `[` only dimmed Ring III to Ring II; and `4` then `3` jumped back to `#human-memory` because `App.lastPage` had been overwritten on arrival. The only reliable exit back to *Moby-Dick* was `/` leap (`whiteness` → `Enter`) or re-selecting it in the Library.

3. **Finding the Graph ("The Plain") and returning.**
   Nothing on the Reader mentions a graph or "The Plain" unless you hover the outer 4 px edge of `#dial .rg5` or know `5` from `0–5 rings`. Pressing `5` opened `#graph` (`4,000 pages · 14,016 rules · 822 real`, the WebGL2 forme of great letters). Returning was clear once on the Plain: the footer offers `[ the library`, which stepped to `#library`, and `3` returned to `App.lastPage`.

## What Keeps vs. What Is Lost as a Theme

**Keeps well in CSS:** The warm ungrained `#F3F0E7` sheet with zero cards, shadows, rounded corners, or grain reads immediately as Glossa. The five-voice provenance system (`Newsreader` roman justified book, vermilion `Alegreya` italic ragged Ines, lapis `IBM Plex Sans` Claude left, malachite `IBM Plex Mono` Codex right, ochre condensed `Bricolage Grotesque` Antigravity right) translates cleanly via CSS Grid (`display: contents` on `.reader-notes-agents`), survives greyscale, and preserves "nearness is authority." Dotted vs. solid hairlines, Alexandrian critical signs (`÷`, `§`, `‖`, `−`, `I.V.`), ruled confidence bars, and confidence-as-type-weight in agent memory all hold up. Notably, a shared shell header fixes Glossa's biggest discoverability and return-path traps.

**Loses as a CSS-only theme:** Glossa loses its Knuth–Plass total-fit line-breaker, Liang hyphenation, and optical margin protrusion (`js/set.js`, `js/hyph.js`); discrete paginated leaves with two-column waterline footnotes, catchwords, and `60vh` chapter / `92vh` folio numerals; live corpus quotation resolution that re-inks nested quotes (`App.sourceOf`); Antigravity's eyebrow wrapping around whichever outer column is empty; the carved-well catalogue and Canvas-measured SVG initial (`js/library.js`); the 760 ms gloss-to-island eversion swap; and the WebGL2 wood-type-initial Plain (`js/graph.js`).

## Why `ports with loss`

Glossa produces a serene, distinctive, unmistakable reading skin on the frozen specimen, so `should not be a theme` would understate its typographic strength. Yet calling it `ports well` would conceal how much of its identity lives in non-CSS typesetting, pagination, and eversion. It works best as a shell theme paired with the four non-CSS slots listed in `slots.md`.
