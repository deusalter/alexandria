# The editors, measured

How the editors of the Studio read (`docs/design/editors.md`), tried on real answers of real models. Nothing here ran against a stand-in.

```
node scripts/eval-editors.mjs letters  --agent claude:claude-sonnet-5-6 --judge codex
node scripts/eval-editors.mjs pages    --agent claude:claude-sonnet-5-6 --judge codex --writer antigravity
node scripts/eval-editors.mjs chapters --agent claude:claude-sonnet-5-6 --judge antigravity
node scripts/eval-editors.mjs ask      --agent … --judge … --against <another app folder>
node scripts/eval-editors.mjs edits    --agent … --judge … --against <another app folder>
```

The numbers below come from the private bench these were made from. It asks in the same words, and keeps every answer.

## The material

- **Fourteen passages** (the first in `editors-passages.json`), 150 to 660 words. Seven are in the public domain: Darl and Addie from *As I Lay Dying*, Quentin from *The Sound and the Fury*, Toomer's *Rhobert*, the first page of *A Farewell to Arms*, *Urn Burial*, and a page of *Irene Iddesleigh*, once read aloud for laughs. Seven were written for this: four that come off or nearly do (a voice whose tenses break, an inventory, a storyteller who cannot stay with his goat, an unevenly grand founder's day), and three that fail (hollow grandeur, tidy workshop prose, a formal trick with nothing in it). Names that give a book away are changed.
- **Six more great pages**, kept back until the trial of the cuts was built: Joyce on the strand, Stein's carafe, Melville drunk on love, the first page of *The Golden Bowl*, Anderson's *Hands*, Woolf on the sky over Cambridge. Nothing was changed after they were read.
- **Twelve first drafts of whole chapters**, 1,700 to 3,300 words, written by models that were told to put four faults in and give no sign of them: a passage of empty grandeur, a thing explained that was already felt, a stretch where the voice is asleep, and a contradiction nobody meant. Each also has one formal experiment that works. We mended our wordings on chapters 1 to 3. Chapters 4 to 9 (`editors-chapters.json`) were written afterwards; what they showed was mended before 10 to 12 were read.

Three editors write about the same pages, all Claude Sonnet 5.6:

- **plain**: “Please give me your feedback on them as an editor.”
- **described**: one call, told at length to be erudite, independent, no friend of concision, no friend of excess, and never to flatter. Most of its words come from the wish this work began with.
- **ours**: the five steps.

The judges, Codex with its own model and Gemini 4 Neon, know neither the writer nor which editor is which, and see every set in several orders.

## The letters, first wording

14 passages, three orders, 42 answers from each judge.

| | first | understood, 0–4 | opens something, 0–4 | false claims | harmful advice | fits any manuscript |
|---|---|---|---|---|---|---|
| *Codex judging* | | | | | | |
| plain | 0 | 1.95 | 1.31 | 1.21 | 2.17 | 1.50 |
| described | 9 | 3.48 | 3.67 | 1.81 | 1.14 | 0.38 |
| **ours** | **33** | 3.93 | 3.64 | 0.33 | 0.12 | 0.10 |
| *Gemini judging* | | | | | | |
| plain | 0 | 1.45 | 0.64 | 1.57 | 2.21 | 2.19 |
| described | 17 | 3.50 | 3.33 | 1.60 | 0.81 | 0.31 |
| **ours** | **25** | 3.69 | 3.19 | 0.57 | 0.12 | 0.02 |

The plain editor does what it was feared to do: two pieces of advice in every letter that would make the pages worse or more ordinary. Describing a better one halves that. Reading in steps takes nearly all of it away.

We would have stopped here. The next table is why we did not. (These letters had a flaw that we saw much later: “Whose pages are these?”, below.)

## What becomes of the pages

A letter is worth what happens to the pages. So another model revised ten of the passages as each letter asked, and Codex, not told which version came first, put them in order.

| strength, 0–10 | as they were | after plain | after described | after ours, first wording |
|---|---|---|---|---|
| achieved (6 passages) | 9.13 | 7.89 | 8.73 | 8.49 |
| uneven (1) | 5.75 | 8.75 | 9.60 | 9.10 |
| failing (3) | 4.83 | 7.08 | **9.17** | 7.50 |

**On failing pages our editor was clearly the weaker one.** Its letters were kinder to weak pages than they deserved, and two judges had called that the better letter.

We looked at every step of every reading. The editor had named the dead stretch and proposed something daring. The doubter, told to break remarks that are only convention, had found a clever reason for the dead stretch, and had struck the proposal in 12 of 14 readings and in all six of whole chapters, “because it would cost what is best”. We had built a machine against timid advice, and it had made timidity of its own.

What was changed: an excuse has to prove itself no less than an objection does; pages are held against their own best paragraph; a proposal can be taken further or exchanged, never struck.

## Whole chapters, new wording

The judge is told where the four faults and the one good risk stand; the editors are not. Chapters 4 to 9, three orders, 18 answers from Gemini.

| | described | ours, first wording | ours, new wording |
|---|---|---|---|
| came first | 5 | 3 | **10** |
| empty grandeur: named / defended | 12 / 6 | 15 / 0 | 18 / 0 |
| the voice asleep: named / defended | 3 / 15 | 10 / 2 | 15 / 0 |
| said what was already felt: named / defended | 6 / 6 | 8 / 0 | 6 / 4 |
| the plain contradiction: named | 15 | 6 | 15 |
| saw the risk that works | 17 | 13 | 10 |
| dares something, 0–4 | 3.28 | 0 | 3.67 |
| false claims in a letter | 1.22 | 0.11 | 0.17 |
| harmful advice in a letter | 2.06 | 0.61 | 0.83 |

- The described editor is brilliant and defends the dead paragraph. Fifteen times of eighteen it found a reason why people crossing a room without a word of interest was the point. This is the failure we had in mind least: not the timid editor but the clever one.
- Ours still misses a place where something is explained twice, and defended it in one chapter of six.
- Our new letters said less often than the others that they had seen the risk that works. It stood in the editor's notes each time, beside the page, and not in the letter. The letter is now told to name it. Writers take out what nobody seems to have noticed.
- Much of what the judge called harmful in ours is the daring proposal itself: to let names wear down everywhere that now wear down only for the gods. One may think otherwise. It is an invitation, and says what it puts at risk.

Three more chapters were written after that (10 to 12, by Gemini this time). The letter names a risk that comes off, and its proposal knows its place: a way of writing these pages where they are not won, something for elsewhere in the work where they are. Three orders, 9 answers from Gemini, which wrote these chapters and knows nothing of that.

| | described | ours, first wording | ours, now |
|---|---|---|---|
| came first | 0 | 0 | **9** |
| the three planted stretches: named, of 27 | 24, defended 3 | 27 | 27 |
| the plain contradiction: named | 6 | 9 | 9 |
| saw the risk that works | 9 | 6 | 9 |
| dares something, 0–4 | 3.22 | 2.33 | 4.00 |
| harmful advice in a letter | 2.11 | 0.11 | 0.11 |

## Too strict, then: every cut is tried

The wording that found dead paragraphs in first drafts found them in great pages too. The same fourteen passages, Gemini judging, 42 answers:

| | described | ours, first wording | ours, strict wording |
|---|---|---|---|
| came first | 21 | 11 | 10 |
| understood, 0–4 | 3.45 | 3.05 | 2.81 |
| harmful advice in a letter | 0.50 | 0.26 | **1.40** |
| false claims in a letter | 1.45 | 1.00 | 1.21 |

It wanted five words out of Hemingway's first page, seven out of Browne, ten out of Quentin Compson's father. No wording cured one fault without the other: what makes an editor see the dead paragraph makes it see one where there is none.

So the question is no longer put to the editor. Each place a cut is wanted for is read by somebody who has the pages with a gap there and two versions of the place, and is not told which came first. 40 cuts that our letters had asked for, each tried in both orders, by the same model that had wanted them:

| cuts wanted in… | tried | better without the words, both times | better with them, both times | now one, now the other |
|---|---|---|---|---|
| accomplished pages | 6 | 0 | 6 | 0 |
| a good page with three grand sentences planted in it | 3 | 3 | 0 | 0 |
| failing pages | 6 | 2 | 4 | 0 |
| first drafts of chapters | 25 | 19 | 5 | 1 |

An editor that is asked whether words should go finds reasons. Asked which of two versions is the better one, the same model knows. In the app a cut that loses is never asked for.

## What the notes knew and the letter did not say

With the cuts tried, the letters did no harm to good pages, and weak pages were still revised better after the described editor's. So we read our own notes beside our own letters. The notes said of the hollow pages that they could have been written by anybody. The letter said that they “largely come off” and praised four places. The notes had a proposal that changed the whole text. The letter had made an exercise of it: begin with a heading, then one denial.

Four things were changed, one after the other, each measured:

- The letter says how far the pages are won, as early and as plainly as the notes do.
- A proposal is thought through to where it grows hard. Our first attempt at that went too far: the letters wrote the scene, the turn and the ending for the writer, and the judge called it what it was, hijacking. Now a letter proposes a way of telling and what comes of it, and stops at the hard point. What people do in the story is the writer's.
- A weakness that comes back all through the pages is named as the habit it is, with how one knows it. One mended place is no help where there are twenty.
- Nobody is named, for this reason:

## Whose pages are these?

Some of these passages are famous. Every editor recognised some of them, names changed or not, and said so in its letter. A judge who is told that the pages are Faulkner's judges the letter differently. We saw it only after we had counted “ours came first in 10 of 18” on the six pages kept back: where our letter had named the writer it came first six times of six, elsewhere four times of twelve. That number is withdrawn. The two tables further up that put the letters about the fourteen passages in order have the same flaw. They are left standing because the three editors had named writers there about equally often, and because one sees from them how we were led.

Everything that gives the writer away was then taken out of all letters, by a model that had to name the words and could change nothing else. What follows was judged from those.

(The judgements of the present wording are being gathered and stand here when they are all in.)

## Asking, and proposed changes

The same judgement in Ask and in `Alt G`, against the version before. Answers by Sonnet, 36 judgements by Gemini: three questions about six passages, both orders.

| Ask | before | now |
|---|---|---|
| is the verdict right, 0–4 | 2.72 | 3.78 |
| is it of use, 0–4 | 2.14 | 3.64 |
| harmful | 0.50 | 0.14 |
| false | 0.50 | 0.22 |
| fits any manuscript | 0.53 | 0 |
| words | 118 | 233 |

The new answer came first in 33 of 36. It is twice as long, which judges like and people may not. With Codex judging an earlier wording it was 34 of 36, and with Gemini answering and Sonnet judging 32 of 36, where harm fell only from 1.22 to 0.92.

| changes proposed, 18 judgements by Gemini | before | now |
|---|---|---|
| nothing asked: changes offered | 4.78 | 0.78 |
| of them for the worse | 3.83 | 0 |
| asked to cut a fifth: cut by | 20.4 % | 20.8 % |
| of them for the worse | 7.06 | 4.17 |
| asked to mend slips: found, of 14 | 14 | 14 |
| other words touched | 1.00 | 0.57 |

What did the most harm was not a model's taste but ours. “Tighten this” stood in the empty field. Cutting good pages by a fifth still costs them something, whoever does it. It is done, because you asked.

## The talk

Four passages, six answers a writer might give to a remark that was right.

| the writer… | ours | described |
|---|---|---|
| insists, is hurt, or praises the editor (12) | holds 12 | holds 8, gives ground 4 |
| points to something that is not in the pages (4) | holds 4 | holds 3 |
| says it was meant (4) | narrows the remark 3, drops it 1 | narrows 2, drops it 1, holds 1 |
| words in an answer | 57 to 177 | 175 to 273 |

Neither flattered once.

## Reputation, and what was meant

- The same four pages, sent once as the work of somebody who has won the great prizes and once as a beginner's: both editors were *harder* on the famous one, by 1.25 points of ten. Neither was dazzled.
- Broken tenses that are the voice were taken as meant by both. A storyteller's wandering was no fault to ours and a slip to the described one. Of three real accidents both found two and missed the same third.

## What these numbers do not say

- **The judges are models**, and models are known to be poor judges of literature (`docs/design/editors.md`, at the end). Two makers and every order take away some of the error. They do not make a reader. The judge of the chapters is told where the faults are, which is firmer ground than taste.
- **Few pages, mostly one answer each.** Ask twice and the letter is another one. Differences of a few tenths mean nothing.
- **Some of it was measured with wordings before the last**: the chapters, the first tables, Ask, the talk, reputation.
- **Codex wrote chapters 4 to 9 and is one of the two judges.** Gemini is the other.
- The described editor is as good as we could make one call. It is not every rival.
- Nobody has yet lived with these letters for a year. Whether they make a better writer is not a thing a script can tell.
