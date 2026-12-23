# Discoveries from one passage

Two ways of spending the same calls, from the same starting passages:

- **pairs**, how Discoveries works now: the computer proposes pairs, your agent judges each.
- **bears** (`server/connections/look.mjs`, not used by any route yet): your agent says the idea of one passage in plain sentences, the computer searches the archive with them, and your agent picks the one passage that bears on it, for or against, or none. Two calls; one when the idea is already kept.

```
node scripts/eval-discoveries.mjs --set <set.json> --notes <notes.json> --way bears|pairs --out <run.json>
node scripts/rate-discoveries.mjs --notes <notes.json> <run.json> <run.json>
```

Two raters from different makers (Sonnet 5.6, and Codex with its own model) read every find with the passages around it, all runs mixed, without the way or the agent's own sureness. Ten decoys, links an agent wrote to sound right, are always among them.

**Good**: both give 2 or 3, and one gives 3. **Wrong**: one gives 0, or both give 1. The rest is fair.

## Development

The agent is Claude Code with its own model (Opus 5.6). 23 starts, 12 from an invented person's notes, 7 from marked paragraphs, 4 without an idea. Numbers were chosen on this set, so they flatter the new way.

| | calls | finds | good | good that contradict | fair | wrong |
|---|---|---|---|---|---|---|
| pairs | 42 | 7 | 4 | 3 | 3 | 0 |
| bears | 42 | 13 | 12 | 5 | 0 | 1 |
| decoys | | 10 | 1 | 1 | 6 | 3 |

- The four starts without an idea cost one call each and gave nothing.
- The one called wrong got 3 from one rater and 0 from the other. Rated a second time, decoys and finds move by a point here and there; no decoy was good the first time.
- 18 present-day opinions (parking, pension defaults, boss fights) in an archive of only the ten old books and each other: 13 gave nothing. The other 5 were matched among themselves, and the raters gave them 2s and 3s.
- The agent has to be 60 sure of 100, the same for what agrees and what contradicts. "While you write" asks for 85, since there it interrupts. Finds between 60 and 85 were rated as high as those above, and at 85 only 4 of the 13 would have been shown.

## The sealed set

Frozen before it exists: both prompts, 60, 20 passages from books and 20 of the person's own, everything in `look.mjs` and `bearing.mjs`, the raters, their question and the meaning of good and wrong above.

- Written by an agent from another maker (Gemini 4 Neon) that sees neither the code nor this page's numbers: 36 starts, at least 12 from the notes and essays of an invented person, 12 with no good answer in the archive.
- Opened once. Both ways run once with Claude Code, and once with Codex for comparison.
- The new way replaces the old if it gives at least twice as many good finds per call and no more wrong ones. Good finds that contradict are counted on their own.
