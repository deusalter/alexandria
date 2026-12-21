# Direction Brief — for designers building a complete visual identity

You are one of nine designers, each given a different territory, each working **independently**. Nobody is choosing a winner; the creative director wants nine *radically different* answers to "what could Alexandria look and feel like at its absolute artistic best?" Do not look at other designers' folders. Be bold: you have substantial creative freedom, and a timid, tasteful, familiar result is the only real failure.

Read first, in this order:

1. `design/BRIEF.md` — the master brief (product, bans, the reading-comfort non-negotiable, technical rules, the capture tool).
2. `design/shared/CORPUS.md` — the shared literary world (Ines Varley, her library, manuscripts, memories, three agents, discoveries). Load it with `<script src="/design/shared/corpus.all.js"></script>` → `window.ALEXANDRIA`.
3. `design/shared/fonts/README.md` — the font pantry and long-form recipes (start with its shortlist; `<link rel="stylesheet" href="/design/shared/fonts/fonts.css">`). The specimen lab is at `design/studies/typography/index.html` (shots in `design/studies/typography/shots/`).
4. The research dossier(s) named in your assignment, in `design/research/`. Skim the others if you are curious: `01-nous-and-computational-texture.md`, `02-historical-sources.md`, `03-additional-influences.md` (see its §3 on marginalia/commentary architectures and §4 on anti-influences), `04-graph-rendering.md`.
5. `design/shared/vendor/README.md` — vendored libraries.

## What you deliver (all inside `design/directions/<your-id>/`)

### 1. `DESIGN.md` — write the concept *before* you write code, then keep it true
- **Name and one-sentence premise** of the identity (rename the working title if you find a better one).
- **The world**: the spatial model (what *is* the space of this app — sheets? rings? a chart? a wall?), and how each of the eight surfaces exists inside that one model.
- **Provenance system**: how the book's words, the human's words, and each of the three agents' words are told apart *instantly* and *systematically* (ink, face, texture, position, process…). This is the semantic core.
- **Navigation model** (not tabs-and-sidebar), **the summoning ritual** (what happens when Ines types `@claude`, `@codex`, `@antigravity` in a passage, a manuscript line, a note; how the answer arrives; what residue it leaves on the page; how it is dismissed, kept, contested), **the marginalia system**, **the discovery ritual** (how a proactive connection announces itself without a notification badge; how it is examined, kept, contested, dismissed), **human memory vs agent memory** (how they differ in look, material and behaviour).
- **Typography** (faces, sizes, the long-form recipe for reader and studio), **palette** (hex, with roles; light and dark/night conditions), **composition/grid**, **texture/material**, **motion principles** (what moves, why, how fast; what never moves).
- **Graph identity** and your explicit **honesty rule** (what is decoration, what is relationship, and how one tells).
- **Influences → principles** (what you took from each source as a *principle*, and the pastiche you refused).
- **Refusals**: what this identity deliberately does not do.
- At the end, after building: **what is unresolved**, and **how to drive the prototype** (routes, keys, hidden interactions).

### 2. `index.html` (+ your css/js files) — one interactive prototype covering all eight surfaces

Required hash routes (so the gallery and reviewers can deep-link):

| Route | Surface |
|---|---|
| `#library` | Library |
| `#reader` | Reader — open on *Moby-Dick* ch. 42 "The Whiteness of the Whale" (`t-moby-dick-42`) with Ines's real annotations anchored to their quoted spans; other anchor texts reachable |
| `#studio` | Writing Studio — open on a complete chapter of *The Unlit Coast* (`ms-unlit/07`) or *Datum*; actually editable text |
| `#summon` | The Reader (or Studio) with an @mention summons **in progress or just answered**, so the agent interaction can be seen without manual steps. In normal use the summons must also be triggerable by hand (select text / type `@`), with a scripted, realistically streamed response from the corpus `summons`. Show at least two different agents somewhere. |
| `#human-memory` | Human Memory |
| `#agent-memory` | Agent Memory (all three agents reachable; hypotheses with confidence/status/evidence visible) |
| `#discovery` | Philosophical Discovery (feature `d-01` "The white on the sheet" or another strong one; show kept / contested / dismissed states exist) |
| `#graph` | Knowledge Graph in *your* identity — GPU-accelerated (WebGL2/WebGPU), ≥ 3,000 nodes from `ALEXANDRIA.makeGraph()`, smooth camera, some semantic zoom, an ambient mode, and your honesty rule visible. (Seven other specialists are building standalone graph spectacles; yours must above all *belong to your world*.) |

Priorities, in order: **(1)** Reader, Studio and the summoning — these must be exquisite and genuinely comfortable; **(2)** Library, Discovery, the two Memories — each a real composition, not a list in a panel; **(3)** Graph; **(4)** transitions between surfaces — at least three transitions should carry meaning (e.g. a passage becoming a node, a gloss travelling to agent memory). Depth beats breadth *within* a surface: one surface with ten considered states beats ten shallow ones, but every route must exist and look intentional.

Real interactivity expected: opening a book from the library, scrolling/reading, selecting text and annotating or summoning, typing in the studio, moving through memory by time, examining a discovery's nodes and keeping/contesting it, flying the graph. Keyboard matters. No dead-looking chrome.

Both a light and a dark/night condition for the Reader and Studio unless your concept has a strong reason for one only (say why).

### 3. `shots/` — final PNGs at 1600×1000 of every route and important state (`01-library.png`, `02-reader.png`, `03-reader-annotating.png`, `04-summon.png`, …), plus at least two `--scale 2` hero crops of your best typographic moments.

### 4. `shots/tour.json` — a `--steps` file for `design/tools/shot.mjs` that drives the prototype through its key interactions and takes shots along the way (reviewers will run it; it must pass with zero errors):
`node design/tools/shot.mjs design/directions/<id>/index.html - --steps design/directions/<id>/shots/tour.json`
(Paths inside `{"shot": ...}` are relative to the repo root.)

### 5. `meta.json` — for the gallery:
```json
{
  "id": "<your-id>", "name": "…", "tagline": "one line", "premise": "2–3 sentences",
  "influences": ["…"], "palette": [{"hex": "#…", "role": "…"}], "fonts": ["css family names"],
  "spatialModel": "…", "provenance": "one sentence on how book / human / agents are told apart",
  "honestyRule": "one sentence",
  "surfaces": {"library": "index.html#library", "reader": "index.html#reader", "studio": "index.html#studio", "summon": "index.html#summon", "human-memory": "index.html#human-memory", "agent-memory": "index.html#agent-memory", "discovery": "index.html#discovery", "graph": "index.html#graph"},
  "shots": [{"file": "shots/01-library.png", "surface": "library", "caption": "…"}],
  "keys": "how to drive it, in one or two sentences"
}
```

## Process — how to work

1. **Think first** (deeply, but not forever): write the `DESIGN.md` concept. Sketch the spatial model in ASCII if it helps. Decide the provenance system. Decide what you refuse.
2. **Build the Reader first** and get the page right — type, measure, leading, margins, marginalia — in light and dark. Shoot it at `--scale 2`, open the PNG, and be ruthless. This page is the heart; everything else is built around its calm.
3. Then the Studio and the summoning; then the remaining surfaces; then the graph; then transitions.
4. **Look–fix loop, constantly.** Shoot every surface, read the PNG, write down what is weak (alignment, rhythm, hierarchy, dead areas, anything that smells like a template or a default), fix, re-shoot. At least three cycles per surface. Check 1440×900 and 2560×1440 as well as 1600×1000.
5. Before you finish: run the whole `tour.json` with zero errors; verify every route from a cold load; verify no network requests leave localhost; write the "unresolved" and "how to drive" sections; write `meta.json`.

## Quality bar — self-interrogation before you call it done

- If I removed the content, could I tell this from any other app? From the other eight directions?
- Is there one frame here that someone would screenshot and send to a friend purely because it is beautiful or strange?
- Could I read *Moby-Dick* in this for three hours? Could I write a chapter in it every morning for a year?
- Is provenance legible in under a second, in greyscale, to a colour-blind reader?
- Is every ornament *doing* something (encoding, orienting, marking a threshold), or is it wallpaper?
- Did I invent at least one interaction that exists nowhere else?
- Does anything smell of: SaaS dashboard, chatbot, Notion, Obsidian, "tasteful AI" cream-and-terracotta, dark-mode-with-glow? Remove it.

Engineering notes: plain HTML/CSS/JS, no build. Keep code readable and split into a few files (e.g. `app.js`, `reader.js`, `graph.js`, `style.css`). Performance matters (no jank while scrolling the reader or typing). Do not edit files outside your folder. Nothing gets committed to git.

## Final report (your last message)

Name + premise; files; how to open; the three things you are proudest of; the three weakest things, honestly; what you would do with another round; any problems with shared resources (corpus, fonts, tools).
