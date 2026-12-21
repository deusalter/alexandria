# Motion studies: how things move in a house of reading

Designer: motion (model `claude-opus-5-5`, see `design/docs/agents/motion.txt`).

Each of the twelve studies asks one question about how Alexandria moves and answers it with the corpus itself: Moby-Dick ¶26, *Urn-Burial*, the Phaedrus, Ines's notes, the agents' memories and *The Unlit Coast*. No study uses placeholder text.

Open `index.html` for the gallery. Every tile is the study itself, resting on its poster frame. A tile plays once when it comes into view and loops while you hover over it, and its compact score follows the playhead. Click a tile to open the study view, which has the stage, the full score, every curve drawn at legible size and the full answer.

## Controls

| | |
|---|---|
| `Space` / click | replay |
| `←` / `→` | step back / forward through the phases (each phase plays to the next boundary and holds) |
| `M` | toggle reduced motion (also follows `prefers-reduced-motion`) |
| `L` | toggle loop |
| `S` | spec overlay (solo mode) |
| `?study=<id>` | study view: stage, score, curves, question and answer |
| `?solo=<id>` | chrome-free stage (what the videos record) |
| `?loop=1` | loop |
| `?speed=0.25` | slow motion (any factor) |
| `?t=<ms>` | a frozen frame at exactly that time (frames are deterministic) |
| `?reduced=1` / `?reduced=0` | force reduced motion on or off |
| `?spec=1` | open the spec overlay in solo |

Every study is a pure function of time. `mount()` builds the scene once and `render(t)` poses it for any `t`. Nothing accumulates between frames, so `?t=` freezes, phase stepping, slow motion and the filmstrips are exact. All movement is `transform` and `opacity`, with a few exceptions: SVG `stroke-dashoffset` for drawn lines, and the `height` of margin boxes in study 12, which are springs on a few elements.

## Motion principles for Alexandria

1. **What moves.** Only what changes owner, place or meaning moves. A selection moves when it becomes a node, an answer when it becomes a memory, a note when it is made, and a margin when it must make room. Chrome never animates for its own sake. Nothing in the app moves just to show that it is alive.
2. **What never moves.** Body text being read never moves. It does not slide, fade, reflow or re-wrap while the eye is in it. The page may dim (01, 09) or recede in contrast (08), but the words stay put. In 07 the text advances only on her command, and the eye is handed to the first unread word. In 08 the sentence being written is the one thing whose contrast never changes.
3. **Motion has a voice.** Each voice keeps its own temperament everywhere, and the curves are the casting:
   - *Ines* follows the hand: `ink` cubic-bezier(.4,.05,.4,1), drawn and typed at human pace.
   - *Claude* reads and then settles: a critically damped spring (`crit`, ζ=1), unhurried and never overshooting.
   - *Codex* measures: `steps(4)`, counters and quantised jumps.
   - *Antigravity* alone overshoots, with a loose spring (ζ=.42) bringing distant things in from off the page.
   - *The system* (graph, camera, chrome) uses `settle` (.16,1,.3,1) for arrivals and `depart` (.5,0,.9,.4) for exits.
4. **How fast.**
   - Things the reader caused answer within 100 ms and finish within 400–800 ms.
   - Travel across the stage takes 700–1100 ms. A page or book takes at most 1.5 s.
   - Anything that must be *read while it arrives* (03, the summons) is paced at reading speed, not network speed. About 4 words a second, with rests at punctuation.
   - Staggers are 11–60 ms per element, with the larger values used when you are meant to notice the order.
5. **Enter / exit asymmetry.**
   - When attention is at stake, leaving is quick and returning is slow. In 08 the world goes in 170 ms. It waits 1.2 s of grace and returns over 2.7 s from the inside out, so a hesitation never makes the room flicker.
   - When information is at stake, the way back is quicker than the way out. In 01 the graph returns faster than it opened. In 09 the page recombines in 460 ms against 720. In 11 zooming out is faster than zooming in. Coming apart is the event, and coming back is housekeeping.
6. **Things travel as themselves.**
   - Glyphs fly as glyphs (01, 06B). A wash condenses into an underline, an anchor and a node (01, 12). The gap between spines becomes the page (06C).
   - Shared elements move by FLIP, measured in place and transformed from where they were.
   - Nothing is swapped for a copy that fades in at its destination.
7. **Relation, not notification.** Discovery (05) announces itself by bringing things into relation: an in-phase brightening, then a common horizon. It never uses a badge, toast or count. Keeping, contesting and dismissing are physical. They stiffen, kink or slacken the line.
8. **Reduced motion.**
   - Under `prefers-reduced-motion` (or `M`, or `?reduced=1`), every spatial move becomes a cut at its temporal midpoint. Every opacity change becomes a 180 ms dissolve centred on the same moment.
   - Typed text, counters and line-drawing keep their order but not their travel.
   - The gallery does not autoplay.
   - The sequence and its meaning survive, and only the travel is removed. This is implemented once, in the engine (`ctx.p` / `ctx.o` in `lib/engine.js`), so no study can forget it.

### The curves

| Name | Definition | Used for |
|---|---|---|
| `settle` | cubic-bezier(.16,1,.3,1) | arrivals, landings, things finding their place |
| `lift` | cubic-bezier(.55,0,.2,1) | peeling, condensing, a thing leaving its surface |
| `depart` | cubic-bezier(.5,0,.9,.4) | exits; accelerates away, never decelerates into nothing |
| `ink` | cubic-bezier(.4,.05,.4,1) | the hand: selections, leaders, underlines |
| `breath` | cubic-bezier(.45,0,.55,1) | opacity; symmetric, invisible as a curve |
| `dusk` | cubic-bezier(.7,0,.3,1) | ground changes (paper ↔ night) |
| `crit` | spring ζ=1, normalised to settle at x=1 | Claude; margins making room; shared-element travel |
| `soft` | spring ζ=.62 | the camera; things with weight |
| `loose` | spring ζ=.42 | Antigravity only |
| `steps4` / `steps8` | steps(n, jump-end) | Codex only |
| `fall` | x² | dismissed things falling home |

The springs are analytic damped oscillators, normalised so that the spring settles at x=1. `lib/ease.js` exports each of them as CSS `linear()` as well, so production CSS can use the same curves.

## Files

- `index.html` is the entry point. It covers the gallery, `?study=`, `?solo=`, `?t=` and the other parameters.
- `lib/engine.js` holds the deterministic clock, the modes, the keys, the tile bridge and the reduced-motion implementation.
- `lib/ease.js` holds the bézier solver, the analytic springs and the named curves.
- `lib/spec.js` draws the motion spec as a score (rows, bars, stagger tails, phases and a live playhead) and as a list of curves.
- `lib/kit.js` holds DOM helpers, the glyph splitter, provenance inks and faces.
- `lib/gallery.js` builds the gallery.
- `css/motion.css` holds the styles.
- `studies/NN-*.js` contains one module per study. Each declares `{id, title, question, answer, duration, frames, phases, spec, css, mount}`.
- `shots/<id>.webm` is a recording of each study (`?solo=<id>&loop=1`).
- `shots/<id>-N.png` are key frames rendered frozen at the study's `frames` times.
- `meta.json` is the gallery manifest for the design review.
- `tools/capture.mjs [ids…] [--video] [--sheet <dir>] [--reduced]` renders the filmstrips, videos and contact sheets.
- `tools/build-meta.mjs` regenerates `meta.json` and the spec tables below from the study modules.

## Studies and their specs

The tables are generated from the modules by `tools/build-meta.mjs`. Times are measured from the start of the study.

<!-- specs:start -->
### 01 · Passage → node

**When a sentence is sent to the graph, what travels?**

The glyphs themselves. The selected words peel up from their middle and fly as one rigid word-shape to become the node’s label. The highlight condenses into the node point, and the graph opens as an iris from where the node will be. The page only dims; it never moves. The way back is quicker, and the glyphs land before the page returns.

Duration 8.2 s · ground: paper · phases: rest @ 0 ms, select @ 260 ms, peel @ 960 ms, fly @ 1.33 s, assemble @ 2.45 s, return @ 5.5 s, page @ 6.46 s · [study](index.html?study=passage-node) · [solo](index.html?solo=passage-node) · [video](shots/passage-node.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Selection wash sweeps | 260 ms | 520 ms |  | `cubic-bezier(.4,.05,.4,1)` | human | left to right, in reading direction |
| Glyphs peel up | 960 ms | 520 ms | 11 ms × 17 | `cubic-bezier(.55,0,.2,1)` |  | from the phrase’s centre outward, 7 px rise and ×1.08; a cloth picked up by its middle |
| Page text dims (never moves) | 940 ms | 460 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Field opens as an iris | 1.12 s | 1.15 s |  | `cubic-bezier(.16,1,.3,1)` |  | a circle from the node point; each glyph changes ink as the edge passes it |
| Word-shape flies to label | 1.33 s | 820 ms |  | `cubic-bezier(.16,1,.3,1)` |  | rigid: one arc for the whole phrase, scale 1.08 → 0.76, so it stays readable in flight |
| Highlight condenses to node | 1.98 s | 480 ms |  | `cubic-bezier(.55,0,.2,1)` |  |  |
| Node point | 2.18 s | 520 ms |  | `spring ζ=1.00` |  |  |
| Neighbours, by date | 2.45 s | 560 ms | 115 ms × 7 | `cubic-bezier(.4,.05,.4,1)` |  | edges grow out from the node; marks land on the critically damped spring; labels 120 ms after |
| Neighbours withdraw | 5.5 s | 340 ms |  | `cubic-bezier(.5,0,.9,.4)` |  | all at once, because nobody needs to watch an exit |
| Glyphs return | 5.68 s | 860 ms |  | `cubic-bezier(.16,1,.3,1)` |  |  |
| Iris closes | 5.65 s | 860 ms |  | `cubic-bezier(.55,0,.2,1)` |  |  |
| Page returns around them | 6.46 s | 480 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Margin keeps a mark | 6.8 s | 480 ms |  | `spring ζ=1.00` | human |  |

### 02 · The summons — three arrivals

**How does each agent arrive at the exact place it was called, without a panel?**

Each arrives in its own manner, and the manner is its temperament. Claude reads the sentence first, at reading pace, on a critically damped curve. Codex measures it in quantised steps and counts. Antigravity swings distant things in from beyond the page on a loose spring and ties them to the phrase. All three answer in the margin beside the sentence, never in a panel.

Duration 15.2 s · ground: paper · phases: Claude Code @ 0 ms, Codex @ 5 s, Antigravity @ 9.6 s · [study](index.html?study=summons) · [solo](index.html?solo=summons) · [video](shots/summons.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Her prompt is typed | 400 ms | 1.9 s |  | `linear` | human | 30 ms a character; the handle is recognised 90 ms after its last letter |
| Handle takes the agent’s ink | 700 ms | 240 ms |  | `cubic-bezier(.45,0,.55,1)` | claude |  |
| Claude: reading underline | 790 ms | 1.15 s |  | `linear` | claude | per word: 40 ms + 16 ms a letter; 110 ms rest after punctuation |
| Claude: margin rule grows | 1.95 s | 560 ms |  | `spring ζ=1.00` | claude |  |
| Claude: first sentence develops | 2.55 s | 700 ms | 140 ms × 3 | `cubic-bezier(.45,0,.55,1)` | claude |  |
| Codex: marks jump to the sentence | 5.62 s | 420 ms |  | `steps(4, jump-end)` | codex | four discrete steps, no easing |
| Codex: words numbered | 6.08 s | 35 ms | 35 ms × 16 | `linear` | codex | a metronome: exactly 35 ms a word |
| Codex: count steps to 41 | 6.7 s | 640 ms |  | `steps(8, jump-end)` | codex |  |
| Antigravity: satellites swing in | 10.58 s | 1.1 s | 150 ms × 3 | `spring ζ=0.42` | antigravity | from beyond the right edge on arcs; ζ = 0.42, the only overshoot in the system |
| Antigravity: threads tie them | 11.65 s | 600 ms | 120 ms × 3 | `cubic-bezier(.4,.05,.4,1)` | antigravity |  |
| Take dissolves | 4.7 s | 300 ms |  | `cubic-bezier(.5,0,.9,.4)` |  |  |

### 03 · The answer forming

**What can replace token-by-token typing, so that a reader can follow an answer while it is still arriving?**

Any form in which the layout is decided before the ink arrives, and the eye is never asked to read a half-made word. Developing and coarse-to-fine are calm to watch. Setting by the line is the most legible. Marks-then-letters shows how much is coming and lets the reveal run at reading pace, however bursty the stream.

Duration 9.2 s · ground: night · phases: summoned @ 0 ms, stream @ 500 ms, complete @ 5.4 s, reset @ 8.6 s · [study](index.html?study=answer) · [solo](index.html?solo=answer) · [video](shots/answer.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Token stream (shared) | 500 ms | 5 s |  | `linear` |  | bursts of 1–4 words every 40–100 ms (about 35 words a second); 150 ms rests at sentence ends; identical in all four |
| A · word develops | 500 ms | 900 ms | 36 ms × 127 | `cubic-bezier(.45,0,.55,1)` | claude | each word comes up out of the tray: blur 4 → 0 px, sepia latent ink to final ink, 900 ms from its arrival; the front is three lines deep and soft |
| B · line set | 900 ms | 280 ms | 360 ms × 13 | `cubic-bezier(.16,1,.3,1)` | claude | a line is shown only when it is complete; until then a composing rule lengthens beneath it. Nothing half-formed is ever in front of the eye |
| C · mark lands | 500 ms | 140 ms | 36 ms × 127 | `cubic-bezier(.16,1,.3,1)` | claude |  |
| C · letters condense | 680 ms | 260 ms | 48 ms × 127 | `cubic-bezier(.45,0,.55,1)` | claude | tokens land as marks the length of their words (you see how much is coming); letters condense out of them at a steady reading pace, 21 words a second, never ahead of arrival |
| D · seven grades | 500 ms | 720 ms | 36 ms × 127 | `steps(8, jump-end)` | claude | each word steps through seven grades of Redaction, the same metrics at every grade, so nothing reflows |
| All four clear | 8.6 s | 500 ms |  | `cubic-bezier(.5,0,.9,.4)` |  |  |

### 04 · Residue

**When an exchange ends, what stays on the page, what leaves, and where does it go?**

A copy of the whole answer peels off and travels to Claude’s memory, where it is filed as two slips, an interpretation and a research question. The answer on the page folds down to the height of the sentence it was about and opens again as a gloss of under forty words. Her cross-references are drawn last.

Duration 7.8 s · ground: paper · phases: answer @ 0 ms, copy @ 900 ms, fold @ 1.05 s, gloss @ 1.9 s, filed @ 2.5 s, refs @ 2.9 s, reset @ 7 s · [study](index.html?study=residue) · [solo](index.html?solo=residue) · [video](shots/residue.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Copy peels off the answer | 900 ms | 380 ms |  | `cubic-bezier(.55,0,.2,1)` | claude | 6 px down-right: a sheet lifted from a sheet |
| Copy shrinks and travels to memory | 1.25 s | 1.15 s |  | `cubic-bezier(.16,1,.3,1)` | claude | one arc; scale 1 → 0.2, so the text is still visibly text in flight |
| Answer folds to its sentence | 1.05 s | 800 ms |  | `cubic-bezier(.55,0,.2,1)` |  | scaleY toward the anchor line, ink fading as it folds |
| Gloss unfolds in place | 1.9 s | 700 ms |  | `spring ζ=1.00` | claude |  |
| Memory makes room | 1.95 s | 600 ms | 40 ms × 5 | `spring ζ=1.00` |  | the slips already there move one place along before the copy lands |
| Copy files as two slips | 2.5 s | 520 ms |  | `spring ζ=1.00` | claude | cl-i-03 and cl-r-02, the items the summons actually wrote |
| Her cross-references draw | 2.9 s | 520 ms | 160 ms × 2 | `cubic-bezier(.4,.05,.4,1)` | human |  |
| Study resets | 7 s | 600 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |

### 05 · A discovery announces itself

**How does a connection between three distant things make itself known without a badge, a toast or a notification?**

Through relation and nothing else. The three quoted lines brighten in phase, like a rhyme heard before it is understood. Then they come onto one horizon and tighten into a single line in the order of their dates. Keeping presses a seal and stiffens the line. Contesting kinks the line and pulls the three apart against its tension. Dismissing lets the line go slack, and each thing falls home.

Duration 13.4 s · ground: paper · phases: apart @ 0 ms, interference @ 700 ms, horizon @ 2.7 s, tightening @ 4 s, keep @ 6.2 s, contest @ 8.5 s, dismiss @ 10.8 s · [study](index.html?study=discovery) · [solo](index.html?solo=discovery) · [video](shots/discovery.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Interference: in-phase brightening | 700 ms | 2.2 s |  | `cubic-bezier(.45,0,.55,1)` | claude | two slow beats (1100 ms period) on all three quotes at once; nothing else on screen changes |
| Contexts dim | 2.7 s | 700 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Lines come onto one horizon | 2.7 s | 1.1 s | 120 ms × 3 | `spring ζ=1.00` |  | only the y of each fragment changes; nearest first |
| Horizon draws from the centre | 2.9 s | 1 s |  | `cubic-bezier(.4,.05,.4,1)` |  |  |
| Tightening into one line | 4 s | 900 ms |  | `cubic-bezier(.16,1,.3,1)` |  | ordered by date: 1851 · 2019 · 2021 |
| Thesis, in the agent’s ink | 4.7 s | 600 ms |  | `cubic-bezier(.45,0,.55,1)` | claude |  |
| Keep: seal pressed | 6.2 s | 420 ms |  | `spring ζ=1.00` | human | scale 1.35 → 1, a ring spreads and goes; the line stiffens from hairline to 1.5 px |
| Contest: line kinks, things pull apart | 8.5 s | 900 ms |  | `spring ζ=0.62` | human | ζ = 0.62: the tension is visible as one small recoil |
| Dismiss: the line goes slack | 10.8 s | 700 ms |  | `fall (x²)` | human |  |
| Dismiss: each thing falls home | 11.1 s | 1.2 s | 90 ms × 3 | `cubic-bezier(.16,1,.3,1)` |  |  |

### 06 · Opening a book

**How does a book go from the shelf to the reader without a fake page-turn?**

By turning something the shelf already has into something the page needs. In A the spine’s edge becomes the column’s margin. In B the title on the spine becomes the first line of the page. In C the gap the neighbours leave becomes the page. Each move takes under a second and a half, and the text appears only once the paper has stopped.

Duration 12.9 s · ground: night · phases: A · spine becomes @ 0 ms, B · title becomes @ 4.3 s, C · neighbours part @ 8.6 s · [study](index.html?study=opening) · [solo](index.html?solo=opening) · [video](shots/opening.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| A · neighbours dim | 500 ms | 400 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| A · spine narrows to its edge | 600 ms | 360 ms |  | `cubic-bezier(.55,0,.2,1)` |  |  |
| A · edge travels and stands | 900 ms | 600 ms |  | `cubic-bezier(.16,1,.3,1)` |  | height first, then position: the line is the column’s left margin |
| A · paper opens from the line | 1.4 s | 650 ms |  | `cubic-bezier(.16,1,.3,1)` |  |  |
| A · text appears | 1.95 s | 450 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| B · paper rises from the spine | 4.9 s | 800 ms |  | `cubic-bezier(.16,1,.3,1)` |  |  |
| B · title glyphs turn and travel | 4.95 s | 900 ms | 30 ms × 9 | `cubic-bezier(.16,1,.3,1)` |  | rotate −90° → 0°, 13 → 30 px; first letter leads |
| B · chapter and text | 5.9 s | 450 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| C · neighbours part, nearest first | 9.1 s | 800 ms | 22 ms × 14 | `cubic-bezier(.16,1,.3,1)` |  |  |
| C · the gap fills with paper | 9.35 s | 700 ms |  | `cubic-bezier(.16,1,.3,1)` |  |  |
| C · text appears | 10.05 s | 450 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |

### 07 · Turning and advancing

**How does long text move forward, and where does the eye land afterwards?**

Every advance hands the eye one thing to follow and lands it on the first unread word, which is marked for 600 ms. In A that thing is the catchword. In B it is the eye-line on the line grid. In C it is the fold between read and unread. In D it is the single line. No advance uses a 3D page.

Duration 8 s · ground: paper · phases: reading @ 0 ms, advance 1 @ 1.5 s, advance 2 @ 4.7 s, reset @ 7.6 s · [study](index.html?study=advancing) · [solo](index.html?solo=advancing) · [video](shots/advancing.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| A · page slides away | 1.5 s | 520 ms |  | `cubic-bezier(.55,0,.2,1)` |  |  |
| A · next page slides in | 1.62 s | 560 ms |  | `cubic-bezier(.16,1,.3,1)` |  |  |
| A · catchword travels | 1.7 s | 700 ms |  | `cubic-bezier(.16,1,.3,1)` |  | held still for 200 ms while the page leaves under it, then an arc to the top of the new page |
| B · flick settles on the grid | 1.5 s | 1 s |  | `spring ζ=1.00` |  |  |
| C · fold compresses the read lines | 1.5 s | 1 s |  | `spring ζ=1.00` |  | line scale falls from 1 to 0.22 across a 70 px band above the eye-line; ink falls to 30% |
| D · one line | 1 s | 260 ms | 600 ms × 11 | `spring ζ=1.00` |  |  |
| Landing mark on first unread word | 2.2 s | 600 ms |  | `cubic-bezier(.45,0,.55,1)` | human |  |

### 08 · Hyperfocus

**When writing begins, how does everything that is not the sentence recede, and how does it come back when she stops?**

Writing pushes the world away from the outside in: the furniture goes in 170 ms and this paragraph last. When she stops, nothing happens for 1.2 s. Then the world returns from the inside out, the nearest things first, and the furniture only after 2.7 s. The return is slower than the leaving, so a hesitation never makes the room flicker. The sentence being written never changes.

Duration 12.6 s · ground: paper · phases: at rest @ 0 ms, writing @ 700 ms, hesitation @ 3.3 s, writing @ 4.7 s, pause @ 6.9 s · [study](index.html?study=hyperfocus) · [solo](index.html?solo=hyperfocus) · [video](shots/hyperfocus.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Recede · furniture → 0% | 700 ms | 510 ms |  | `cubic-bezier(.16,1,.3,1)` |  | exponential, τ = 170 ms |
| Recede · margins → 0% | 700 ms | 780 ms |  | `cubic-bezier(.16,1,.3,1)` |  | exponential, τ = 260 ms |
| Recede · earlier paragraphs → 26% | 700 ms | 1.26 s |  | `cubic-bezier(.16,1,.3,1)` |  | exponential, τ = 420 ms |
| Recede · this paragraph → 55% | 700 ms | 1.95 s |  | `cubic-bezier(.16,1,.3,1)` |  | exponential, τ = 650 ms |
| Grace: nothing happens | 3.3 s | 1.2 s |  | `linear` |  | a pause shorter than this is part of writing |
| Return · this paragraph | 8.1 s | 960 ms |  | `cubic-bezier(.7,0,.3,1)` |  | after 1200 ms idle; τ = 320 ms |
| Return · earlier paragraphs | 8.4 s | 1.56 s |  | `cubic-bezier(.7,0,.3,1)` |  | after 1500 ms idle; τ = 520 ms |
| Return · margins | 9 s | 2.1 s |  | `cubic-bezier(.7,0,.3,1)` |  | after 2100 ms idle; τ = 700 ms |
| Return · furniture | 9.6 s | 2.7 s |  | `cubic-bezier(.7,0,.3,1)` |  | after 2700 ms idle; τ = 900 ms |

### 09 · Whose words?

**How can a mixed page show, at a keystroke, which words belong to the book, to Ines and to each agent?**

Holding Alt leaves the book’s text where it is and sorts everything else by its owner. Her highlights lift off the text into her column as quoted lemmas. Each agent’s glosses gather under its own name. A tap then pulls one voice into focus while the others drop back in depth and blur. Letting go recombines the page faster than it came apart.

Duration 8.6 s · ground: paper · phases: mixed @ 0 ms, Alt held @ 700 ms, book @ 2 s, Ines @ 3 s, Claude @ 3.9 s, Codex @ 4.7 s, Antigravity @ 5.5 s, released @ 6.5 s · [study](index.html?study=provenance) · [solo](index.html?solo=provenance) · [video](shots/provenance.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Notes travel to their owners | 760 ms | 720 ms | 60 ms × 7 | `cubic-bezier(.16,1,.3,1)` |  | agents re-sort in the right margin (FLIP); hers never cross the text: they leave rightward and arrive in her column, a dissolve with direction |
| Her marks lift off the text | 760 ms | 420 ms |  | `cubic-bezier(.45,0,.55,1)` | human | highlight and underlines fade from the text as they reappear as lemmas in her column |
| Column heads | 1.06 s | 400 ms |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Focus: one voice forward | 2 s | 380 ms | 900 ms × 5 | `cubic-bezier(.45,0,.55,1)` |  | focused 100% and sharp; the rest 22% and blur 1.6 px (the Talmud Project’s focal depth) |
| Release: recombine | 6.5 s | 460 ms |  | `cubic-bezier(.16,1,.3,1)` |  | 460 ms against 720: coming apart is the event; coming back is housekeeping |

### 10 · Time travel in human memory

**What does it feel like to travel fifteen years down through her archive and arrive at one day?**

Like taking a core sample. Years lie as strata, newest on top. A scrub is a dive in which the column breathes: it compresses with speed so that all fifteen years can be seen at once, and thickens again on arrival. At the date, the strata split along a fissure, and the entry surfaces in it in her own hand, still dated.

Duration 12 s · ground: paper · phases: today @ 0 ms, dive @ 600 ms, 17 Mar 2019 @ 2.75 s, dive @ 6.5 s, 13 Jan 2013 @ 8.25 s · [study](index.html?study=strata) · [solo](index.html?solo=strata) · [video](shots/strata.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Dive to 2019 | 600 ms | 2.1 s |  | `cubic-bezier(.45,0,.55,1)` |  | position on a symmetric ease; the column’s scale follows speed, 1 → 0.42 → 1 (it breathes) |
| Date readout ticks | 600 ms | 2.1 s |  | `linear` |  | month by month at the depth line; never animated itself |
| Fissure opens | 2.75 s | 620 ms |  | `spring ζ=1.00` |  | strata above lift 180 px, below drop 180 px |
| Entry surfaces in her hand | 2.97 s | 560 ms |  | `cubic-bezier(.16,1,.3,1)` | human | rises 10 px out of the fissure |
| Fissure closes | 6.1 s | 360 ms |  | `cubic-bezier(.55,0,.2,1)` |  |  |
| Dive to 2013 | 6.5 s | 1.7 s |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Fissure opens | 8.25 s | 620 ms |  | `spring ζ=1.00` |  |  |
| Entry surfaces | 8.47 s | 560 ms |  | `cubic-bezier(.16,1,.3,1)` | human |  |

### 11 · Semantic zoom choreography

**As the graph zooms from fields to works to passages, how do labels hand over without popping or jittering?**

Labels never scale with the camera, and each scale owns its own place: cluster names sit above their centres, works to the right of their points, passages under theirs. The fade windows overlap by about half an octave, so a departing name is still leaving when the next ones arrive, and it leaves upward, opening its letterspacing, like a title card. The camera moves in log-zoom space, and zooming out is faster than zooming in.

Duration 10.4 s · ground: night · phases: far · fields @ 0 ms, zoom in @ 700 ms, mid · works @ 3 s, zoom in @ 3.8 s, near · passages @ 6.3 s, zoom out @ 7.7 s · [study](index.html?study=semantic-zoom) · [solo](index.html?solo=semantic-zoom) · [video](shots/semantic-zoom.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Camera: far → mid | 700 ms | 2.3 s |  | `cubic-bezier(.45,0,.55,1)` |  | interpolated in log(zoom), centre follows the same curve: no swoop |
| Cluster names leave, upward | 1.7 s | 900 ms |  | `cubic-bezier(.45,0,.55,1)` |  | zoom 1.1–1.9: opacity 1 → 0, rise 22 px, tracking .18 → .42 em |
| Works arrive at their points | 1.8 s | 900 ms |  | `cubic-bezier(.45,0,.55,1)` |  | zoom 1.2–2; overlaps the cluster fade by half an octave |
| Camera: mid → near | 3.8 s | 2.5 s |  | `cubic-bezier(.45,0,.55,1)` |  |  |
| Works hand over to passages | 5 s | 900 ms |  | `cubic-bezier(.45,0,.55,1)` |  | works leave over zoom 8–11.5 (the focused work stays as a header) |
| Passages arrive under their points | 5.1 s | 900 ms |  | `cubic-bezier(.45,0,.55,1)` |  | zoom 7.5–11 |
| Camera: near → far (quicker) | 7.7 s | 1.8 s |  | `cubic-bezier(.45,0,.55,1)` |  | out is 1.8 s, in was 4.8 s: leaving a place is not an event |

### 12 · Annotation

**How does a marginal note get made, and how do notes share a crowded margin?**

Each step changes kind rather than position. The selection wash condenses into an underline in her ink, and the underline’s end becomes an anchor point. From the anchor a leader is drawn, and the note is typed at the leader’s end. The notes already in the margin make room on a critically damped spring and re-route their leaders. When the margin is full, the oldest note folds down to a manicule and its date, which can be opened again.

Duration 9.2 s · ground: paper · phases: reading @ 0 ms, select @ 700 ms, anchor @ 1.6 s, leader @ 1.95 s, note @ 2.6 s, 2025: a gloss arrives @ 6.1 s, crowding @ 7.1 s, reset @ 8.6 s · [study](index.html?study=annotation) · [solo](index.html?solo=annotation) · [video](shots/annotation.webm)

| Movement | At | Duration | Stagger | Curve | Voice | Note |
|---|---|---|---|---|---|---|
| Selection follows the hand | 700 ms | 760 ms |  | `cubic-bezier(.4,.05,.4,1)` | human |  |
| Wash condenses to an underline | 1.6 s | 360 ms |  | `cubic-bezier(.55,0,.2,1)` | human | scaleY to 1.5 px at the baseline; the colour deepens from wash to ink |
| Anchor point | 1.82 s | 300 ms |  | `spring ζ=1.00` | human |  |
| Leader draws to the margin | 1.95 s | 520 ms |  | `cubic-bezier(.4,.05,.4,1)` | human | under the line, then out through the gutter: never across a word |
| Margin makes room | 2.1 s | 520 ms | 50 ms × 2 | `spring ζ=1.00` |  | every height change (each new typed line) re-springs the notes below; leaders follow |
| Her note is typed | 2.6 s | 2.88 s |  | `linear` | human | 18 ms a character |
| A later gloss needs the top of the margin | 6.1 s | 520 ms |  | `spring ζ=1.00` | antigravity | Antigravity, 2025, on the first line: everything below re-springs |
| Oldest note folds to a manicule | 7.1 s | 560 ms |  | `spring ζ=1.00` | human | the text fades in 180 ms, then the box closes to a ☞ and its date |

<!-- specs:end -->
