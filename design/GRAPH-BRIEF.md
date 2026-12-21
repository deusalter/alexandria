# Graph Brief — for artists building a standalone knowledge-graph visualizer

You are one of eight graphics artists, each building a **different** fullscreen knowledge-graph visualizer for Alexandria. Nobody is choosing a winner. The creative director wants eight radically different answers to: *what is the most beautiful, most fascinating way to see one person's lifetime of reading, writing and thinking as a living structure?*

From the master brief: **"The fullscreen knowledge graph is a signature aesthetic feature. Obsidian's graph view is only a starting point; beauty and fascination are sufficient reasons for its existence. … Make them mesmerizing even when simply observed. Keep decorative animation distinguishable from actual relationships."**

Work independently. Do not look in other artists' folders under `design/graphs/`. Do not spawn subagents.

## Read first

1. `design/BRIEF.md` — master brief (product, the standard, §5 on the graph, §7 technical rules and the capture tool).
2. `design/research/04-graph-rendering.md` — a long technique dossier with **tested** recipes (layout at 10k nodes in ~150 ms, instanced points/edges, bezier edges, bloom, labels and decluttering, semantic zoom, inertial camera + van Wijk fly-to, picking, ambient drift, 17 artistic treatments each with its "reserved truth channels", pitfalls such as additive whiteout and physarum inventing false connections). Runnable test pages are in `design/research/_scratch/`.
3. `design/shared/CORPUS.md` — the shared literary world and the graph generator. Load with `<script src="/design/shared/corpus.all.js"></script>`; then `ALEXANDRIA.makeGraph({ nodes, seed })` and `ALEXANDRIA.graphToTyped(graph)`. Nodes carry `label, type, cluster, weight, degree, year, provenance, ref` (+ a seed layout `x, y`); edges carry `kind, weight, provenance, confidence`; clusters are named after Ines Varley's motifs. ~820 nodes are *real* corpus entities (`ref` → `ALEXANDRIA.get(ref)` gives real text you can show when a node is opened).
4. `design/shared/vendor/README.md` (three.js WebGL + WebGPU builds, regl, ogl, d3-force, delaunay, simplex-noise) and `design/shared/fonts/README.md` (font pantry; `<link rel="stylesheet" href="/design/shared/fonts/fonts.css">`).
5. Optional inspiration: `design/research/01-…`, `02-…`, `03-…` dossiers; the shader material studies in `design/studies/shaders/` and ornament engines in `design/studies/ornament/` (both in progress — look, don't depend).

## Requirements (all of them)

**Data & scale** — `?n=` sets node count (default **5000**; must run well at **10000** nodes / ~35k edges; try 12000). `?seed=` changes the graph. Layout may be precomputed at load (show a beautiful loading/growth moment, not a spinner) or simulated live on the GPU.

**GPU** — WebGL2 or WebGPU (with a WebGL2 fallback or a clear message). Instanced rendering; no per-node DOM. Target 60 fps at 1600×1000 *and* 2560×1440 on a laptop GPU. Include a toggleable frame-time HUD (key `P`) and report honest numbers in your notes (the capture tool's headless rAF runs at 240 Hz, so use `performance.now()` frame deltas plus, if available, `EXT_disjoint_timer_query_webgl2`, or measure at inflated resolution — say how you measured).

**Camera** — inertial pan and zoom (zoom about the cursor; exponential smoothing; no jerk), optional orbit for 3D, animated **fly-to** on click / search / keyboard (smooth-and-efficient zoom à la van Wijk & Nuij or equivalent). Keyboard: arrows/WASD pan, `+`/`-` zoom, `0` or `Home` reset, `/` search-and-fly (a small, beautifully typeset search — not a SaaS search bar), `Esc` back out.

**Semantic zoom** — at least three levels with graceful cross-fades, not hard switches:
- *far*: the whole mind — clusters as fields / constellations / organs / weather, with cluster names; individual nodes dissolve into texture;
- *mid*: works, motifs, hubs become individuals with labels; edge structure legible;
- *near*: individual passages, notes, memories, hypotheses with readable labels; opening a node shows what it actually is (for real nodes: the real quote/text and its provenance), in a quiet, non-SaaS detail treatment that belongs to your world.
Labels must be crisp, decluttered and stable (no jitter).

**Relationships are real** — edges have kinds (`contains, wrote, annotates, echoes, cites, recalls, drafts, inferred, bridges`) and provenance (`book, human, claude, codex, antigravity`). Your visual language must let a viewer learn: what a real relationship looks like; how human-made links differ from agent-inferred ones (`inferred` edges have `confidence` — show uncertainty honestly); where the rare long-range `bridges` (discoveries) are. Hover highlights a node's true neighbourhood; selection holds it.

**The honesty rule (mandatory)** — state in one sentence which visual channels are *reserved for real relationships* and which are *decoration*. Then enforce it: key `D` toggles decoration off (ambient particles, drift, glow, growth, texture stop or vanish) and everything that remains is data. A small legend (key `L` or always quietly present) explains the marks. Decoration must never be line-shaped between two nodes unless that edge exists in the data.

**Ambient mode** — key `A` or `?ambient=1`: all chrome hidden, an autonomous camera that drifts and travels between regions forever (never a visible loop seam), slow evolutions of the field, occasional quiet "captions" (a cluster name, a real quote from a real node) typeset beautifully and fading. It must be something a person would leave running on a second monitor all evening. Any key or pointer move returns control.

**Deterministic views for capture** — support `?zoom=far|mid|near`, `?focus=<node ref or cluster name>`, `?ambient=1`, `?hud=0` so screenshots are reproducible.

**Identity** — this is a complete small world: its own typography (from the pantry), colour, chrome (minimal, original, never SaaS), loading moment and legend. A light-ground visualizer is as welcome as a dark one. No emoji, no stock icons.

## Deliverables (all inside `design/graphs/<your-id>/`)

- `index.html` (+ js/glsl files) — the visualizer.
- `NOTES.md` — concept; technique (layout, rendering passes, shaders, simulation); the honesty rule; semantic-zoom design; ambient-mode design; controls; measured performance; what is unresolved; what you would do with another round.
- `shots/` — at 1600×1000: `01-far.png`, `02-mid.png`, `03-near.png`, `04-selected.png`, `05-ambient.png`, `06-decoration-off.png`, plus one `--scale 2` hero still and an ambient video: `node design/tools/shot.mjs "design/graphs/<id>/index.html?ambient=1" - --video design/graphs/<id>/shots/ambient.webm --duration 14000`.
- `shots/tour.json` — a `--steps` file that exercises zoom, pan, hover, select, search, decoration toggle and ambient, taking shots; must run with zero errors.
- `meta.json`:
```json
{ "id": "<your-id>", "title": "…", "tagline": "one line", "concept": "2–3 sentences", "technique": "one paragraph",
  "renderer": "webgl2|webgpu", "honestyRule": "one sentence", "nodesDefault": 5000, "nodesTested": 10000,
  "performance": "measured numbers", "keys": "controls in one line",
  "url": "index.html", "ambientUrl": "index.html?ambient=1",
  "shots": [{ "file": "shots/01-far.png", "caption": "…" }], "video": "shots/ambient.webm" }
```

## Process

1. Record your model id first (the creative director verifies model selection): from the repo root, `mkdir -p design/docs/agents && echo "<your exact model id>" > design/docs/agents/graph-<your-id>.txt`.
2. Write the concept in `NOTES.md` — what is the *image* you are after? What would make someone stop and stare? What is your honesty rule?
3. Get the core image right first at far zoom with the full 5,000 nodes: **shoot it** (`node design/tools/shot.mjs "design/graphs/<id>/index.html?zoom=far" out.png --wait 4000`), open the PNG with the Read tool, and judge it as a picture. Iterate until the still frame is genuinely beautiful — composition, tonal range, density, colour, depth. Most graph views fail as images because they are uniform noise: fight for hierarchy, voids, rhythm, a focal structure.
4. Then motion (record short videos and extract/inspect frames), camera, semantic zoom, labels, interaction, honesty toggle, ambient mode.
5. Look–fix loops throughout: at least a dozen screenshot inspections over the session, at all three zoom levels and in ambient mode. Zero console/shader errors. Test `?n=10000`.

Plain HTML/JS/GLSL, ES modules welcome, no build step, no network. Run all commands from the repo root `C:\Users\abhin\.t3\projects\alexandria` (Git Bash on Windows; forward slashes; quote URLs containing `?`). Do not edit anything outside your folder (except your model-id file). Nothing gets committed to git.

## Final report (your last message)

Your model id; concept in two sentences; technique summary; honesty rule; measured performance at 5k and 10k; the three best moments; the three weakest things, honestly; what another round would add.
