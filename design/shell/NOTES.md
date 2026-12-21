# Alexandria shell — notes

## 1. Wayfinding audit (done first; this is what the skeleton is built from)

Method: cold-loaded each prototype at `#library`, 1600×1000, and tried three newcomer tasks with
`design/tools/shot.mjs --steps`: (a) find a book and open it, (b) go from the reader to my own notes
on that passage and back, (c) find the graph and return to where I was. Captures in `design/archive/shell-audit/`.

**Mordant (04)** — all three tasks done without reading anything.
- Every surface opens with **its name, large, in the same top-left place**, and one plain sentence
  saying what it is ("The bed — eighty-nine books, standing where they were planted"; "The plant —
  everything she has read… seen from above"). You always know where you are.
- **One map, always in the same corner** (the sprig, bottom-left), on every surface.
- The library is **a shelf you can read**: titles on the spines, the selected book's details and
  an "open" action under it, her three manuscripts as labelled blocks beside it.
- The reader is conventional where it matters: one centred column, **her notes on the right at the
  height of the line they belong to**, agents on the left. Position means the same thing everywhere.
- Single letters jump to places, and they are the initials of the places.
- Its own weak points: the place names are still invented ("bed", "roots", "baths", "grafts"), the
  sprig only explains itself on hover, and there is no "back to where I was".

**The confusing ones (01 Progressive Proof, 02 Habitus, 03 Zwischenraum, 05 Paper Engine).** Four
specific causes, each seen in more than one:

1. **Places have invented names, often in another language.** 03: "Tafel B", "Tisch T¹", "File N";
   02: "Haul ×1, Cabinet ×4, Leaf ×40, Bench, Slip, Core, Dark field, Lieferung"; 05: "Theatre, Leaf,
   Fair sheet, Loci, Intelligences, Table, Planisphere". A newcomer cannot tell which word means
   "my notes". (Mordant does this too, but softly, and shows a plain sentence beside it.)
2. **The navigation is drawn sideways, hidden, or both.** 01's collation ladder is rotated text down
   the left edge; 05's quadrant is a 36 px arc that only swings out on `Esc`, its labels on a curve;
   02's stage scale withdraws while reading. You have to discover the navigation before you can use it.
3. **Places and things are mixed in one control.** 03's foot rebate puts the surface letters
   `A B C N T¹ T²` in the same row as thirty discovery numbers; 01's `Esc` goes to a ninth place (the
   imposition sheet) that is not one of the eight; 05's quadrant has two concentric scales, one of
   places and one of objects. Nothing says which kind of thing a control moves you to.
4. **"Back" is not "where I was", and keys change meaning.** 01 `Esc` from the graph lands on the
   sheet, not the library I came from; 03 `Esc` goes to "the Tafel that sent you". `K` is "keep" in
   one surface and a plate or a sort in another (01: `K` pulls the black plate, keeps a summons, and
   stands the shelf by "known"). The library itself defeats task (a) in 01 — 89 untitled dithered
   bars; the cursor starts on a book with no text, and `Enter` opens an empty "shelf record".

What none of them lack: beauty, provenance, a calm text column. The reading pages of 01, 03 and 04
are all good once you are on them. The problem is entirely in getting there and back.

**So the skeleton takes from Mordant:** the place name large in one fixed spot with a plain sentence;
one map in one fixed spot on every surface; a readable shelf with an explicit "open"; her notes right
and agents left. **And fixes what Mordant left:** plain English place names; the map is plain text,
always visible, never rotated; places and things never share a control; a real Back that returns to
the exact place and scroll position; one key table for every surface and every theme.

(Since the audit, the owner asked for less standing text, so the "plain sentence" was dropped. The
place name alone does that job now.)

## 2. Decisions

- **Seven places, plus summoning as an act.** Library, Reader, Studio, Her memory, Agents' memory,
  Discoveries and Graph sit in one row of plain words with keys 1–7, in the same order and the same
  spot in every theme. Summoning is not a place. You ask with `@` from any text, and the answer
  appears in the left margin beside the passage, marked as that agent's. `#summon` only replays one
  saved summons in the reader.
- **Back means where I was.** The shell keeps its own back stack. "Back to Reader · ch. 42" names the
  page it returns to and restores the scroll position. Alt+← works everywhere, including inside the
  graph iframe.
- **Position is identity** (taken from Mordant). Her words are always on the right, the agents'
  always on the left, each at the height of its line. Tethers are solid for hers and dotted for the
  agents'. No theme and no agent may swap the sides.
- **One key table.** One `AX.KEYS` table drives both the key handling and the Help sheet, so a theme
  cannot change what a key does.
- **Help behind one control.** After the owner's note, a surface at rest shows only its content, a
  short title and the navigation. Keys, "whose words" and the theme's own "how to read this" sit
  behind "Help ?" (or `?`). The first visit gets one fading hint. Functional text stays: whose words
  these are, "Arranged by X", and refusals.
- **The themes are real products, not palettes.** Each theme fills three slots (shelf, ornament and
  reader furniture), has a `decorate` hook, and picks a default graph. The skeleton keeps the
  furniture plain, so a theme that fills no slot still works.
- **The agents' hand is a log, not a state.** Each directive is appended and checked against BOUNDS.
  The current state is derived from the log by folding it. That gives step back, revert, holding U
  for "as it was", and named views for almost no code. The 7:1 floor for body text is computed from
  the live colours, not trusted from the request.
- **Graphs are embedded, not re-built.** The directions' own graphs are embedded with their own
  navigation hidden by CSS the shell injects. The five standalone graphs are embedded with
  `?embed=1`. `graph.direct` is forwarded to them by postMessage.

## 3. Tried and dropped

- **A one-line tagline under each title** ("eighty-nine books, by year read"). It was cut on the
  owner's note, together with the rows of key hints and the column subtitles.
- **A hand panel that shrank the page.** It pushed the agents' margin off screen, so the panel now
  lies over the page.
- **Long "chosen by Claude Code" text beside the theme name.** It overflowed the head in Proof. The
  mark is now a dashed underline and an asterisk, and the full words are in the panel.
- **Zwischenraum shelf grouped by each book's first motif.** That gave forty runs of one book each.
  It is now grouped by the top eleven motifs, then "Elsewhere", then "Hers. Unbound.".
- **A dithered fill glyph (▒) for "inferred" in Proof.** Departure Mono does not have it, so the mark
  is now the words "· inferred".

## 4. Second pass (19 Dec 2026)

### The graphs in the shell

The Graph place has one small menu with the graph's name, in the same style as the Theme menu. It
offers the five standalone graphs and the four directions' own graphs. The choice is remembered for
each theme, and the theme's default still applies until she chooses.

The frame (`#graph-host`, `js/graph.js`) is created the first time the Graph place opens. After
that it is only hidden, never reloaded, so coming back is instant. While a graph first loads, only
its name sits faintly on the ground (no spinner, no sentence); the graph fades in when its
`window.graph` is up.

The agents' hand: on the Graph place, "Make this the subject." is the first request. Each agent's
directives come from that graph's **own composer**, called in the same-origin frame, so no verb is
invented:

| Graph | Composer |
|---|---|
| Uranographia | `plan(agent, 'light')` |
| Cloisonné | `requests(agent)` → `light` |
| Murmuration | `compose(agent, 'light')` |
| Pixelfield | `plan(agent, 'isolate')` |
| Planet | `compose('present', agent)` |

The shell sends them as `{type:'graph.direct', list}`. The graph's `graph.directed` reply goes
into the same log as the shell's own directives, refusals in the graph's words. Antigravity's
answer always carries one directive that the graph itself refuses.

| Graph | The three agents differ | Refusal, in its words | Revert all | Hold U | Step back |
|---|---|---|---|---|---|
| Uranographia | yes (subject lifted / chart plate, echoes weighted / violet night under the dome) | "star colour encodes provenance and cannot be changed" | works | works (seen) | works (revert + replay) |
| Cloisonné | yes (evening / noon / night lantern) | "Area encodes relation count and cannot be changed." | works | reply ok | revert + replay |
| Murmuration | yes (6 / 5 / 9 directives; dusk, clear, blue hour) | "Shipwreck and Signal share only 1 relation: too few to fly as a stream" | works | reply ok | revert + replay |
| Pixelfield | yes (mask / three bridges framed / gathered, blueprint) | "ink "gold" is not one of the agent inks…" | works | works (seen: "Original plate") | revert + replay |
| Planet | yes (evening, named range / noon, graticule, measured names / orbit, exaggerated) | "heights are counts of records; no agent may raise or lower land" (its own composer already asks to raise) | works | works (seen: "Untouched") | revert + replay |

What I changed in the graph folders: one listener appended to the end of each `js/main.js` (the
"shell control bridge"), noted in each NOTES.md. It takes `{type:'graph.control', op:'revert' |
'untouched', on}` and calls that graph's own `window.graph.revert()` or its untouched
function: `pristine` in Uranographia, `original` in Pixelfield, `untouched` in the others.
Nothing else in the graphs was touched.

What does not work, or is weak:
- **Step back is coarse.** It reverts the graph, then sends again every list still in force, so the
  arrangement re-animates (Murmuration's takes about 20 s).
- **Murmuration's lists run for 15–25 s.** The log shows "With the graph…" until it answers. If no
  answer comes in 45 s, the entry says "The graph did not answer."
- **The directions' own graphs** (the plant, the wall, the chart, the Haul) take no directions; the
  shell refuses the request in one line.
- **Changing graph drops the arrangement.** The old frame is removed, and its log entries are marked
  "Gone with the graph she left."
- **Same-origin only.** The requests are composed by calling into the frame, so a graph served from
  another origin would get none.

Keys inside the frame: the shell adds a capture-phase key listener to the frame's window (same
origin). 1–7, Alt+←, ?, H and Esc (only when Help or the hand is open) belong to the shell. U goes to
the shell only while an agent change is in force; otherwise it is the graph's own U. Tested by
clicking into the graph and pressing ?, Esc, 5, 7 and Alt+←: each worked, and focus left the hidden
frame.

### The faults from the first pass

- **Mordant night:** now the plate itself. The bench (#100C0A) is dark, the text column is a wiped
  copper plate with a faint lit corner and a copper plate-mark, the type is bone-copper, and the vine
  is bone-coloured.
- **Zwischenraum library:** no sideways scroll. The runs wrap into two rows, and one scale factor
  (found by packing) sizes every spine to fit the wall, from 1280 to 2560.
- **Agents' memory:** redone as an index and one item at a time, like her memory.
  - The index has five groups: Itself, Believes, Testing (with confidence and status), Readings and
    Research.
  - The item sits in a reading column. Its words are in the agent's face with its rule (dashed when
    it is an inference), under a small badge in the agent's mark.
  - It also shows evidence for and against, confidence over time, how it changed its mind, findings
    and sources.
  - Her reply stands on the right.
- **The first saved summons showed twice:** the replay now takes that summons' kept gloss out of the
  margin while it re-enacts it, and keeping it again does not store a second copy.
- **The hand panel:** narrower (380 px), with a Slim mode (272 px, log and controls only). At 1500 px
  and wider, slim mode moves the page over instead of covering her notes.
- **Studio summons with no selection:** it now anchors to the clause the caret stands in, at most
  about twelve words, and marks it.
- **`_audit/`** moved to `design/archive/shell-audit/`, and its references fixed. That folder also
  holds `matrix.mjs`, the size, theme and reduced-motion check.

### Checked

`matrix.mjs` ran 1280×800, 1600×1000 with reduced motion, and 2560×1440, across all three themes
and all eight places. It found no page or console errors.
- **The head overflowed at 1280 in every theme.** It is now tightened below 1500 px: the "Theme"
  word is hidden, the Back label is shorter, and the padding is smaller.
- **Proof's fore-edge covered her notes at 1280.** It is narrower below 1500 px.
- **The one sideways scroller left** is Mordant's bed, which is deliberate: the original's long bed
  of spines.

## 5. Still wrong

- Mordant's bed scrolls sideways (deliberately); the Zwischenraum wall no longer does.
- At 1280 the hand panel, even slim, covers part of her notes; it pushes the page only from 1500 px.
- The graph frames are still heavy (3–9 s the first time); after that they are instant.
- Each theme's reading-page decoration (vine, pinned leaf, fore-edge) is still a sketch of the
  original.
- Hold U on Cloisonné and Murmuration was confirmed only by the graph's reply, not by eye.
- The stamp (bottom left) sits over the corner of the graph.

## 6. The other nine, honestly, as themes over this skeleton

- **Port well:**
  - 07 Glossa, 08 Fair Sheet, 11 TACET and 12 Lucubration. Their identity lives in type, ground and
    marks, which is exactly what a theme gets.
  - Glossa's commentary frame suits the margin slot almost too well.
  - TACET's restraint shows the contract working.
- **Port partly:**
  - 02 Habitus. Its specimens make a fine shelf slot and graph, but much of its character is its own
    stage scale of places, and that goes.
  - 06 Legenda. The legend apparatus fits as furniture; its reading layout does not.
  - 09 Selvedge. The rod becomes a shelf slot, and the rest becomes tokens.
- **Lose their point:**
  - 05 Paper Engine. Its wheel is its navigation, and the contract forbids a theme to replace the
    navigation. What is left would be a palette.
  - 10 Dispersion. It is built on the text itself breaking apart, which a theme may not do to her
    words. It should stay a separate prototype, not become a theme.

## 7. Third pass (19 Dec 2026): eleven themes, the new graph bridge

### The eight contract gaps, closed in the skeleton (workarounds removed from the themes)

| Gap | Skeleton now | Removed from themes |
|---|---|---|
| 1 custom properties | `AX.h` sets `--x` keys in `style` with `setProperty` | `--c` re-hydration in engine, habitus, legenda, glossa, fairsheet, tacet, lucubration |
| 2 night-first | light remembered per theme (`light.<id>`); a theme opens in `conditions[0]` until she chooses | Lucubration now opens at night by itself |
| 3 graph registration | `AX.GRAPHS` and `AX.registerGraph` live in core.js, before any theme; chooser order is computed (five graphs, then each theme's own in theme order) | `registerGraph` + `DOMContentLoaded` + `get graph()` in seven themes |
| 4 inset hook | `css` on a graph entry, injected beside `hide` | TACET `#stage{inset:0}`, Legenda `#leaf{right:0}` (Engine's reviewer added one too) |
| 5 studio progress | Studio calls `P.onProgress` on scroll | Engine's own studio scroll listener |
| 6 swatches | from `swatch.chips` in the manifest | every `.swatch[data-for=…]` rule (shell.css and eight themes) |
| 7 menu at eleven | two-column grid, name and swatch, no tagline, no foot line; arrows preview, Enter keeps, Esc returns | |
| 8 square corners | only form controls are squared (`:where(...)`) | Habitus and Zwischenraum pin heads use `border-radius: 50%`, not `clip-path` |

### Also in the skeleton
- No epithet beside any place title, in any theme; Help shows it ("Library (Mordant: the bed)"). The hand's "Presentation only. Never her words." is in Help.
- Graph bridge: one reply shape only (`applied`, `refused[{index, verb, reason}]`); the refusal-word special cases are gone. Step back uses the graph's own `stepBack`, sent as many times as that graph counts steps for one list (`stepsOf`, measured with `archive/shell-audit/p3/steps.mjs`: Uranographia and Cloisonné 1 per list, Murmuration and Planet 1 per directive, Pixelfield 1 per visual directive applied). Checked with `p3/twostep.mjs`: after two lists and one Step back, the steps left in each graph equal the first list's, in all five. Revert and hold U use `revert` / `untouched`; Help on the Graph place offers the graph's legend (`legend`).
- Hosted: no graph shows its own stamp, log, score or commission any more (`graph-*-hosted.png`); the shell's stamp now stands in the Graph's head row, beside the chooser, not over the graph. The head button no longer repeats "Arranged by …" (the stamp says it once).
- The hand open on the Graph pushes the frame narrower (380 px, 272 slim) instead of covering it.
- Changing graph keeps an arranged graph's frame alive (hidden, up to three); coming back finds the arrangement. A graph nobody arranged is let go silently; only if an arranged one is let go does the log say "Gone with the graph she left."
- A graph whose address follows the light (TACET's `?lights=`) is drawn again when D is pressed, unless arranged.
- `manuscriptsOnShelf: true`: the library strip stops listing her manuscripts a second time (Zwischenraum, Proof, Habitus, TACET, Lucubration).

### Per theme (reviewed at 1280 x 800 and 1600 x 1000, day and night; captures in `archive/shell-audit/p3/review/<id>/`)
- **Mordant, Zwischenraum, Proof**: no new faults; year ticks on Mordant's bed checked against `acquired` (correct). Retook all their shots.
- **Paper Engine**: year labels rebuilt (centred under their own books; the "2010 under Moby-Dick" fault gone); the Planisphere graph re-centred through `css`. Still: the shallow arc is not the original's semicircular theatre; the top of the 1600 shelf is empty; the graph is cut at the bottom.
- **Habitus**: manuscript drawings fit at 1280; doubled manuscript list gone.
- **Legenda**: year/letter ticks fixed (Moby-Dick read as 2010); studio status words no longer wrap. Still: cramped head at 1280; label overlaps inside the Bestiary graph (the direction's own).
- **Glossa**: the meaningless boxed "▬" emblem removed from the reader margin and the head (it was drawn twice).
- **Fair Sheet**: manuscript years (were "2026"), real motifs on the rose, long year labels (Hopkins 1918), depth scales with units, a half-year-off tick; agent triangles off her right-hand rail; unreadable light codes removed; Discoveries labels no longer repeat the list. Still: the General Chart opens off-centre (fault in `directions/08-chart/js/graph.js` `fit()`).
- **Selvedge**: the hanks now fill the library's height; her marks moved from the left rail to the right edge; the meaningless seven-band edge strip removed. Still: hanks read as jars rather than loose silk.
- **TACET**: head fits at 1280; the score graph follows the light; cryptic "Cl/Cx/Ag" band labels removed; graph gutters gone. Still: the Library is a plain list; the original's library *is* the score.
- **Lucubration**: 1280 night margins fixed (agent cards started at x = -11). Still: the open-night graph sits right of centre (the direction shifts it for a hidden key).

### Ranking
- **Ready to show the owner:** Mordant, Zwischenraum, Progressive Proof, Lucubration, Fair Sheet, Glossa, Habitus (small polish only).
- **Another pass:** Legenda (head at 1280, graph labels), Selvedge (the hank drawing), TACET (rebuild the Library as the parts chart, or it has no reason to exist).
- **Lost too much to keep as it is:** Paper Engine. Without the semicircular theatre its library is a sideways strip of boxes; the rest is handsome but generic. Keep only if someone rebuilds that shelf.
- The porting team's suspects: Paper Engine confirmed; TACET recoverable with one rebuilt shelf; Glossa lost little (a type-and-hairline theme ports well) once its stray emblem was gone.

### Tested / not tested
- Tested: smoke (`p3/smoke.mjs`), all 11 themes x 8 places at 1280 for page/console errors, head overflow and epithets (`p3/all.mjs`: 0 errors, no overflow); step back and kept arrangements on all five graphs (`p3/twostep.mjs`); menu arrows/Esc (`p3/menu.mjs`); TACET D redraw.
- Not tested: hold U by eye on Cloisonné and Murmuration in hosted mode; 2560 wide for the eight new themes; reduced motion on the new themes; the legend op by eye in any graph (the button sends it; no reply was checked); keyboard focus order in the new menu with a screen reader.

## 8. Fourth pass (19 Dec 2026): the navigation audit (`design/reviews/shell-navigation.md`)

### Skeleton
- **One history.** Every move is a browser history entry (`history.state.ax`); the shell's Back is `history.back()`, so the browser's Back and the shell's agree, and Back no longer bounces between the last two places. The list lives in sessionStorage (`alexandria.hist`) with each entry's scroll; `?fresh` clears it.
- **Reader and Studio remember** the last text and its scroll (`last.reader`, `last.studio`, `scroll.<id>`); `#reader` with no argument opens what she last read. The head names both ("Reader Phaedrus · 274b–277a") only when it has room.
- **The head fits itself** (`AX.fitHead`, steps `w wr c0 c1 c2 c3 c4`): drop the open-text names, then words to icons, then the theme name to its swatch, then the Back label, then the wordmark. It checks overflow, controls past the edge and neighbours drawn over each other, after fonts load. At 1024: most themes at c1, Zwischenraum c2, Fair Sheet and Lucubration c3 (Back is an arrow).
- **Head comes back** on scrolling up and on focus inside it. A "Skip to the page" control is the first Tab stop.
- **Typing guard:** a burst of printable keys is not shortcuts; T/D/H wait 380 ms. @ with no selection asks about the paragraph at the top of the view.
- **Go to** (G, or the magnifier): works, manuscripts and chapters, texts, her notes, her memory, agents' memory, discoveries, the seven places. Empty: the last answer, then recent places.
- **Theme menu** has Day / Night buttons. **Graph chooser** in two groups (◆ arrangeable, then each theme's own); Esc closes it; arrows move. Help on Graph names the graph. Help no longer prints "null".
- **Revert all** sends `revert` to every graph frame ever directed and still alive, after Step back too.
- **Focus:** one ring from the skeleton (outline + halo, `!important`); Habitus's own rule and Glossa's `outline:none` removed. 28 px minimum on every control. The shelf is one Tab stop (Tabs to Open: 109 → 18); discovery evidence reached in 18 Tabs (was 44), or one Skip.
- **Discoveries:** the book and agents on the left, her words and received words on the right; counts and strengths gone from the list.
- **Library:** arrows pass through her manuscripts when the theme shelves them; Austerlitz says "no text on file" on the strip and "Her passages from this book" in the Reader.
- **Text removed:** "Nothing yet. The interface is as you set it.", "its reading, not hers", revision counts, mark counts in the Reader, word counts on manuscript links, "last edited", branch@head, discovery group counts; Atlas wall's keyword line (`.blab .s`).

### Themes (the seven untouched ones)
- Spine titles set horizontally and rotated (Mordant, Lucubration, Zwischenraum). Mordant and Lucubration shelves fade at a cut edge with "57 more ›", which scrolls on. Glossa and Fair Sheet put manuscripts on the shelf (no double list). Glossa's "M" and "42", Zwischenraum's rotated strip, Proof's column heads, Fair Sheet's "No." column and reader scale removed. Fair Sheet's chart centred (`#field{inset:0}`).

### Still wrong
- Lucubration's night graph sits 170 px right of centre (`directions/12-nocturne/js/graph.js:228`), not fixable from the theme.
- Statistics drawn on canvas stay: the plant's "448 · since 2011", Haul's "SALT · 553", Lucubration's "137 things".
- Revert after Step back: Cloisonné and Pixelfield return to how they opened; Uranographia and Murmuration restore their drawing but keep the camera where the agent left it (theirs to fix); Planet draws nothing in headless capture, so it was not seen.
- Pixelfield throws "hintDismissed is not defined" (`graphs/pixelfield/js/main.js:2570`) when first opened in some runs.
- Uranographia at 1280 x 800: the ring fits but its outer hour numerals (XXIV, I, XXIII) are cut at the bottom edge. The disc is sized inside `graphs/celestial` without counting the numerals, so the fix belongs there (not made).

### Step back = one request (added late in the fourth pass)
- The shell no longer counts a graph's steps (`stepsOf` is gone). One "Step back one" in the hand sends exactly one `graph.control stepBack` to that request's graph (none if the graph refused the whole list), and the log marks the whole request stepped back. Graphs are expected to undo one whole agent request per `stepBack`.
- Checked with `archive/shell-audit/p4/onestep.mjs` (Claude's request, then Codex's, one Step back, then count the steps the graph still holds; expect 1): Uranographia 1, Pixelfield 1 (request-level); Cloisonné 3, Murmuration 11, Planet 13 (still per directive in the files on disk at the time of the run).

## 9. Fifth pass (19 Dec 2026): the round-two review (`design/reviews/shell-navigation-round2.md`)

### Skeleton
- **Names:** `#ask` "Ask an agent", `#theme-btn` "Theme: <name>", `#back` "Back to <destination>"; every head control has a name and a title in every step (checked in the matrix).
- **Head order:** open-text names first, then short tool words ("Ask", "Hand"), then tighter spacing, and only then icons. At 1280 no theme shows icons, after wandering too. Sub-labels are 11.5 px in the place word's ink, never cut.
- **Back** names the book ("Reader · Phaedrus", "Studio · The Unlit Coast") and is never cut; theme `max-width`s on it are overridden.
- **Go to** on a first visit lists the seven places and her four most-marked books.
- **Shelf:** "← → choose · Enter open" inside the focus frame on keyboard focus only.
- **Hand log:** "4 applied, 1 refused" above the graph's refusal.
- **Hold:** release on key up, window blur, tab hidden, any pointer release (the graph frame lets the pointer through while held); the stamp's button is a real press-and-hold, by pointer or by Space/Enter.
- **Austerlitz:** the corpus has no passages or marks for it (`annotationsInCorpus: 0`), so none can be set without inventing text. Its page is now: the title block, "No text on file." as a plain line, her note on the book in the margin like any note, and onward by its four motifs: books she can read, her memories, a discovery each, no repeats.
- **Text:** the Studio word count moved to the page foot; bare confidence numbers removed from the agents' memory index and the reader's agent cards; the confidence history shows a meter beside each value.

### Themes (by an opus subagent, checked)
- Lucubration's night centred and its counts shown only on hover or selection; Mordant's plant and Habitus's Haul counts likewise. All gated on `hud=0` in the direction files; the standalone directions are unchanged (captured before and after).
- Proof's Graph title block smaller, graph starts at y ≈ 117 (was 175). Zwischenraum's hand at 11.5 px, 6.4:1, day and night. Legenda spine titles at least 10 px (fewer cut at 1280; one more cut at 1024). Fair Sheet's Survey column keeps the bar only.

## 10. Sixth pass (20 Dec 2026): the round-three review (`design/reviews/shell-navigation-round3.md`)

### Skeleton
- **Reader and Studio never cut:** `fitReading()` narrows the margins (to 150 px), then the gutters, then the measure whenever the three columns are wider than the page. Before it, every theme cut her notes and the agents' cards at 1024, not only Zwischenraum. Now 0 cut in all eleven at 1024 and 1280 (`archive/shell-audit/p6/cut.mjs`).
- **The open book stays named at 1280 and wider:** two dials, `data-sub` (full, book, none) and `data-head` (w, s1, s2, s3, s4, c1–c4). At 1280+ the book is always shown and the tools give way: short words, tighter spacing, Back naming only the place, no wordmark, and only then icons. With fresh state no theme reaches icons at 1280 (matrix).
- **Find plus arrows:** the arrows step only through the books that match.
- **Stamp:** "See them" and "Hold: as it was" are 28 px buttons; held, it reads "As it was, before any agent · let go to return".
- **Hand:** after Revert all the panel returns to its heading.
- **Text:**
  - Removed: the "Ask them" heading, the Studio chapter count, and "no text on file" on the Library strip (the reader page says it).
  - Shortened: the data drawer is now "Data" (the full wording is its title), and the first discovery group is "New".
  - Kept: "Her note on the book", "confirmed by human", "itself", "found by … · date", "inference", "Kept", "New", confidence beside its meter, chapter status words, and "Codex · reading" (who made it and what kind).

### Themes (by an opus subagent, checked)
- **Zwischenraum:**
  - Every shelf label is 10 px and whole (`short`), wrapping to two or three lines; the tiles changed, not the type.
  - "When acquired" makes a case per year (thin years share one), "author" stretches of the alphabet, "most marked" mark bands.
  - The shelf now scrolls up and down at 1280 and 1024, with the next row peeking under a fade.
  - The paper behind the reader stops short of the window edge.
- **Legenda:** the repeated genus caption in the selected-book panel is gone; "100% READ · 726 PP." stays (that book's own data, shown once).
- **Habitus:** "hers · 80k words" is removed.
- A clicked book that doesn't match Find draws at full strength in Zwischenraum, Legenda and Habitus.

### Still wrong
- **Graph labels:** Legenda's "Fig. n" captions (`directions/06-codex`) and Zwischenraum's numbered wall tiles (`directions/03-atlas`) are drawn by the graph files. At 1024 some wall board names are cut there.
- **Legenda:** shelf titles still cut (9 at 1280, 20 at 1024), and its year labels are 9 px.
- **Uranographia under reduced motion:** extra ring labels after Step back (its maker's).

## 11. Seventh pass (20 Dec 2026): the coordinator's sweep of all eleven themes (`archive/shell-audit/p7/`)

### Skeleton
- **Large monitors:** `--ax-scale` (1 to 1600, 1.167 at 1920×1080, 1.5 at 2560×1440). The reading page zooms by it, and the margin layout and `fitReading` divide by the zoom. Her notes, tethers, the selection bar, @ and `?at=` stay in place at 2560 (`p7/zoomsel.mjs`). The line length is the same at every width (`p7/cpl.mjs`).

### Themes (two opus subagents, checked)
- **Mordant and Lucubration:**
  - No cut titles: 0 of 92 spines at 1024, 1280, 1600, 1920 and 2560, all sorts, day and night (`p7/ml.mjs`, 60 runs).
  - The shelf's wheel, "‹ N earlier" / "N more ›" buttons, year rule and arrows: `p7/mli.mjs`.
  - Everything scales with `--ax-scale`.
  - At night Mordant's agent cards are dark grounds in each agent's colour; the hand, Go to, Help and menus pass 4.5:1 (`p7/panels.mjs`).
- **Large monitors:** Zwischenraum, Proof, Habitus, Glossa and Fair Sheet grow with the screen and fill it at 2560.
  - Proof and Fair Sheet titles wrap instead of ending in "…".
- **Measure:** Zwischenraum 62ch → 68ch and Fair Sheet → 70ch, from about 55 characters per line to 60–67.

### Still wrong
- Habitus and Glossa still scroll at 1920×1080 (89 books do not fit at a readable size); Habitus grows only 1.15 at 2560.
- Studio measure: Mordant about 80 characters per line, Lucubration and Fair Sheet about 53 (the brief named the reader).
- Paragraph numbers are 2.5:1 in every theme (skeleton rule, unchanged this pass).

## 12. Eighth pass (20 Dec 2026): skeleton only

- **Lists that opened half-scrolled:** `AX.restList` in `js/surfaces.js`. Group headings are sticky
  (`css/shell.css`). Her memory, Agents' memory and Discoveries were each opened on the default, a middle
  and the last item, in all eleven themes at 1024, 1280, 1920 and 2560: 396 runs, 0 with a cut top row,
  a hidden selection or a hidden heading (`archive/shell-audit/p8/lists.mjs`). At the very end of a long
  list the list gets one row of extra room below, so a whole row can sit at the top.
- **Paragraph numbers:** the skeleton `.pn` is now opaque `--ink-soft`. Reader contrast at 1280
  (`p8/pn-note.mjs`, day / night):

  | Theme | Day | Night |
  |---|---|---|
  | Mordant | 5.33 | 5.8 |
  | Habitus | 5.5 | 7 |
  | Proof | 4.88 | 5.62 |
  | Zwischenraum | 5.6 | 5.6 |
  | Glossa | 3.42 | 3.87 |
  | Selvedge | 2.18 | 2.78 |
  | Paper Engine | 2.51 | 2.78 |
  | Fair Sheet | 3.87 | 4.58 |
  | Legenda | 2.59 | 3.17 |
  | Lucubration | 2.3 | 2.7 |
  | TACET | none drawn | none drawn |

  The themes below 4.5 set their own `.pn` rule. The Studio draws no paragraph numbers.
- **Her note never cut:** the skeleton lifts any clamp on `.ld-note p.mk-her` and lets `.ld-note` scroll
  inside a short strip. All eleven themes are whole at 1024 and 1280. Zwischenraum's note scrolls inside its
  strip.

## 13. Ninth pass (20 Dec 2026): skeleton faults from theme workers

- **No ellipses on titles or her words:** Agents' memory index (`surfaces.js`) shows whole titles; Reader/Studio glosses (`reader.js`) show her full question and split long agent readings at a sentence/clause boundary via `AX.lead` with an inline `"Read the rest"` / `"Show less"` toggle; `goto.js`, `summon.js` and `shell.css` drop `AX.clip` / `text-overflow: ellipsis` on titles and her words.
- **Sticky list headings:** `.am-index .am-g` top margin removed (`margin-top: 0; padding-top: 20px`), checked across all eleven themes on Her memory, Agents' memory and Discoveries.
- **Readable text at full opacity:** `shell.css` replaces opacity dimming on readable text with `--ink-soft` / `--ground-soft` / `--soft` at `opacity: 1` (keeping opacity for disabled controls, quiet chrome fade, and non-text decoration); measured >= 4.5:1 day and night across Mordant, Glossa, Legenda, Lucubration and Zwischenraum.
- **Her notes in books (`.mi:not(:has(.md))`):** skeleton switches date-less `.mi` rows to `1fr auto` so titles and note counts never collide.
- **Reader tethers clear `.pn`:** left-margin agent tethers (`reader.js`) stop short of `.pn` when there is room and route around `.pn` when the gutter narrows at 1024 px (0 overlaps across all eleven themes).
- **Graphs:** `graph.js` skips ids a theme has already registered (preserving Zwischenraum's fitted wall without needing a property lock); Habitus's Haul gets `.ps { inset: 0 !important; }` and a `hud=0`-gated `postMessage` bridge to the shell's `.graph-sel` card with Open links; TACET, Fair Sheet, Legenda, Lucubration and Paper Engine cards are unhidden/repositioned via registration CSS and direction hash navigation bridges into the shell. Fair Sheet's General Chart passes `?night` dynamically; Glossa's Plain has no URL param or message handler for night and is synced via same-origin `App.setNight`.

## 14. Tenth pass (20 Dec 2026): Intelligent UI first & final-round review fixes

- **Graph Commission, named looks, improvisation, and opt-in turns (`js/graph-looks.js`, `js/graph.js`):**
  - Added a `Commission ▾` popover in `.graph-bar` for the five standalone WebGL graphs (`celestial`, `cloisonne`, `murmuration`, `pixelfield`, `planet`; hidden on all seven direction graphs).
  - Catalogued 30 named whole-image looks (6 per standalone graph, 2 per agent, each a 2–3 word name) grounded in each graph's verified directives, plus `Improvise` composing fresh arrangements in three manners (Claude quiet/bookish, Codex measured/tabular, Antigravity bold/nocturnal) with shell-level safety validation (labels readable, real relationships never hidden/faked, decoration bounded) while passing graph-native refusals through.
  - Added opt-in `Let them take turns` (off by default, disabled under `prefers-reduced-motion`, 25 s interval, stops immediately on any key or pointer movement in the shell or iframe, superseding prior turns so one Step back returns directly to the original).
- **Every place arranged through the hand (`js/hand.js`, `js/surfaces.js`, `js/reader.js`):**
  - Extended `hand.js` with batch Step back, `library.order`, `library.pull` (computed from real `corpus.all.js` data via `AX.computeLibraryPull`, reusing Find's `ctx.matches` dimming path across all eleven themes), Studio `layout.arrange` region `chapters` (`open | folded`), `list.arrange` for Her memory, Agents' memory, and Discoveries, and explicit refusals when her words are targeted or no books match.
- **Asking is the way in (`js/summon.js`):**
  - `@` / `Ask an agent` now opens on every place (left margin on Reader/Studio, floating bar elsewhere) with up to three short place-aware suggestions. Arrangement requests apply through `AX.hand.direct(...)` and answer in one line with `Step back` beside it; literary questions on Reader/Studio continue to answer in prose in the left margin.
- **Final-round independent review fixes (`core.js`, `surfaces.js`, `reader.js`, `graph.js`, `summon.js`, `shell.css`):**
  - Fixed `Enter` hijacking focused controls, `.ask-agents` wrapping at 1024 px, `.pn` glued onto `@` quotes, graph iframe forwarding of `G`/`T`/`D`/`@` (keeping TACET `D` in-shell), Discoveries default selection + displayed-order stepping + `2560×1440` centring, Help close button/outside-click/`1280×800` fit, Mordant night graph sync (`MX.setNight`), Paper Engine Planisphere card visibility + Lucubration opaque bottom-left readout, Studio stray chapter tether, `.graph-sel` double-kind dedup + `Esc` close, and Her notes in books arrow stepping.
