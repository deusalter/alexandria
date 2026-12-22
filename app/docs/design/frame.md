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

Every size and space grows with the window: nothing up to 1600 wide, 17 percent at 1920 × 1080, half as large again at 2560. Design at 1280 × 800, then look at 1920 × 1080. The smallest window is 1024 × 720.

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
- What a person opens comes from what they pressed. What an agent changes moves slowly enough to be followed, all of it together, once.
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
