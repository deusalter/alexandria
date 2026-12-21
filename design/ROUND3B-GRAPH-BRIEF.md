# Round three, second pass: less text, an embed mode, loose ends

19 December 2026. Read this whole file first. It applies to the five graph visualizers the owner kept: `celestial` (Uranographia), `cloisonne`, `murmuration`, `pixelfield`, `planet`. You are working on exactly one of them; your task message says which and lists what is specific to it.

## Background you need

`design/` is a visual design exploration for an app called Alexandria: an ebook reader, writing studio and personal knowledge archive in which three AI agents (Claude Code, Codex, Antigravity) can be summoned. Each graph visualizer in `design/graphs/<id>/` is a standalone prototype (plain HTML, CSS, JS, WebGL or canvas, no build step) that draws the same synthetic archive of about 5,000 records. In the last pass each one gained "the agent's hand": agents can rearrange and restyle the graph through declarative directives (`window.graph.direct(list)`), with a log, a visible mark of which agent arranged it, and a key that shows the graph untouched. Read your graph's `NOTES.md` (the "Round three" section at the top), `meta.json`, and its source before changing anything. `design/ROUND3-GRAPH-BRIEF.md` is the brief that pass was built to; its honesty rules still hold.

A copy of your graph's source as it stands now is in `design/archive/graphs-round3/<id>/`. Do not edit the archive. If you break something you cannot fix, restore from it and say so.

## Job 1: the text diet (most important)

The owner's words after using the prototypes: **"there is a bit too much AI subtitle text that is often unnecessary."**

They mean the explanatory sentences that sit on screen all the time: the tagline under the title, the sentence explaining the metaphor, the "honesty" sentence, rows of key hints, captions that narrate what the picture already shows, statistics nobody asked for, and agent reasons that run to three lines. It reads as a machine explaining itself.

Rules:

- **At rest, the picture and its labels carry the screen.** Always visible: a short title, the names that belong to the data, and one small, quiet way into help (a single key or mark). Nothing else by default.
- **Move, do not delete.** Everything explanatory (what the marks mean, the honesty rule, the full key list, how to read it) goes behind the one help or legend control, where it can be as complete as it is now. The honesty rule must still be reachable in one key press.
- **Keep what is functional.** The mark that says an agent arranged the view, and which one, stays on screen. Labels on data stay. A refusal stays in the log.
- **Shorten what remains.** Prefer a word to a phrase and a phrase to a sentence. An agent's reason in the log is one short sentence. Cut any sentence that explains the metaphor ("a bird in flight is only a likeness…") from the default view. No sentence on screen should need a second line at 1600 px wide.
- **Plain words.** No ornate or self-admiring copy. If a label would make sense to someone who has never seen this project, it is good.
- **A first-visit hint is allowed**: one short line that fades after the first interaction and does not come back in that session.

Count the words visible at rest in the far view before and after (not counting data labels) and report both numbers.

## Job 2: an embed mode

These graphs will be shown inside a themed app shell through an iframe. Add `?embed=1`:

- No title block, no page margin or frame of your own, no key-hint rows, no first-visit hint. The drawing fills the iframe edge to edge.
- All interaction still works: pan, zoom, select, the agent controls, the untouched-view key, the help or legend control.
- The agent-arrangement mark still shows.
- It must look deliberate at 900×600 and at 1600×1000.
- `window.graph.direct(list)` keeps working, and also accept the same thing by message: `window.addEventListener('message', …)` for `{ type: 'graph.direct', list: [...] }` from the parent window, replying with `{ type: 'graph.directed', ok, refused: [...] }`. Do not act on messages of any other shape.

## Job 3: loose ends

Your task message lists the visible faults left from the last pass. Fix the ones you can in this pass, in the order given. Do not start new features.

## Deliver

- The prototype updated in place, running with no console errors in normal and embed mode, at 5,000 records and at the tested maximum in `meta.json`.
- The six standard shots retaken with their existing file names (`shots/01-far` … `06-decoration-off`; keep each file's exact current name), the agent shots (`07` onward) retaken with their existing names, and two new ones: `shots/embed-900x600.png` and `shots/embed-1600x1000.png`. Capture at 1600×1000, scale 2, unless the existing file is a different size (check and match).
- `meta.json`: captions corrected where the picture changed; add `"embedUrl": "index.html?embed=1"`.
- `NOTES.md`: a short "Round three, second pass" section at the very top: what text moved where, the before and after word counts, how embed mode works, what you fixed and what you could not.
- A final report: what changed, what to look at first, what is still wrong, and anything you did not test.

## Working rules

- Edit only inside `design/graphs/<your id>/`. Read anything else; change nothing else. Other agents are working in the other graph folders and in `design/shell/` at the same time.
- Run tools from the repo root and `cd` there explicitly first. Capture with `node design/tools/shot.mjs <page path relative to repo root> <out.png> --scale 2 --wait <ms> --w <W> --h <H> --steps '<json array or path to a .json file>' --quiet`. Read the comment block at the top of `design/tools/shot.mjs` for the step types (`click`, `key`, `wheel`, `drag`, `wait`, `shot`, `eval`, …). It starts its own temporary server. A gallery server the owner is using runs on port 4173; leave it alone.
- Inside JSON step files use relative or `C:/…` paths, never `/c/…` (that creates a stray `C:\c` folder).
- Python is not installed; use node. Do not install packages.
- No git commands that change anything (no add, commit, stash, checkout, reset, clean).
- Never kill processes by name or wildcard.
- Look at your own captures before you call anything done; compare each retaken shot with the old one so nothing regressed.
- Realistic literary content from the existing corpus only.
- One focused pass, then report and stop.
