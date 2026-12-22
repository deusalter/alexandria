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
    page: P,               // only a page with margins (page.js): Ask answers beside the words when there is one
  };
}
```

Every part of the answer is optional. To add a place or replace one, change its line in `places/index.js`; the head's list and number keys are `PLACES` in `router.js`.

| | |
|---|---|
| `route` | `{ surface, arg, query, hash, state, restored }`. `#reader/abc?at=x` is surface `reader`, arg `abc`, and `query.get('at')`. `state` is what you gave `ctx.replace`. `restored` is true when Back or Forward brought the person here, so do not jump anywhere. |
| `ctx.go(hash, { replace })` | Goes to an address and draws it. |
| `ctx.replace(hash, { state })` | Changes the address you are on and draws nothing. |
| `ctx.back()` | One step back. |
| `ctx.onKey(keys, fn)` | A key for this place, until another is drawn. Never fires while someone types. |
| `ctx.furniture(page)` | Asks the theme to draw around a reading page again. |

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
| `selection` | words were selected on a page, or let go | `{ page, quote }`; an empty quote when let go |

The shell does not draw on `archive:changed`. Whoever wrote something decides what to draw.

## Who does what

| File | Owns |
|---|---|
| `archive.js` | the archive in memory (`A`), asking the server (`api`), reading it again (`refresh`) |
| `notes.js` | saving, changing and removing marks and notes, and the form they are written in |
| `store.js` | what the interface remembers (`state.json` in the archive) |
| `router.js` | addresses, Back and Forward, scroll positions, where a thing can be seen (`hrefFor`) |
| `shell.js` | the head, drawing the open place, starting |
| `keys.js` | every key, and Help |
| `themes.js`, `theme-kit.js` | wearing a theme and its menu; what a theme may use ([THEMES.md](THEMES.md)) |
| `page.js` | the reading page: column, margins, tethers, notes and glosses beside their words |
| `ask.js`, `arrange.js` | asking an agent for an answer, or for an arrangement; `card.js` and `stream.js` are shared by both |
| `hand.js` | carrying out what agents arrange, within limits, signed and undoable |
| `goto.js` | Go to |
| `pieces.js`, `dom.js` | small shared pieces: message, empty state, title, link; elements and escaping |
| `places/graph.js` | the graph frames as well as the Graph place |

A place never imports another place's inside, except the Reader, which borrows the Library's file chooser.

Stylesheets are in `ui/css/`: `shell.css`, then one for each place or part.

## Controls

`ui/js/controls.js` and `ui/js/pieces.js` have one of each. Use them rather than making another; a theme changes how they look through its tokens, in `css/controls.css`.

| | |
|---|---|
| `button(label, run, { main })` | `main` is the one main act on the screen. |
| `field(label, { value, placeholder, rows, hideLabel, enter })` | `rows` makes a longer field that grows. `.input` is the field; `.fail(sentence)` says what is wrong. |
| `openMenu(from, items, { label })` | `items`: `{ label, run, note, key, on }`, or `null` for a line. Arrows, first letters, Enter, Esc. |
| `openDialog(title, body, { label, run }, { close })` | Asks one thing. Resolves to what `run` returned, or `null` when it was closed. If `run` fails, its sentence shows and the dialog stays. |
| `toast(words, { label, run })` | Says a state once. The act (`Undo`) is optional. |
| `emptyState(words, { label, href or onclick })` | One line and one act. |

While a menu or a dialog is open the shell's keys, and the place's, are off. Closing either puts the focus back where it was.
