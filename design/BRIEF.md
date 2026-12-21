# ALEXANDRIA — Master Creative Brief

*Read this fully before you make anything. It is the shared ground for every agent in this exploration.*

## 1. What Alexandria is

Alexandria is a **local-first desktop application (Windows / macOS)** — an *intellectual operating system* for one person who reads deeply, writes long-form, and thinks across decades. It is four things fused into one instrument:

1. **An excellent ebook reader** — for sustained, hours-long reading of real books.
2. **A long-form writing studio** — novels and essays, manuscript-scale.
3. **A scholarly research workspace** — passages, notes, sources, arguments.
4. **A personal knowledge archive** — everything the person has read, written, annotated and said, preserved.

Three AI agents — **Claude Code**, **Codex** and **Antigravity** — can be **summoned by @mention** from anywhere: from a passage in a book, from a note, from inside a manuscript. They are not a chatbot panel. They are more like visiting scholars, familiars, or marginal glossators who are called to a specific place in a text and answer *there*.

Alexandria keeps two kinds of memory strictly distinct:

- **Human memory** — the person's own original conversations, writings, annotations, journals, drafts: their intellectual history, preserved verbatim. Sacred, never rewritten by a machine.
- **Agent memories** — one per agent: its interpretations, research, hypotheses, accumulated understanding. An agent's memory is *its reading of you and your library*, visibly its own, fallible, revisable.

*Provenance must always be legible at a glance: whose words are these — the book's, mine, or an agent's (and which agent)?*

Alexandria **ingests existing novel repositories** (a writer's git repos of manuscripts) and **proactively discovers connections** — symbolic, philosophical, literary — across those manuscripts, the library and personal memories. ("The blank map in your chapter 7, Melville's whiteness, and a journal entry you wrote in 2019 about snow-blindness are the same thought.")

## 2. The surfaces every direction must cover

| # | Surface | What it is |
|---|---|---|
| 1 | **Library** | The collection: books, manuscripts, sources. Not a grid of cover cards. |
| 2 | **Reader** | Long-form reading with annotation and marginalia. Must be superb for hours. |
| 3 | **Writing Studio** | Novel/essay manuscript editor. Must be superb for hours. |
| 4 | **Agent interactions** | Summoning @Claude Code / @Codex / @Antigravity from a passage, a note, a manuscript line; how they answer; how the answer lives on the page afterwards. |
| 5 | **Human Memory** | The person's own intellectual history: conversations, annotations, journals, drafts through time. |
| 6 | **Agent Memory** | Each agent's separate store: interpretations, research dossiers, hypotheses (with confidence, evidence, status), accumulated understanding. |
| 7 | **Philosophical Discovery** | Proactively surfaced connections across manuscripts, library and memories. How a discovery announces itself, is examined, accepted, contested. |
| 8 | **Knowledge Graph** | A fullscreen signature spectacle (see §5). |

## 3. The standard: originality is paramount

We are trying to find out what Alexandria could look and feel like **at its absolute artistic best**. A competent, tasteful, familiar interface is a failure here.

**Banned outright**

- Generic SaaS layout: left sidebar + top bar + content cards. Rounded-corner card grids. Pill buttons. Soft drop shadows everywhere.
- Conventional chatbot UI: bubbles, avatar-left/message-right threads, a "Ask anything…" box docked at the bottom.
- Superficial gradients (purple-to-blue "AI" glow, glassmorphism, aurora blobs as decoration without meaning).
- Reskinning Obsidian or Notion: file-tree + tabs + panes with a new color scheme is not a concept.
- Emoji as iconography. Stock icon sets used unmodified (Lucide/Feather/Heroicons look). Default system-font UI.
- Lorem ipsum. Fake-looking placeholder content.

**Wanted**

- **Associative thinking** made visible: things touching other things, echo, rhyme, juxtaposition, constellation.
- **Sensory richness**: texture, grain, ink, light, material, depth, sound-like rhythm in layout.
- **Intellectual curiosity**: the interface itself should feel like it was made by someone who loves books, diagrams, taxonomies, cosmologies, marginalia.
- **Hyperfocus**: when the person reads or writes, everything else recedes completely. The ornament lives at thresholds, margins and transitions; the text field itself is calm.
- **Unusual composition**: asymmetry, plates, folios, tableaux, scrolls, wheels, strata, maps — invent a spatial model that is *yours*.
- **Expressive marginalia**: the margin is a first-class place. Human notes, agent glosses, cross-references, manicules, diagrams.
- **Invented navigation**: how one moves between surfaces should belong to the direction's world (not tabs + sidebar).
- **Fluid transitions**: movement between surfaces carries meaning (a passage *becomes* a node; a note *travels* to memory).

### The non-negotiable: reading and writing comfort

The reader and the writing studio must be **exceptionally comfortable for prolonged use** *while* retaining distinctive artistic character. Concretely:

- Body text measure ≈ 58–72 characters; generous leading (≈1.5–1.7 for serif body); real typographic care (ligatures, old-style figures, hanging punctuation where possible, proper quotes/dashes, no widows in showcase content).
- Body text contrast comfortable for hours (avoid pure #000 on pure #fff; avoid low-contrast grey mush; on dark themes avoid glaring pure white and avoid saturated text colors for body).
- No animation in the text field while reading/writing unless the user triggers it. No texture *behind body text* that harms legibility.
- A direction may be wild at the edges; the page at its centre is a place of rest.
- Provide at least a light *and* a dark/night reading condition if your direction can bear it (or justify having one).

## 4. Reference territory (starting points, not a checklist)

- **Nous Research / Nous Labs** — pixelation, dithering, computational textures, saturated color, experimental graphic design; a research lab with the visual culture of a zine.
- **Ernst Haeckel**, *Kunstformen der Natur* — radiolarians, siphonophores, lithographic plates, biological symmetry.
- **Luigi Serafini**, *Codex Seraphinianus* — the encyclopedia of an imaginary world; asemic script; surreal taxonomy.
- **Aby Warburg**, *Bilderatlas Mnemosyne* — black panels, pinned photographs, the *Pathosformel*, knowledge as montage and adjacency.
- **William Blake**, illuminated books — relief etching, text and image grown together, hand-coloured, prophetic.
- **Athanasius Kircher** — baroque cosmological diagrams, subterranean worlds, combinatorial machines, engraved universal knowledge.
- **Experimental editorial design** — find your own.
- **Discover additional influences.** Bring things nobody listed.

Research dossiers will appear in `design/research/`. Use them; also do your own looking.

**Do not make pastiche.** We are not building a Haeckel theme or a Blake skin. Extract the *principles* (how the source organises attention, relates text and image, uses line/colour/texture, handles density) and build something that could only exist as software in 2026.

## 5. The knowledge graph

The fullscreen knowledge graph is a **signature aesthetic feature**. Obsidian's graph view is only a starting point. **Beauty and fascination are sufficient reasons for its existence.** It should be mesmerizing even when simply observed — something a person would leave running on a second monitor.

- Thousands of nodes (the shared generator produces up to ~10k nodes and tens of thousands of edges). GPU-accelerated (WebGL2 or WebGPU). 60fps target.
- Smooth, inertial camera movement (pan, zoom, optionally orbit); **semantic zoom** (what is shown changes with scale: far = clusters/fields/constellations; mid = works and motifs; near = individual passages and notes with readable labels).
- An **ambient fullscreen mode** (no chrome, slow autonomous drift, a screensaver for the mind).
- **Honesty rule: decorative animation must be distinguishable from actual relationships.** If something moves, glows or connects for beauty alone, the person must be able to tell (or toggle it), and real edges/relationships must have a consistent, learnable visual language. State your rule explicitly.

## 6. Shared content — use it

All prototypes use the same realistic literary mock content so directions can be compared fairly:

- `design/shared/corpus.js` — classic script defining `window.ALEXANDRIA` (library of real books with public-domain passages, the writer's manuscripts, human memories, three agents and their memories, discoveries, annotations, sample @mention exchanges).
- `design/shared/graph.js` — classic script adding `window.ALEXANDRIA.makeGraph({ nodes, seed })` (deterministic synthetic knowledge graph grown around the real corpus entities).
- `design/shared/CORPUS.md` — documentation of the data shapes.

Never use lorem ipsum. If you need more content than the corpus has, write more in the same world and voice (and keep it literary and specific).

## 7. Technical ground rules

- **Plain HTML / CSS / JavaScript. No build step, no framework requirement, no bundler.** ES modules are fine. Everything is served by a static server rooted at the repo (`npm start` → `http://localhost:4173/design/`), so use root-absolute (`/design/shared/...`) or relative URLs.
- **No network at runtime.** No CDNs, no Google Fonts links. Fonts are vendored in `design/shared/fonts/` (see its `README.md` / `fonts.css`); libraries in `design/shared/vendor/` (see its `README.md`). You may download more open-licensed fonts/libraries into those folders or your own folder.
- Target: **desktop app windows**, 1440×900 up to 2560×1440. Design for 1600×1000 first. Keyboard-first where it makes sense.
- Everything you make lives **inside your assigned folder**. Do not edit other agents' folders or the shared files (if you need a shared change, say so in your final report).
- No real persistence/backends/AI calls. Fake it convincingly (scripted agent responses with realistic streaming, etc.).
- No images of real copyrighted artworks. Make your own imagery procedurally (SVG, canvas, WebGL, CSS) — procedural ornament is strongly encouraged.

### Look at your own work — mandatory

You cannot judge visual design from source code. Use the capture tool constantly:

```
node design/tools/shot.mjs <page-path-or-url> <out.png> [--w 1600 --h 1000] [--wait 1500] [--scale 2] [--full]
     [--steps '<json>'] [--video out.webm --duration 6000] [--fps 4000]
```

- `<page>` is relative to the repo root, e.g. `design/directions/x/index.html#reader`.
- Steps let you click, type, press keys, hover, drag, wheel, eval and take intermediate shots — run `node design/tools/shot.mjs` with no args for the full list.
- It prints page errors and failed requests and exits non-zero on uncaught errors. **Zero console errors is a requirement.**
- Open the PNGs with the Read tool and *actually look*. Critique yourself harshly (alignment, rhythm, hierarchy, legibility, originality — "would a great designer be proud of this frame?"), fix, re-shoot. Expect at least three look-fix cycles per surface before you call it done.
- It runs real GPU-accelerated headless Edge (WebGL2 + WebGPU on an RTX 6000 Ada), so shaders and fps measurements are real.

On Windows, shell is Git Bash: use forward slashes; put JSON for `--steps` in single quotes or in a `.json` file.

## 8. What "done" looks like for any deliverable

- It runs with zero console errors from the static server.
- You have looked at screenshots of every state you built, and iterated.
- A short `DESIGN.md` (or `NOTES.md`) in your folder documents: concept, influences (and what principle you took from each), palette, typography, composition/grid, motion principles, what you deliberately refused, what is unresolved, and how to drive the prototype (keys, hashes, hidden interactions).
- A `shots/` folder holds final PNGs of every surface/state, named clearly.
- Your final report to the creative director lists: files made, how to open them, what you are proudest of, what is weakest, and what you would do with another round.
