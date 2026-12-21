# TACET (`11-score`) — Porting Report

**Verdict: `ports with loss`**

---

## 1. Hands-on navigation test (`design/directions/11-score/index.html`)

Driving the live prototype through the three core journeys showed strong visual craft paired with concrete wayfinding friction:

1. **Finding a book and opening it (`A · The Library` → `B · The Reader`).**
   Opening `index.html` lands on `A · The Library` with 92 vertical parts (89 works, 3 manuscripts), *Moby-Dick* pre-selected in `.libinfo`, and an immediate `open Chapter 42 attacca →` link. Clicking it runs TACET's signature *attacca* transition—the book's line widens into the reading leaf at `#reader?text=t-moby-dick-42`. **Where I got lost:** finding any *other* book is hard. There is no search or filter (`hasSearch: false`), and all 92 titles are rotated 90° into two staggered rows of 13px truncated labels (max 19 chars). Pressing `S` ("by family") adds six brackets, but nothing on the score distinguishes the 6 books with readable anchor texts from 83 metadata-only entries until you hover or click them one by one. (Inside Reader, `.stand` lists all 6 readable texts, though it scrolls out of view.)

2. **Going from Reader to her notes/memory and back (`B` → `D` → `B`).**
   **Where I got lost:** on the left rehearsal spine, all seven surface names (`.rmark .nm`) sit at `opacity: 0` until hovered. A first-time user sees only bare boxed letters `A`–`G` and must hover down the rail to learn that `D` is *Her memory* and `E` is *Agents' memory*. Inside `D · Her memory`, the 12-part vertical score and verbatim `.solo` reading pane are lucid, and `.sties` links directly back to specific paragraphs (`→ Moby-Dick · ch. 42 · ¶26`). **Where state broke:** after scrolling to `scrollTop: 1556` in the Reader, clicking `D` and returning via `B` reset the Reader to `scrollTop: 0` (`js/reader.js` clears scroll whenever `#reader` lacks `at` or `keep`). Unless you return via a paragraph backlink, TACET drops your place.

3. **Finding the graph and returning (`B` → `G` → `B`).**
   This was the cleanest loop. The Reader footer prompts `G to the graph`; pressing `G` contracts the active paragraph into a point and opens `#graph?focus=t-moby-dick-42%3A3` zoomed onto ¶3's note with `open it Enter` in `.ginfo`. Pressing `Enter` widens the note back into Reader at ¶3 (`scrollTop: 316`). However, once you pan away or click a generated hollow-ring note, `.gctl` offers only `ambient`, `afterglow`, and `whole score`—there is no "return to passage" control, leaving you back at the scroll-resetting `B` mark.

---

## 2. What keeps vs. what loses as a CSS theme

**What keeps cleanly in CSS:**
- **Engraving grammar & palette:** Cool ungrained score paper (`#dde2e3`), engraving black (`#121419`, 14.1:1), zero card boxes or gridlines, double final barlines, and accessible provenance inks (`--ines-t`, `--claude-t`, `--codex-t`, `--ag-t`).
- **Greyscale-safe provenance & layout:** The left rehearsal spine; the 3-column Reader with boxed Bodoni Moda bar numbers, 3px system brackets, Newsreader center prose, Ines always left in Alegreya italic with vermilion roll and legato bar, and Claude (Source Serif 4 + slur + dashed inference bracket + crescendo hairpin), Codex (IBM Plex Mono + staccato dots + solid rule), and Antigravity (Bricolage Grotesque + glissando wave) always right in colored bands.
- **Chrome-free surface distinction:** Studio's lighter `#e9ecec` leaf ruled in 6px vermilion with vermilion brackets reads immediately against Reader; Human Memory's continuous vermilion line stays visibly apart from Agent Memory's double-bar-separated dynamic hairpins.

**What loses without TACET's custom JS/SVG/WebGL slots:**
- **Exact span-duration alignment (`y = span`):** Pure CSS cannot measure `Range.getClientRects()` to match each marginal articulation's height to its quoted words.
- **Reading dynamics & recomposing `divisi` answers:** Silencing non-sounding margins outside the 38% cue line (`tacet` / `reduction`) and shifting the score left for reading-size agent answers require `ScoreView` and `Summoner`.
- **Chronological score visualizations:** The Library's Gaussian attention swells, Memory's tie fan, Discovery's two-tempo chords, and the 5,000-note WebGL2/Canvas graphic-score Graph cannot be expressed in CSS.

---

## 3. Verdict

**`ports with loss`.** TACET makes an extraordinarily legible, original portable shell theme: its engraving discipline, cool score paper, rehearsal spine, system brackets, Studio leaf, and musical provenance grammar survive pure CSS remarkably intact. Still, a CSS theme keeps TACET's *engraving language*, not its *time-axis engine*. Recovering its namesake quietude (`tacet` / `reduction`) and score-driven visualizations requires mounting the four slots in `slots.md`—while fixing the prototype's hidden spine labels, missing library search, and lost Reader scroll position on return.
