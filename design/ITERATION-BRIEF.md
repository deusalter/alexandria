# Iteration Brief — round two

Round one proved nine real concepts. Round two is where they become unforgettable. This is **not** a bug-fix pass: expect to rebuild whole surfaces where the critique says the idea was not carried through.

Your round-one work is archived, working, at `design/archive/round1/`. You can be brave; nothing can be lost. Never edit the archive.

## Read first

1. Your own sections (`## <your id>`) in every file in `design/reviews/`, and each file's `## Overview` and `## Cross-pollination`. Evidence paths are cited there; open the images that matter to you.
2. The creative director's note in the message that sent you here. Where it and a review disagree, the note wins; where you disagree with either, say so in your `DESIGN.md` and argue it.

You do not have to obey every suggestion. You do have to answer every **Must**: fixed, or declined with a reason.

## What the whole set needs

1. **Keep the idea alive on the reading page.** Five directions' readers were the same picture: a 560–620 px serif column on off-white with notes to one side. With the chrome cropped off, your reader and studio must still be attributable to you at a glance, through page architecture, ground, light, leaf, edge and the behaviour of the margins. Never through texture behind the words.
2. **Do not share a recipe.** If you used Source Serif 4 at 20/31.6 on a 590 px measure, change it. Choose a text face and page proportion that belong to your world, and measure it: 58–72 characters per line, at least 7:1 contrast for body text, at least 4.5:1 for anything meant to be read, and nothing meant to be read under 13 px.
3. **Close the gap to your own mockups.** The concept images were braver in scale, colour and composition than the builds. Take back at least one thing you flinched from.
4. **No agent answer in a box.** If a reply lives in a bordered rectangle in the right-hand column, it is a chat panel in costume. Find its native form.
5. **Transitions are designed moments.** At least two route changes must have a real in-between in which something from the old surface becomes something on the new one. Interruptible, under about 900 ms, and respectful of `prefers-reduced-motion`.
6. **Use the studies.** `design/studies/` holds shader materials, ornament engines, motion and interaction models that almost nobody used. Take something, and make it yours.

## What every graph needs

- **Between far and near, draw aggregates**: one bundle per pair of clusters, with thickness equal to the number of real relations. Individual edges appear only when both ends are in view, plus those of the hovered node. No haze and no hairball at any zoom.
- **Selecting a hub must stay readable.** Draw at most about 40 edges, grouped by kind and destination, and list the rest.
- **Real records versus generated ones are told apart at mark level**, before any click. Enter on a generated node must answer, not fail silently.
- **Enter from where you were**: open on the node of the thing just being read, then pull back. Leave by falling into a page.
- **The ambient mode says something true while you watch**: an occasional quiet caption with a real quotation or fact from a real record.
- Support `?n=` (tested at 10,000), `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1` and `?hud=0`.
- State the honesty rule on the graph itself in one sentence, in your own world's words.

## Rules

- Protect what the reviewers said to protect.
- Keep the route names, file locations and `meta.json` schema. Keep `shots/` and `tour.json` current: recapture everything that changed, delete stale images, and make sure each caption describes the image it names.
- Work only in your own folder. Work alone; do not spawn subagents. Nothing is committed to git.
- Save to disk as you go.
- This is someone's working computer. Never kill processes by name, window title or wildcard (`taskkill /IM`, `taskkill /FI`, `Stop-Process -Name`, `pkill`). Stop only a process you started, by its exact PID. The capture tool starts and stops its own server, so you rarely need one.
- The look–fix loop applies: capture, open the image, criticise, fix, repeat. Check 1440×900 and 2560×1440 as well as 1600×1000. Zero console errors, and the whole tour must run clean.

## Deliver

- The iterated prototype, with refreshed `shots/`, `tour.json` and `meta.json`.
- A section in `DESIGN.md` (or `NOTES.md` for graphs) titled **Round two**: what changed and why; each *Must* and your answer to it; what is still weak.
- Final message: the three biggest changes; Musts declined and why; what you verified and how; what is still weak.
