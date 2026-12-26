# The mind

Discoveries, Notes, asking, the agents' hand and the Graph. Built on `frame.md`: its sizes, spaces, times and words apply here and are not repeated.

## Whose words

Three kinds of words are on these screens, and a person can tell them apart with the sound off, in any theme, without reading a label.

| Words | Set in | Mark class |
| --- | --- | --- |
| A book's | The book's face (`--f-text`), on a leaf, with the cloth of its binding (`spineColor`) at the outer edge | `mk-book` |
| Yours | Your face and your ink (`--f-you`, `--ink-you`). A theme makes at least one of the two differ from a book's. Never on a coloured ground. Where they stand on the bare ground and not on a leaf: your face, in `--ground-ink` | `mk-you` |
| An agent's | That agent's face. Beside a book's words or yours: the theme's own mark, `.mk-agent`, exactly as the theme draws it. It is a block of colour in some themes and an ink with an edge or a screen in others, so nothing here sets `--on-agent` or `--g-<agent>` itself. Alone on the page: that agent's ink, `--v-<agent>`, on the bare ground | `mk-agent` with `data-agent`, and `mk-inferred` for a thought. Alone: `voice` |

- An agent's words always carry its name. Its sureness is a word: *sure* (0.85 and up), *fairly sure* (0.68 and up), *a guess*. The number is not shown.
- `--v-<agent>` is the theme's `--p-<agent>` unless that falls under 4.5 to 1 on the ground. Then the theme gives a darker or lighter one.
- Where only one kind of words is on the page (Notes), nothing needs telling apart: your own notes are in `--ink`.
- An agent never fills a silence. If nothing was found, nothing is shown.

## The join

One drawing carries everything that connects two things: **two open leaves, and the thought between them.**

- A leaf of a book is the real page, whole lines only. The exact words are lifted out of it at `--t-5`, in place. The rest of the page stays around them in soft ink, so the words are never out of context.
- The agent's thought stands in the gutter between the leaves. A dotted thread in the agent's ink runs from the words, to the thought, to the other words.
- Both phrases stand level, at 42 percent of the leaf.
- The head of a leaf names book and chapter. Pressing it opens that page in the Reader, at those words. Coming back finds the join as it was.
- Not every leaf is a book's. A note or a chapter you wrote is in your face and opens in Notes or the Studio; a note has your own colour at its edge where a book has its cloth. An agent's answer is in that agent's face. A link between whole chapters opens each at its beginning with nothing lifted out. Words that are no longer in the archive stand alone on an empty leaf.
- The thread says how things stand: dotted while it is only a thought, whole once you keep it, broken when you contest it, gone when you dismiss it.
- In a window under 860 the leaves lie above and below the thought, and the threads run along the margins, never over a line of text.

It is used for a discovery, for the reason behind a link in the Graph, and, opened out, for two agents who disagree (their answers are the leaves, and what divides them stands between). The code is one module, `ui/js/mind/join.js`. Nobody draws a second one.

## Discoveries

Something handed to you, one at a time. Not a feed.

- The place opens on the first one you have not answered. Its title is the largest thing on the screen.
- It arrives once: the words rise from the page, then the thread runs, then the thought opens on it. Three movements of `--m-3`, one after the other, the first time you see that discovery and never again.
- Pressing how sure the agent is shows what would make it wrong.
- *Keep*, *Contest*, *Dismiss*. After any of them the verdict stands in their place with *Undo* until you move on. *Contest* gives you a line to say why. Your line stays with the discovery, and the agent may answer under it. A long exchange scrolls between the thought and the buttons, and opens at the newest answer.
- The foot counts what is new, kept, contested and dismissed. A count of nothing is not shown, except for new.
- **Many:** pressing *3 of 90* opens the index. It is set like a concordance: the words of one book run up to the title from the left, the words of the other run on from it to the right. Kept, contested and dismissed open as an index.
- **One:** no arrows and no *1 of 1*.
- **Nothing new**, though some are kept or dismissed: those words, and *Look now*.
- **Choosing where to look**, which is also what you see when there is nothing at all: your books in two piles, spines towards you, each as thick and in the cloth it has on the shelf, with your folders as sheets on top. The one you choose slides out, and a thread ties it to *Look between them*. A side can be left at *Anything*. The first letters of a name go straight to it. With fewer than two books: the name of the place, and *Add two books*.
- While an agent looks, the pages it is reading lie open on the leaves. It can be stopped. If it finds nothing it says so in one sentence.
- Looking is off until you turn it on: *Off*, *When you ask*, *A few a day*. When the day's limit is reached, *Look now* gives way to *No more today*.

## Notes

Your own words. It holds your days and your folders. In the bar it takes the place of *Your memory*, as agreed with the frame; its address stays `#human-memory`.

- The column on the left is a table of contents, one folder deep. Opening a folder puts its name over what is in it, with the folders above it as single lines. Six deep takes no more width than one. The page beside it shows every note in the folder and in those under it, the last one written on first. The first page ends with the eight you wrote on last.
- *Daybook* is always the first line. It opens with today, ready to be written on. Notes you made in books stand among the days, under the passage they were made on.
- The **fore-edge** stands to the right of the daybook: one line for each day you wrote, as long as what you wrote. Pressing it goes there. It is the only picture of the whole.
- A note is edited where it is read. There is no second mode and no toolbar.
- To the right of a note stands each note it leads to, by name and with how it begins, level with the line that names it. A thread runs to it from the edge of the page, never over your words. Under them, in the first room that holds all of them, stand the sentences that lead here: four, and the rest behind *12 more*. Pointing at a note lights its link.
- The headings of a long note unfold under its name in the column.
- *Find*, `F`, takes the place of the column as you type, titles first, then the words in their sentence, as they are read and not as they are typed.
- A PDF among your notes is shown under its name, page below page, each drawn when you come to it. One that cannot be read is named, and can be saved as a copy.
- `N` starts a note in the open folder with the cursor in it. A note has no name until it has a first line.
- **Moving in** from another program is a look along somebody's shelf. Every folder is a thing on it, drawn as the theme draws your own writing: as large as what is in it, against the others, with the years it is from. They stand by where they go (*Notes*, *Your days*, *Studio*, *Library*, *Templates*), and what stays behind stands last, in outline. All of them are seen at once, twelve notes or two thousand: a folder within a folder shows when you look inside, or when it goes somewhere else than the one it is in. Three dots in the agents' inks stand over what agents may read; there are none until you say so, for one or for all. The one in hand lies open below, with the notes written last in it, and there you send it elsewhere. Space leaves it out and takes it along again. What was chosen for a folder goes for those in it until you say otherwise. Nothing is written before *Copy them in*, and the folder you came from is never touched.
- **What came** is on the page itself, not counted out: a picture from one of the notes, the note most others lead to with the sentences that lead there, the last days, the notes written last. All of them open. As much of each is shown as lets the page be seen whole. Under them one line says how much came, and beside it stands what somebody may want to look at (*3 links lead nowhere*): pressed, the list takes the place of the notes, and gives it back.

## What agents remember

Has no page. An agent keeps notes for itself about the work, each with its passage: what it reads in a book, and what stands in your drafts and notes, in the words that stand there. What you tell it of the people in them it keeps in your words. You never see them listed. Told *forget that* or *that is not so*, it does, and says so in a sentence. One Step back brings it back; nothing else does, not even *Undo all*.

About you it keeps what you say to it yourself about how you want answers, and how you read and write. Anything else it keeps when you ask: *remember that*, *from now on*, *you should always*, *call me*. All agents have that list, and any of them tells it to you when you ask. Each line is a sentence of yours, word for word, with its day. Nothing is concluded, and nothing is taken from what you wrote, from a text you give it to work on, or from what is private. When you say the opposite later, both stay and the later one counts.

Nothing is kept silently: under the answer stands a short line with the words that were kept, and *Step back* beside it. It stands there as long as they are kept, in every window. What was forgotten has the same line, without the words.

## Asking

A question is asked beside the thing it is about, and the answer comes back there.

- From words, a line, a book, a node or link in the Graph, or nowhere. The slip opens where you are, level with what you asked about.
- It is set as a dialogue in print: names run in, no bubbles, no portraits, no times.
- As it grows, all but the last exchange fold to one line each. Pressing a line opens it. The line to write on is always at the end.
- *Ask Codex too* puts the same question to a second agent, which does not see the first answer. If they differ, what divides them stands under both answers. Opened out, the two answers become the leaves of a join.
- *At the same time* takes every agent that is on this computer; each name lets go of its own, and what it costs stands beside them before you ask. Their answers have a page of their own, with the book or your draft in the middle. **Two** have a side each. **Three** have none: at the left stands a claim with whoever agrees, at the right whoever does not, each by name, so that two against one is seen before a word is read. Such a claim comes first; what all agree on comes last.
- *Open out* sets the dialogue beside the page it is about. The last answer begins level with the words, tied to them by a thread, and grows downwards, so nothing you are reading moves.
- An answer appears as it is written. It can always be stopped, and what had arrived is kept.

## Errands

A question that needs whole books read goes off with an agent, and you go on.

- **Sending.** *Errand* stands under the line you write on, for a first question. The slip says what is read (this book, one of your shelves, or *Some books…*, chosen from the pile), then in one line how many calls, whose, and how many at most. Nothing goes before *Send off*. You stay where you are.
- **While it reads**, its page has a stroke for every chapter of every book: faint, then in the agent's colour once read, and the one it is at is tall. Beside it where it is, in words you can check: *Walden, 7 of 20 chapters*. Never a share of a hundred. What it finds comes in at the top, with its passage open. *Stop* is one press.
- **When it is back**, the claims stand under your question, one after the other, in the agent's hand. The chosen one is set as a thought is in a discovery, and a thread runs from it to its words, lifted out of the page of the book. `[` and `]` go from claim to claim, the arrows from passage to passage.
- **Where it stands**, to the right of the page, is a table of contents: the book, and the chapters with words for the claim. The open chapter shows them, the others say how many they have. There are no strokes any more: what is not in it does not stand there.
- **A draft of yours** is read as a book is. Its page has a hairline in your ink round it and no cloth, for it is not bound yet. *Open in the Studio*, at its foot, goes to the very words, chosen, and the way back leads to the same place. Nothing of it can be taken into a margin.
- *Take* (`K`) puts the claim into the margin of the book, signed, with the way back to the errand. *Leave* (`X`) strikes it through. *Undo* takes back either.
- **A claim without a passage** has a dotted line under it and the words *No passage*. It is not hidden, and it cannot be taken.
- Below the claims: what else it noted, which chapters it did not read, and what reading them would cost.
- **All of them** are on one page: running, waiting, back. One you have not looked at yet has a mark, and Discoveries says how many there are. No window opens and nothing sounds.
- **None:** the name of the page, and *Send an agent off*.

## The hand

An agent may rearrange what you see. It may not change your words or a book's, and it cannot hide that it was there.

- Its signature stands at the right end of the bar for as long as anything is arranged: name, what it did in at most six words, *Step back*, *Keep*. The same place on every screen, so your eye learns it. Where the bar is hidden, the signature is not.
- Holding `U` shows everything as it was. `H`, or pressing the name, opens the list of what was done and what was refused.
- What stays on the screen travels to its new position (`--m-3`), all at once. You can follow any one thing with your eye. New things come from the agent's name.
- *Step back*, or `Backspace` when you are not writing, undoes the last change. Everything travels home by the same path.
- An arrangement stays on its place while you open things in it and come back, until you step back or ask for another. *Keep* gives it a name, and it can be opened again from the same list as the log, `H`, and from *Go to*.

Five things people will ask for more than once:

| Ask | Verb | What you get |
| --- | --- | --- |
| "Put what they each say about grief side by side" | `passages.gather` | Up to six passages on one spread, each with its cloth and its place, with a line under each from the agent |
| "Follow this idea through my books" | `thread.follow` | A path of real pages in order, along one line at the foot, whole as far as you have come. The next stop is always one key away, and *Step back* returns you to where you left |
| "Just show me the argument" | `page.fold` | The chapter with all but the paragraphs that carry it folded to thin lines. Pressing a line opens it |
| "Shelve these by what they are about" | `library.group` | The Library in named groups |
| "Lay out what I need for chapter three" | `desk.set` | The draft, and beside it a pile of leaves: the notes and passages it needs. One is open; of the others you see the book and the first line. A leaf's head opens its book beside the draft, at the words, in place of the pile; *Quote* sets the words into the draft with their source |
| "Lead this morning with the lake" | `morning.compose` | Today's morning page, led by what was asked for |
| "I want ninety thousand words by March" | `draft.aim` | The target beside your manuscript, as if you had set it. Step back gives you your own again; changing any of it makes it yours |

An agent that cannot do what was asked says so in one sentence and changes nothing.

## The Graph

- It fills everything under the bar. Nothing is laid over it at rest but one line at the foot: *Find* and the drawing in use. *Ask* is in the bar, as everywhere. `F` hides the bar as well, except an agent's signature.
- Five drawings, one behaviour: Uranographia, Cloisonné, Murmuration, Pixelfield, Planet. Finding, choosing, opening, following a link and going back are the same keys and the same card in all five.
- Your own notes are never drawn as one more book. The books are laid out as if the notes were not there, and the notes have a place of their own, in your hand, with the names of your folders: the ring round the Planet, the Milky Way in Uranographia, lanterns on the water under Murmuration's flocks, the written page in the middle of Pixelfield, and in Cloisonné panes of opal glass. They are found, chosen, followed and opened like everything else.
- Pressing a thing shows its name, whose it is, and what it is tied to. *Enter* opens it.
- Pressing a link brings both ends into view and opens the join over the graph: the two passages, and why. `Esc` gives you back exactly the view you had.
- It moves when you move it, or when an agent does. Twenty seconds after the last touch it is still, and then it draws nothing and uses nothing.
- While it moves it holds 60 frames a second on an ordinary laptop, at every size below.
- **No books:** the name of the place, and *Import*. **One:** a drawing of that book, its chapters and what you marked. **Ten:** every book is named. **Five hundred:** names appear for groups first, then books, then passages, as you come closer. Names never overlap.

## The pictures of the Graph

An agent can make a graph look like nothing that was drawn beforehand ([COMPOSITIONS.md](../COMPOSITIONS.md)). What it made is looked at, not read about.

- They are large pictures of **your** graph, one after another, as wide as the window lets them be, with the edges of the next and the last to be seen. No list of names and no grid.
- Under a picture stand its title, whose hand it is with a sentence of what it was after, and three words: *Throw away*, *Hand on*, *Wear*.
- The first sheet is blank: your graph in pencil on the theme's paper. What you have in mind is written where the title of a picture stands, and pressing an agent's name signs it.
- While the agent works, each colour it mixes runs into the pencil drawing as a wash. Its first draft is seen only out of focus, the second more clearly, and sharp only what it was content with.
- When you wear one, the sheet grows into the graph.

## Every screen, before it is done

1. At none, one, and more than you can count.
2. In all eleven themes, day and night, at 1280 × 800 and 1920 × 1080.
3. With the keyboard alone, and with reduced motion.
4. Shown as a picture to somebody who has not been told what it is.
