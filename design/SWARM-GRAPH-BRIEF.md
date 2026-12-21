# Graph swarm: brief for one graph worker

You own one fullscreen knowledge-graph visualizer of the Alexandria design prototype: `design/graphs/<id>/`. Edit nothing outside that folder. Other workers are editing the other graphs and the app shell at the same time.

Plain HTML/CSS/JS and WebGL, no build step. Read first: your graph's `NOTES.md` (newest notes), `meta.json`, then its `js/`.

## How to look at it

Run from the repo root (`C:\Users\abhin\.t3\projects\alexandria`). Python is not available; use node.

- Standalone: `node design/tools/shot.mjs "design/graphs/<id>/index.html" <out.png> --scale 1 --wait 5000 --w 1600 --h 1000 --quiet`
- As the app embeds it (no chrome): add `?embed=1&hosted=1`.
- `--steps '<json or file>'` drives clicks, keys, wheel, drag, eval. In JSON step files use relative or `C:/` paths, never `/c/...`.
- Inside the app: `node design/archive/shell-audit/p5/holdall.mjs <outdir> <id>` (before, arranged, held, released, reverted in one contact sheet) and `node design/archive/shell-audit/p4/onestep.mjs <id>` (must print OK).
- View every still you take. Put scratch stills in your own scratch folder; official stills go in `design/graphs/<id>/shots/`.

## The bridge (do not break it)

The app talks to the graph by `postMessage`:
- `{type:'graph.direct', list:[...]}` → reply `{type:'graph.directed', ok, applied, refused:[{index,verb,reason}]}`. One `direct(list)` is one step.
- `{type:'graph.control', op:'revert'|'stepBack'|'untouched'|'legend', on?}` → reply `{type:'graph.controlled', op, ok}`.
- One `stepBack` undoes one whole request. `revert` and the last `stepBack` restore camera, zoom and selection. While `untouched` is on, show the pre-agent view including the camera; on release return exactly to the agents' view.

## What to do

### A. Make it hold at every size and setting

Check hosted and standalone at 1024x640, 1280x740, 1600x1000, 1920x1080 and 2560x1440; with reduced motion (`prefers-reduced-motion`); with decoration off; with `?n=20000` if your graph supports a node count. Fix what you find:

1. The resting view fits the viewport with margin; nothing cut at any edge; on large screens the graph uses the screen and labels grow with it.
2. No label under 10 px; no label over another; no line through letters.
3. Real relationships and decoration can be told apart, and decoration can be switched off without losing a real link.
4. Semantic zoom: far, middle and near each show something the others do not; no level is mostly empty.
5. Reduced motion: no long sweeps; state still changes correctly; step back and revert leave no leftovers.
6. Frame time stays smooth while panning and zooming; say what you measured.
7. No console errors.

### B. Give the agents better hands

The owner's direction: agents (Claude Code, Codex, Antigravity) can rearrange the graph "to make it look cooler as they see fit". What has worked: whole-image moves (light, ink, paper, weather, plate, time of day, projection, palette, depth). What has failed: figures and lettering drawn on top of the graph.

1. Read the looks your graph already has. Add **two new whole-image looks** that are clearly different from them and from each other, each expressible as a `graph.direct` list, each reversible by one `stepBack`. Each agent should have a recognisable taste.
2. Each look must keep every real relationship readable and say, in one short line in the graph's own agent stamp, who arranged it. No other new text.
3. Document each look in `NOTES.md` with the exact directive JSON so the app can send it.
4. Stills of each new look in `shots/` at 1600x1000.

Rules: keep every edit small and complete, so the graph loads without errors after each save. No network assets. No new always-on explanatory text. Do not commit anything.

## Report (short, plain)

- What you changed.
- Section A, the seven lines: pass / fixed / still wrong, with the number or still that shows it.
- Section B: the two looks, their directive JSON, their stills.
- Output of `onestep.mjs <id>` and what the `holdall.mjs` sheet shows.
- What you did not test.
