# The editors

What an agent does with pages you have written. Built on `page.md` (the Studio, the margins) and on the privacy rules of `CONTRACT.md`, which are not repeated.

## The problem

Ask any model what it thinks of an anonymous page of *As I Lay Dying* and you get good manners: shorten this, ground that, say who speaks, make the tense agree. Each piece of advice sounds reasonable and together they take the book away. The cause is not a lack of reading. A model that is asked for “feedback” answers with what fits most manuscripts, and what fits most manuscripts is moderation.

A longer description of a better editor does not mend it. We tried: one call, told at length to be erudite, independent, no friend of concision and no friend of excess. It praised more, in finer words, and still gave advice that would have harmed the pages (`docs/quality-eval/editors.md`). What helps is to change what is read, by whom, in which order, and what an objection has to survive before you hear it.

## What a reading is

You choose chapters, an agent, and press *Read*. Five readings follow each other. Each is a call of its own, told only what it needs (`app/server/readers/prompts.mjs`).

1. **The stranger** has the pages and nothing else: no title, no name, not what you are after, not even your question. They say what happened to them while reading, and where. They never advise.
2. **The editor** finds out what the pages give up and what they are after, then the laws they live by, and only then whether they keep them. They have what you said the work is after, what was said before and what you answered, how a passage read when it was last judged, passages you marked in your own books, the stranger's account, and some things counted in the prose on this computer. Obscurity is to be told apart into the point, an accident, or a bluff.
3. **The doubter** gets the remarks without knowing whose they are, and tries to break each. They also have passages by others that go another way: a remark that would condemn those too is no remark about your pages, and goes. What the editor calls the chief thing is tried like the rest, and harder, because you will hear it loudest. Excuses are tried as hard as objections: “it is empty in order to show emptiness” holds only where the words show it. What the editor invites you to try is the one thing the doubter may not strike. It can be taken further, or changed for something better.
   **No cut is asked for before it was tried.** Where a remark would take words out, the place is read twice by somebody who has the pages with a gap there, and two versions of it, one with the words and one without. They are not told which came first. If they miss the words, the remark goes, and the letter never hears of it.
4. **The letter** is written from what is left. No marks, no headings, no scores.
5. **It is held against the pages** once more, sentence by sentence. Words it quotes that are not there are put right or named. A plain slip in the pages, two windows that are three later on, follows in a P.S., once.

*Cold* ends after the first. It is the reader who knows nothing, and you can send only for that one.

Certain reasons are forbidden, because they fit any manuscript: clarity, flow, pacing, accessibility, “the reader”. So is rewriting: an editor says what a place would have to do, and the words are yours. Long and bare are treated alike. “Stay longer here” is as ready as “stop at this word”.

## What is known, and who says so

Three kinds of knowledge never run into each other.

| | where it comes from | what it may do |
|---|---|---|
| **meant** | only you say it: under *After*, or by calling a remark meant | decides what is a fault. It does not decide whether it has come off |
| **on the page** | words that stand there, checked by the app | carries a remark |
| **read** | a reader's guess at what you are after | is shown as theirs, until you take it over or throw it out |

What you say is for the whole work, one chapter, or one place, so a narrator can have laws that the book does not. It is a plain file beside the manuscript, `poetics.json`, a list of short sentences you can read and change. There is nothing to fill in: it grows out of what you answer.

What an editor remembers of you lives in those statements, in your answers to earlier letters, and in the passages you marked while you read. The marked passages show what you can love. They are never a model your pages are to resemble.

## The talk

You can answer a letter, or one remark in it. An answer is sorted by what it brings: an intention, words from the page, a reason, a question, a wish, or insistence. The first three can move the editor, and then it says what moved it. Insistence, hurt and praise do not. “This is meant” is always enough to end the question of whether it should be so, and never enough to end the question of whether it works.

## Where it stands

- **The letter** has a page of its own, with the words it speaks of beside it.
- **While you write**, what is still open from the newest letter about that chapter stands in the left margin, a sign and a sentence each. It leaves while you type. Opened, its words are lit and it stays until you close it. Words that go take their remark along; undone, both come back.
- **On the front page of the Studio** the newest letter lies beside the page where you stopped, and the strokes of the book carry a small mark where something was said.

## The same judgement everywhere

An editor that understands a page in a letter and flattens it in passing would be worth little. So the other ways to ask hold to the same.

- **Ask**, beside the page, judges by what the passage attempts, and knows what you said the work is after and what you set aside.
- **Edits** (`Alt G`) start from “Where does this fall short?”. A change says that these words fail at what they attempt. Good pages get none. What you ask outright is done, where it costs the passage least. Asked for mistakes, an agent mends slips and nothing else.
- **Work on a chapter** asks, before it changes words, what they do that the new ones would no longer do.

## What we decided against

- **Scores and grades.** They are read instead of the letter.
- **A choice of editors with characters.** A dozen masks over one taste. What tells our readers apart is what each is given.
- **Settings for taste** (how strict, how lyrical). You would be describing yourself to a form. Answering a letter does it better.
- **Naming the writers you admire as the goal.** It makes an editor praise likeness. Passages you marked are used to break bad remarks.
- **Changing pages by itself.** A letter changes no word.

## What we learned on the way

- Telling an editor at length how brilliant it is did less than fixing the order in which it thinks and what each reader is given.
- Most of the gain came from taking bad remarks away. Then that went too far. When somebody did what the letters asked, pages that were weak got better with the plain, bold letter than with ours. We looked at each step: the editor had named the dead paragraph and proposed something daring, and the doubter had found a clever reason for the paragraph and struck the proposal in twelve of fourteen readings, “because it would cost what is best”. An editor that only ever doubts its own courage turns into the careful one it was built against. So the burden of proof now lies on both sides.
- Then it went too far the other way. Told to look for the dead stretch, the editor found one in Hemingway, in Browne and in Faulkner, and asked for five good words to go. No wording cured both: what makes an editor see the dead paragraph makes it see one where there is none. So we stopped asking whether a cut would be right and let it be tried, blind. Of six cuts it wanted in great pages none passed. Of three grand sentences we had planted in a good page all three did, and of 25 cuts in first drafts nineteen. Asked twice, in both orders, it gave the same answer 39 times of 40.
- Weak pages are not mended by another section. The editor liked to propose what could come next, and a writer who followed it wrote past a good ending. What it proposes now is a way of writing these pages, if they are not won, and something for elsewhere in the work, if they are.
- What the notes know, the letter can lose. On weak pages a writer still got further with one plain, bold letter than with ours. We laid notes and letters side by side. Of a well made farewell scene the editor had noted that most of it is “what a quiet parting would be expected to contain”; the letter said that it “largely comes off”. A proposal that went all the way through in the notes had become an exercise for one sitting. The letter now says how far the pages are won as plainly as the notes do, and tells a proposal to its end, as something that comes to pass in the pages.
- Some of the pages we tried the editors on are famous, with the names changed. The letters knew them anyway and said so. That is beside the point, it is an insult when it is wrong, and it sways a judge: where the letter named the writer, it won every time. They are told to keep it to themselves, and were judged again.
- What was thrown out came back through another door. On eight pages kept for the end, two letters asked good writers to mend what no remark called a fault, and the pages got worse for it. The editor says in one sentence what matters most, and that sentence had gone past the doubter unread. Now it is doubted too, and where no remark is left that wants a change, the letter asks for none, unless the chief thing itself is a habit that harms the pages. Our first way of saying so silenced it about a habit that ran through a whole weak page, so that is said again.
- Pages are held against their own best paragraph. It is the one measure that asks for no taste, and it finds the stretch where the writer was asleep.
- An instruction is echoed. Told to praise what “had to be said this way”, agents wrote that very sentence under every passage. It now says so, and asks for what is so of this passage and no other.
- Kindness and length of a letter can be had for nothing and say nothing about its worth. Letters were made shorter and plainer after two judges could follow them only at a second reading.
- “Tighten this” stood in an empty field as the thing that was asked when nothing was. Taste hides in defaults.

## Reading that helped

- Liz Lerman's Critical Response Process: what was seen comes first, opinions come last and by leave.
- The proofs of *The Sound and the Fury*, where the editor had put breaks in place of the italics to make the times easier to tell, and Faulkner put them back.
- Studies of how writing with a model makes texts more alike: Agarwal, Naaman and Vashistha, arXiv 2409.11360, and arXiv 2508.01491.
- Work on criticism by models: they praise too readily and miss the largest fault of a story (Rashkin and others, ACL 2025); as judges of literary writing they are unreliable (arXiv 2601.08003). This is why every number in `docs/quality-eval/editors.md` has two judges where we could, and why none of them is called a proof.
