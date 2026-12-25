# What the app finds by itself

`server/connections/near.mjs` sets two passages beside each other without asking an agent. Nothing leaves the computer. This page says how it chooses, how good that is, and where it is weak.

## How it chooses

1. **Thoughts.** Notes, days, drafts, marked paragraphs and books are cut into one to three sentences in a row. Each is weighed with the word vectors and a few signs (figures, speech, what is said of everybody): does it hold a thought, or is it a price, a list, a step in a story? Most are left there.
2. **What they say.** The best are read by a small model of the language, `all-MiniLM-L6-v2` (22 MiB, Apache 2.0), in a process of its own at the lowest priority. It becomes 384 numbers, kept in `.alexandria/thoughts/`, a cache that can be deleted.
3. **Two together.** A judge with learned weights says how likely it is that two of them are worth reading side by side: one judge for two passages of your own, one for a passage of yours beside a book. Below a limit a pair is not shown. A passage comes once, a note or a chapter twice at most.

Without the model file the words two passages share find the pairs, as before.

## What it learned from

About 14,000 pairs from public-domain books and invented notes and drafts, rated from 0 to 3 by `claude-sonnet-5-6`: nothing to do with each other, weak, worth reading, you stop and think. Nobody's real notes were used. The weights are in `server/connections/thoughts.json`.

## How good it is

Ten public-domain books, an invented novel of forty chapters and three hundred invented notes, none of them among the examples: those were from 24 other books. The first fifty pairs of the old finder (rare words in common) and of the new one were mixed and rated by two models of different makers. They saw both pages as the app shows them, and not which finder a pair came from.

| First fifty pairs | Worth reading, `claude-opus-5-6` | Worth reading, `gemini-4-neon` | Both say so |
|---|---:|---:|---:|
| Shared words | 27 | 13 | 13 |
| New | 43 | 32 | 31 |

Of the 43, Opus calls 18 a pair one stops at; of the 32, Gemini 17.

By kind, in the new fifty:

| | Pairs | Opus | Gemini |
|---|---:|---:|---:|
| Two notes | 25 | 23 | 19 |
| A note and the draft | 20 | 19 | 12 |
| Yours and a book | 5 | 1 | 1 |

This archive was looked at three times: a first version (45 and 33 of fifty, no book among them), one count that showed the second version still had no book, and the numbers above. After them one thing was changed, the limit for books (from 0.42 to 0.5). With it none of the five pairs with a book is shown any more. The fifty that then come first were not rated again.

## Where it is weak

- **Books.** On practice texts, with whole books held out, 60 of 100 pairs with a book above the limit are worth reading; of two passages of your own above theirs, 65, and of the fifty best 41. In a small library pairs with a book are therefore rare. What a book has to say to your notes an agent still finds far better.
- **What you know already.** A note about a character beside the scene made from it is right, and no news. Gemini rated most of these as weak.
- **English only**, like the model.

Two of the five with a book, as they were rated:

> *It is the best prose I have produced and it has to go in a drawer.* Beside Walden: *Books, the oldest and the best, stand naturally and rightfully on the shelves of every cottage.* Both raters: nothing.

> *He lays out the objections to his own case more fully than his enemies would, and you trust him more for every one.* Beside Walden: *But one cannot be too much on his guard in such a case, lest his actions be biassed by obstinacy.* Both raters: worth reading.

## How long it takes

A passage takes about 40 ms on one core. Of a book at most 600 are read, of all books together 40,000, but never fewer than 60 of each.

| | Passages | One core |
|---|---:|---:|
| Two books, 43 notes, a novel of 15 chapters | 1,342 | about 1 minute |
| Ten books, 300 notes, a novel of 40 chapters | about 6,600 | about 5 minutes |
| 500 books | about 41,000 | about 30 minutes |

It reads only when nothing was typed, clicked or turned for ten seconds, no graph is on the screen, no book is coming in and the computer is not on its battery, what you wrote first, then the books you marked last. It stops within one passage when you go on or the app closes, and goes on from there the next time (what was read in the last fifteen seconds may be read again). Books that came in are weighed at the same quiet moments, a chapter at a time. Later only what is new is read.

## In the morning

When no agent has found anything new, the best pair of all may stand on the morning page: only one of 0.6 or more that never lay open, at most every other day. It can be private, and then says so. The page is kept in the archive and an agent may be asked to lay it out, so neither the page nor what an agent hears of it says that the pair is there.

## What is private

What you keep from agents is read and paired like the rest, for you alone, because nothing here is an agent and nothing is sent. Such a pair is marked Private, and an agent cannot be asked about it. Whether a pair is private is asked anew each time it is given out, so a note that becomes private or open changes it at once. What is kept of a note are numbers and a print of the passage, never its words, in `.alexandria/thoughts/`; they go when the note goes, and are in no backup, export or sync. No tool of an agent, no look and no count reads them. `tests/connections-near.mjs` has a check for each of these.
