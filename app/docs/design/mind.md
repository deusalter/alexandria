# The mind

Discoveries, Notes, Agents' memory, asking, the agents' hand and the Graph. Built on `frame.md`: its sizes, spaces, times and words apply here and are not repeated.

## Whose words

Three kinds of words are on these screens, and a person can tell them apart with the sound off, in any theme, without reading a label.

| Words | Set in | Mark class |
| --- | --- | --- |
| A book's | The book's face, on a leaf, with the cloth of its binding (`spineColor`) at the outer edge | `mk-book` |
| Yours | Your face, in plain ink. Never on a coloured ground | `mk-her` |
| An agent's | That agent's face and ink. In the presence of other words, on that agent's ground | `mk-agent` with `data-agent`, `mk-inferred` for a thought |

- An agent's words always carry its name. Its sureness is a word: *sure* (0.85 and up), *fairly sure* (0.68 and up), *a guess*. The number is not shown.
- Where only one kind of words is on the page (Notes), no colour is needed: your own notes are in plain ink.
- An agent never fills a silence. If nothing was found, nothing is shown.

## The join

One drawing carries everything that connects two things: **two open leaves, and the thought between them.**

- Each leaf is the real page of its book, whole lines only. The exact words are lifted out of it at `--t-5`, in place. The rest of the page stays around them in soft ink, so the words are never out of context.
- The agent's thought stands in the gutter between the leaves. A dotted thread in the agent's ink runs from the words, to the thought, to the other words.
- Both phrases stand level, at 42 percent of the leaf.
- The head of a leaf names book and chapter. Pressing it opens that page in the Reader, at those words. Coming back finds the join as it was.

It is used for a discovery, for the reason behind a link in the Graph, and for two agents who disagree (their answers are the leaves, what divides them stands between). The code is one module. Nobody draws a second one.

## Discoveries

Something handed to you, one at a time. Not a feed.

- The place opens on the first one you have not answered. Its title is the largest thing on the screen.
- It arrives once: the words rise from the page, the thread runs, the thought opens on it. 1.6 seconds, only the first time you see that discovery, never again.
- *Keep*, *Contest*, *Dismiss*. After any of them the verdict stands in their place with *Undo* until you move on. *Contest* gives you a line to say why. Your line stays with the discovery, and the agent may answer under it.
- The foot counts what is new, kept, contested and dismissed. A count of nothing is not shown, except for new.
- **Many:** pressing *3 of 90* opens the index. It is set like a concordance: the words of one book run up to the title from the left, the words of the other run on from it to the right. Kept, contested and dismissed open as an index.
- **None:** two leaves with your books on them. Choose one on each side, *Look between them*.
- Looking is off until you turn it on: *Off*, *When you ask*, *A few a day*.

## Notes

Your own words. It holds your days and your folders.

- The column on the left is a table of contents, one folder deep. Opening a folder makes its name the heading, with the folders above it as single lines. Six deep takes no more width than one.
- *Daybook* is always the first line. It opens with today, ready to be written on. Notes you made in books stand among the days, under the passage they were made on.
- The **fore-edge** stands to the right of the daybook: one line for each day you wrote, as long as what you wrote. Pressing it goes there. It is the only picture of the whole.
- A note is edited where it is read. There is no second mode and no toolbar.
- To the right of a note stand the notes that link to it, each with the whole sentence that holds the link. Not a list of titles.
- *Find* takes the place of the column as you type, titles first, then the words in their sentence.
- `N` starts a note in the open folder with the cursor in it. A note has no name until it has a first line.
- **Moving in** from another program is one table: every folder, what it holds, and where it goes (*Notes*, *Daybook*, *Studio*, *Leave out*). A folder follows the one above it until you say otherwise. Every folder is private until you press *Private*. Nothing is written before *Copy them in*, and the folder you came from is never touched. The report stays afterwards.

## Agents' memory

What each agent takes you to be. A reading of you, not a record, and it must never look like Notes.

- Three voices side by side, each in its own face and ink. No leaf: nothing here is a page.
- **The surer, the larger.** *Sure* is `--t-5`, *fairly sure* is `--t-4`, *a guess* is `--t-3` in a lighter ink.
- Your correction stands directly under the claim, in your face, and stays there. The claim is not deleted for being contested.
- Opening a claim shows what speaks for it on the left and against it on the right, with threads, and how sure the agent has been over time.
- *That is right*, *Not so*, *Forget it*. *Forget it* takes it from the agent's memory and says so once, with *Undo*.

## Asking

A question is asked beside the thing it is about, and the answer comes back there.

- From words, a line, a book, a node or link in the Graph, or nowhere. The slip opens where you are, level with what you asked about.
- It is set as a dialogue in print: names run in, no bubbles, no portraits, no times.
- As it grows, all but the last exchange fold to one line each. Pressing a line opens it. The line to write on is always at the end.
- *Ask Codex too* puts the same question to a second agent, which does not see the first answer. If they differ, what divides them stands under both.
- *Open out* gives the dialogue the left leaf and what it is about the right.
- An answer appears as it is written. It can always be stopped, and what had arrived is kept.

## The hand

An agent may rearrange what you see. It may not change your words or a book's, and it cannot hide that it was there.

- Its signature stands at the right end of the bar for as long as anything is arranged: name, what it did in at most six words, *Step back*, *Keep*. The same place on every screen, so your eye learns it.
- What stays on the screen travels to its new position (`--m-3`), all at once. You can follow any one thing with your eye. New things come from the agent's name.
- *Step back*, or `Backspace` when you are not writing, undoes the last change. Everything travels home by the same path.
- *Keep* names the arrangement and puts it among your views. An arrangement you do not keep is gone when you leave it.

Five things people will ask for more than once:

| Ask | Verb | What you get |
| --- | --- | --- |
| "Put what they each say about grief side by side" | `passages.gather` | Up to six passages on one spread, each with its cloth and its place, with a line under each from the agent |
| "Follow this idea through my books" | `thread.follow` | A path of real pages in order. The next stop is always one key away, and `Esc` returns you to where you left |
| "Just show me the argument" | `page.fold` | The chapter with all but the paragraphs that carry it folded to thin lines. Pressing a line opens it |
| "Shelve these by what they are about" | `library.group` | The Library in named groups |
| "Lay out what I need for chapter three" | `desk.set` | The draft, and beside it the notes and passages it needs |

An agent that cannot do what was asked says so in one sentence and changes nothing.

## The Graph

- It fills everything under the bar. Nothing is laid over it at rest but one line at the foot: *Find*, the drawing in use, *Ask*. `F` hides the bar as well.
- Five drawings, one behaviour. Finding, choosing, opening, following a link and going back are the same keys and the same card in all five.
- Pressing a thing shows its name, whose it is, and what it is tied to. *Enter* opens it.
- Pressing a link brings both ends into view and opens the join over the graph: the two passages, and why. `Esc` gives you back exactly the view you had.
- It moves when you move it, or when an agent does. Twenty seconds after the last touch it is still, and then it draws nothing and uses nothing.
- With one book it is a drawing of that book: its chapters and what you marked. With five hundred, names appear for groups first, then books, then passages, as you come closer. Names never overlap.

## Every screen, before it is done

1. At none, one, and more than you can count.
2. In all eleven themes, day and night, at 1280 × 800 and 1920 × 1080.
3. With the keyboard alone, and with reduced motion.
4. Shown as a picture to somebody who has not been told what it is.
