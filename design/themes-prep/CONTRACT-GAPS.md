# Shell Contract Gaps (`design/shell/`)

Skeleton and contract limitations encountered while porting the eight themes (`habitus`, `engine`, `legenda`, `glossa`, `fairsheet`, `selvedge`, `tacet`, `lucubration`) into `design/shell/`. Per task rules, the shell skeleton (`js/*`, `css/shell.css`, existing themes, and `design/graphs/*`) was not modified; each item documents the gap, exact location, what the contract or skeleton needs, why, and the local workaround used.

---

## 1. `AX.h` silently drops CSS custom properties in `style` objects

- **Themes affected:** All 8 ported themes (`habitus`, `engine`, `legenda`, `glossa`, `fairsheet`, `selvedge`, `tacet`, `lucubration`).
- **Location:** `design/shell/js/core.js:35` (`Object.assign(el.style, v)`) and `design/shell/js/surfaces.js:255` (`h('div', { class: 'conf', style: { '--c': c } }, ...)`).
- **What it needs:** In `AX.h`, iterate `style` keys and call `el.style.setProperty(prop, val)` for keys starting with `--` (instead of assigning through `Object.assign`).
- **Why:** Chromium ignores custom property assignments made via `Object.assign(el.style, { '--c': 0.94 })`. Every confidence bar (`.conf .bar i`) therefore renders at `0px` wide (or fails opacity/scaling driven by `var(--c)`) unless hydrated manually.
- **Current workaround:** Each theme's `decorate(main, ctx, AX)` parses the numeric value from `.conf` text and calls `cf.style.setProperty('--c', value)`.

## 2. No night-first default for dual-condition themes

- **Themes affected:** `lucubration` (`conditions: ['night', 'day']`).
- **Location:** `design/shell/js/core.js:22` (`light: 'day'`), `core.js:64-65` (`AX.setTheme`), and `core.js:273-277` (`AX.boot`).
- **What it needs:** A manifest field (e.g. `defaultLight: 'night'`), or switching to `t.conditions[0]` on initial boot and on theme switch whenever the user has not explicitly picked a light condition for that theme.
- **Why:** `AX.boot()` defaults `light` to `'day'` when neither `?light=` nor `localStorage` is set, and `AX.setTheme()` keeps `'day'` whenever `'day'` appears anywhere in `t.conditions`. As a result, a night-first identity (`lucubration`, `conditions: ['night', 'day']`) opens in its daylight condition (`north light`) unless `&light=night` is passed or toggled with `D`.
- **Current workaround:** Direct links and captures pass `&light=night` for `lucubration`.

## 3. Theme scripts load before `AX.GRAPHS` exists, and direction graphs are not pre-registered

- **Themes affected:** 7 themes (`engine`, `legenda`, `glossa`, `fairsheet`, `selvedge`, `tacet`, `lucubration`; only `habitus`'s `'haul'` was pre-registered in `js/graph.js`).
- **Location:** `design/shell/index.html` script order and `design/shell/js/graph.js:15-42`.
- **What it needs:** Load `js/graph.js` before `themes/*/theme.js`, or provide an `AX.registerGraph(id, spec)` helper (or queue) that flushes once `AX.GRAPHS` is initialized, and add all direction graph entries in one place.
- **Why:** `AX.GRAPHS` is `undefined` while theme scripts execute at top level, so a theme cannot register its own default direction graph synchronously during `AX.theme({...})`.
- **Current workaround:** Each of the 7 themes defines a `registerGraph()` helper hooked to `DOMContentLoaded` and also invoked lazily inside a `get graph()` getter on its manifest.

## 4. Direction graph `hide` cannot reset layout insets

- **Themes affected:** `tacet` (`11-score`: `#stage { inset: 46px 0 0 78px }`), `legenda` (`06-codex`: `#leaf { right: 36px }`), and any direction whose graph reserves space for a hidden sidebar, rail, or header.
- **Location:** `design/shell/js/graph.js:86` (`st.textContent = g.hide + ' { display: none !important; }';`).
- **What it needs:** An optional `css` string property on `AX.GRAPHS[id]` entries injected into the embedded iframe alongside `g.hide`.
- **Why:** Hiding competing navigation elements with `display: none !important` leaves the direction's CSS inset offsets intact, producing dead gutters around the embedded graph canvas (78 px left / 46 px top on `tacet-07-graph.png`; 36 px right on `legenda-07-graph.png`) without permission to edit `design/directions/`.
- **Current workaround:** Accepted as dead frame margin; `tacet`'s URL was also switched to `#graph?hud=0` so `11-score`'s own `.nohud` rule hides its bottom legend prose.

## 5. Studio surface does not emit `P.onProgress` on scroll

- **Themes affected:** `engine`, `fairsheet`, `lucubration`, and any theme with scroll-coupled `furniture`.
- **Location:** `design/shell/js/reader.js:207` (wires `sc.addEventListener('scroll', ...)` in `reader`) vs. `reader.js:257-314` (`AX.surfaces.studio` omits the listener).
- **What it needs:** Wire the same passive `.scroller` scroll listener calling `P.onProgress(p)` in `AX.surfaces.studio` as in `reader`.
- **Why:** Theme `furniture(el, ctx)` expects `ctx.page.onProgress` to update live reading/writing progress indicators (wheel ticks, depth-section cursor, flame-wick rail) on both Reader and Studio, as described in `THEME-CONTRACT.md` §4.
- **Current workaround:** Themes attach a guarded passive scroll listener to `.scroller` inside `furniture()` when `ctx.surface === 'studio'`.

## 6. Theme menu swatches are hardcoded in `shell.css` for the original 3 themes only

- **Themes affected:** All 8 ported themes.
- **Location:** `design/shell/css/shell.css:63-65` and `design/shell/js/core.js:260`.
- **What it needs:** Render the three swatch chips in `AX.themeMenu()` directly from each theme manifest's `swatch` object (`ground`, `leaf`, `ink`, `accent`) via inline styles (or CSS variables set on `.swatch`).
- **Why:** Every theme manifest already declares `swatch` in `THEME-CONTRACT.md` §1, yet `shell.css` only defines `.swatch[data-for=mordant]`, `zwischenraum`, and `proof`. New themes cannot style their own menu swatch while strictly keeping every CSS selector scoped under `html[data-theme=<id>]` (since the menu lists all themes regardless of which theme is active).
- **Current workaround:** Each new `theme.css` emits an unscoped `.swatch[data-for=<id>]` rule, mildly bending the strict scoping rule in `THEME-CONTRACT.md`.

## 7. `#theme-menu` has no `max-height` or vertical scrolling

- **Themes affected:** All 11 themes together in the switcher.
- **Location:** `design/shell/css/shell.css:58` (`.menu`).
- **What it needs:** Add `max-height: calc(100vh - 64px); overflow-y: auto;` (or a compact two-column layout) on `#theme-menu` / `.menu`.
- **Why:** With 11 themes registered, `#theme-menu` measured `733px` tall (`bottom: 786px` at `1600×1000`), leaving only `14px` of clearance inside an `800px`-tall viewport and clipping off-screen on shorter windows.
- **Current workaround:** Ported themes keep taglines to a single line at `420px` menu width (`58px` per row vs. `74px` for the 3 originals' two-line taglines).

## 8. Global `border-radius: 0 !important` blocks circular micro-marks

- **Themes affected:** `habitus`, `lucubration`, `fairsheet`.
- **Location:** `design/shell/css/shell.css:26` (`* { box-sizing: border-box; border-radius: 0 !important; }`).
- **What it needs:** Either keep the blanket rule documented as intentional in `THEME-CONTRACT.md` §2 (noting `clip-path`/SVG as the approved technique) or scope it away from decorative dot/pin pseudo-elements.
- **Why:** Small physical metaphors — steel pin heads and condenser rings (`habitus`), ember pips (`lucubration`), and circular sounding/fix markers (`fairsheet`) — cannot use `border-radius: 50%`.
- **Current workaround:** Pure-CSS circular marks use `clip-path: circle(50%)`, and plotted markers use inline SVG `<circle>` elements.
