# Round 3C: what the reviewer broke, fixed

For the makers of the five kept graphs: celestial (Uranographia), cloisonne, murmuration,
pixelfield, planet. Each works only inside `design/graphs/<id>/`.

An independent reviewer handled all five the way the owner does (fast wheel, drags, clicks, every
key, every agent, ambient, three sizes, 20,000 records, embed) and wrote down what broke. The
review is `design/reviews/round3-graphs.md`, with captures and the exact steps in
`design/reviews/round3-graphs/<id>/`. Read your graph's section, the section "The agent's hand
across all five", "Text diet overall" and "Note for whoever wires the bridge". Also read your
graph's own `NOTES.md` and the two earlier briefs (`ROUND3-GRAPH-BRIEF.md`,
`ROUND3B-GRAPH-BRIEF.md`), which stay in force.

The owner judges by looks first and by how it feels in the hand. Their words: Pixelfield "looked
quite odd as I was messing with it"; they want agents to "manipulate the knowledge graphs to make
them look cooler as they see fit".

## Job 1: every bug and ugly state in your section

Work through your "Fixes" list in the review's order and everything under "What happens when you
play with it". Reproduce each with the reviewer's steps before fixing it, and re-run the same
steps after. A fix that only works in the posed still does not count: the complaint is about what
happens mid-gesture.

Rules that apply to all five, from what the reviewer found:

- **No view may be empty.** The camera must not be able to rest on blank ground, open sea, empty
  sky or solid colour, by wheel, drag, click, an agent's framing or ambient. Clamp, ease back, or
  steer to the nearest thing worth seeing.
- **Nothing an agent or ambient does may look like a crash**: no blackout, no frozen screen, no
  control that silently does nothing. If step back has nothing to undo, say so in one short line.
- **An agent's request acts on what the person chose**, not on whatever drifted under the screen
  centre.
- **Labels do not collide or repeat.** No fan of identical truncated labels, no label over a
  label, at any zoom or in any agent arrangement.
- **Maximum and minimum zoom are designed states**, as good as the middle.

## Job 2: arrangements that make it look better, not busier

The reviewer's finding across all five: an agent changing the whole image (light, ink, paper,
hour, projection, plate) made the graph look better. Figures drawn on top of the data (ropes,
ellipses, capsules, frames, outlines) mostly added clutter and label collisions.

- Keep and strengthen your whole-image moves. Each of the three agents should have at least one
  that is plainly more beautiful than the untouched view.
- Go through every drawn-on-top figure. Make it finer and quieter, or drop it. It must never
  collide with labels.
- Fix any arrangement the review calls out by name (for example an answer to "quieter" that is
  louder). An arrangement has to answer the request it was given, and its one-sentence reason has
  to be true of the data.
- Names an agent invents must read as language, not as two phrases glued together.
- The agent's reading (inferred names and figures) should be tellable from the record in a still
  without opening the legend: carry the agent's own glyph or colour on it, as Planet's letters do.

## Job 3: the text that comes back after an agent acts

At rest all five are now right. After an agent acts, panels and captions pile up again. After a
few seconds with no input, collapse the score, errata or log panel to a one-line stamp ("Arranged
by X", one key to reopen). No per-item caption repeated across the screen. Commission controls
stay small and out of the picture.

**Hosted mode.** The shell now opens your graph as `index.html?embed=1&hosted=1`. Look at
`design/shell/shots/graph-<your id>-*.png`: the shell has its own request buttons, its own log
with your refusals in it, its own "Arranged by X" stamp and its own "as it was" key, and your
graph shows all of those a second time inside the frame (a score panel, a stamp cut off by the
shell's panel, a commission control). With `hosted=1`, show none of your own chrome: no commission
control, no log, score or errata panel, no stamp, no key hints, no legend button (the shell sends
`{type:'graph.control', op:'legend'}` if it wants yours; add that op). Keep only what is in the
picture: the data, its labels, and the marks on the things an agent arranged. `?embed=1` without
`hosted` stays as it is.

One newcomer gap: if your review section says something essential is now unexplained, put it
behind the legend key, not on screen.

## Job 4: one reply shape for the bridge

`postMessage({type:'graph.direct', list})` must be answered with exactly:

```
{ type: 'graph.directed', ok: <boolean>, applied: <number>,
  refused: [ { index: <number in list>, verb: <string>, reason: <one short sentence> } ] }
```

Accept the message only from `window.parent` when embedded.

The shell (`design/shell/js/graph.js`) already drives your graph through this bridge, and its
maker appended a second listener to the end of your `js/main.js` that accepts
`{type:'graph.control', op:'revert'|'untouched'}`. Keep that listener working exactly as it is.
Read `design/shell/js/graph.js` to see what the shell sends and what it reads from your replies,
and make sure it still gets what it needs after you change the reply shape (it currently copes
with each graph's own shape; the new common shape must not break it). Do not edit anything in
`design/shell/`.

One thing the shell cannot do well yet: its "step back" reverts and then resends every directive
still in force, so your arrangement animates all over again. Add
`{type:'graph.control', op:'stepBack'}` calling your own step back, replying
`{type:'graph.controlled', op:'stepBack', ok: <boolean>}`, and make a re-applied list of
directives settle at once (no replayed animation) when it arrives within a second of a revert.

## How to work

- Plain HTML, CSS and JS. No build step. Python is not available; use node.
- Capture with `node design/tools/shot.mjs <page> <out.png> --scale 2 --wait <ms> --w W --h H
  --steps '<json or path>' --quiet`, run from the repo root. In JSON step files use relative or
  `C:/` paths, never `/c/...`.
- Look at your own captures at full size, mid-gesture as well as settled. Check 1280×800,
  1600×1000 and 2560×1440, `?n=20000` and `?embed=1`. No console errors.
- Retake every still in `shots/` that changed. Keep file names.
- Do not add explanatory text to the screen. Do not commit anything to git. Do the work yourself;
  start no subagents.

## Report

Add a "Round 3C" section to your `NOTES.md`. In your final message: each review item and whether
it is fixed, changed, or left and why; which arrangements you strengthened, quietened or dropped;
what you checked and what you did not; what is still wrong.
