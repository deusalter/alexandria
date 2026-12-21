# TACET

*Direction 11 · the score · working title "The Score"*

**Premise.** Alexandria is a full score turned on its side: time always runs *down* the screen, every voice (the book, Ines, Claude Code, Codex, Antigravity, the people who wrote to her) is a *part* — a vertical line with its own articulation — and when she reads, every other part is marked *tacet*.

*Tacet* ("it is silent") is the word printed in an orchestral part when a player has nothing to play for a whole movement. It is the hardest problem of this territory made into the name: the reading column is the one part that is always sounding, and everything else knows how to rest.

---

## 1. The world: one rule, two axes

Every other identity in this exploration arranges Alexandria in space. This one has a single spatial law and keeps it everywhere:

```
            x = PARTS (who)                     the instrumentation, named at the top
   ┌──────┬──────┬───────────────────┬───┬───┬───┐
   │ rehe │ Ines │      THE BOOK      │ Cl│ Cx│ Ag│
   │ arsal│      │  (the principal    │   │   │   │
 y │ marks│  ▌   │   part: the text   │ ⌒ │ : │ ~ │
 = │  [1] │  ▌   │   column, 62 ch)   │ ⌒ │ : │ ~ │
 T │  [2] │      │                    │   │ : │   │
 I │      │  ▌   │                    │   │   │   │
 M │  [3] │      │                    │ ⌒ │   │ ~ │
 E ▼      │      │                    │   │   │   │
   └──────┴──────┴───────────────────┴───┴───┴───┘
           a horizontal line across all parts = SIMULTANEITY (a bar line)
```

- **y is always time.** What *kind* of time depends on the surface, and the left edge always says which: in the Reader and Studio it is *the text's own time* (the order in which it is read or written, so the eye's direction and time's direction are the same thing); in the Library, Human Memory and the Graph it is *her life* (2011 at the top, today at the bottom); in Agent Memory it is *the agent's life* (2 March 2025 to today).
- **x is always parts.** A column is a voice. The part names are set at the head of the score, the way a score names its instruments.
- **A horizontal line is simultaneity.** Anything on the same line happened together, in that surface's time. A *bar line* (hairline across all parts) marks a paragraph in the Reader, a year in the Library and Memory.
- **The present is the bottom.** In every life-time score the last bar line is *today*, 14 December 2026, and it is the only bar line drawn as a double bar. New things enter there.

There are no panels. A surface is a score in a particular format:

| Surface | Score format | y | parts (x) |
|---|---|---|---|
| A · Library | *the full score of her reading life* — 89 books are 89 parts | her life, 1989 → today (pre-archive years collapse into one multi-bar rest) | one column per book, grouped by kind like the families of an orchestra |
| B · Reader | *the reduction* — the book's part with four one-line staves beside it | the chapter | Ines (divided by year), the book, Claude, Codex, Antigravity |
| C · Studio | *her part, being written* | the chapter | the revision roll (nine versions of ch. 7), her sources, the text, the three agents |
| Summon | *a cue* written into an agent's staff | the chapter | as Reader |
| D · Human Memory | *the long score* — sixteen years | her life | her journal, notebooks, dreams, conversations with agents, letters out; and each correspondent as a part of their own |
| E · Agent Memory | *one agent's part, opened* | the agent's life since 2 Mar 2025 | understanding · readings · hypotheses (each its own staff) · research |
| F · Discovery | *a chord* — notes in different parts declared to be one sound | her life | the parts the chord touches |
| G · Graph | *the score of everything* — 3–10k notes | her life | 25 motif clusters as 25 parts |

## 2. Provenance: articulation, face, place, ink

Whose words is told four ways at once, so that any one of them alone is enough (greyscale, colour-blind, small size):

| Voice | Articulation (the mark in its staff) | Face | Place | Ink (day marks / text · night) — round two |
|---|---|---|---|---|
| **The book** | none: the book *is* the staff | Newsreader | the centre column | engraving black `#121419` · `#E3DFD3` |
| **Ines** | *legato* — a solid bar whose length is the span she marked | Alegreya italic | left of the text, always | vermilion `#D23417` / `#A8260D` · `#FF6A43` |
| **Claude Code** | *slur* — an open arc over the span it read (a phrase mark: it says what a passage is *doing*) | Source Serif 4 | first band right of the text | cadmium `#EAA50A` / `#7A5100` · `#F3BB3B` |
| **Codex** | *staccato* — a column of separate dots (it counts) | IBM Plex Mono | second band right | ultramarine `#2443CF` / `#1F3BB8` · `#7D9BFF` |
| **Antigravity** | *glissando* — a wavy line that drifts sideways (it goes elsewhere) | Bricolage Grotesque | third band right | viridian `#00876A` / `#006450` · `#3FCF9E` |
| Correspondents | *tenuto* — a short bar with a cap | Alegreya (roman) | their own parts in Memory | umber `#5B5244` |

Human words are always on the left of the book, machine words always on the right. Ines never shares a staff with a machine.

## 3. Reading comfort: three dynamics (the hardest problem)

Prose is read down a 62-character column; a score is read across. The answer is that **the score is turned so that its time-axis *is* the column**: the vertical extent of every mark in every staff is exactly the vertical extent of the text it belongs to. Nothing ever has to be read across the column, and nothing ever enters it.

The Reader has three dynamic levels, which are the only way the score gives way:

- **Tacet** (`1`) — only the text. The staves are gone. Rehearsal marks remain as faint figures in the gutter.
- **Reduction** (`2`, default) — each part is a single hairline staff beside the column. Where a part has something on a span, its hairline thickens into its articulation for exactly that span. Words appear only for what is being read *now*: a fixed **cue line** at 38 % of the window height (two ticks in the margins, never across the text) and any mark whose span crosses it is *sounding*, so its note is written out beside it. Everything else is a mark and a date. The margins therefore hold at most two or three short notes, always beside the paragraph under the eye.
- **Tutti** (`3`) — the full score: every note in every staff written out at its anchor height, collisions resolved downward, for study rather than reading.

The cue is a function of scroll position, not of time: nothing moves unless she moves the page.

**The measure.** *(Round two:)* Newsreader 21 px / 1.6 at weight 450, column 640 px, measured 67.8 characters per line (round one: Literata 19.5/1.65 on 590 px), ragged right, `text-wrap: pretty`, old-style figures, common ligatures. Day (default): `#121419` on cool score paper `#DDE2E3` (14.1 : 1). Night: `#E3DFD3` on indigo `#121528` (13.6 : 1). Paragraph signal: indent, first paragraph flush. Nothing animates in the column.

**House lights** (`H`) are the light/dark condition: *down* is the dark stage, *up* is the rehearsal room. The score surfaces are designed for both.

## 4. Navigation: rehearsal letters on a spine

*(Round two.)* The seven scores are rehearsal letters A–G placed down a staff that runs the height of the window at the far left: the spine. The current mark is filled and larger; hovering one names it; the staff ends in a double bar under G and the wordmark is set vertically below it. Going from one letter to another is a journey down (or up) the score, not a tab switch: the old score departs, one bar line goes by for every mark crossed (the last a double bar), the new letter enters large, holds a beat and releases, and the new score settles in. Letter keys do the same when no text is being edited. Inside a score, rehearsal *numbers* (boxed figures in the gutter or the margin) are its sections: paragraphs in a chapter, years in a life. `J`/`K` step through them.

Words of the score's own language, used sparingly and consistently: *tacet* (silent), *tutti* (all parts), *cue* (an agent's entry), *divisi* (two agents on one span, playing at once), *fermata* (a bookmark: hold here), *al niente* (fade to nothing: an abandoned hypothesis), *attacca* (go straight on: the transition word).

## 5. The summoning ritual: a cue

1. She selects words in the text (or the line she is writing). A small entry sign appears on each agent staff at that height.
2. She types `@claude` (or `@codex`, `@antigravity`, or two of them: *divisi*) and a question, in a one-line composer that sits in the left margin *at the height of the selection*, in her own face. No docked input box.
3. *(Round two.)* The page re-composes for the entry: her margin rests, the score moves left, and the agent's part opens at reading size beside the span, under the agent's name set large in its own face, held by a system bracket in its colour (not a box: a bracket is what binds a part in a score). It streams at reading speed and **its mark grows downward in its band as it writes**: the length of an answer is visible as duration. Two handles are a true *divisi*: both parts enter on the same beat and play at once, side by side.
4. When it ends, it rests. She can **keep** it (the answer folds to its residue gloss of under forty words, signed, and its slur stays on the span; the full answer travels right, into the agent's memory — a visible transition), **contest** it (a cinnabar bar is drawn against it in her staff: her counter-mark), or **tacet** it (it folds away; a small rest sign records that a cue was given and declined).

## 6. Human memory and agent memory

- **Human memory is written in notes.** The long score: each entry a legato bar at its date in its part, length = its words. *Ties* (curved lines) run down the score from a memory to what it later became — the snow-blind dictation of March 2019 tied to the chapter drafted in February 2021. Selecting a note opens it as a solo column, set exactly like the Reader. Verbatim, unretouched.
- **Agent memory is written in dynamics.** An agent's hypotheses are hairpins: a vertical band whose width at each date is its confidence. Confirmed by her: the band closes into a solid cinnabar bar (her countersign). Rejected: it is cut with a double bar. Abandoned by the agent: *al niente*, it narrows to nothing. Open: it runs on to today. Human memory has no dynamics at all; it does not have confidence, it has words.

## 7. Discovery: a chord

A discovery claims that things in different parts, written years apart, are one sound. The surface is a score in two tempi: her life from 2011 to the day the agents arrived (2 March 2025) above a double bar marked *più mosso*, and the agents' twenty-one months below it, drawn about twelve times larger (the ratio is printed: "time ×12"). Parts, left to right: her manuscripts, her journal and notebooks, letters to her, what she marked in books, then the three agents (whose parts are a multi-bar rest of fourteen years until they arrive).

Each of the 30 discoveries is a **chord** in the finding agent's part, at the date it was heard: stacked noteheads (one per thing joined) with an arpeggio stroke beside it. Select it and the chord **spreads**: every note it joins appears in its own part at the date she touched it (a memory's date; her first mark on a passage; for an unmarked book, the day it came to her shelf; a chapter sits on the chord's own line, "as it stood that day"), and the agent's articulation (slur, staccato, glissando) carries each one down through the years to the line on which it was heard together. Her answers, as signs on the chord: **kept**, a fermata in cinnabar; **contested**, *divisi*, her solid bar sounding against it; **dismissed**, struck through, with her one line kept in the panel. **Unresolved** (new, unanswered) chords are hollow and keep ringing: a dotted line runs from them down to today's double bar until she answers. Keep / contest / dismiss work in the panel (contest and dismiss ask for her one line; Enter signs it) and redraw the chord at once.

## 8. The graph: the score of everything

*(Rebuilt in round two; see "Round two" below for the reasons.)* `makeGraph({ nodes: 5000 })` (or `?n=`, tested at 10,000) laid out in the one law: y is the date the thing entered her archive (exact where the corpus has a date, otherwise spaced evenly inside its year, which the panel says); x is its motif: twenty-five parts, set side by side in order of kinship (a greedy seriation on the real ties they share), each leaning toward the parts it is tied to in the seasons those ties were made, then parting again. There are no gridlines and no axes: years are boxed rehearsal numbers in the margin, the agents' entry is a heavy bar line, today the final double bar, and the part names stand upright at the head of each part so none can run into another.

- **Far**: each part is a solid *stream*, its width linear in what entered it that season (the big season is wide, a quiet one a hairline), layered left to right in the colours of who made it. A layer begins exactly on its first record and the smoothing may not leak backwards; an agent's layer never begins before 2 March 2025, and an agent's undated thing is spaced inside its year from that day. Real records are filled noteheads, cut out of the stream by a rim of ground; generated ones are hollow rings.
- **The strongest ties, written in**: a maker's real ties between two parts come in episodes (a gap of more than fifteen months ends one); the heaviest are written across the score at the median of their dates, as heavy as their count and with the count printed: Ines a beam with stems, the books a beam in ink, Claude a slur, Codex a row of staccato dots, Antigravity a glissando. Ten for Ines, two each for Claude and Antigravity, one each for Codex and the books, none crowding another's bars; fourteen are found at 5,000 notes. An agent's tie is dated no earlier than the agents' entry.
- **Between far and near**: every other pair of parts is one faint *bundle*, as heavy as its real ties (the heaviest 48).
- **Near**: individual ties appear only when both their notes are in view, plus the hovered note's; inferred ties are dashed. The real notes name themselves in their own faces; generated ones are grey and marked ◦.
- **A hub** draws at most forty ties, chosen round-robin across groups of kind × destination part; the panel lists every group with its count and how many are drawn.
- **Enter** on a real note falls into its page (the note widens into the reading leaf and the route changes); on a generated note it answers instead, saying there is no page and moving to its nearest real neighbour.
- **Entering from the Reader** (`G`) opens close on the paragraph's own note, rings it, then pulls back to the middle distance.
- **Ambient** (space, `?ambient=1`): a vermilion playhead descends at nine seconds a year with the page above it filling; nothing is drawn below it, and a written tie draws itself in, from left to right, as it sounds. When the playhead reaches a part's first record, or the agents' entry, the conductor cues it: an ink sweep from the beat in the margin to each part brought in, an accent where it enters, the part named (or the parts counted). Every seven seconds or so a quiet caption quotes the real record the playhead has just reached (a sentence of a journal entry, a letter, a note, a thesis) and rings it.
- `?zoom=far|mid|near`, `?focus=<corpus id>`, `?hud=0` (the score alone).

**The honesty rule**, one sentence printed on the score: *A filled note is a real record, set on the day it entered; a hollow ring is generated, with nothing behind it. A written tie counts real ties only.* Under it, the key gives each maker's hand (beam, slur, staccato, glissando) in its colour, and the last line says that a part sounds from its first record.

## 9. Typography

*(Round two.)*
- Book: **Newsreader** 21/33.6 at weight 450, on a **640 px** column: measured 67.8 characters a line in Moby-Dick ch. 42; 14:1 contrast on the day ground. No other direction uses it, and the wider column is the score's proportion, not a book's.
- Ines: **Alegreya** italic in her margins (15–16 px); her own manuscript in the Studio is **Alegreya 20.5/32**, same 640 px (66 characters a line).
- An answering part opens at reading size: Claude **Source Serif 4** 16.5/26.4 (58.7 characters a line), Codex **IBM Plex Mono** 15, Antigravity **Bricolage Grotesque** 17; each under its name set large in its own face. Margin notes stay 14–14.5 px.
- Score furniture: **Bodoni Moda** bold for rehearsal letters, bar numbers and year numerals (14–17 px, boxed every five years), Bodoni italic for the directions; **IBM Plex Sans** at 13 px minimum, no condensed widths.
- Nothing meant to be read is under 13 px or under 4.5:1 (furniture grey 6.4:1; the agents' text inks 5.3–6.8:1 on day, 7.8–11:1 on night).

## 10. Influences → principles

- **Labanotation** (Laban, 1928): a vertical staff read in time, columns for parts of the body, *the length of a symbol is its duration*. → the turned score; mark length = span.
- **Orchestral full score and reduction**: instruments named at the head, rests, *tacet*, cues printed in another part. → the three dynamics; summons as cue.
- **Cardew, *Treatise***; **Feldman's graph pieces**: rigorous systems of line where the reader learns the grammar. → articulations as provenance, no clefs.
- **Wehinger's listening score for Ligeti's *Artikulation***: colour-coded shapes in time. → one ink per part, never decorative.
- **Piano rolls and train graphs (Marey)**: time-space diagrams where a slope is a speed and coincidences are visible. → the Library and Memory scores.
- **Arpeggio, hairpin, tie, multi-bar rest, fermata** — five signs borrowed for exactly one meaning each (discovery, confidence, consequence, unrecorded years, bookmark).

Refused pastiche: no clefs, no noteheads, no five-line staves, no manuscript-paper texture, no quavers, no audio waveforms, no transport bar, no tracks, no play/pause chrome.

## 11. Refusals

No sidebar, no cards, no chat thread, no docked input, no badges, no glow, no handwriting fonts, no animation in the column, no horizontal timelines. *Round two:* no gridlines and no axes on any surface; no tab bar; no boxed answers.


---

## 12. Unresolved

- **The chapter's own time is order, not clock.** In Reader and Studio y is reading order; years appear only in her roll (16 sub-columns, 2011–2026), which has to be learned.
- **Revision history of chapter 7 is partly inferred** from Codex's account (`cx-i-03`) and the log.
- **Chapters have no creation date** in the corpus, so in Discovery a chapter sits on the chord's own line.
- **No persistence**: her notes, kept cues and answers last for the sitting only.
- See "Round two · still weak" below for the current list.

## 13. How to drive

Open `index.html` through any static server at the repo root (it loads `/design/shared/…`). Default is day ("house lights up"); `H` or the switch at top right toggles night; `?lights=up|down` forces one; `?reduced=1` forces reduced motion.

- **Spine / letters A–G** travel between scores (when not typing). `J`/`K` step bars, notes, hypotheses or chords.
- **Library (A)**: hover a part to read it; click a part or "open … attacca →" to walk into it; `S` orders parts as they entered / by family.
- **Reader (B)**: `1` tacet · `2` reduction · `3` tutti. Select words: a composer opens in the left margin at that height; Enter for her own note, or `@claude`, `@codex`, `@antigravity` and a question to give a cue (two handles = divisi, played at once). The page re-composes around the answering part; when it ends: keep (it flies to the agent's memory and leaves a gloss), contest, or tacet. `G` sends the bar at the cue line into the graph. `#reader?text=t-phaedrus-274` etc. opens the other texts on the stand.
- **Summon**: `#summon` plays s-01 by itself; `?s=s-04`, `?done=1`.
- **Studio (C)**: type anywhere in the chapter; `@` calls a part in; Escape leaves; the strip at left changes chapter.
- **Her memory (D)**: click any note; `?id=h-2019-03-17`.
- **Agents' memory (E)**: `[`/`]` switch agent; `?agent=codex`.
- **Discovery (F)**: click a chord, filter with the chips, answer with keep / contest / dismiss; `?id=d-30`.
- **Graph (G)**: drag, wheel, click a note, `Enter` (or double-click) to open it, `0` whole score, space ambient, `N` afterglow; `?n=10000`, `?zoom=far|mid|near`, `?focus=<corpus id>`, `?ambient=1`, `?hud=0`.


---

## Round two

Round one is archived at `design/archive/round1/directions/11-score/`. The creative director's verdict was that the idea was rigorous and the picture had not caught up: squint and it was a dark analytics dashboard (a tab bar, a scatterplot, bar charts on gridlines, hairline axes, tiny grey labels, one orange accent on near-black). Round two keeps every rule of the world (time runs down; every voice is a part; tacet, reduction and tutti; the paragraph becoming its note in the graph; a discovery as a chord that rings until answered; hypotheses as hairpins; the playhead sounding each note on its true date) and changes how the page is made: **the data decides the score, but the score decides the page.**

### What changed, and why

1. **The page is composed from notation drawn with weight, not plotted on gridlines.** Every gridline and axis is gone, on every surface. Time is carried by the notation itself: boxed rehearsal numbers for years in the margin, multi-bar rests for unrecorded years, heavy bar lines for the agents' entry, the final double bar for today, system brackets binding each paragraph in the Reader's gutter. Parts are coloured *bands* (Ines vermilion, the agents in their three colours), not hairlines. The Library's books swell vermilion where she marked and read them (al niente when abandoned); hypotheses are solid hairpins; the agents' parts in Discovery open as coloured fields when they arrive, with engraved multi-bar rests before. After Cardew's *Treatise* and Feldman: a system the eye learns, at a scale that holds a wall.
2. **Colour and ground.** 12-nocturne owns the dark, so the default is now **house lights up**: cool score paper `#DDE2E3` with saturated coloured notation (after Wadada Leo Smith's Ankhrasmation scores and Wehinger's *Artikulation*), engraving black at 14:1. Night is an indigo stage `#121528` with the inks lit, not a black dashboard.
3. **Navigation is a place.** The tab bar became the rehearsal spine at the left; travelling between letters is a journey through the score (§4).
4. **The agent's answer is a part.** It was a small right-hand column. Now the page makes room: her margin rests, the score shifts, and the agent's part opens at reading size under its name, held by a system bracket in its colour; the mark in its band grows as it writes. Divisi is truly simultaneous (it was sequential).
5. **The graph is a graphic score.** It was five thousand dots in columns over gridlines. Now each motif is a stream that swells and thins with what entered it (Xenakis's arborescences and Feldman's graph paper are the references), layered in the makers' colours; real records are filled noteheads and generated ones hollow rings; aggregates are bundles; a hub is capped at forty ties; ambient captions quote real records (§8).
6. **Legibility.** Nothing meant to be read is under 13 px (86 sizes raised; canvas fonts too) or under 4.5:1; condensed label widths removed; coloured text uses darker text inks separate from the mark inks. The graph's part names stand upright so they cannot collide. Below 1360 px the margins give way before the column does (a media query narrows her margin, the roll and the notes, and drops the overview during divisi).
7. **The Reader and the Studio are told apart without chrome.** The Reader's text sits straight on the score paper, black brackets; the Studio's sits on a lighter leaf with a vermilion top edge, vermilion brackets and bar numbers, her face in the title. Both are told from every other direction by the system brackets and the coloured part bands either side of the column.

### The Musts, answered

1. **Keep the idea alive on the reading page.** *Fixed.* With the chrome cropped off, the Reader is a 640 px column held by heavy system brackets and boxed bar numbers, a vermilion field at left and three coloured bands at right on cool paper; the Studio adds a lighter leaf and vermilion brackets. The margins *behave*: they rest and re-compose when a part answers. No texture behind the words.
2. **Do not share a recipe.** *Fixed.* Newsreader 21/33.6 at 450 on a 640 px measure (67.8 characters a line, 14:1); Alegreya 20.5/32 for her manuscript (66.3); answers 58.7 characters a line at 16.5 px. Anything meant to be read is at least 13 px and 4.5:1 (measured: furniture 6.4:1; text inks 5.3–6.8:1 day, 7.8–11.1:1 night).
3. **Take back something flinched from.** *Fixed.* Round one refused noteheads and coloured notation and kept everything small and dark. Round two takes back colour notation at full saturation on a light ground, noteheads (filled for real records, hollow for generated, in the graph), and scale: the graph's streams, the Library's swells, the large boxed rehearsal letter in travel, the answer's name set at 30 px.
4. **No agent answer in a box.** *Fixed.* The answer has no border: it is a part, bracketed on its left as a score brackets a part, opened at reading size by moving the score.
5. **Transitions are designed moments.** *Fixed.* Three in-betweens in which something from the old surface becomes something on the new: (a) Library → Reader or Studio, the book's part widens and pales into the leaf the text is read on; (b) Reader → Graph, the paragraph contracts into a point and the graph opens close on that paragraph's note, rings it and pulls back; (c) Graph → page, the note widens into the leaf. Plus the travel between rehearsal marks (bar lines go by, the letter holds a beat). All are under 900 ms (travel measured 861 ms including the graph's first mount), interruptible (a new letter finishes the running journey at once) and skipped under `prefers-reduced-motion` or `?reduced=1`. Motion uses the tempers of `design/studies/motion` (settle, depart, critical).
6. **Use the studies.** *Fixed, modestly.* The motion study's tempers are the curves of every transition (`--settle`, `--depart`, `--crit`, `--over` in the CSS), with Codex's stepped temper kept for its marks. I did not use the shader studies: the score is engraved, and a material behind it would be the texture the brief forbids.

**What every graph needs.** Aggregates between far and near: *fixed* (one bundle per pair of parts, weight = real ties). Edges only when both ends are in view, plus hover: *fixed*. Hub ≤ 40 edges grouped and the rest listed: *fixed*. Real versus generated at mark level: *fixed* (filled versus hollow, and grey ◦ labels). Enter on generated answers: *fixed*. Enter from where you were, leave by falling into a page: *fixed*. Ambient captions from real records: *fixed*. `?n=` (10,000 tested), `?zoom=`, `?focus=`, `?ambient=1`, `?hud=0`: *fixed*. The honesty rule in one sentence on the graph: *fixed*. None declined.

**How it was verified.** The tour (`shots/tour.json`, 37 captures, all surfaces, both lights, every graph mode, three transitions caught mid-flight) runs with exit 0 and no console errors. The look–fix loop was run at 1600×1000, 1440×900, 2560×1440 and also 1280×800. Measures were taken in the browser (characters per line counted from line boxes); contrast computed from the CSS variables. Transition time measured in the page.

### The focused pass on the graph

The coordinator's notes after round two, and what was done:

1. **Colour leaked backwards.** Smoothing had swelled the agents' colours from early 2024. Now every layer is clamped at its first record (agents at 2 March 2025), seasons are sampled at their middles, each layer's first day is added as an exact sample, and generated agent notes dated in early 2025 are spaced from the entry onward. Checked at far in both lights: no agent colour above the 2025 bar line, no layer before its first record. The Library's swells start at each book's first entry, and the hairpins at their created date, so they needed no change.
2. **Relations were invisible.** The fourteen strongest real ties are now written between the parts in their makers' hands, colours and weights, with counts (§8). Parts are ordered by kinship and lean toward their partners while the ties are being made, so being joined also shows in the shape of the streams.
3. **Streams were dulled.** They are printed solid (opacity 1 from far, thinning to a wash only near, where the notes must be read), width linear rather than square-root, so the big part dominates and the small ones are hairlines rather than twenty-five near-equal spindles. Real noteheads are cut out of the streams by a rim of ground.
4. **Performed.** In ambient the conductor's sweep cues each entry (§8). New still `13j-graph-ambient-entry.png`; `motion.webm` now ends on the agents' entry.
5. **Small.** The zoom line is short and on its own row ("far: a stream per part; the strongest ties written in"); the head is 198 px so "The blank on the map 267" keeps its number, and the panel moved down to match.

Kept: the near view, the forty-tie cap, Enter's answers, every URL option. Verified: the tour (37 captures) exits 0 with no console errors on every route; heroes and video retaken; far, middle, near, focus and ambient looked at in day and night at 1600×1000 and 1440×900, far at 2560×1440, and `?n=10000` at night.

### Still weak

- **Divisi below 1360 px** is cramped: each answering part is about 180 px wide (about 25 characters a line), readable but not comfortable.
- **The Studio roll** (nine states, this sitting, sources) is laid out in fixed pixels and spills into the gutter below 1360 px.
- **The graph's last two years are crowded.** Every agent record and most written agent ties fall in 2025–26, the bottom fifth of the score at most; at 1440×900 the slur, the staccato and the glissando lie close over the double bar. Time is kept linear on purpose.
- **The written ties are small numbers.** Split into episodes, the strongest Ines ties are 2 to 7 real ties each; they are honest and legible from a distance, but none is as heavy as the 2012 burst of ties the corpus marks as structural, which the score leaves out.
- **The graph's middle distance** still shows many faint bundles when several large parts are in view.
- **Her memory's ties** into her manuscripts still gather into a fan at the lower right.
- **The answer's bracket** is a strong device, but the right-hand agents' notes (readings) still sit in a narrow column when no part is answering.
- **No persistence**, as before.
