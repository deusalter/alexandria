# Porting Report — Fair Sheet (`08-chart`)

**Verdict: `ports with loss`**

Fair Sheet has one of the clearest, most disciplined visual grammars in Alexandria, and its typographic and provenance system ports cleanly to CSS. Yet its full experience depends on a single-sheet compass spatial model and procedurally engraved data layers. As a CSS theme inside a conventional shell, it stays unmistakably itself and comfortable to read, while losing the live cartographic machinery that makes its premise literal.

---

## Live Navigation Walkthrough (`design/directions/08-chart/index.html`)

I drove the live prototype via `node design/tools/shot.mjs` across all three baseline tasks at 1600×1000 and inspected the captures.

### 1. Finding a book and opening it
Opening `index.html` lands on **Sheet 5 · The Index** (Library): the 32-point motif rose left, *List of the Library* right. Clicking row 2 (*Heart of Darkness*) ruled a graphite bearing line (`199° · 2.5`) and expanded passages and notes, **but offered no way to open the book**—only `take position here P`. Nothing distinguishes the 6 readable anchor works from 83 metadata-only works. Clicking row 1 (*Moby-Dick*) finally showed `open the plan ENTER`, sliding eastward to **Sheet 6 · The Plan** (`#reader/t-moby-dick-42`). Newcomers stumble twice: guessing which works open, and decoding aliases (*Index* = Library, *Plan* = Reader, *Fair Sheet* = Studio).

### 2. Going from Reader to her notes / memory and back
In *The Plan*, Ines's chapter notes sit beside the text in `Alegreya italic`, while her archive lies south (`#adj-s`: `adjoining sheet — THE LEADLINE`). One click slid smoothly to **Sheet 7 · The Leadline** (`#human-memory`), opening on *Snow-blind (dictated)* beside the fathom line and marigram. Returning took one click: because `app.js` remembers `lastMidCol = 2`, `#adj-n` read `adjoining sheet — THE PLAN` and slid straight back to *Moby-Dick, ch. 42*. One route-log quirk appeared: sliding south dropped *Plan · Moby-Dick 42* from the bottom-left route bar (leaving *Index → Leadline*), though `#adj-n` still returned cleanly.

### 3. Finding the Graph and returning
This produced the sharpest wayfinding friction. From *The Plan* (col 2, row 1), **Sheet 2 · The General Chart** (col 1, row 0) sits diagonally northwest and **appears on none of the four edge margins** (which name *Cross-bearings* north, *The Leadline* south, *The Index* west, and `limit of the sheet` east). Without knowing shortcut `2` or the small bottom-right `set a course` (`/`) link, a user must either probe the unlabeled `96×44px` bottom-left numeral grid (`1–7`) or take two compass hops (West to *The Index*, then North to *The General Chart*). Returning from the Graph to Reader hits the same diagonal gap; clicking the route bar returned cleanly, though after four hops earlier labels truncated to `Snow-b…`, `Mo…`, and `Index…`.

---

## What Keeps vs. What Loses as a Theme

**What keeps:**
- **Cartographic frame & reading calm:** Outer margin (`#E6E2D0`), pure-CSS Admiralty double neat line, flat open-water paper (`#F3F1E2`), and outer-flank buff/shoal coastlines create an unmistakable identity while keeping prose completely untextured (`STIX Two Text`, ~62ch, 1.65 leading, 14.4:1 contrast).
- **Greyscale-proof provenance:** Six voices (`STIX Two Text`, `Alegreya`, `Old Standard TT`, `IBM Plex Sans`, `Commit Mono`, `Bricolage Grotesque`), continuous firm rules versus pecked/dotted/dash-dot magenta rules, light-character strips (`Oc. 12s`, `Iso. 4s`, `Fl(2+1) 15s`), and doubt grades (`Rep.`, `P.A.`, `P.D.`, `surveyed, I.V.`) map cleanly onto semantic HTML attributes.
- **Memory separation:** *The Leadline* (firm black, zero magenta) versus *Reports* (pecked magenta `P.D.` vs confirmed firm-black `surveyed, I.V.`) survives intact.

**What loses:**
- **Spatial provenance:** Compass-sliding one continuous sheet north toward agents and south toward her past disappears in a standard top-nav shell—though standard navigation also cures the diagonal dead ends above.
- **Computed engraving:** Annotation-driven coastal headlands, the 32-point motif rose, chapter sounding sections, cocked-hat cross-bearings, light-character streaming cadence, and the WebGL2 General Chart all require JS/SVG/WebGL slots (`slots.md`).

---

## Why `ports with loss`

Fair Sheet is well worth shipping as a theme: its Admiralty visual discipline, six-voice provenance, and reading comfort survive CSS extraction remarkably well, and conventional navigation actually smooths its diagonal friction. It earns **`ports with loss`** because its deepest signatures are procedurally computed cartographic instruments that CSS alone can evoke at the edges but cannot calculate from data.
