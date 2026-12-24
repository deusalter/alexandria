# Discoveries from one passage

Two ways of spending the same calls, from the same starting passages:

- **pairs**, how Discoveries worked before, and still does between two books you choose: the computer proposes pairs, your agent judges each.
- **bears** (`server/connections/look.mjs`, `finding.mjs`): your agent reads passages you wrote or marked, eight with one call when nobody is waiting and four when you are, and says the idea of each that has one, in plain sentences; the computer searches the archive with them, and your agent picks the one passage that bears on it, for or against, or none. One call for each idea.

```
node scripts/eval-discoveries.mjs --set <set.json> --notes <notes.json> --way bears --together 8 --out <run.json>
node scripts/eval-discoveries.mjs --set <set.json> --notes <notes.json> --way pairs --out <run.json>
node scripts/rate-discoveries.mjs --notes <notes.json> <run.json> <run.json>
```

Two raters from different makers (Sonnet 5.6, and Codex with its own model) read every find with the passages around it, all runs mixed, without the way or the agent's own sureness. Ten decoys, links an agent wrote to sound right, are always among them.

**Good**: both give 2 or 3, and one gives 3. **Wrong**: one gives 0, or both give 1. The rest is fair.

## Development

The agent is Claude Code with its own model (Opus 5.6). 23 starts, 12 from an invented person's notes, 7 from marked paragraphs, 4 without an idea. Numbers were chosen on this set, so they flatter the new way.

| | calls | finds | good | good that contradict | fair | wrong |
|---|---|---|---|---|---|---|
| pairs | 42 | 7 | 4 | 3 | 3 | 0 |
| bears, one passage a call | 42 | 13 | 12 | 5 | 0 | 1 |
| **bears, eight passages a call** | **22** | **14** | **12** | 2 | 1 | 1 |
| decoys | | 10 | 1 | 1 | 6 | 3 |

- The starts of this set were picked by hand, so nearly all hold an idea. In 160 everyday notes as they come, most don't: one passage a call spent five of nine calls on them and found one thing. Eight a call: 4 finds in 8 calls, on the same archive.
- Reading eight takes your agent 28 to 39 seconds, four about 15, choosing about 8.
- The one called wrong got 3 from one rater and 0 from the other. Rated a second time, decoys and finds move by a point here and there; no decoy was good the first time.
- 18 present-day opinions (parking, pension defaults, boss fights) in an archive of only the ten old books and each other: 13 gave nothing. The other 5 were matched among themselves, and the raters gave them 2s and 3s.
- The agent has to be 60 sure of 100, the same for what agrees and what contradicts. "While you write" asks for 85, since there it interrupts. Finds between 60 and 85 were rated as high as those above, and at 85 only 4 of the 13 would have been shown.

## The sealed set

Frozen before it exists: the prompts, 60, eight passages a call, 20 passages from books and 20 of the person's own, everything in `look.mjs` and `bearing.mjs`, the raters, their question and the meaning of good and wrong above.

- Written by an agent from another maker (Gemini 4 Neon) that sees neither the code nor this page's numbers: 36 starts, at least 12 from the notes and essays of an invented person, 12 with no good answer in the archive.
- Opened once. With Claude Code three runs: pairs, bears with eight a call, bears with one a call. With Codex two, pairs and bears with eight, for comparison: they decide nothing.

### What decides

Written on 22 December 2026, before the set was. Only the runs with Claude Code count.

1. **New or old.** Bears with eight a call replaces pairs if it gives at least twice as many good finds per call, and if its share of wrong finds holds: of all the finds of its run at most one in ten is wrong, in every case; and the share is not more than five points above that of pairs, or there is not more than one wrong find more than pairs has, whichever allows more. So 1 of 14 passes and 2 of 14 fails. With fewer than ten finds in its run (1 of 9), the number is too small to decide this rule: that is said, and the development set and this one are reported apart, never added up.
2. **Eight or fewer.** Finds that contradict are counted apart: the finds that are good, and where the agent said "contradicts". Divide them by all good finds of the same run. Eight a call stays unless its number is less than half of the number for one a call. (If one a call has no good find that contradicts, eight stays.)
3. If eight falls by the second rule, it becomes four a call, and four is measured on another set, never on this one. That other set is written on the same evening by the same agent from the same instructions, and stays closed unless it is needed.

On the development set eight a call passes the first rule, with 1 wrong of 14 finds against none of 7 for pairs, and fails the second, 2 of 12 against 5 of 12.

**The rule about wrong finds was changed twice on 22 December 2026, before the set was written.** Both changes were made knowing the development numbers above, so you can judge them:

- At first it said "the number of wrong finds in its run is not higher". A plain number punishes the way that finds more, and one that finds nothing would pass best. So it became a share: at most one in ten, and not more than five points above pairs.
- With no wrong find for pairs, that share still let a single wrong find among fewer than 20 decide. On the development set 1 of 14 is 7 in 100, so eight a call would have failed by one find. One wrong find cannot be told from chance, and a rule that a single one decides says nothing about the method. So one more than pairs is allowed, and one in ten stays the limit in every case. With this change the development run passes the first rule; before it, it did not.

The rule about contradictions was not changed.

### What it gave

Opened once, on the evening of 22 December 2026, with the code as frozen and the word vectors in place. 36 starts: 12 of the person's own, 12 marked in ten books, 12 written to have no good answer. No call failed in any of the five runs.

| | calls | finds | good | good that contradict | fair | wrong |
|---|---|---|---|---|---|---|
| Claude Code, pairs | 69 | 7 | 3 | 2 | 3 | 1 |
| Claude Code, bears, one passage a call | 64 | 21 | 19 | 4 | 2 | 0 |
| **Claude Code, bears, eight passages a call** | **33** | **21** | **21** | **5** | 0 | 0 |
| Codex, pairs | 60 | 18 | 5 | 3 | 13 | 0 |
| Codex, bears, eight passages a call | 33 | 19 | 18 | 4 | 1 | 0 |
| decoys | | 10 | 0 | 0 | 5 | 5 |

1. **New or old: new.** Eight a call gives 21 good finds in 33 calls, pairs 3 in 69: 0.64 a call against 0.04, where twice as many was asked. None of its 21 finds is wrong. More than ten finds, so the number is large enough to decide.
2. **Eight or fewer: eight.** 5 of its 21 good finds contradict, 4 of 19 with one a call: 0.24 against 0.21, where half was asked.
3. Not needed. The other set was written and stays closed.

What these numbers do not say:

- **They say nothing about drafts.** Discoveries has begun with your drafts too since the freeze, and the measuring script makes none. An archive without drafts sends your agent the same questions as measured, letter for letter; `tests/connections-look.mjs` holds that.
- One set, one invented person, the ten starter books, one run each. The set was written to hold ideas in two starts of three; everyday notes hold far fewer.
- One start written to have no answer got one, with eight and with one a call, and both were rated good. The other eleven gave nothing in either run.
- Codex decides nothing. Its first run was stopped from outside because the computer was short of memory, and the next one, just begun, with it. Neither had written a result. Both were run again from the start with the same command.
- Six decoys used the same numbers for their notes as this set. For the rating the notes of the set got other numbers, in a copy; no word of a find changed.

The set is `discoveries-sealed-36.json` with `discoveries-sealed-notes.json`, and every find with its two ratings is in `discoveries-sealed-36.result.json`. They have been opened, so they cannot decide anything again.

## With Antigravity

The same opened set on 23 December 2026, with Antigravity's own chosen model, Gemini 4 Neon, eight passages a call. It was measured to see whether Antigravity can be asked for Discoveries, and nothing else was changed because of it. The finds were rated blind once more, mixed with those of Claude Code from the run above and the ten decoys (`discoveries-antigravity.result.json`).

| | calls | finds | good | good that contradict | fair | wrong |
|---|---|---|---|---|---|---|
| Claude Code, the run above | 33 | 21 | 18 | 4 | 3 | 0 |
| Antigravity, `--effort low` | 32 | 15 | 13 | 3 | 1 | 1 |
| decoys | | 10 | 0 | 0 | 6 | 4 |

- **As the app calls it, it is too slow.** The first question, eight passages, took 112 to 175 seconds four times, and the fifth ran past the 180 seconds the app gives it. That run ended there, without a result.
- At low effort eight passages took 54 seconds and choosing 23; the longest answer took 61.
- The wrong one misreads a joke in Walden. Thoreau offers to keep the poor as he keeps himself, and they prefer to stay poor; the find says that they were ashamed to depend on him.
- It finds less, and what it finds is nearly always good. It was to be asked only if it said nothing wrong, so Discoveries stays with Claude Code.
- The raters called all 21 finds of Claude Code good the first time and 18 of them now: ratings move by a point.
- One run, and one find decides here. Another run may have none, or two.
