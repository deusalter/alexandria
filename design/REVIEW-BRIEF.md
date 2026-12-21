# Review Brief — for independent critics

You are an independent reviewer on the Alexandria design exploration. You did not make any of this work and you owe nothing to it. Your job is to **look hard, test for real, and write an honest, specific, useful critique** that (a) lets the designers iterate substantially and (b) helps the person who commissioned the exploration evaluate the concepts themselves.

Work alone; do not spawn subagents. **Do not modify any prototype, study or shared file.** You write only inside `design/reviews/` (your review file plus an evidence folder `design/reviews/evidence/<your-review-id>/` for screenshots you take).

First action (model selection is being verified): from the repo root `C:\Users\abhin\.t3\projects\alexandria`, run
`mkdir -p design/docs/agents && echo "<your exact model id>" > design/docs/agents/review-<your-review-id>.txt`

## Context to read first

- `design/BRIEF.md` — the master brief: what Alexandria is, the eight surfaces, the standard (originality is paramount; the bans; what is wanted), the non-negotiable reading/writing comfort rule, the knowledge-graph mandate and honesty rule, and the capture tool.
- `design/DIRECTION-BRIEF.md` and `design/GRAPH-BRIEF.md` — what the designers were asked to deliver.
- `design/shared/CORPUS.md` — the shared literary content (so you know what real data looks like).

## What exists

**Nine visual identities** — each in `design/directions/<id>/` with `DESIGN.md` (concept), `index.html` (interactive prototype; routes `#library #reader #studio #summon #human-memory #agent-memory #discovery #graph`), `meta.json`, `shots/` (screenshots + `tour.json`):

| id | name | territory |
|---|---|---|
| `01-dither` | Progressive Proof | computational texture: screens, 1-bit, press-sheet separations |
| `02-tafel` | Habitus | naturalist plates: computed bodies, determination slips |
| `03-atlas` | Zwischenraum | Warburg's atlas: black panels, photographic plates, the interval |
| `04-illuminated` | Mordant | illuminated relief/bitten printing, grown vines, watercolour |
| `05-machina` | Paper Engine | Kircher/Llull engraved combinatorial instrument |
| `06-codex` | Legenda | asemic encyclopedia: unreadable script resolving into language |
| `07-gloss` | Glossa | pure typographic commentary rings |
| `08-chart` | Fair Sheet | hydrographic chart: soundings, bearings, graded doubt |
| `09-wildcard` | Selvedge | hanging lengths of dyed silk (made by a different model family) |

**Image mockups** (AI-generated concept art, unconstrained by code) — `design/mockups/<direction-id>/` for 01–08 and `design/mockups/graph-visions/`, each with `mockups.json`.

**Eight standalone graph visualizers** — `design/graphs/<id>/` (`neural`, `celestial`, `filaments`, `pixelfield`, `abyss`, `mycelium`, `murmuration`, `loom`) with `NOTES.md`, `meta.json`, `shots/` (stills, `ambient.webm`, `tour.json`).

**Studies** — `design/studies/typography/`, `shaders/` (22 GPU materials), `ornament/` (13 generative drawing engines), `motion/` (12 transition studies), `interaction/` (7 comparative labs, 42 models).

## How to look and test

Everything is served statically from the repo root. Use the capture tool (run with no args for the full step list):

```
node design/tools/shot.mjs <page-path-or-url> <out.png> [--w 1600 --h 1000] [--wait 1500] [--scale 2] [--full]
     [--steps '<json or path>'] [--video out.webm --duration 6000] [--fps 4000]
```

- Pages are relative to the repo root, e.g. `design/directions/03-atlas/index.html#reader`. Quote anything containing `?` or `#`. Git Bash on Windows: forward slashes.
- Steps: `click, dblclick, hover, clickAt, move, drag, wheel, scrollTo, type (+into), key, wait, waitFor, eval, goto, shot, fps`. Use `eval` to measure things in the DOM (font sizes, line lengths, colours, element counts).
- It exits non-zero on uncaught page errors and prints console errors — note them.
- Open every PNG you rely on with the Read tool and actually look at it. To inspect motion, record a video and extract frames with ffmpeg (`ffmpeg -i in.webm -vf fps=1 out-%02d.png`).
- Existing `shots/` folders show what the designers chose to show. **Take your own** — at other window sizes (1440×900, 2560×1440), other states, other texts, after real interaction. Designers' screenshots are advocacy; yours are evidence.

Save evidence screenshots under `design/reviews/evidence/<your-review-id>/` and cite them by path in your review.

## How to judge

Be a serious critic: specific, unsentimental, fair. Praise only what earns it. Name clichés precisely. Quote what you measured.

**Always separate two scores (1–10 each):**
- **Artistic potential** — how original, coherent, beautiful and *alive* is the idea at its best? Would it be unforgettable if fully realised? Does it open territory nobody else has?
- **Implementation quality** — how well is it actually built right now: polish, consistency, correctness, comfort, completeness?

The commissioner has said: *"Do not discard unconventional concepts merely because they are less polished. Distinguish artistic potential from implementation quality."* A rough prototype of a profound idea must not be marked down as an idea; a slick execution of a tame idea must not be marked up as one.

For each thing you review, give:
1. **Verdict** in two or three sentences.
2. **Scores**: artistic potential / implementation quality (plus any lens-specific scores your assignment asks for).
3. **What to protect** — the 2–4 things that are genuinely excellent and must survive iteration.
4. **Problems**, ranked, each with evidence (screenshot path, measurement, repro steps) and why it matters.
5. **Fix list** — concrete and actionable: *Must fix* / *Should fix* / *Worth exploring* (bolder moves that would raise the ceiling, including things to steal from the studies, the image mockups or other directions).

## Format (important — designers will search for their sections)

Write your review to the file your assignment names. Structure:

```
# <Review title>
*Reviewer lens, date, model, what was tested and how.*

## Overview
(cross-cutting findings; a ranked comparison table with both scores; the strongest ideas anywhere; the most common failures)

## 01-dither
…
## 02-tafel
…
(one `## <id>` section per item you review, using the exact ids above — or the graph/study ids)

## Cross-pollination
(specific components worth transplanting from one work into another)
```

## Final message

Your model id; the path of your review; a five-line summary of the most important findings; your ranked table.
