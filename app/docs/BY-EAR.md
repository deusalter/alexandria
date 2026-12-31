# What you hear

From opening a book to writing a paragraph, without the mouse and without seeing the page.

**NVDA says** is what NVDA 2026.3.3 said in Edge on 22 December 2026, in its own words, with `/` between one thing it said and the next. Left out are the letters it repeats as you type, the rest of a page it reads out by itself, and the marks where a word may be broken. `scripts/aloud.mjs` presses these keys and writes that down, on a machine at GitHub, started by hand. It is not checked again by itself, so it is as old as its date.

**The page gives** is worked out in a browser from the names, roles and changes a screen reader acts on. `tests/ui-said-journey.mjs` presses every key, in this order, and fails when something else is there. `›` goes from a thing into what is in it.

The letters of the Reader are held with `Alt` here, because a screen reader keeps the plain ones for itself. In a field the first `Esc` is NVDA's own and says nothing; the second is the app's, and is the one in the tables. NVDA begins on the first thing of the page, so its first row was heard with `Ctrl Home`.

## Opening a book

| You press | NVDA says | The page gives |
| --- | --- | --- |
| `Tab` | banner landmark, button, Skip to the page | Skip to the page, button |
| `Enter` | Library — Alexandria, document / banner landmark / banner landmark, Skip to the page, button / Library — Alexandria / button, Skip to the page / main landmark, then your books (since they stand first, not heard again in NVDA) | main › Your books, listbox › The Northern Soundings, Clara Fenwick, option, 2 chapters, 1 of 1 |
| `Enter` | The Northern Soundings, chosen. | The Northern Soundings, chosen. |
| `Enter` | Reader · The Northern Soundings / clickable, The Northern Soundings, heading, level 1, Chapter 1, On Benchmarks, heading, level 2, Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line., and so on through the page | main / Reader · The Northern Soundings |

## Reading

| You press | NVDA says | The page gives |
| --- | --- | --- |
| `Alt J` | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. |
| `Alt J` | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. |
| `Alt M` | Marked. | Marked. |
| `Alt K` | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. |
| `Alt J` | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. (marked) | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. (marked) |
| `Alt N` | document / Your note, edit, multi line, on “The surveyors worked in calm weather, measuring twice…”, blank | Your note, textbox, on “The surveyors worked in calm weather, measuring twice…” |
| “Read twice” | (each letter) | (nothing) |
| `Esc` | highlighted, The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure., paragraph |
| `Alt B` | Bookmarked. | Bookmarked. |
| `Alt ]` | White Paper, heading, level 2 | White Paper, heading |
| `Alt [` | On Benchmarks, heading, level 2 | On Benchmarks, heading |
| `Alt C` | Contents, complementary landmark / Chapters, list / 1 On Benchmarks, current location, 1 of 2 | Contents, complementary › Find in this book, combobox, open › 1 On Benchmarks, page 1, option, chosen, current |
| `↓` | 2 White Paper, 2 of 2 | 2 White Paper, page 2, option, chosen |
| `Esc` | On Benchmarks, heading, level 2 | On Benchmarks, heading |

## Beginning a piece

| You press | NVDA says | The page gives |
| --- | --- | --- |
| `Alt 3` | (not heard yet) | Studio / Text, textbox |
| `↑` | (not heard yet) | Title, textbox |
| “Low water” | (each letter) | (nothing) |
| `Tab` | (not heard yet) | Text, textbox |
| `Tab` | Kind, grouping / Novel, radio button, checked, 1 of 2 | Kind, radiogroup › Novel, radio, chosen |
| `→` | Essay, radio button, checked, 2 of 2 | Essay, radio, chosen |
| `←` | Novel, radio button, checked, 1 of 2 | Novel, radio, chosen |
| `Shift Tab` | (not heard yet) | Text, textbox |
| `Shift Tab` | (not heard yet) | Title, textbox, Low water |
| `Enter` | (not heard yet) | Text, textbox / The manuscript, textbox |

## Writing a paragraph

| You press | NVDA says | The page gives |
| --- | --- | --- |
| `Ctrl Home` | (not heard yet) | The name of Chapter 1 |
| “Benchmarks” | (each letter) | (nothing) |
| `Enter` | (nothing) | (nothing) |
| “The mark stands clear for an hour.” | (each letter) | (nothing) |
| `Enter` | (nothing) | (nothing) |
| “Then the tide has it again.” | (each letter) | (nothing) |
| `Ctrl S` | Saved. | Saved. |
| `Alt C` | Contents, complementary landmark / Parts, chapters and scenes, list / 1 Benchmarks, 13 words, 1 of 1 | Contents, complementary › Parts, chapters and scenes, listbox › 1 Benchmarks, 13 words, option, chosen |
| `Esc` | The manuscript, edit, multi line, Then the tide has it again. | The manuscript, textbox |
| `Ctrl Enter` | The name of Chapter 2 | The name of Chapter 2 |
| “Slack” | (each letter) | (nothing) |
| `Alt Page ↑` | Benchmarks | Benchmarks |
