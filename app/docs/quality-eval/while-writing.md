# How "While you write" is measured

`node scripts/eval-while-writing.mjs --set <file>` runs the real engine and the installed agent CLI on a throwaway copy of the ten starter books (`npm run seed` first). The engine shows one passage or none.

- **Found**: the passage shown is from the book the set names. The count of *the very passage* is given beside it.
- **Wrong**: a passage from anywhere else, where there was something to find.
- **False alarm**: anything at all, where there was nothing to find.

The goal, set before any engine was measured: at least 8 of 16 found and at most 1 false alarm in 24, on a set nobody has seen. If it is missed, the feature stays switched off.

## Sets

| File | What it is |
|---|---|
| `while-writing-blind-40.json` | Written without knowledge of the engine. The first engine (hand-made word lists) found 0 of 16 with 0 false alarms. Used for development since. |
| `while-writing-dev-96.json` | Development: 32 with something to find, 64 without, 24 of those with a real opinion the books don't touch. |
| `while-writing-dev-notes-40.json` with `--notes while-writing-dev-notes.json` | Development: an invented person's 160 notes beside the ten books, so nothing can be known from famous books. |
| `while-writing-blind-40-v2.json` | Sealed until the engine and its threshold were committed, then run once. |

## Frozen before the sealed set was opened

Both prompts, `MIN_FIT` 85, 20 passages from books and 20 of the person's own, 40 chapters and 60 notes per search line, and every other number at the top of `server/connections/while-writing.mjs` and `server/connections/bearing.mjs` (then one file).

## Development results at the freeze

| Set | Found | The very passage | Wrong | False alarms |
|---|---|---|---|---|
| blind-40 (the first) | 13 of 16 | 10 | 0 | 0 of 24 |
| dev-96 | 29 of 32 | 28 | 0 | 0 of 64 |
| dev-notes-40 | 18 of 20 | 18 | 0 | 0 of 20 |

Without an agent only an earlier passage in nearly the same words is shown, which finds none of these.

## The sealed set, run once

Engine and threshold were committed in `be201ecb`; then `while-writing-blind-40-v2.json` was opened and run, once.

**Found 14 of 16 (13 the very passage). Wrong 0. False alarms 0 of 24.** Half of the answers came within about 10 seconds, the longest took 20. Each answer is in `while-writing-blind-40-v2.result.json`.

What these numbers don't say:

- One run differs from the next by a few. dev-96 gave 29 of 32 at the freeze and 25 of 32 later the same day, with the same prompts and search; this set gave 14 of 16 and then 16. There was no false alarm in any of them.
- They hold for the agent path, with Claude Opus 5.6 as the CLI's own default model. Another model may do better or worse. Without an agent the engine found nothing in any development set.
- The ten books are famous and the agent remembers them, which helps it name what to search for. The invented notes are the fairer test for private writing, but they were a development set.
- 5 of the 16 targets are also targets in the first set, with other paragraphs. Of the 11 that aren't, 10 were found.
- None of the 24 quiet paragraphs argues a real opinion close to the books' own subjects. dev-96 and dev-notes-40 have 34 opinionated ones, with no false alarm.

## The same set again, for comparison only

Nothing was changed because of these runs. The first run above is the result.

| Run | Found | The very passage | Wrong | False alarms | Median |
|---|---|---|---|---|---|
| Opus 5.6, first | 14 of 16 | 13 | 0 | 0 of 24 | 10.1 s |
| Opus 5.6, second (by mistake: it was meant to be Sonnet) | 16 of 16 | 14 | 0 | 0 of 24 | 11.0 s |
| Sonnet 5.6, first | 12 of 16 | 9 | 1 | 0 of 24 | 9.3 s |
| Sonnet 5.6, second | 12 of 16 | 8 | 2 | 0 of 24 | 8.5 s |

On dev-notes-40 Sonnet found 18 of 20 with no false alarm, as Opus did. Sonnet is not as good on the books and little quicker, so the agent's own chosen model is used. `--model` in the script names another.

## After the consent and the limits were added

The prompts, the search and `MIN_FIT` are as they were at the freeze. One thing changed in what is asked about: a paragraph of ten words or more made only of common words ("We only really love the people we are afraid of losing, and nobody else at all.") was silenced before the agent saw it, and no longer is. Both development sets once more, with Opus 5.6:

| Set | Found | The very passage | Wrong | False alarms |
|---|---|---|---|---|
| dev-96 | 25 of 32 | 23 | 0 | 0 of 64 |
| dev-notes-40 | 19 of 20 | 19 | 0 | 0 of 20 |

dev-96 was 29 before. The 7 it missed were asked about twice more, and 3 and 4 of them were found: one run differs from the next by a few, and the misses are choices the agent was less than 85 sure of.

## With Antigravity

The opened second set once more, on 22 December 2026, with Antigravity's own chosen model, Gemini Neon (Gemini 4 Neon). Prompts, search and `MIN_FIT` as at the freeze; none of them was changed because of these runs.

| Run | Found | The very passage | Wrong | False alarms | Median | Longest |
|---|---|---|---|---|---|---|
| as the app called it, but three minutes a question | 13 of 16 | 10 | 1 | 0 of 24 | 57 s | 151 s |
| with `--effort low`, by a script with the same questions | 13 of 16 | 10 | 0 | 0 of 24 | 34 s | 52 s |

- It finds about as well as Sonnet, a little less than Opus, and stays silent as they do.
- It was too slow for this as the app called it. The app gives a question one minute. 10 of 61 took longer, in 7 paragraphs, and 1 of the 13 finds would have been lost. A paragraph with a passage took 79 seconds, at low effort 41, where Opus had half of all its answers within 11.
- The times are from a computer busy with other work, four paragraphs at once, so they are too long rather than too short.
- So while you write, and only then, the app now asks Antigravity with `--effort low`.
- With that it is asked where Claude Code isn't installed. Where both are, Claude Code is: it finds a little more and answers three times as fast.
- One run each. The longest question had 12,520 characters, far below the 32,767 at which Windows ends a command line.

## With Codex

The opened second set once, on 23 December 2026, with Codex 0.179.0 as the app calls it: the model Codex picks by itself, because the app leaves your Codex settings out. Prompts, search and `MIN_FIT` as at the freeze. The starter books had new chapter numbers by then, and so has the set; its words are the same.

| Run | Found | The very passage | Wrong | False alarms | Median | Longest |
|---|---|---|---|---|---|---|
| as the app calls it, but three minutes a question | 9 of 16 | 7 | 2 | 0 of 24 | 15 s | 195 s |

- It stays as silent as the others, and finds clearly less. Of the 7 it did not find, 2 were a wrong passage, 3 were silence and 2 had no answer.
- Those 2 questions, out of 61, never came to an end and were stopped after three minutes. Had both been right, it would have found 11. Every other answer came within 27 seconds, half of them within 7. Why the two hung is not known.
- Four paragraphs at once, one run.
- So Codex is not asked while you write.
