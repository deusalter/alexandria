# Round three, graphs: the agent's hand on the graph

19 December 2026. Read this whole file before touching anything. It applies to the five graph visualizers the owner kept. Your own message from the director adds what is specific to yours.

## What the owner said

The owner has now looked at all ten graphs live. Their words, lightly tidied:

| Graph | Verdict |
|---|---|
| Uranographia (celestial) | Kept. "Really cool concept, feels like it could have a lot of potential." |
| Cloisonné | Kept. "Decent, not sure if it's unique enough though." |
| Murmuration | Kept. "Quite interesting, definitely one of the more plain ones though." |
| Pixelfield | Kept. "Actually quite cool, but the demo is just not great and was quite buggy." |
| Relief | Kept. "Interesting, not sure how cool it would be once it's scaled up enough. Could we simulate a planet instead?" |
| Abyss | Set aside. "Not cool enough." |
| Filaments | Set aside. "Cool but kind of basic." |
| Concordance Loom | Set aside. "Way too confusing to look at." |
| Plasmodium (mycelium) | Set aside. Found it disgusting to look at. |
| Textura de una mente (neural) | Set aside. Thought it was cool, but also found it disgusting. |

The five set aside stay in the gallery untouched. Nobody works on them this round.

Two things to take from this beyond the list. First, the owner judges by looking: "cool", "plain", "basic", "disgusting". Organic wetness (slime, tissue) repels them; sky, enamel, flocks, pixels and land attract them. Second, a graph that scored well with the critics for honesty and speed was still set aside for looking plain or unpleasant. Legibility and honesty remain required, and they are not enough. This round the bar is that a person seeing it for the first time says it looks extraordinary.

## The new emphasis

The owner's direction for everything from here:

> We should have an emphasis on intelligent UI, so the models have the ability to manipulate the knowledge graphs to make them look cooler as they see fit.

So far the agents (Claude Code, Codex, Antigravity) could be summoned to answer and to propose connections. Now they also get a hand on the instrument itself. An agent can recompose, relight, restyle, regroup, annotate and stage the graph, on request or on its own initiative, with real aesthetic latitude. The graph stops being one fixed rendering and becomes something the models keep working on.

Design this for your visualizer in your visualizer's own terms. A celestial cartographer redraws constellations; an enameller refires a panel; a choreographer gives a flock a new figure. Do not bolt on a generic control panel, and do not build a chat window. The manipulation of the graph is the agent's answer; words are a caption to it.

### What must be real

No live model is called. The agents are scripted. But the mechanism has to be the real one, so that a model could drive it later without redesign:

1. **A directive vocabulary.** Define a small set of declarative operations your renderer can execute: the things an agent is allowed to do to this graph. Shape each one like a tool call. Suggested envelope, so the five can be compared later:

   ```json
   { "agent": "claude-code", "verb": "gather", "target": { "motif": "whiteness" },
     "params": { "into": "one figure", "over": 2.4 }, "reason": "One sentence, in the agent's words." }
   ```

   The verbs are yours to invent. Cover at least these five kinds of latitude: **composition** (where things sit: gather, separate, order, promote, fold away), **appearance** (palette, light, material, weight, texture), **figures** (drawing, naming and annotating shapes over the data), **camera and time** (framing, tours, sequences, tempo), and **keeping** (saving an arrangement as a named view the owner can return to).

2. **Everything the agent does goes through the vocabulary.** A scripted performance is a list of directives fed to the same executor. No hand-animated sequence that bypasses it. Expose the executor on `window` (for example `window.graph.direct(list)`) so a directive list can be pasted into the console and run.

3. **Directives are generated from the data, not canned per demo.** "Gather this motif and light it" must work for whichever motif or record is selected, by computing the directive list from the synthetic corpus. Offer at least five different requests, and make at least three of them work on any target.

4. **The three agents have three hands.** Given the same request they should produce visibly different arrangements, consistent with what earlier rounds established about each one's temperament. This is where "as they see fit" shows.

5. **Unasked initiative.** In ambient mode, an agent now and then proposes an arrangement of its own and says in one line why. It arrives as a proposal the owner can keep or dismiss, never as a silent change.

6. **A legible record.** Show what was done: a compact, readable log of the directives in plain words, in your visualizer's own idiom (a cartographer's errata, a firing schedule, a score). The owner can step back through it, keep the arrangement as a named view, or revert all of it. Include a way to see the JSON.

7. **What the agent is given.** A model can only arrange what it can read. Design, and show somewhere discreet, the compact description of the current graph that would be handed to the model: groups, counts, what is in view, what is selected. A few dozen lines, generated live from the state.

### Honesty, restated for this round

The original rule was that decoration must be distinguishable from real relationships. There are now three layers, and a viewer must always be able to tell them apart:

- **The record**: her data and the relations that exist. An agent's arrangement may hide, dim or move these. It may never delete one, invent one, or draw an invented one in the form reserved for real ones.
- **The agent's reading**: connections an agent hypothesises. These already have their own mark from earlier rounds. Keep it.
- **The agent's arrangement**: pure presentation. Colour, light, position, figures, names. This needs its own unmistakable sign that says "an agent arranged this, and which one". The sign must survive in a still screenshot.

Where your visualizer encodes data in position, height or colour, an agent restyle must not silently break that encoding. Either the directive is refused, or the legend visibly changes with it and says the agent changed it.

One key or control shows the graph exactly as it stood before any agent touched it, instantly. `D` still removes decoration. Revert restores everything.

## Also this round

- Fix what review 08 still lists against your graph (`design/reviews/08-second-review-graphs.md` and "Still open" in `design/exhibition/05-comparative-critique.md`).
- Honour `prefers-reduced-motion` fully, including for agent performances: under it, an arrangement is applied as a cut or short fade, and ambient shows stills.
- Hold the frame rate you had at 5k and at your tested maximum while an arrangement is in progress.
- Act on the owner's sentence about your graph. That comes before everything else in this file.

## Deliver

- The prototype, updated in place (the planet is the one exception: a new folder).
- Your six standard shots retaken, plus three to five new ones named `07-agent-…png` onward that show an agent's arrangement: the same view arranged by two different agents, the log, a proposal arriving in ambient, and the untouched view for comparison. Captions in `meta.json`.
- `meta.json` updated: tagline, concept, technique, keys, honesty rule, shots. Add a field `"directives"`: an array of `{ "verb", "does" }` for your vocabulary.
- A "Round three" section at the top of `NOTES.md`: what you changed, your vocabulary, what you tried and dropped, what is still wrong.
- A short final report to the director: what changed, what to look at first, known faults.

## Working rules (unchanged)

- Work only inside your own graph folder. Read others; do not edit them. Do not edit `design/shared/`, the gallery or the tools.
- Run tools from the repo root, `C:\Users\abhin\.t3\projects\alexandria`. Always `cd` there explicitly. Capture with `node design/tools/shot.mjs <page relative to repo root> <out.png> --scale 2 --wait ms --w W --h H --steps '<json|file>' --quiet`. It starts its own server; a gallery server may also be running on port 4173, leave it alone.
- Python is not available. Use node.
- Never kill processes by name or wildcard. No `taskkill`, no `Stop-Process` on browsers or node. Close only what your own script opened, by handle.
- No git commits, no pushes, no installs beyond what `package.json` already has.
- Look at your own captures before you call anything done. Check the console for errors.
- If a tool call fails with "adapter has no active turn", wait 30 seconds and retry; it is transient.
- The account has a spending limit. Do this in one focused pass. Do not start a second pass on your own; report and stop.
- Realistic literary content only, from the existing synthetic corpus. No lorem ipsum.
