# The page

The Reader and the Studio. Built on `frame.md`: its sizes, spaces, words, motion and keys apply here and are not repeated. The measure is a well-made book and a quiet desk.

## One page

Both places are the same page. A leaf with one column of text, your words in the right margin, agents' words in the left margin, a thin line of place along the foot. What differs is whose words stand in the middle. This never swaps, in any theme, on one page or two.

**The setting**

- The text is the person's own size, 17 to 24 (20 to begin with), evened between faces. Leading 1.56, adjustable from 1.45 to 1.8.
- The measure is counted in characters of the face on the page: 66 to begin with, adjustable from 56 to 72.
- Lines are justified and broken at syllables, or left ragged: a choice in *Type*. Chromium does not break words by itself, so `ui/reader/hyphenate.js` does. Names, and the last word of a paragraph, are never broken.
- The first words of an opening, five at most, are in small capitals drawn as such, or those the book itself has in capitals. They end where its first sentence or a part of it ends. A theme whose text face has none names a companion in `--f-sc`. A long first paragraph also takes a large first letter.
- Paragraphs are indented, not spaced. After a heading, a break or a picture there is no indent.
- Verse stands in from the edge by half of what its lines leave free; a line too long for the page turns over with a hanging indent.
- Figures in text are old style. Figures in tables, folios and marks are lining.
- Where a book or a chapter begins, the page is an event: the theme draws an ornament above the name, or behind it, and a large first letter, in its own manner. From the end of the first paragraph on there is nothing but text.
- The name is as large as the measure carries it. A short one fills most of the line; a longer one goes down in steps and takes two to four lines; one in capitals is smaller. The number, if the book prints one, stands small above it.
- The first page of a book also says whose it is and what it is called, unless the book says so there itself. A picture or a first letter that the book brings wins: the theme then draws none.
- The drawing is not text. It is not copied, searched or read aloud, it stands still, and no word moves when it comes. Facing pages end on the same line.
- A block quotation stands in from both edges, a shade smaller, with half a line around it, its source below at the right.
- A picture is as wide as it was made, never wider than the column nor taller than the page, centred, with its caption below in italics. It is never cut by a turned page: it moves to the next one whole.

**The margins**

- A thing stands beside the line it belongs to. Things never overlap.
- What stands there grows with the page on a large screen, as the words do.
- *Empty*: the margin is paper. No placeholder.
- *Busy*: things move down to clear each other, and a thin line joins each to its words.
- *Crowded*: when anything would stand more than 130 px from its line, the longest fold to two lines until everything is near its line again. Pressing one opens it.
- The book's own notes stand on the right with yours, in the book's face. One longer than about ten lines starts folded.
- On two pages, a note on the left page stands across the right one. A small number joins it to its words, because a line would cross the text. An agent's words about the right page stand across the left one in the same way.
- When the window is too narrow for margins, a thing opens under its line instead.

A theme draws at the window's edges. It says how much it needs there with `--rail-l` and `--rail-r`, and the margins keep clear. What it draws is whole: the bar and the foot do not cut it, a note does not cross it, and it is fainter than the words. It may set your note in another hand; it changes no letter of it. `ctx.page.seen(el)` tells a theme where a block stands on the open page, or null. These and `--f-sc` go into `THEMES.md` with the code that reads them.

## The Reader

**Moving.** Scrolled or turned, as the person likes; the place is kept to the word when that, the size, the theme or the window changes. Turned at 1920 it opens two pages. Chapters follow on without a stop. A book you have read to its end opens at its beginning, with the way back to where you were; until you have read on there, it stays a book you have read. `Space`, `PageDown` and the arrows move; `[` and `]` go a chapter back and on.

**The foot.** *Contents*, *Search*, the place, *Bookmark*, *Type*. The four words grow faint while you read, never gone, and come back when you move the pointer, press Tab, or stop at a chapter's end. While you write they do leave. The place stays: how far through the book, or which page of the chapter. Along the very edge runs the line of the book: chapters as gaps in it, bookmarks as notches. Pointing at it names the chapter, pressing goes there.

**Contents** (`C`) opens over the left margin at `--list-w`: the book's own list, the open chapter marked, and under the same head *Bookmarks* and *Notes*, each with the words it belongs to. Typing narrows it.

**Search** (`F`) opens in the same place. Hits are whole lines from the book in reading order, under their chapters. Moving through them moves the page behind; `Esc` returns you to where you were, `Enter` stays.

**Going back.** Following a note, a hit, a link or a contents line leaves a way back: `Back to Chapter 41` in the foot, and `Alt` with the left arrow. These moves inside a book make no entries in the app's history. While there is a way back, `Alt` with the left arrow takes it; when there is none, or it has gone because you read on into another chapter, the same keys leave the book for the place you came from, as everywhere.

**Marking.** Select words: four words stand over them: *Mark*, *Note*, *Ask*, *Copy* (`M`, `N`, `A`, `Ctrl C`). *Note* puts the caret in the right margin at that line; there is no box and no Save. Pressing in the empty right margin starts a note on that line's sentence; pressing in the left asks an agent about it. Pressing a mark opens its note, or offers *Note* and *Remove*. Copying takes the words with their citation if *Copy with source* is on.

By keyboard `J` and `K` choose the next sentence and the one before, from the first that begins on the page. It is an ordinary selection with the pointer's faint wash and a line in the margin beside it, as one draws with a pencil; no words stand over it. `Shift` with the arrows makes it longer or shorter, and `Esc` or the pointer lets go. A sentence that is not on the page is brought there, also from the next chapter. `M` marks it and takes the mark away again, and the sentence stays chosen; with nothing chosen it chooses first. The sentence is said aloud to a screen reader, and whether it is marked.

**A word looked up** (`W`). Over a selected word or short phrase, *Look up* stands with the four words. The answer opens where *Contents* does: the word, what each dictionary of its passage's language says, each signed with the dictionary's name, a long entry folded to its beginning, and *Elsewhere*, the other places the word stands in your books and notes. A name (this book writes it with a capital inside its sentences, and is not in German, where every noun has one) shows *So far* before that: where you met it first, where last, and between them the two passages that say most plainly who it is, with *All* of them one press away; or *First met here*, or *Not met yet*. It goes up to where you have read, and nothing of what comes later in the book is told. Pressing one is a glance back: your place in the book stays where you were reading, with the way back in sight. For a name nothing is said of a dictionary that does not have it; *All places* lists every one. `W` with nothing selected opens a line to type a word in. A language with no dictionary says so and names the folder one goes in.

**Bookmarks** (`B`) hang as a ribbon from the head of the page. They are kept in the archive's `state.json` as `bookmarks.<work-id>`: `[{ textId, block, at, quote, frac, date }]`, where `at` is a place in the block's text and `quote` the words there. They are not notes, so they are not in `notes/` and no agent reads them. The place in each book is kept beside them as `place.<work-id>`.

**Type** (`Y`, because `T` is the next theme everywhere): size, leading, measure, *Even* or *Ragged*, *Scroll* or *Turn*, paragraph numbers. One line of controls above the foot; the page changes as you do, and the panel covers none of the text.

**Keys that would collide.** `K`, `C` and `X` answer an agent's offer while one is open in the margin. When none is, `C` is Contents.

**A PDF.** The printed page stands on the left leaf, its text on the right; they follow each other. In a narrower window one replaces the other (`P`).

## The Studio

**The desk.** The whole manuscript is one run of pages. A novelist can scroll from the first line to the last; an essayist sees one page. Opening it puts the caret where it was left. After a few seconds of typing everything but the words leaves; moving the pointer brings it back. The line being written stays at the same height on the screen if *Hold the line* is on.

**Writing.** Enter makes a paragraph, indented as in the book. Italics, bold, a heading and a quotation are set as they will print; the marks behind them show only where the caret is. Quotes curl. `***` on its own is a scene break. Nothing the person typed is altered on disk.

**Notes to self.** `Ctrl Alt M` leaves one at the caret. It stands in the right margin, in your hand. It is not counted and never exported.

**Contents** (`Alt C`) is the structure: parts, chapters, and the scenes of the open chapter by their first words, with their lengths drawn as lines, so that a long chapter looks long. Dragging, or `Alt` with the arrows, moves any of them; the text moves with it and one undo brings it back. A chapter can exist before it is written, with a line about what happens in it.

**People** (`Alt O`) is who and what the text names: people, places and threads, each a line through the whole of it, from where it enters to where it is last seen, thick where it is much on the page, drawn in the theme's own thread. Those most on the page have lines; the rest stand after them as names, and any can be drawn out. Choosing one shows the place in its sentence, and Enter goes there. What is found is offered. That two names are one, that something is a place, or no name at all, is yours to say, and is kept in `people.json` beside the text. An agent can be asked to look for contradictions about one name: it reads the paragraphs the name stands in, and two passages that cannot both be true hang from the line side by side, signed under the second. *This is meant* puts them away for good, and changing one of the two in the text does too. What was found is kept in `disagreements.json`. Without an agent there is no word of it.

**Find and replace** (`Ctrl F`, `Ctrl H`) runs through the whole manuscript, shows each change in its line before it is made, and is undone in one step.

**Targets** are off until set, under the title in Contents: a length for the book, a day to have it by, words for a day. In the foot one number shows how much of today is there, as in *612 of 740 today*; a length by a day gives each day its share, and the share stands still while you write. Nothing congratulates, and a day gone by says nothing. An agent may set a target when you ask it to (`draft.aim`): it lies over your own, signed, and *Step back* gives you yours again.

**Versions.** One is kept each time you sit down to write, and whenever you name one. *Versions* shows them along the edge of days, as Notes does: a line for each, as long as the book was then, dark at its end by what was added, with the names you gave them. It opens at the last one, with what has changed since marked in the text of the chapter you are in, and the other chapters that changed beneath the line. *Bring back* works for a chapter or the whole, and keeps what was there first.

**Days** (`Alt J`) shows what you wrote as the manuscript itself, standing open and seen from its head: a leaf for every two hundred words, in the order you wrote them, with the months around the edge, or the years once there are several. A thin book stands half closed and opens as it grows. Where words were taken out a stub is left; words that came in whole are dotted leaves, and what stood there before the days began is fainter. Left and right go from day to day, up and down from month to month, and the first words of that day stand under the spine; *Enter* opens the manuscript as that day began. A length you set moves only the right-hand cover: what is open between it and the last leaf is still to be written. A theme may give the leaves its own line (`--leaf-bend`, `--leaf-pen`): Zwischenraum and Engine rule them straight. Nothing is counted in a row, and a day without writing is a gap.

**Only the page** (`Alt P`) takes away everything but the lines you write: the bar, the foot, the margins, an open panel, a book beside it. The caret and the page do not move, unless your line stood in the soft edge or a book beside it took half of the window. The same key or *Esc* brings all of it back as it was. What you call for still comes (find, a note at the caret), and trouble with saving is still told.

**Agents** read the manuscript when asked and write in the left margin. What an agent finds unasked never goes into the text.

**Work** (`Alt K`) is what you ask an agent to do, beside the place it is about: the name, the chapter or the words you point at, with its thread through the draft under it, and your line. A name is known by any part of it: *Ines* is the page of Ines Quarrie. You go on writing. Several at one place stand under the name once: one of them open, the others your question in a line with who does it and what came of it. What it changed stands in the text in its ink until you have been there, with a knot on the thread for each place; new pages hang from the thread. The state before is kept as a version, one *Step back* takes all of it out again, tomorrow too, and never what you wrote since. Where you were writing in the same words, yours stand and its change waits. *Show me first* lets everything wait. What goes further than you asked is not among the rest: it hangs off the thread on an end of its own, with its chapter and what is otherwise in the story then, and is only proposed when the agent knows it goes further. Each is put in or taken back alone. While it works, its line says what it is reading or where it writes, and the chapters it has are marked under the thread; *Stop* stands beside it. What it came upon and was not asked about hangs below as *Seen on the way*: a line for each with the number of its chapter. One press leads there and opens the two places that do not agree; *Mend it* asks for that, *It is meant* puts it away for good.

Ask several, and the thread is laid of as many plies, each in its agent’s ink. They divide the work, and an agent of another family questions what each one brings before you see it: a small × is a doubt you can read, and two threads that cross are a change they still dispute, with what both say.

**Against itself** is the whole novel read for what does not hold together. Each finding is a line, the gravest first, and an arc over the thread from one place to the other; what was opened and never closed is a loose end. One press leads there and opens both places, and *Mend it* and *It is meant* are the same as ever. *Nothing was found* is said only of what was read and compared to the end.

**The index** is set like the one at the back of a book: under each name what the draft says of it, with the chapter; or by chapter, what happens, where and when. Two entries that do not hold together are joined by an arc in the gutter, and the exact words come on a slip over the next column. It is made of what the reading noted, so it is there when the novel has been read.

**Beside it** (`Alt B`): a book, a note or another chapter open in a second leaf, for the thing being written about. A passage dragged or sent from it arrives as a quotation with its citation.

**Essays** have footnotes beside their lines, citations drawn in the chosen style, and a list of works at the end that writes itself. Sources come from `scholar`.

### What it is built on

CodeMirror 6 (MIT), copied into `ui/vendor/codemirror` by `scripts/vendor-codemirror.mjs` so that its files import each other by path: plain modules, no build step, no import map, nothing to fetch.

- The Markdown itself is the document, so the words are kept to the character, notes and citations keep their offsets, and an agent, a diff and a plain editor all see the same file. ProseMirror keeps a tree and writes Markdown out again, which rewrites a person's file.
- It draws only what is on the screen. All of *Moby-Dick* (210,031 words) as one document opened in 121 ms, and a keystroke took 1.4 to 1.6 ms (95th percentile 3.4 ms) at the start, the middle and the end.
- Its undo history can be written down and read back. ProseMirror's cannot.
- A hand-made editor would need its own input methods, spelling, selection and screen reader support. No.

### How it is kept

```
manuscripts/<ms-id>/manuscript.json     title, kind, targets, and the order of parts and chapters
manuscripts/<ms-id>/<nn>-<slug>.md      the words of one chapter, exactly as typed
manuscripts/<ms-id>/versions/<time>.json        a version: its name if it has one, and the chapters as they stood
manuscripts/<ms-id>/versions/text/<nn>-<hash>.md    their words, each text kept once
.alexandria/undo/<ms-id>.json           a cache beside the app's others, not backed up; deleting it loses only the undo history
```

- `n` in `ms-<slug>/<nn>` is a chapter's name, not its place. It is given once and never reused. The place is the order of `chapters` in `manuscript.json`, so moving a chapter breaks no note, link or citation.
- `<time>` is like `2026-12-21T14-05-09Z`, with no colons, so it is a valid name on Windows.
- `targetWords` and `dayTarget` are `null` unless you set them, and `null` turns one off. No default is ever filled in for a manuscript that has none.
- Scene breaks are `***`. Notes to self are `<!-- ... -->`; those that begin `ax-` belong to `scholar`. Footnotes are `[^1]` with `[^1]: ...` at the chapter's end. Citations are `[@key, 12]`.
- A chapter changed outside the app is never overwritten: saving says so, and both texts are kept.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/manuscripts/:id/draft` | | `{ manuscript, texts: { "<nn>": { text, rev } }, nextN, undo: { revs, state } or null }` |
| `PUT /api/manuscripts/:id/draft` | `{ base: { "<nn>": rev }, order: [{ part, title } or { n, title, summary?, target? }], texts: { "<nn>": text } }` | `{ manuscript, revs, words, version? }`, or 409 `{ error, changed: { "<nn>": { text, rev } } }` and nothing written |
| `PATCH /api/manuscripts/:id` | `{ title?, byline?, targetWords?, dayTarget?, style?, beside? }` | `{ manuscript }` |
| `PUT /api/manuscripts/:id/undo` | `{ revs, state }` | `{ ok }` |
| `GET /api/manuscripts/:id/versions` | | `[{ id, at, name, auto, words, chapters }]`, newest first |
| `POST /api/manuscripts/:id/versions` | `{ name? }` | `{ version }` |
| `GET /api/manuscripts/:id/versions/:v` | | `{ version, order, texts }` |
| `POST /api/manuscripts/:id/versions/:v/restore` | `{ n? }` | as `GET draft`; the present is kept as a version first |

`order` is the whole structure, every time: a part's entry, then its chapters, then the next part's. It is written as `parts: [{ n, title }]` and `chapters: [...]` with each chapter's `part`, the shapes `manuscript.json` has now; nothing but chapters ever stands in `chapters`. `texts` carries only the chapters whose words changed. A chapter in `order` and not in `texts` keeps its words, and its file is not touched.

A chapter missing from `order` goes to the archive's trash with its words; putting it back in `order` with its text brings it back under the same name. The older `PUT /api/manuscripts/:id/chapters/:n` stays, for importing drafts.

## What this needs from others

- `import`: blocks as agreed (`h`, `verse`, `quote`, `letter`, `image`, `table`, `speech`, `pdf-page`, `break`), notes as `refs` out of the text, `label` only when the book prints one, `lang` and `dir`.
- `data`: `chars` for every text, search in reading order with offsets, `clientId` on events. Chapters in the order of `manuscript.json`, never sorted by `n`: `archive.mjs`, `writes.mjs` and the index all sort them today. The change to the first two comes with the storage; the index is `data`'s. A missing or `null` target stays `null`: all three put 80,000 or 30,000 in its place today. The storage changes the first two here as well.
- `scholar`: citations with exact offsets in the chapter, under 50 ms, numbered on from the chapter before.
- `export`: leaves `.alexandria/` out of backups and does not put it back when restoring; in a manuscript, leaves out notes to self, sets `***` as a break, takes the order from `chapters`.
- `server`: room for a whole manuscript (4 MB of text and undo history) in `PUT …/draft` and `PUT …/undo`.
- `core`: places as `mount(host, route, ctx)`, finer position in `route.state`. The open place sees a key before the shell acts on it: `Alt` with the left arrow goes back in the app only when the place has not taken it.
