# What you hear

From opening a book to writing a paragraph, without the mouse and without seeing the page. `tests/ui-said-journey.mjs` presses every key below, in this order, and fails when something else is said.

What stands here is worked out in the browser from the names, roles and changes a screen reader acts on. `›` goes from a thing into what is in it, and `/` parts what is said one after the other. A screen reader has words of its own for *listbox*, *textbox* and *option*, and reads letters aloud as you type if you want that.

The letters of the Reader are held with `Alt` here, because a screen reader keeps the plain ones for itself.

## Opening a book

| You press | You hear |
| --- | --- |
| `Tab` | Skip to the page, button |
| `Enter` | main › Read The Northern Soundings, button |
| `Enter` | main / Reader · The Northern Soundings |

## Reading

| You press | You hear |
| --- | --- |
| `Alt J` | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. |
| `Alt J` | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. |
| `Alt M` | Marked. |
| `Alt K` | Every coast begins with a mark cut into stone above the highest tide, where salt cannot blur the line. |
| `Alt J` | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure. (marked) |
| `Alt N` | Your note, textbox, on “The surveyors worked in calm weather, measuring twice…” |
| “Read twice” | (nothing) |
| `Esc` | The surveyors worked in calm weather, measuring twice across the grey channel before trusting a single figure., paragraph |
| `Alt B` | Bookmarked. |
| `Alt ]` | White Paper, heading |
| `Alt [` | On Benchmarks, heading |
| `Alt C` | Contents, complementary › Find in this book, combobox, open › 1 On Benchmarks, option, chosen, current |
| `↓` | 2 White Paper, option, chosen |
| `Esc` | On Benchmarks, heading |

## Beginning a piece

| You press | You hear |
| --- | --- |
| `Alt 3` | Studio / Title, textbox |
| “Low water” | (nothing) |
| `Tab` | Kind, radiogroup › Novel, radio, chosen |
| `→` | Essay, radio, chosen |
| `←` | Novel, radio, chosen |
| `Shift Tab` | Title, textbox, Low water |
| `Enter` | Studio · Low water / The manuscript, textbox / The name of Chapter 1 |

## Writing a paragraph

| You press | You hear |
| --- | --- |
| “Benchmarks” | (nothing) |
| `Enter` | (nothing) |
| “The mark stands clear for an hour.” | (nothing) |
| `Enter` | (nothing) |
| “Then the tide has it again.” | (nothing) |
| `Ctrl S` | Saved. |
| `Alt C` | Contents, complementary › Parts, chapters and scenes, listbox › 1 Benchmarks, 13 words, option, chosen |
| `Esc` | The manuscript, textbox |
| `Ctrl Enter` | The name of Chapter 2 |
| “Slack” | (nothing) |
| `Alt Page ↑` | Benchmarks |
