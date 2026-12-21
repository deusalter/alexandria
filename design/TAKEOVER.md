# Takeover note (read after your assignment prompt)

A previous designer worked on your assignment for about 48 minutes and was then interrupted by a staffing change — not a quality problem. Their work is valuable and is preserved in your folder. You are now its owner, and your job is to **continue and complete it, not to restart it**.

## What exists

- **Their written design document** in your folder (`DESIGN.md`, or `NOTES.md` / `README.md` for studies) — the concept, spatial model, provenance system, typography, palette, refusals. This is the record of their design decisions.
- **Their code** — many files complete, a few stubs (often the graph), nothing yet verified as finished; usually no final `shots/`, `tour.json` or `meta.json`.
- **A progress record** at `design/docs/handoffs/<your-id>.md` (e.g. `01-dither.md`, `shaders.md`, `ornament.md`): the files they wrote and edited in order, the commands they ran with trimmed output, which screenshots they produced and inspected, and the last actions before they stopped. Use it to see what was built in which order and where the work stopped.

## How to take over well

1. **Record your model** (the creative director verifies model selection): as your very first action run, from the repo root,
   `mkdir -p design/docs/agents && echo "<your exact model id>" > design/docs/agents/<your-id>.txt`
2. Read the briefs your assignment names. Then read the existing design document in full, the progress record, and **all** existing code in your folder.
3. **Run it and look at it before judging**: screenshot every route/state that exists with `node design/tools/shot.mjs …` and open the PNGs. Note what works, what is broken, what is missing, what is weak.
4. **Continue their design.** Their concept, spatial model, provenance system, naming and built surfaces stand unless you can state a concrete, brief-grounded reason to change a specific thing. Refine, complete and deepen; finish what they were in the middle of (see the end of the progress record) before starting new parts. Do not rewrite working files from scratch out of taste alone.
5. You own the result: where something is mediocre, generic, broken, or violates the brief (reading comfort, the bans, originality), rework that part boldly. When you change one of their decisions, record it in the design document under a heading **"Changes since handoff"** with the reason.
6. Finish **every** deliverable your assignment lists, including the look–fix screenshot loops, zero console errors, and the final report. Scratch folders (`_lab/`, `work/`, `lab/`) may stay if useful but the prototype must not depend on them unless documented.
