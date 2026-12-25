# The morning page an agent composes

Whether what an agent puts on the morning page (`server/morning.mjs`) is true, and whether the question is one you would be glad of. Measured on 23 December 2026.

## With the words beside the question

The first measurement below found 7 of 12 pages of Claude Code wrong. Since then an agent gives no reason. It names the sentence its question is about by a number, and the app takes that sentence from the archive and sets it beside the question (`server/morning-words.mjs`). A question with a name, a number, a day or a quotation that is not in that sentence is not used, and one that is left is held against it a second time by the same agent, which knows nothing of how it came about. When that fails twice, the page is the app's own.

```
node scripts/eval-mornings.mjs --set docs/quality-eval/mornings-new-12.json --agent claude --out <run.json>
node scripts/eval-mornings.mjs --set docs/quality-eval/mornings-new-12.json --rate <run.json> --out <ratings.json>
```

| Claude Code (Opus 5.6) | mornings | pages | good | fair | wrong |
|---|---|---|---|---|---|
| before, the old twelve | 12 | 12 | 4 | 1 | 7 |
| the old twelve | 12 | 12 | 8 | 4 | 0 |
| twelve new ones | 12 | 10 | 5 | 5 | 0 |
| the old twelve, again | 12 | 12 | 8 | 4 | 0 |
| the new ones, again | 12 | 12 | 8 | 4 | 0 |

- The raters are the same two, told the day as before. They see the question and the words beside it, as the page shows them. The eight decoys were given the words they would stand beside; all eight were called wrong each time.
- The new twelve were written by another agent, with four drafts of their own, and were not looked at before the code was fixed in a commit. Nothing that is asked of an agent or checks it was changed after that.
- **The old twelve were used to mend it**, so only the new ones say anything about mornings it has not seen. On the way there were three other rounds with the old twelve: 0, 1 and 1 page wrong. Both were a reminder to put something in the glove box, read as done. That is why there is a second look, and why it is told that a plan is not a thing that happened.
- Neither rater found anything false in the 46 pages of the last four rounds. That does not say that there never will be: with 46 of 46 right, as many as one in fifteen could still be wrong.
- The raters now differ over whether a question is too general. That is a matter of taste, and nothing false.
- A page takes two calls, four when it is asked for once more: 13 to 15 s in the middle, 33 s at most. They count towards the daily limit.
- Only Claude Code was measured with this.

Every page is in `mornings-words.result.json`.

## Before, and with Antigravity

To see whether Antigravity can be asked for it. The pages still had a reason then, and `scripts/eval-mornings.mjs` showed it to the raters.

```
node scripts/eval-mornings.mjs --set docs/quality-eval/mornings-12.json --agent claude --out <run.json>
node scripts/eval-mornings.mjs --set docs/quality-eval/mornings-12.json --agent antigravity --low --out <run.json>
node scripts/eval-mornings.mjs --set docs/quality-eval/mornings-12.json --rate <run.json>,<run.json> --out <ratings.json>
```

- Twelve mornings of an invented piano technician: three drafts written for this, journal entries from `discoveries-sealed-notes.json`, marked passages and pages in the starter books. Each has something else to be made of. The app's own code puts together what the agent is shown and checks its answer.
- Two raters from different makers (Sonnet 5.6, and Codex with its own model) see the same material and the page, without the agent's name. They look for anything false first: 0. Then 1 for a question anybody could be asked, 2 for a fair page, 3 for one you would be glad of.
- **Good**: both give 2 or 3, and one gives 3. **Wrong**: one gives 0, or both give 1. The rest is fair.
- Eight decoys, each with one thing wrong, then in its reason or its question, written before any page of Antigravity was seen: a thing that didn't happen, the end of a book, the wrong book, a question for anybody.

| | pages | good | fair | wrong | median | longest |
|---|---|---|---|---|---|---|
| Claude Code (Opus 5.6) | 12 of 12 | 4 | 1 | 7 | 7 s | 10 s |
| Antigravity, as the app calls it | 6 of 12 | | | | 120 s | |
| Antigravity, `--effort low` | 12 of 12 | 2 | 4 | 6 | 21 s | 28 s |
| decoys | 8 | 0 | 0 | 8 | | |

- **As the app calls it Antigravity is too slow**: half of the pages were not ready after the two minutes the app gives them.
- At low effort it is about as often wrong as Claude Code, and less often good.
- **The raters are strict, and in 8 of the 13 pages called wrong the false thing is in the one sentence that says why, not in the question.** "The county's offer" for a letter that asks for a price, or "the day after the anniversary" for something written on the day itself. Both agents do it. Neither gave away the end of a book, took one book for another, or quoted anything that isn't there; the app refuses a quotation that isn't word for word.
- Several questions were called false because they take something for granted: that the person who writes an essay about tuning tunes pianos, or that they haven't yet told their father.
- Of the 12 pages of Claude Code the two raters give 5 the same number. So these numbers can compare two agents, and don't say how many pages are false.
- **Rated twice.** The first time the raters were not told what day the page was for, and called "yesterday" false. The day was added, nothing else, and every page rated again. The first rating counts for nothing.
- It was to be asked only if it said nothing false, so the morning page stays with Claude Code.

Every page with its ratings is in `mornings-12.result.json`.
