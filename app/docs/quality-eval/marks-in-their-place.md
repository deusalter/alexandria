# How marks that come back beside a chapter are measured

`node scripts/eval-marks-in-their-place.mjs` takes twenty marks from three of the starter books (`npm run seed` and `npm run prepare:vectors` first), opens every chapter of those books, and prints each mark that comes back with the words it would stand beside. Whether that is an answer is for a careful reader to say. With `--all` it opens all ten books, with `--words` it does without the model for meaning.

The rule is in `server/scholar/answers.mjs`: one statement of the mark against one statement in a paragraph. At least two words must meet, one of them the same; each statement must find its like in the other; and the words must not be a pair that stands together anywhere. Better none than a wrong one, and never more than two in a chapter.

## How it was found

Four rules were tried on about 90 passages people often quote from these books, and each was then read on passages it had not seen:

| Rule | What was wrong |
|---|---|
| The same rare words anywhere in the chapter (until now) | Almost any chapter shares two words with almost any mark. |
| Closeness of meaning alone, one shared word | On unseen marks 2 of 6 were answers. It also missed "Fear always springs from ignorance", because the mark was a long sentence. |
| Clause against clause, word by word | Of 52 on 300 sentences drawn by chance about a third were answers. The rest were scraps ("like thy shadow") and lines of an index. |
| Whole statements only (this one) | See below. |

## The twenty marks, run once after the rule was fixed

Drawn by chance from *Walden*, Emerson's *Essays* and *Moby-Dick*, then chosen by eye as sentences a person would mark, before anything was run (`marks-in-their-place.json`).

| Read in | Chapters | With a mark beside them | Answers |
|---|---|---|---|
| the three books | 169 | 2 | 1 clear, 1 fair |
| all ten | 714 | 3 | 1 clear, 1 fair, 1 not |
| all ten, without the model | 714 | 1 | 1 clear |

The clear one: "We aim above the mark, to hit the mark." comes back in *Walden* beside "In the long run men hit only what they aim at."

On the 91 passages it was made with, seven chapters of 714 get one back, eight in all, and seven of the eight are answers: "Our strength grows out of our weakness" beside "Nature is as well adapted to our weakness as to our strength", or "Only that day dawns to which we are awake" beside "Morning is when I am awake and there is a dawn in me". That is no proof, since the rule was fitted to them.

## What these numbers don't say

- Twenty marks are few, and so are three answers. With some hundreds of marks more chapters will have one; how many of those are answers is not known.
- One person's judgement, and that of the one who made the rule.
- It misses most of what a reader would see. An idea said in quite other words is not found: that takes an agent, and no agent is asked when a chapter is opened.
- English only.
