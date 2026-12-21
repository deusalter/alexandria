# Porting Report — Legenda (`06-codex`)

**Verdict: `ports with loss`**

## Empirical Navigation Walkthrough

Testing `design/directions/06-codex/index.html` at `1600×1000` via headless Edge (`node design/tools/shot.mjs --steps`) revealed a cohesive encyclopedia metaphor with real discoverability friction in three core tasks.

### 1. Finding a book and opening it
Landing on `#library` displays 89 millimetre-scaled pencil spines by genus beside *Moby-Dick*'s *Piscis fabularis* plate. Typing `"Inferno"` into `.find` dims 88 spines, highlights *The Divine Comedy: Inferno*, and swaps the `.entry` pane to *Vermis versificus* (coloured to 34%).

**Where you get lost:** At `1600×1000`, the large specimen drawing, taxonomy caption, and Ines's note push the `Open Canto I, "Inferno, Canto I" ⏎` button completely below the fold of `.entry`—only half the progress bar is visible without scrolling `.entry` independently. Clicking the specimen canvas opens the chapter, yet nothing labels the drawing as clickable. On the shelves, spine titles stay asemic until hovered or searched, and only six books carry yellow ribbons marking readable text.

### 2. Going from Reader to Her Memory and back
Inside `#reader/t-moby-dick-42`, the text leaf is serene and legible, and in-margin `SEE` links (for example on *Inferno*'s notes) jump straight to linked entries in Book IV.

**Where you get lost:** Navigating arbitrarily from Reader to Her Memory (`#human-memory`) requires guessing among seven unlabelled colour swatches along the right fore-edge (`#edge .mark`). By default all seven labels sit at `opacity: 0`; distinguishing Book III (`Of Writing`, solid blue) from Book IV (`Of Her Own Words`, ruled blue) demands hovering each swatch individually, and the hovered tooltip overlaps the outer-margin chapter plate. The alternative—clicking `OF READING` in the top-left running head to open the Contents overlay—is not visually signposted as a menu. Returning works cleanly with `Alt+ArrowLeft` (preserving scroll position), whereas clicking the green `Of Reading` fore-edge mark resets `#reader` back to *Moby-Dick* if you were reading another book.

### 3. Finding the Graph and returning
Nowhere in Legenda's chrome does the word "Graph" appear. Finding it requires either hovering down to the bottom cerulean fore-edge mark (`The Folding Plate`), opening the hidden Contents overlay behind the running head, or knowing the keyboard shortcuts (`7` or `g` from a reader paragraph). Once on `#graph`, returning is thoughtfully handled: `graph.js` records the originating route from `LG.state.back` so pressing `Escape` returns cleanly to `#reader/t-moby-dick-42` (though entering via `g` pre-selects the target node, requiring a first `Escape` to deselect and a second `Escape` to return; `Escape` also pushes `#graph` onto the history stack, making a subsequent `Alt+ArrowLeft` jump back into the graph).

## What Keeps and What Loses as a Theme

**What keeps:** Legenda's visual architecture ports cleanly to pure CSS. The cool salt-pan white ground (`#f3f3ee`), lamp-black `Junicode` reading column (~66ch at 20px/1.58), inner-gutter fold shade, vertical hairline margin rule, and right-edge fore-edge bleed marks immediately read as an open encyclopedia leaf. Its greyscale-resilient provenance grammar survives intact: wet Admiralty-blue ink (`Zeyada` lead + `Alegreya` italic) in the inner margin, unboxed outer-margin agent slips distinguished by hand-specific SVG ductus rules, asemic sigla, dark graphite/aubergine body ink, and three distinct typefaces (`Anybody`, `IBM Plex Mono`, `Bricolage Grotesque`). Book IV's tomato-red double-ruled ink ledger separates unmistakably from Book V's dotted-pencil hypotheses and graduated confidence scales, and Library entries keep the "colouring-in means read" spine rule. A shared shell nav also resolves Legenda's biggest usability hurdle—its unlabelled fore-edge tabs and hidden Contents menu.

**What loses:** Pure CSS cannot carry Legenda's conceptual engine. The four-hand generative asemic writing system (`js/asemic.js`)—where unread paragraphs, sealed slips, and distant graph labels stay unreadable until approached or streamed into type—disappears completely. So do the counted biological specimen plates (`js/bodies.js` *Corpus libri*, `js/fields.js` *Corpus campi*), procedural canvas paper tooth (`js/pencil.js`), and carried View Transitions between shelf, reader, and folding plate.

## Why `ports with loss`

Legenda is far too strong typographically and structurally to reject as a theme: even stripped to CSS alone, it delivers one of the calmest, most legible, and most visually original reading spreads in the collection while benefiting from explicit shell navigation. Yet its CSS layer captures only the editorial apparatus and voice grammar, leaving behind the dynamic decipherment and generative bestiary that make the prototype extraordinary unless its four JS slots are wired in.
