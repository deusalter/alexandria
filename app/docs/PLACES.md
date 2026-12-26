# Places, events and who does what

The interface is plain ES modules in `ui/js/`. `ui/index.html` loads the archive (`/api/corpus.js`) and `main.js`, which imports the themes and starts the shell. There is no build step, no inline script and no global of our own, except two ways in from outside: `window.alexandria` for agents and `window.AX` for the desktop window.

## A place

A place is one file in `ui/js/places/`. It draws itself, handles its own events, and exports one function:

```js
export function mount(main, route, ctx) {
  main.append(h('div', { class: 'page notes' }, …));   // synchronous: the shell measures right after
  ctx.onKey(['/'], () => find.focus());
  return {
    destroy() {},          // stop timers, observers and listeners; save what is unsaved
    focus: () => find,     // the element where work begins ("Skip to the page")
    key: e => false,       // optional: sees every key before the shell, typing included; true when the place took it
    page: P,               // only a page with margins (the Reader, the Studio): Ask answers beside the words when there is one
  };
}
```

Every part of the answer is optional. To add a place or replace one, change its line in `places/index.js`; the bar's list and number keys are `PLACES` in `router.js`.

| | |
|---|---|
| `route` | `{ surface, arg, query, hash, state, restored }`. `#reader/abc?at=x` is surface `reader`, arg `abc`, and `query.get('at')`. `state` is what you gave `ctx.replace`. `restored` is true when Back or Forward brought the person here, so do not jump anywhere. |
| `ctx.go(hash, { replace })` | Goes to an address and draws it. |
| `ctx.replace(hash, { state })` | Changes the address you are on and draws nothing. |
| `ctx.back()` | One step back. |
| `ctx.onKey(keys, fn)` | A key for this place, until another is drawn. Never fires while someone types. |
| `ctx.furniture(page)` | Asks the theme to draw around a reading page again. |
| `ctx.from` | A place is fetched when first opened. What had the keyboard when it was asked for, so that a place that takes the keyboard can tell whether you have gone to something else meanwhile. |

Something you can do from more than one place, or that Search or a desktop menu should offer, is a command: one line in `everywhere.js`, or `command({ id, name, keys, group, run, when })` from `commands.js`, whose answer takes it away again. Never listen for its key yourself. A key that belongs to one place is given with `ctx.onKey` and named in `PLACE_KEYS`, so that Settings lists it.

A place is drawn again from nothing (`destroy`, then `mount`) when the address, the theme, the light or an agent's arrangement changes. Give books, notes, answers and passages a `data-id`, so a change can be followed from one drawing to the next.

What an agent arranged is in `hand.layout`; a place reads it when it is drawn.

## Events

`on(name, fn)` in `bus.js` returns a function that stops listening. One listener that fails does not stop the others.

| Event | When | With |
|---|---|---|
| `route` | the address changed, or the open place must be drawn again | `{ restore?, keepScroll? }` |
| `address` | the address changed and nothing needs drawing | |
| `theme` | the theme or the light changed | `{ id, light, chosen }`; `chosen` when the person chose it |
| `archive:changed` | something was written to the archive, or it was read again | `{ changes: [{ kind, action, id, workId, textId }] }`; an empty list means anything may have changed |
| `errands`, `errands:changed` | the list of errands was read (`errands.list` in `errands.js`); one of them changed on the server | |
| `two:changed` | a conversation with two agents changed on the server | its id, or nothing when it may be any |
| `taken` | what you took from an errand or from two agents has changed: the Reader puts it into the margin | |
| `selection` | words were selected on a page, or let go | `{ page, quote }`; an empty quote when let go |

The shell does not draw on `archive:changed`. Whoever wrote something decides what to draw.

## Who does what

| File | Owns |
|---|---|
| `archive.js` | the archive in memory (`A`), asking the server (`api`), reading it again (`refresh`) |
| `live.js` | what another window, an agent or your own editor writes: reads it, and draws the open place again when nothing is in your hands |
| `notes.js` | saving, changing and removing marks and notes, and the form they are written in |
| `store.js` | what the interface remembers (`state.json` in the archive) |
| `router.js` | addresses, Back and Forward, scroll positions, where a thing can be seen (`hrefFor`) |
| `shell.js` | the bar, drawing the open place, starting |
| `commands.js`, `everywhere.js` | what you can do, by name and key; the list for every place |
| `keys.js` | the keyboard: runs commands, then the open place's keys; Esc closes one thing |
| `places/settings.js` | Settings: `#settings/<part>`, one entry of `PARTS` for each |
| `places/agents-see.js` | in Settings, under Agents: what they may read, what was sent to them, and the command that lets each read the archive |
| `morning.js`, `places/morning.js` | the morning page, `#morning`: what can stand on it and what the app makes of it by itself; how it is drawn ([design/morning.md](design/morning.md)) |
| `places/export.js` | Export: `#export/<manuscript>`. The pages of what will be saved, and Save. The pages come from `ui/desk/press.js` |
| `places/bring-in.js` | Bringing a draft in: `#bring-in`. The draft and its cuts, before any of it is kept, from `ui/desk/bringin.js` |
| `places/sources.js` | Sources: `#sources`, or `#sources/<source>` with that one open. What you cite, finished where it is listed, from `ui/desk/sources.js` |
| `places/questions.js` | Questions: `#questions/<manuscript>`. Questions, claims, and what speaks for and against them, from `ui/desk/questions.js` |
| `places/two.js` | Two agents on one question: `#two/<conversation>?claim=<turn>/<claim>`. One on each side, the book between them, where they disagree first. Chosen where you ask (`mind/dialogue.js`), or found again in the margin and by Search. `errands.js` puts what you take into the margin, with the other's objection |
| `byline.js` | how a book is named in a small place, and whether its author is said beside it |
| `places/versions.js` | A page two computers wrote on: `#versions/<conflict>`. Both versions as one text that parts where they differ (`two.js`), and the ways to settle it. `versions.js` knows what there is and hangs the tab on the page it is about |
| `places/all-days.js` | The whole archive on an earlier day: `#days`. The pages that are not as they were, each leading to its own earlier days, and the way back to that day |
| `places/days.js` | A page on an earlier day: `#days/<file>`. `edge.js` is its edge of days, for any list of versions; `beside.js` draws two texts as one, here and for two versions |
| `themes.js`, `theme-kit.js` | wearing a theme, day and night; what a theme may use ([THEMES.md](THEMES.md)) |
| `ui/reader/` | the Reader’s book: its page, margins, marks, contents, search and type. `places/reader.js` gives it the archive and an address |
| `ui/studio/` | the Studio: a whole manuscript in one editor (CodeMirror), its structure, notes, search, versions, and a book beside it. `places/studio.js` gives it the archive and an address |
| `page.js` | what stands beside a page of words: an agent’s words, and the theme’s drawing around it. The Reader and the Studio lay out their own margins with `lay()` |
| `ask.js`, `arrange.js` | asking an agent for an answer, or for an arrangement; `card.js` and `stream.js` are shared by both |
| `hand.js` | carrying out what agents arrange, within limits, signed and undoable |
| `search.js`, `match.js` | Search; finding words in text and marking them |
| `same-name.js` | whether two names of a note or a folder are one, asked by the server and by the pages |
| `pieces.js`, `dom.js` | small shared pieces: message, choice of a few, a word that opens a menu (`pick`), empty state, title, link; elements and escaping |
| `menu.js` | the one menu: `openMenu(button, items)`. Do not write another: it has the keys, the focus and the edges of the window right |
| `places/graph.js` | the graph frames as well as the Graph place |

A place never imports another place's inside, except the Reader, which borrows the Library's file chooser.

Stylesheets are in `ui/css/`: `shell.css`, then one for each place or part.
