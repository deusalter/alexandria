# The frame

What every place and every theme has in common. A theme sets faces, inks, textures and its own drawings. It never sets a size, a space, a time or a key.

The values are in `ui/css/scale.css`. Use the names, never the numbers.

## Type

Seven sizes. The reading text of the Reader and the Studio is not one of them: the person chooses that (17 to 24).

| Step | Size / line | For |
| --- | --- | --- |
| `--t-1` | 13 / 20 | Small print: years, counts, paragraph numbers, key names |
| `--t-2` | 15 / 20 | Furniture: buttons, fields, menus, labels |
| `--t-3` | 17 / 24 | Words: rows of a list, notes, answers, the places in the bar |
| `--t-4` | 21 / 28 | Lead: the main action, one thought standing alone |
| `--t-5` | 28 / 36 | Heading: of a pane, a dialog, a group |
| `--t-6` | 40 / 52 | The thing in hand: a book, a chapter, a discovery |
| `--t-7` | 64 / 80 | The name of an empty place; the first run |

- **Nothing is smaller than step 1.** If it does not fit, say less.
- **Four steps to a screen**, not counting the reading text.
- **Steps next to each other do not make a rank.** Between 1, 2 and 3, show rank by ink (`--ink` or `--ink-soft`) or by face. For a real difference in size, skip a step.
- **The largest words are the thing in hand.** The bar already says which place this is, so a place does not repeat its name as a title. It does only when it is empty.
- Anything longer than three lines takes `--l-prose` (class `prose`), and stays under 72 characters wide.
- Capitals only where a theme asks for them, only on step 1 and 2, never more than four words. Give such a label the class `caps`: it is in capitals in the themes that want that (`--label-case`), and as written in the others.
- Numbers that are compared stand in a column, aligned right, with `font-variant-numeric: tabular-nums`.

### One size in eleven faces

A size in a font file says little. At the same number of pixels, Departure Mono looks 40 percent larger than Cormorant. So a place that uses the steps puts the class **`even`** on its root. The browser then draws every face at the same apparent size, on the same lines, in every theme. Lay a screen out once in Mordant and it holds in the other ten.

- Do not correct a size for one face or one theme. If a face looks wrong under `even`, its file reports its height wrongly: correct the file, as was done for Special Elite. `tests/ui-scale.mjs` finds these.
- Put `even` on a place when you rebuild it. Without it nothing changes, so old and new places can stand side by side.
- Paint text you draw on a canvas at the same height: size × 0.47 ÷ the face's own x-height.

## Space

| `--s-1` | `--s-2` | `--s-3` | `--s-4` | `--s-5` | `--s-6` | `--s-7` |
| --- | --- | --- | --- | --- | --- | --- |
| 4 | 8 | 12 | 20 | 32 | 52 | 84 |

Each is the sum of the two before it. Space inside a thing is always smaller than the space around it: skip a step between the two.

| Name | Size | For |
| --- | --- | --- |
| `--edge` | 52, or 32 in a window under 1200 | The left and right edge of everything. The wordmark, the title and the first letter of a list stand on one line |
| `--bar-h` | 64 | The bar |
| `--control-h` | 36 | Buttons, fields, menu rows |
| `--row-h` | 44 | A row in a list |
| `--action-h` | 52 | The one main action on a screen |
| `--menu-w`, `--list-w`, `--dialog-w` | 280, 360, 640 | Widths |

Every size and space grows with the window: nothing up to 1600 wide, 17 percent at 1920 × 1080, half as large again at 2560. Design at 1280 × 800, then look at 1920 × 1080. The smallest window is 1024 × 720. In a style, write the width of a window in em, sixteen pixels to one: whoever sets larger letters in the browser then gets the layout of a smaller window.

Separate things by space first, then by a thin line in `--rule`. Boxes, shadows and tinted cards are not used to group. A picture that is not full does not stretch to fill the room: the empty space stands on the right and below, and is meant.

## Words

- At rest a screen shows content, names and the way to other places. Nothing explains what is already in view.
- A control is a word. It is a sign only when everyone knows the sign: back, close, search. A sign has a spoken name, and shows its name and key after the pointer has rested on it for half a second.
- Name the act, not the thing: *Import*, *Read*, *Keep*. One word where one will do, never more than three. Sentence case.
- A state is said once, where it happened, then goes: *Saved*, *Removed. Undo*. It stays for as long as something can still be done about it.
- A count is shown when it helps to choose. It is not decoration.
- An empty place: its name, one act. No apology, no drawing of an empty box.
- A failure: one sentence saying what happened, and what can be done now. Never a code.
- Who wrote something is content and always stays.
- "You", or nobody. Plain English, no exclamation marks.

## Ink

`--ink` for what is read, `--ink-soft` for what is only looked up, both at least 4.5 to 1. The accent marks three things and nothing else: where you are, the main act, and focus. An agent's colour marks an agent's words or an agent's change and nothing else.

## Motion

| `--m-1` | `--m-2` | `--m-3` |
| --- | --- | --- |
| 120 ms | 240 ms | 480 ms |
| An answer to the hand: under the pointer, pressed, chosen | Something opens or closes in its place | Things travel: a shelf in a new order, an agent's rearrangement |

- Things that stay on the screen move to where they are going. They do not fade out and in.
- Another place comes in the theme's own manner in 300 ms, and is there to be used from the first moment. Another light, or another theme, is laid over the old one in 600 ms.
- What a person opens comes from what they pressed: the page of a book grows out of the place where the book stands. What an agent changes moves slowly enough to be followed, all of it together, once.
- Nothing moves beside text that is being read or written. Nothing moves by itself, except the graph.
- A theme chooses the easing (`--ease`), not the time. With reduced motion all three are zero, and the end state is there at once.

## States

| State | How it shows |
| --- | --- |
| Under the pointer | `--wash-1` behind it. Never a change of size or weight |
| Pressed | `--wash-2`, at once |
| Chosen | `--wash-2` and a mark in the accent, so it does not depend on colour |
| Focus | The ring drawn in `shell.css`. Never removed, never covered |
| Cannot be used | Not shown. If it must stay in its place: `--ink-soft`, and its name says why |
| Working | The words stay and a thin line runs under them. After ten seconds it says what it is doing. It can always be stopped |
| Failed | One sentence in its place, with the way on |
| Arranged by an agent | The agent's name, *Step back* beside it |

## Keyboard

- Everything can be done from the keyboard. Tab goes between groups, arrows move inside a group: a shelf, a list or a menu is one stop. The bar's words are links, each a stop; the first stop of all goes past them to the page.
- **Enter** opens. **Esc** closes the last thing opened, one at a time, and puts focus back where it was.
- A single letter works only when nothing is being typed. While typing, the same letter works with Alt. `Ctrl` with a letter always works.
- Opening something moves focus into it. Closing it returns focus. Focus is never lost to the top of the page.
- A theme adds no keys. A place lists its keys under `?`.
- What can be dragged can also be moved with the arrows, holding Alt.


# The screens

What the frame itself draws, and what holds for anyone who adds to it.

## The bar

Alexandria, the six places, and at the right Search, Ask and Settings. The same nine words in the same order, in every theme, on every screen, from 900 wide up.

- The names never change and never carry what is open. Where you left off is kept by the place itself: Reader opens the page you were on.
- It is one line, 64 high. When there is less room it closes up in steps (`fitHead`, `bar.css`); under 800 wide it is two lines in the same 64, the name and the tools over the places. Nobody else sets a size in it.
- An agent's change is said here and nowhere else: the agent's name in its ink, how many changes, *Step back*. The name opens the list. The latest agent stands first.
- While you read down a page or write, the bar goes. It is back when you scroll up or reach for it.
- A place does not add to the bar. What belongs to a place stands in the place, on the line under the bar: at the left what you are looking at, at the right what you can add.

## Commands and keys

Everything that can be done from anywhere is one entry in `commands.js`: an id, a name of at most three words, its keys. The keyboard, the bar, Search, Settings and the desktop's menus all read that list. To add one, add an entry and nothing else.

- Taken everywhere: `1`–`7`, `/` `G` `Ctrl K` (Search), `@` (Ask), `T`, `D`, `H`, `U` held, `?`, `Ctrl ,`, `Alt ←`, `Esc`, and `Ctrl E` in the Studio.
- A place adds its own with `ctx.onKey`, and lists them in `PLACE_KEYS`. It does not take one that is taken.

## Search

One field over the whole window. It finds things by name and by the words in them, goes to places and runs commands. The hits stand at the left in groups, the chosen one at the right in its place, and Enter opens exactly that. A long paragraph begins a sentence or two before the words. Under a passage of a book stand the other places in its chapter that say it, and each opens there.

- A new kind of thing is one line in `gather()`: its group, name, where it leads, its text. Whose words they are is always said.
- Names come before words. A hit is one line and says where it is from. Every hit can be reached, however many.
- No place builds a search of its own. A field that narrows the list beside it is called *Find*, and only where the list is long.

## The Library

The shelf fills the window with however many books there are, and stands above one strip that holds the chosen book: whose it is, its title in full, its length, your note, and one action.

- **3** books face you. **10** stand in a row, some facing. **80** stand in a case that fits. **500** scroll, with letters or years beside them. Between those the shelf decides by what fits (`shelf-plan.js`), never by a fixed number. In a low window ten stand in a case as well, because the strip below a case is smaller and the books can be taller. A book without a picture faces you only where every word of its title and its author has room.
- The line above says what is on the shelf and in what order, and is how both are changed. A choice that would show nothing is not offered.
- A shelf that scrolls shows whole rows, never half a name at its edge: as many as can be read, sharing the height between them, and it comes to rest on them after the wheel too. A bent shelf is seen through a window with the same bend.
- Choosing never moves the page. The strip keeps its height, so the action is always in the same spot.
- A book asked for by name is always shown, whatever the shelf was narrowed to.

**A theme draws the shelf** in its own way, from one of two arrangements in `theme-kit.js`: `kit.stand`, books on a shelf at their own thickness and height, or `kit.grid`, equal cells as large as the room allows. Both measure, scroll, answer the keys and stay sharp at every size, so a theme only says how one book looks. In every one of them:

- every title can be read without choosing the book, at 13 or larger; one too long even for that ends after the words that fit, and the strip has it whole;
- the chosen book is unmistakable, by more than its colour;
- what is drawn means something, and it is one of these: thickness is length, height is height, growth or shade is how much you marked, a fill is how far you have read. Nothing is drawn that is not known;
- a book you do not have yet (`offered`) is drawn as it would stand there, at less than half its strength, and in full while you choose it: undyed silk that takes its colour, a print that has only begun to come out. One of which only the name is known is an outline;
- titles on one screen are one size, but for the longest; nothing is drawn behind them.

## The first time

An empty archive opens on the Library with ten classics, faint. *Add your own* is the main act; *Add* fills a classic in where it stands; *Start writing* is there too. From the first book on, everything stands where it does in the Library. There is no tour, no welcome and no step to finish. The other empty places say their name and one act, and Reader sends you here.

## Adding books

*Add books*, or drop them anywhere on the Library. Several at once. *Add from* is for what comes from elsewhere: a folder, a Calibre library, the highlights of a Kindle, a Kobo or Readwise.

- You can go on reading while they are added. A book stands on the shelf as soon as it is ready.
- What is being added is one line above the shelf: how many are left, and *Stop*. It opens to a list, a row for each: its file, and *Waiting*, *Reading*, or one sentence saying why it could not be added, with what can be done.
- A book you have already is not added twice. Its row says so, with *Replace* and *Keep both*.
- Nothing is asked before it is added. What the file got wrong is put right in Details, afterwards, or never.

## A Calibre library

Its books stand on your shelf as they will once they are here, in the cloth or the colour each will have, before anything is copied. The same shelf, the same strip, the same keys as the Library.

- *To bring in*, *On their way*, *Here already* and *Cannot be read* are the choice of the first picker, and only those with a book in them are offered. A book is on its way while it waits in the queue or is being read, and cannot be taken twice. One that cannot be read says why in the strip.
- All are taken until you say otherwise, and *All* and *None* stand beside the pickers. *Leave it out*, Space or Enter makes a book an outline, and *Bring it in* fills it again; by series or by tag, a whole group at once.
- *Bring in 43 books* is the only main act, and its number is the shelf's. Then you are in the Library, and they come as any others do: the line above the shelf counts down, *Stop* stops it, and it goes on by itself after a restart.
- It stays as you left it until you ask for a Calibre library again. Calibre's own files are never touched.

## Highlights that wait for their book

What you marked in another reader, in a book you do not have, waits on a page of its own: *Waiting for their book*, among the choices of the Library while any wait, and nowhere otherwise. At the left the books, in outline; at the right what you marked in the one in hand, in the book's face, with your own note under it in yours.

- *Add the book* is the main act. When it comes, what waited for it is in its place, and you are in the Library with the book in hand.
- *Match a book* is for one that has another name here; the likeliest come first, then a line, then all the others by title. If none of the words are in it, nothing changes.
- A book you have, but in another edition, is drawn as yours.
- *Leave out* asks nothing and can be undone. It shows under the pointer, and all of them show as soon as Tab comes to one. The last one out takes you back to the Library.
- One that has its place looks like any mark of yours, and says *From Kindle* where its other words are: over the mark, or under your note.

## A book's details

The book at the left, bound as you say; its fields at the right. No Save: a field keeps itself when you leave it or pause, says *Saved* with *Undo*, and if it could not, keeps your words and offers to try again. *Remove* is at the foot, asks nothing, and can be undone there and from Settings. Your notes stay in any case.

**The cloths.** A book without a picture is bound in one of these, picked by its title and changed in Details. A theme may darken them at night. Lettering on them is light or dark by the cloth, never by the theme.

| | | | |
| --- | --- | --- | --- |
| Oxblood `#7E1F22` | Madder `#A3262F` | Vermilion `#B8431F` | Rust `#A8552D` |
| Ochre `#C9952F` | Straw `#D0AE45` | Olive `#7C7C38` | Moss `#55643A` |
| Forest `#2F4F3A` | Bottle green `#1F3B33` | Teal `#2A6A6F` | Verdigris `#4F827C` |
| Slate `#5C7C90` | Navy `#1F3F5F` | Ultramarine `#27408B` | Midnight `#232A4D` |
| Plum `#4B2A45` | Wine `#7A2340` | Lilac `#9C8BA6` | Sand `#C9B79A` |
| Linen `#E0D6C0` | Ivory `#EDE6D6` | Tobacco `#5A3A26` | Black `#1A1817` |

## Settings

Look, Agents, Archive, Backup, Keys, About. A setting is a word and its choices as words beside it, or a line you can press. It works at once; there is nothing to confirm. A theme is chosen by wearing it. A new setting needs a reason why the app cannot decide by itself, and goes into one of the six.

## The pieces

In `pieces.js`; use them before making another.

| | |
| --- | --- |
| `.primary` | The one main act on a screen. Never two |
| `.word` | Any other act: a word with a thin line under it |
| `pick` | A word that opens a short list, for choosing one of many. It has a caret |
| `choice` | One of a few, as words in a row, the chosen one marked |
| `toast` | What just happened elsewhere, with *Undo* when it can be |
| `emptyState` | The name of what is missing, and one act |

Colour or texture that is only there to be looked at (Mordant's washes, Zwischenraum's photographs) never lies under words.

## The icon

Two books leaning together into an A, one in the ink and one in madder. `scripts/icon/` draws every size of it. Nothing is written on it, nothing is put behind it.
