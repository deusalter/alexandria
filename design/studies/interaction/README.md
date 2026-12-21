# Alexandria: interaction laboratories

These seven labs ask how a person reads, writes and remembers alongside three agents. Each lab answers its question in several competing ways, and every answer is a working model built on the corpus itself:

- her 114 annotations;
- *Moby-Dick* ch. 42;
- *The Unlit Coast* and *Datum*;
- 93 memories from 2011 to today (14 December 2026);
- 30 discoveries;
- the agents' recorded summons, hypotheses and understanding notes.

The design rules are:

- ink on paper, with a night condition;
- one text face (Source Serif 4);
- no stock icons, since every mark is drawn;
- no panels, tabs, bubbles or toolbars.

Open `index.html` to start. Inside a lab, Alt+1…9 switches model and Alt+N toggles night. `?solo=1` hides the frame, `#variant` deep-links to a model, and `?speed=3` speeds up streamed agent replies.

```
index.html          the table of contents (plates link to each model alone)
lab.css, lab.js     the shared frame: header, switcher, stage, verdict table, sigils, streaming
labs/<id>.html|js|css
meta.json           machine-readable index of studies, variants, shots and verdicts
shots/<lab>-<variant>.png   one plate per model (1600×1000, ?solo=1)
shots/tour-<lab>.json       shot.mjs step files that exercise each model; they write shots/tour-<lab>-<variant>.png
```

Re-run a tour with `node design/tools/shot.mjs "design/studies/interaction/labs/<lab>.html?solo=1" - --steps design/studies/interaction/shots/tour-<lab>.json`.

Agent behaviour is scripted. Agent text is real corpus text where the corpus has it. Where the corpus has none, it is written for the lab in the agent's voice, and is marked as such where it appears.

---

## Findings

### A. Marginalia (eight architectures)

**Question:** 21 of her notes and 11 agent glosses sit on one chapter. How should four hands live around a text that must still be read for hours?

**Recommended: keyed sidenotes**, with accreting slips on demand. A superscript numeral is the cheapest possible interruption: easy to skip, exact to follow. J and K step through the notes without leaving the text.

- **The page shape carries information.** Drifting columns make the argument visible as a shape, which is good for workshop mode and tiring for reading. The nested frame makes provenance purely positional, which is perfect for comparison and too wide for a laptop.
- **Accreting slips are the only model that shows a passage's interpretive history.** Readings appear as dated, signed slips glued at one edge. Slips overlap each other but never the text, and never her label. This is the right surface for "what has been said about this line over the years".
- **Signs before words.** Sign, lemma, scholion (`>`, `÷`, `※`, `?`) tells her what *kind* of attention a line received without showing any of it. It belongs in long reading sessions.
- **Positional dots are the floor.** They answer "has anyone touched this?" in four corners, with no colour needed.

### B. Summoning (six ways to call an agent to a place)

**Recommended: select, then call.** The selection is the address, so scope is exact. The answer is set below the line, where a reader expects learned matter, and it leaves a signed residue (a keyed sidenote) instead of a thread. Inline @mention is the same idea for the Writing Studio, where the caret is the address.

- **Residue matters more than arrival.** Every model was judged on what stays on the page afterwards. Threads were refused. Replies hang from the gloss.
- **The margin call keeps thinking and asking apart.** A note is hers until she addresses it, and the boundary is reversible.
- **Lettered keys suit Codex.** Its answer is letters pinned to her words plus a legend, so nothing is said that is not anchored. Each letter can be dismissed on its own.
- **The disputation suits contested hypotheses.** Two agents answer at once, with ≠ ≈ = drawn between sentences. It is the right form for cl-h-09 against cx-h-09.
- **The standing commission is the only model for questions that take time.** Findings accrete as dated slips in the essay's own notation (✓, P.A., Rep., E.D.).
- **Uncertainty is marked identically in every scene.** The agent's own hedges get a dotted underline, and a confidence figure appears only where the agent recorded one.

### C. Provenance (nine systems, five filters)

**Recommended: position, doubled by ink.** Position gives each voice a fixed place on every surface, and it survives greyscale and all three simulated colour-vision deficiencies. Ink is the fastest channel at normal vision, but it must never be the only one. Notation (rule style and lead mark) is the third channel, for lists and inline text where position is unavailable.

These readings come from the renders under each filter, not from a user study:

- **Ink** collapses under protan and deutan: her vermilion and Codex's verdigris converge. In greyscale only lightness is left.
- **Typeface** survives everything. It is loud on one page, and long agent answers in Plex Mono are a reading cost.
- **Resolution** says "machine" instantly in any filter, but cannot tell the agents apart. Use it as the agent-vs-human channel, never alone.
- **Rhythm and texture** are colour-free but fail on short notes (rhythm) or behind text (texture).
- **Printing process** is the most expressive. It reads as three materials (book, hand, machine) but costs legibility beyond a line.

The one-second glance test is built into the lab, with keys G and V and a running score table. A real study needs ten glances per system per filter from several people, and that has not been run.

### D. Navigation (five models, three timed tasks)

| Model | T1 door → ¶26 | T2 chapter → memory | T3 memory → discovery |
|---|---|---|---|
| Leap | 6 keys · ≈5.7 s | 6 · ≈7.1 s | 7 · ≈7.4 s |
| Bearings | 6 · ≈7.1 s | **2 · ≈1.9 s** | **3 · ≈3.5 s** |
| Rings | 7 · ≈7.4 s | 7 · ≈10.1 s | 5 · ≈6.8 s |
| The strip | 6 · ≈7.1 s | **2 · ≈1.9 s** | **3 · ≈3.5 s** |
| Command line | **5 · ≈4.1 s** | 5 · ≈4.1 s | 5 · ≈4.1 s |

The keystroke counts are shortest paths: a Dijkstra search over each model's own moves across the real archive of 469 places. The times are Keystroke-Level Model predictions, with K = 0.28 s per key and M = 1.35 s per decision. Her own times are recorded in each model's panel. Shift+1–3 starts a task and Shift+Enter watches it done.

**Recommended: the command line in the page, with bearings beside it.** The command line is the only model with a flat cost, 5 keys whatever the destination. It also names anything, including paragraphs by number, and shows the completion before Enter. Bearings turns the agents' links into directions on a compass rose, which makes following a thought across kinds (chapter → memory → discovery) cost 2–3 keys. That is cheaper than naming the destination, but only when a link exists. Rings is the best for orientation and the worst for travel.

### E. Selection & annotation

| Model | One underline costs | Misfires |
|---|---|---|
| Verbs in the margin | 1 drag + 1 key | Rare: selection is explicit and snaps to words |
| A drawn vocabulary | 1 stroke | Real: a hurried underline can read as a strike, so the recogniser says "not a mark" rather than guess |
| The keyboard alone | 2–4 keys (j , u) | Almost none: the cursor shows exactly what will be marked |

**Recommended: verbs in the margin over native selection, with the keyboard's units as the accelerator.**

- The keyboard model moves by the text's own units: sentence (j/k), clause (`,` `.`), word (w/b). A mark costs three or four keys.
- Gestures are how she marks paper, and they are the right primary input on pen or touch.

**Anchoring.** Her own chapter is revised six times: text inserted, a paragraph inserted, a replace, a paragraph deleted, a paragraph moved, and an external `git pull`. Five marks sit on it, including Claude's real s-07 mark.

- **Offsets** drift silently from revision 1.
- **Quote + context** (a fuzzy, stemmed match) survives moves and small edits. It found her H1 note at 89% on a partial phrase, and it orphans H2 honestly when the paragraph is deleted.
- **Edit-tracking** is exact through every in-app edit, but loses history on an external edit.

**Recommended anchoring:** edit-tracking, falling back to quote + context when history is missing, plus an orphan shelf with manual re-attach (R). Marks are never deleted silently.

### F. Discovery (four presentations, five real discoveries)

**Recommended: the interval.** It shows the two passages furthest apart with a blank between them. She writes in the gap first, and the agent's reading is shown only when she asks (Enter or `v`). It is the only model that protects her reading from the agent's. **The trail** is the companion model: it walks the discovery hop by hop, so that "this step does not hold" (key `x`) can be sent back instead of a blanket dismissal.

- **Support is computed from the archive, not from the agent's confidence.** The lab checks whether consecutive passages share words, motifs or direct links. It also checks whether the proper names a claim rests on appear anywhere in her own writing.
  - *Trosay is Thule* (d-17), which she dismissed, rests on "Thule: never · Pytheas: never". It reads as thinly grounded before anyone says so.
  - *No bottom* (d-28) and *The white on the sheet* (d-01) are well grounded.
- **The triptych flatters.** The frame lends a weak claim the same dignity as a strong one. It is right for a discovery she has *kept*, and wrong for one under judgement. Closing the wings (w) is a useful test of the claim on its own.
- **Every judgement takes words.** Keep, contest and dismiss are each one key (k, c, d). Each is followed by an optional written reason, which the agent receives.

### G. Memory (three human models, three agent models)

**Recommended for her memory: on this day, by resonance.** **Recommended for theirs: the audit, "What do you believe about me?"**

The governing rule is that *her memory is a record and an agent's memory is an estimate*, and the two must never be mistaken for one another.

- **Her memory** is solid-marked, dated, verbatim, in her ink, on plain paper. It is never paraphrased or scored.
- **An agent's memory** is first person, hollow-marked, framed with dashed rules, and set on a faint survey grid that only agent memory stands on. It always carries a confidence and a history.
- **Where her words enter an agent's file** (a verdict, a correction, a margin note), they keep her ink, her solid mark and quotation marks. The boundary stays visible even inside the agent's memory.

The human models:

- **Strata and core.** Fifteen years are laid down as layers, so quiet years (2018, 2024) and dense ones (2025, 2026) are seen at once. Pressing m drills a core through a motif, which answers "when did this start?" in one key; Fathers runs through 20 entries from 2012. The weakness is that geology implies older means buried.
- **Calendar as texture.** Every day since 2011 is woven into one sheet:
  - strokes for entries;
  - ticks for marks in books;
  - dots for chapters last touched;
  - a weekly "all years" weave that shows the December cluster.

  Codex's counted dates (27 Feb, 9 Jul, 12 Nov: "I report the dates as dates") lie over the cloth as a dashed, signed layer that o lifts off. This is the right way to let an agent annotate her time.
- **On this day: resonance.** Two printed rules compete:
  - "By the calendar" (±n days of 14 December in other years) is honest but blunt.
  - "By what she is doing" scores against today's list, last night's reading and chapter 21. It brings back *The bracket*, *The gap in the register*, Tobias's dictated letter and *Christmas, Northwich*, which is the right past for the page she is stuck on.

  Every row states its reason in words, and x sets an entry aside for today only.

The agent models:

- **Hypotheses, re-surveyed.** Each hypothesis is a line of soundings over time, with evidence for and against. Her verdicts are the only solid marks on the agent's chart. *The whiteness is the mother's forgetting* falls from 0.5 to 0.12 at her word. The keys are y (confirm), n (reject) and ? (why). The weakness is that numbers overstate precision.
- **Understanding, with its revisions.** A revision rail runs through every note. Earlier wording is struck but kept (for example, "a writer preoccupied with maps"), and her margin note sits beside the agent's text, not absorbed into it.
  - **Finding:** the corpus keeps only the current text plus notes on what changed, so "as of" cannot show what was believed. *Agents must keep superseded text.*
- **The audit.** She asks once, and three agents return twelve beliefs about *her*, not the work. Each comes with how it was learned (told / counted / inferred) and with *what the agent does because of it*. That last line is what makes memory accountable: Antigravity admits it moved Taunton to the top of the journey list on 10 November "and did not tell you why".
  - **Correct** replaces the agent's sentence with hers, held as stated by her, in her ink.
  - **Revoke** switches off the behaviour and leaves a dated, struck record that the belief was held.

---

## Cross-cutting principles

1. **Provenance before content.** Whose words these are must be known before they are read, by place first and ink second, and never by colour alone.
2. **Solid for what happened, hollow for what is inferred.** Her marks are solid and agents' marks are hollow, on every surface. An agent's statement always carries "I think", a confidence or a history. Her record carries none of these, because it is not an estimate.
3. **Her words are never paraphrased.** When her words appear inside an agent's surface (a verdict, a correction, a margin note), they keep her ink, her mark and quotation marks. Agents quote her and never absorb her.
4. **Answers arrive where the question was asked.** The selection, the caret or the margin is the address, and the answer leaves a signed residue on the work, never a thread or a panel.
5. **Address by the text's own units.** Sentences, clauses, ¶ numbers and quotations, not offsets or pixels. This is also how marks survive revision: quote + context outlives offsets.
6. **Let her think first.** Where an agent's reading would anchor hers (a new discovery about her own work), sequence it: her blank, then the agent's reading.
7. **Evidence from the archive, not the agent's confidence.** Support for a claim is computed from what the archive shares (words, motifs, links, names she has actually written) and shown before the claim is judged.
8. **Every judgement can take words, at the right grain.** Keep, contest and dismiss are each one key, but a reason can always follow. Contest the failing step, not the whole.
9. **Nothing is silently lost.** Orphaned marks go to a shelf, revoked beliefs are struck rather than erased, and superseded wording is kept. Forgetting is an act with a date.
10. **Rules that choose are printed.** Whatever surfaces a memory, ranks a destination or grades support states its reason in a sentence she can read and disagree with.
11. **Every action has a key, and its cost is counted.** Keystrokes and KLM time are design criteria. A flat cost (5 keys to anywhere) beats a clever path that only exists sometimes.
12. **Calm by default, depth on demand.** The reading page carries numerals and signs, and the apparatus is summoned. Time-based work (commissions, the agents' memory) accretes, and it never interrupts.

---

## Open questions

- **Provenance at scale:** is position plus ink enough when all three agents and she have written on the same line? And what does a screen reader announce for "position"?
- **Glance-test data:** the provenance score table and the navigation timing panels are instruments waiting for people. Every predicted number here (KLM) needs a measured one.
- **Gestures without a pen:** is a drawn vocabulary worth having on a trackpad, or only on a tablet? The recogniser is deliberately simple. How often does "not a mark" happen in an hour of real reading?
- **Retention policy for agent memory:** how long should a revoked belief stay visible? Can an agent be stopped from re-inferring something she revoked, and how would she know?
- **Resonance weights:** rarer motifs count more. Should she be able to tune or teach the rule, and does a tunable rule stay legible?
- **Confidence numbers at all?** Several agents' figures are moods (0.66). Should they be words (weak, held, confirmed) with the number one key away?
- **Discovery volume:** the interval protects her reading but is slow. What is the triage surface for thirty discoveries in an evening, and when is it right to simply be told?
- **External edits:** edit-tracking loses history on a `git pull`. Should anchors be written into the manuscript repository itself?
- **Night inks:** the four provenance inks were tuned for paper. Their night values pass a glance but have not been checked under CVD simulation.

## Limitations of this build

- Agent replies are scripted, either templates per agent temperament or recorded corpus answers. Nothing calls a model.
- Five marginal glosses (Lab A) and four anchors (Lab E) are written for the lab and flagged as such. Everything else is corpus text.
- The layouts are designed for a 1600×1000 window and hold down to about 1280px wide. They are not responsive below that.
