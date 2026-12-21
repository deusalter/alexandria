# Theme polish swarm: brief for one theme worker

You own one theme of Alexandria's app shell: `design/shell/themes/<id>/` (`theme.css`, `theme.js`). Edit nothing outside that folder. Other workers are editing the other themes and the skeleton at the same time.

Alexandria is a design prototype (plain HTML/CSS/JS, no build step) of a local-first reader, writing studio, research workspace and personal archive with summonable agents. One skeleton, eleven themes. Read first, in this order:

1. `design/shell/THEME-CONTRACT.md` (what a theme may and may not do; newest passes at the top)
2. `design/shell/NOTES.md` (sections 8 to 11)
3. your theme's two files

## How to look at it

Run from the repo root (`C:\Users\abhin\.t3\projects\alexandria`). Python is not available; use node.

- One still: `node design/tools/shot.mjs "design/shell/index.html?theme=<id>&nohint&light=<day|night>#<place>" <out.png> --scale 1 --wait 2500 --w 1280 --h 800 --quiet`
  Places: `library`, `reader`, `studio`, `human-memory`, `agent-memory`, `discovery`, `graph`.
  `--steps '<json or file>'` drives clicks, keys, wheel, eval. In JSON step files use relative or `C:/` paths, never `/c/...`.
- All nine standard stills of your theme: `node design/archive/shell-audit/p3/capture.mjs <id> shots` (must end `problems: 0`).
- View every still you take. Numbers alone are not enough; look at the picture.
- Put scratch stills in your own scratch folder, not in the repo.

## What to do

Audit your theme in every place, by day and by night, at 1024x720, 1280x800, 1600x1000, 1920x1080 and 2560x1440, then fix what you find. Work through this list and report on each line:

1. **Nothing cut.** No title, label, note or control is clipped or ends in "…". Whole text, two lines, or the archive's real short form. Her own words (notes, manuscripts) are never truncated.
2. **Type size.** Nothing a person must read is under 10 px rendered; body text in Reader and Studio at least 16 px at 1280.
3. **Line length.** Reader and Studio running text hold 60 to 75 characters a line at every size. Measure it and report the number at 1280 and 1920 for both places.
4. **Contrast.** Text at least 4.5:1 against its ground, day and night, including agent cards, the hand panel, menus, Go to, and paragraph numbers.
5. **Nothing collides.** No text over text, no rule through letters, nothing under the head, no half-cut first row in a list.
6. **Large screens.** At 1920 and 2560 the place uses the screen (the skeleton provides `--ax-scale`; read the contract). No small island in a corner.
7. **Less text.** At rest a screen shows content, a short title and navigation. Explanation belongs behind Help. Marks that say who made or confirmed a thing ("confirmed by human", "found by Codex · date", inference against asserted) are content and stay. Remove captions, counters and legends that only explain the interface.
8. **Her memory and the agents' memory look different at a glance,** and the three agents (Claude Code, Codex, Antigravity) are told apart by more than colour. No agent's running text is set in a condensed or display face.
9. **Beauty.** This theme has its own identity; make each place worthy of it. Fix the weakest place first. No generic card grids, no chatbot bubbles, no decorative gradients. Reading and writing must be exceptionally comfortable.
10. **Keyboard.** Arrow keys on the shelf, Enter to open, Esc back, Tab order: nothing in your theme breaks them. With a word in Find, arrows step only through matches.

Rules:

- Keep every edit small and complete: the theme must load without errors after each save, because the owner may open it at any moment.
- No new always-on explanatory text. No network fonts or assets; local files only.
- Do not edit the skeleton (`design/shell/js`, `design/shell/css`, `index.html`), other themes, `design/graphs`, or `design/directions`. If a fault needs a skeleton change, do not make it: describe it in your report (file, rule, what to change).
- Do not commit anything.

## Report (short, plain)

- What you changed, by place.
- The ten lines above: pass / fixed / still wrong, with the number or still that shows it.
- Characters per line, Reader and Studio, at 1280 and 1920.
- `capture.mjs <id> shots` final line.
- Skeleton faults you found but could not fix.
- What you did not test.
