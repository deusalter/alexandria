# Themes

A theme is how Alexandria looks and feels. The skeleton is where things are and how you move.
A theme may change everything about the first and nothing about the second.
A theme changes how a thing is dressed, never what it is.

A theme is a folder, `ui/themes/<id>/`, with two files (more if it wants them: `theme.js` can import its neighbours):

- `theme.css` — every rule scoped to `html[data-theme=<id>]` (and `[data-light=night]` for its night condition). Tokens, marks, and the theme's own furniture classes.
- `theme.js` — an ES module with one call, `kit.registerTheme({...})`: the manifest and any slot components.

To add one: copy a folder, set the tokens, style the marks, draw a shelf. Add its stylesheet to `index.html` and its import to `js/main.js`; Settings shows themes in that order. Mordant, Zwischenraum and Progressive Proof are the clearest examples.

A theme uses the app only through `js/theme-kit.js`:

```js
import * as kit from '../../js/theme-kit.js';
```

| | |
|---|---|
| `kit.registerTheme(manifest)` | below |
| `kit.A`, `kit.AGENTS`, `kit.agentName(id)`, `kit.date(iso)` | the archive in memory, the three agents, a date in words |
| `kit.h(tag, attrs, ...children)`, `kit.esc`, `kit.md`, `kit.lead(text, words)` | an element; escaped text; text with `*italics*`; the first sentences of a longer text. `style` objects take custom properties |
| `kit.picture(address, attrs)`, `kit.hasPicture(work)` | a picture out of the archive, as an `img`; its address wants the secret of this run, so never write it into a `src` yourself. Whether a book wears one |
| `kit.onRoute(fn)` | Called on navigation and redraw. Returns a function to stop listening. |
| `kit.state` | `theme`, `light`, `route`: read only |
| `kit.scale` | 1 up to 1600 px wide, then larger, to 1.5 at 2560×1440; the same number as `--ax-scale` |
| `kit.textZoom()` | how much larger you have set the letters in the browser: 1, or 2 at 200%. A shelf's unit is `kit.scale * kit.textZoom()` |
| `kit.store`, `kit.go(hash)`, `kit.openLabel(work)`, `kit.lastText(place)`, `kit.currentTheme()` | what the interface remembers; going somewhere; what Open says; the text last open |

## Sizes, spaces and times

They come from `ui/css/scale.css`, by the rules in `design/frame.md`. As each place is rebuilt it takes the class `even` and those
steps; from then on a theme sets no size, space or time in that place. `--label-size`, `--title-size` and `--dur` stay for the
places not yet rebuilt.

**The page of a book is set by the Reader** (`ui/css/page.css`, `design/page.md`): its size, leading, measure and margins are the person's
choice and the window's, not the theme's. A theme gives it faces, inks and marks, and may set the four tokens under "The page" in §2.
Pages may be turned, and two may stand side by side. What a theme draws beside the text asks `ctx.page.seen(el)` where a paragraph
stands: its box on the open page with `pageLeft`, or `null` when it is on another page. Draw nothing for `null`.

## 1. The manifest

```js
kit.registerTheme({
  id: 'mordant', name: 'Mordant',
  conditions: ['day', 'night'],                       // one or both; it opens in the first; D switches
  conditionNames: { day: 'the impression', night: 'the plate' },
  epithets: { library: 'the bed', ... },              // optional, one or two words; not shown at present
  swatch: { ground, leaf, ink, accent, chips },       // hex; agents compare themes by it
  graph: 'cloisonne',                                 // optional theme-paired drawing; Atlas (`atlas`) is the default in every theme unless the person chooses another in Settings (`graph.of.<theme>`)
  reading: 'How to read this theme’s marks.',         // not shown at present
  slots: { shelf, ornament, furniture, opening, strand, nothing, month, day, here },   // optional components
  outlines: true,                                     // the shelf can draw a book you do not have yet (work.offered): faint, in full while it is chosen (kit.asYours(work) is how it would look were it yours), and in outline when kit.unknown(work)
  decorate(main, ctx) {},                             // optional: a pass over each drawn place
});
```

## 2. Tokens (CSS custom properties)

Every theme sets all of these on `html[data-theme=<id>]`.

| Role | Tokens | Notes |
|---|---|---|
| Ground | `--ground`, `--ground-2`, `--ground-ink`, `--ground-soft` | The window behind everything, and the inks for text that sits directly on it. |
| Leaf | `--leaf`, `--ink`, `--ink-soft` | The page that text is read from. `--ink` on `--leaf` is body text. |
| Rule and accent | `--rule`, `--accent`, `--accent-ink` | `--accent` marks the current place, the Open action and focus. `--accent-ink` is for words in that colour: `--accent` unless a theme sets it, at least 4.5:1 on `--leaf` and on `--ground`. |
| Provenance | `--p-book`, `--p-you`, `--ink-you`, `--p-correspondent`, `--p-claude`, `--p-codex`, `--p-antigravity` | One colour per voice. A theme may give the three agents one hue if it tells them apart by something else (Proof does: one vermilion, three screens). |
| Agent grounds | `--g-claude`, `--g-codex`, `--g-antigravity`, `--on-agent` | For themes whose agents speak out of a block. |
| Agent inks on the bare ground | `--v-claude`, `--v-codex`, `--v-antigravity` | `--p-<agent>` unless a theme sets them. At least 4.5:1 on `--ground`. |
| Highlight | `--hl` | Your highlight. May be `transparent` if the theme underlines instead. |
| Bar | `--head-bg`, `--head-ink`; if it must differ: `--bar-face`, `--bar-style`, `--bar-weight`, `--bar-case`, `--bar-track`, `--bar-mark` | The bar's ground and ink; its face (`--f-label`), how its words are set, and the line under the place you are in (`--accent`). |
| Action | `--act`, `--on-act` | The one filled button of a screen, and the words on it. |
| Type | `--f-text` (the book), `--f-you` (your writing and notes), `--f-display` (place and chapter titles), `--f-label` (furniture), `--f-mono`, `--f-claude`, `--f-codex`, `--f-antigravity`, `--label-size`, `--label-case`, `--label-track` | From `ui/fonts/` only. |
| The page | `--f-sc`, `--rail-l`, `--rail-r`, `--page-fade` | All optional. `--f-sc`: a face with real small capitals for the opening words, when `--f-text` has none; without it they are made from `--f-text`. `--rail-l`, `--rail-r`: plain numbers, how much of the window's left and right edge the theme draws on, so that margins keep clear. `--page-fade`: how softly text ends at the foot (30px; `0px` for a sheet with an edge). |
| Measure and rhythm | `--text-size`, `--leading`, `--measure`, `--margin-w`, `--gutter`, `--title-size`, `--title-style`, `--title-weight` | Within the limits in §5. |
| Line | `--rule-w`, `--rule-style` | Square by default; a theme may round what it draws. |
| Texture | `body` background (theme CSS) | Texture may lie on the ground, never on the leaf behind body text. |
| Motion | `--dur`, `--ease` | `prefers-reduced-motion` sets `--dur: 0`. Nothing in the text column ever moves unless you caused it. |

## 3. Marks: what the skeleton emits and the theme styles

The skeleton puts these classes on the page. The theme decides how they look; the meaning is fixed.

| Class | Means | Theme must |
|---|---|---|
| `.mk-book` | The book's words | Look like the book's text. |
| `.mk-you` | Your words (notes, memory, manuscript) | Differ from the book by face or ink, legibly in greyscale. |
| `.mk-correspondent` | Words you received | Differ from yours. |
| `.mk-agent[data-agent=…]` | An agent's words; always carries the agent's name in words | Tell the three agents apart without relying on hue alone (face, texture, edge, screen). |
| `.mk-inferred` | An agent's inference, as opposed to a record; always says how sure the agent is, in a word (*sure*, *fairly sure*, *a guess*: `docs/design/mind.md`) | Mark it visibly (Mordant: dotted edge; Zwischenraum: dashed film edge; Proof: a screen glyph). |
| `mark.hl.k-<kind>` | Your highlight; kinds `highlight note crossref objection question` | Keep it under or beside the words; no colour that harms reading. |
| `.note` (right margin) | Your marginal note | Your face and ink. |
| `.gloss`, `.summon` (left margin) | An agent's gloss or answer | Its agent's mark. |
| `.tether.you` / `.tether.agent` | The line from a margin item to its words | Yours solid; an agent's dotted. |
| `.conf` | A confidence meter with its number, on places not yet rebuilt to `docs/design/mind.md`, which uses a word | Any form; the number stays while the meter does. |
| `#stamp`, `[data-arranged-by]` | An agent arranged this | Visible, naming the agent, in a still. |

## 4. Slots: where a theme may bring a whole component

| Slot | Gets | Must |
|---|---|---|
| `shelf(el, ctx)` — the library's picture | Almost always `kit.stand(el, ctx, how)` or `kit.grid(el, ctx, how)`, below. `ctx.all` (books and manuscripts, in order), `ctx.groups` (`[{ name, ids }]`), `ctx.selected`, `ctx.matches` (a Set or null: what an agent pulled forward), `ctx.select(id)`, `ctx.open(id)`, `ctx.room()` → `{ row, case }` (the height there is above a full strip and above a low one), `ctx.onMode('faces' \| 'row' \| 'case')` (which of them it uses), `ctx.index(scrolls)` → the width the letters beside it take, `ctx.first` (bring the chosen one to the top) | Show everything in `ctx.all`, with its title in full; mark the chosen one unmistakably and keep it in sight; dim what is not in `ctx.matches`; set `el._update(ctx)`, and `el._beside(id, by)` for the keys up and down. A manuscript's id begins with `ms-`. A work that is `offered` is not in the library yet: draw it in outline. |
| `ornament(el, ctx)` — a fixed layer behind everything | `ctx.surface`, `ctx.light` | `pointer-events: none`; never behind the reading column. |
| `bar(el, ctx)` — optional face of the left navigation bar (`#rail-face`) | `el` fills `#head` behind its words (`pointer-events: none`). `ctx`: `w`, `h`, `u`, `light`, `night`, `surface`, `reducedMotion`, `sameTheme`, `active` (`{ top, bottom, mid, height, textLeft, textRight, text }` or `null`), `places` (`{ top, bottom }`), `here` (`{ top, bottom }`), `tools` (`{ top }`) | Only needed when a theme draws SVG or canvas craft on the bar; a pure CSS theme needs no slot at all and can style `html[data-nav="left"][data-theme=<id>] #head` using the live properties `--rail-active-y`, `--rail-active-top`, `--rail-active-h`, `--rail-active-end`, `--rail-places-y` and `--rail-tools-y` set on `#head`. Never move a word or lie over one; respect `reducedMotion`. Called only while the bar is open (never while folded or reading). Keep it in `bar.js` with `kit.later`. |
| `furniture(el, ctx)` — around the reading page | `ctx.page` (column, margins, placed items with their heights, `seen(el)`), `ctx.progress`, `ctx.title`; set `ctx.page.onProgress` to follow reading | Stay outside the column and margins, or behind them as a plain leaf; never animate on its own. Where there is no room for margins they are still there, without width, close to the text. |
| `opening(el, ctx)` — where a chapter begins, in the Reader and in the Studio, and the first page of a book | `el`: a layer behind the head of the chapter, whose upper left corner is the zero of every place in `ctx`. `ctx.title`: `lines` (`[{ x, y, w, h, base, used, text }]`, `used` the size it is drawn in), `text`, `face`. `ctx.initial`: the large first letter `{ x, y, w, h, n, letter }`, or null. `ctx.label`, `ctx.rest`: the words over and under the title. `ctx.text`: where the text begins. `ctx.room`: how far it may reach to `left` and `right`; `ctx.beside`: how much of the left is free beside the first lines. `ctx.part`: `{ n, of }`, which chapter it is. `ctx.seed`, for `rng`. `ctx.words()`: the words of the chapter. `ctx.surface`, `ctx.light`, `ctx.turned`, `ctx.narrow` | Stand in a file of its own (`kit.later`). Draw the title of this chapter in your own material, and nothing below the first paragraph. Never write a word that the chapter does not have. Never move anything: `el` takes no room and no clicks. Draw the same for the same `ctx.seed`; it is called again whenever something in `ctx` has changed. If a part of it comes later, as Mordant's colour does, put how to call it off in `el._off`. If you draw the large letter yourself, call `ctx.letter('own-letter')`, and hide the printed one only there: `p.drop.own-letter::first-letter`. Never put a class on the head for it: a rule that goes on from there with `~` has every word of the chapter styled again. On another page than its title it is the page's own again. When `ctx.turned`, the page ends where the words do: end before that, or let it `fade`. `ui/js/opening.js` has what the openings share: `rng`, `sheet`, `spare`, `lay`, `fade`, `write`, `heights` |
| `strand(g, ctx)` — a name through a manuscript, on the Studio’s People page | `g`: an SVG group whose zero is the middle of the line. `ctx.from`, `ctx.to`: where the name is first and last. `ctx.hits`: every place it stands. `ctx.half(x)`: how thick the line is there to either side, about 0 to 6 × `ctx.unit`. `ctx.seed`: a number of its own, for `kit.wander(seed)(x)`, which is the same every time. `ctx.unit`: one pixel, scaled. `ctx.kind`: `people`, `places` or `threads` | Draw it in your own material, in `currentColor`; thin where the name is not, thick where it is much on the page, never ending before `to`. Stay within 8 × `unit` of the middle. While the page is open `.writing-page` has the class `names`: a sheet that `furniture` draws for the column must then be as wide as the page |
| `here(g, ctx)` — where you are on such a line, in Search and under the pages of Export | `g`: an SVG group whose zero is that place, in the middle of the line. `ctx.height`: how high it may be. `ctx.unit`: one pixel, scaled | Something of the same material that stands upright: a bud, a needle, a bar. In `currentColor`, which is the accent, at most 20 × `ctx.unit` wide |
| `balance(g, ctx)` — the beam on which a claim is weighed, in Questions (`desk/scale.js`) | `g`: an SVG group that swings about `ctx.middle`. `ctx.left`, `ctx.right`: where the cords of the two sides are tied. `ctx.turned`: how far the beam leans, in radians. `ctx.for`, `ctx.against`: how many passages. `ctx.over`: where the claim ends. `ctx.free`: from where to where no word stands in the middle of the page, `ctx.foot`: how far down it is seen. `ctx.under`: a layer for what does not swing. `ctx.unit` | Meet both cords. Draw what it stands on only where `free` and `foot` leave room, and no word on it. Without the slot the beam is a thread |
| `nothing(el, ctx)` — a page with nothing on it yet (`js/nothing.js`) | `ctx.w`, `ctx.h`, `ctx.u` (one pixel, scaled), `ctx.night`, `ctx.seed` (a number of the page's own, for `dice`). Where things stand, each as `{ x, y, w, h }`: `ctx.words` (all of them), `ctx.title`, `ctx.act` (the one thing to do, or null) and `ctx.ways` (its whole row, or null). Without any words, `ctx.words.w` is 0: then the drawing lies alone under a few lines, as in Settings | One large drawing of what your theme is made of, begun and not finished, off the middle, with the button at its natural place in it. No part of it behind a word, at any size. It is drawn once and does not move. It stands in a file of its own, `nothing.js`, fetched when such a page is opened. `node tests/ui-nothing.mjs` looks at it |
| `day(el, ctx)` — the number of the day, large on your first day in the Daybook | `el`: stands where the number does, `ctx.tall` high, with the number in it as text. `ctx.number`, `ctx.weekday` (0 is Sunday), `ctx.month`, `ctx.seed`, `ctx.unit` | Draw the number in your own material, as something made and not only set: stitched, engraved, burning. Give `el` the width and height of the figure, at most 1.06 × `tall` wide, so that the weekday has room beside it; what you add may stand up to a third of `tall` past it. It has to be read as that number at once. `figure(text, face, tall, wide, fat)` measures it (`fat` thickens a face whose thin strokes would be lost), `shaded(el, figure, pad, (x, y, d) => [r, g, b, a])` draws it point by point, where `d` is how far a point is from the edge of the number |
| `month(el, ctx)` — the calendar on the morning page (`js/month.js`) | `ctx.w`, `ctx.h`, `ctx.u`, `ctx.night`, as for `nothing`; `ctx.seed`, another every month. `ctx.day` of `ctx.days`, `ctx.month` (0 to 11), `ctx.year`; `ctx.wrote`: the days on which you wrote. `ctx.free`: the half without words, and `ctx.left`: whether the words are at the left. `ctx.head`, `ctx.lead`: where the date and what leads stand. `ctx.rule`: the height of the line between what leads and the rest, or null | One drawing that gains a piece a day and looks finished on every one of them: choose the distance from which it is seen by `ctx.day`. The line at `ctx.rule` is a part of it and crosses the half of the words; nothing else does. Something small and good on the last day. What is only today's goes on a sheet of its own, `sheet(el, ctx, 'is-today')`: it appears once a day before your eyes. The same day gives the same drawing. No number and no word. Under a tenth of a second on the last day. In a file of its own, `month.js`. `node tests/ui-month.mjs` looks at it |
| not a slot: `cited(page, theme, draw)` from `js/cited.js`, called from `decorate` on the page of your sources (Habitus, Lucubration, Tacet) | `draw(el, all, { w, h, u, night, under })`: `el` is empty and lies where there is room, under a short list or beside a long one. `all`: what you cite, the oldest first, `{ id, type, year, work, on }` each, `work` when the book is in the Library, `on` when it is chosen | Say what is true of them: how old, whether you have the book. No word but a year or a count of years. It is called again whenever something in `all` has changed |
| `decorate(main, ctx)` | the drawn place | Change presentation only (Proof letters its place titles through a screen; the text stays in the DOM for reading aids). |

How large a title is, a theme says with four numbers on `html[data-theme=<id>]`: `--title-face` (how wide an ordinary letter of its title face is, in ems: too small a number and a title that has room for one line takes two), `--title-most` and `--title-least` (the largest and the smallest it may be) and `--title-air` (how many lines are free above it). `--initial` on `.book p.drop` is how many lines the first letter is high. `--below` on `.cm-line[data-after]`, a name in the Studio with another chapter above it: how many of its lines still belong to that chapter's sheet. The room a line of the Studio takes never hangs on the line above it (`.ed-opening + .cm-line`), or the page does not come to rest: the first line of a chapter is `.cm-line[data-first]`.

A slot that throws, or is missing, falls back to the skeleton's plain version. One that is drawn only in a part you open now and then stands in a file of its own, so that the app starts without it: `strand: kit.later(() => import('./strand.js').then((m) => m.strand))`.

### A shelf of your own

`js/stand.js` says where the books go, at any number and in any window; you say what one looks like. Its first lines list every option.

- **`kit.stand`**: books that stand. Up to six face you, then one row, then a case of rows, then a case that scrolls. You colour a book in `dress(book, w, b, look)` and draw the shelf in `row(at, look)`; `bend` makes the shelf an arc (Paper Engine).
- **`kit.grid`**: one framed book cover per cell, as large as the room allows (Progressive Proof). `draw(w, b, look)` returns what is in a cell of `b.w` by `b.h`; `kit.fitTitle` finds the largest size at which a title fits.
- Every book on a shelf must look like a book, with a readable title. Say what a book is by what is true of it: its length, its kind, how far you have read, how much you have marked. Never by chance alone.
- `node tests/ui-shelves.mjs <theme>` looks at 3, 10, 80 and 500 books in two windows: nothing may overlap, be cut or be out of sight.

### Things the skeleton does, so a theme must not

- **The bar fits itself.** It steps through `html[data-bar]` (0 to 5: closer, smaller, without the wordmark) until nothing overflows. Do not set `display`, `height`, `padding` or `font-size` on anything in `#head`.
- **The reading page fits the window.** Margins narrow first, then gutters, then the measure, through `--margin-w`, `--gutter` and `--measure`. Build the page from those three, never from fixed columns.
- **The reading page is zoomed** by `--ax-scale`. Code that measures inside `.reading-body` divides by its computed `zoom`. On a shelf, multiply type, spines and gaps by `kit.scale`.
- **The shelf is one Tab stop.** Arrows choose and Enter opens; everything inside it gets `tabIndex -1`. Always draw the chosen book at full strength, whatever is dimmed.
- **Lists rest on a whole row.** Headings `.yr` and `.dl-h` are sticky on `--list-ground`; do not set their `position` or give them a top margin.
- **Focus.** `:focus-visible` belongs to the skeleton; a theme may set `--focus`, `--focus-head` and `--focus-halo`.
- **Controls are at least 28 px tall.** Readable text is never dimmed with opacity, and nothing you wrote and no title is cut with an ellipsis.
- **The graph frame** (`#graph-host`) lives outside the page and is not a theme's to style. What stands over it is: the line at its foot (`.gfoot`) and the card of what you chose (`.gc`), both on `--leaf`.
- **Reading progress.** Set `ctx.page.onProgress = p => …` in the furniture slot instead of listening to the scroll. In the Studio the whole manuscript runs under the furniture: what you draw at a note goes into `ctx.page.layer`, which runs with the text, from `ctx.page.onNotes = () => …`, called whenever `ctx.page.notes()` have moved.

### How a page comes

Another place, another light and another theme are laid over what you saw in the theme's own manner: Mordant's runs over the paper like a wash, Habitus opens a lens, Fair Sheet is unrolled. It is one rule at the end of `theme.css`, a mask, `--comes` (and `--comes-by`, its `mask-composite`), for `.comes` and for `[data-moves=light]::view-transition-old(root)`, in which `--laid` runs from 0 to 1. At 0 nothing of the new page may be seen, and at 1 all of it. Between the two one edge, or a narrow band, goes over the page: never stripes or a pattern of light and dark over all of it, which hurts some eyes when day turns into night (Proof's dots stand only in the edge). How long it takes is not the theme's to say. `tests/ui-moves.mjs` holds each theme to this.

## 5. What a theme may not change

- **Where navigation sits.** The bar is at the top: the six places by name, in this order, then Search, Ask and Settings at the right. A theme styles it; it does not move, hide, rename or reorder it.
- **The keys.** One list (`js/everywhere.js`), the same in every theme. A theme adds no keys.
- **Position is identity.** Your notes on the right of the text (or under their paragraph); agents on the left. No agent word on your side, no word of yours on theirs.
- **Reading limits.** Body text 17–24 px; leading 1.45–1.8; measure 56–72 characters; body text against its page between 7:1 and 16:1. Nothing behind body text but flat leaf.
- **The meaning of the marks** in §3: whose words, inference against record, and the agent's name in words wherever an agent speaks or arranged something.
- **No standing explanatory copy.** At rest a place shows its content, its name and the navigation. No taglines under titles, no sentence explaining the metaphor, no row of key hints, no captions narrating what the picture already shows, no statistics nobody asked for. How to read a theme goes in its manifest's `reading`, which appears only in Help. A first-visit hint that fades is the skeleton's, not the theme's. No sentence of interface copy should need a second line at 1600 px.

## 6. What an agent may change, and within what

`window.alexandria.direct(list)` takes directives `{ agent, verb, target, params, reason }`. The reason is one short sentence.

| Verb | Does | Limits (refused and logged past them) |
|---|---|---|
| `theme.switch` | `params: { theme, light? }` | A theme that exists, a condition it has. If the person later picks a theme, the agent's choice is marked superseded. |
| `tokens.tune` | `params:` any of `size` 17–24, `leading` 1.45–1.8, `measure` 56–72, `warmth` −1…1, `contrast` 0.85–1, or `reading`, `writing`, `interface` set to a bundled family in `server/vocab/shell.json` or `theme` | Body text must stay at 7:1 or above, checked on the live colours. Only the person can choose a private face. |
| `layout.arrange` | `target: { region }`: `notes` `{place: margin \| inline}`, `glosses` `{state: margin \| folded}`, `chrome` `{state: normal \| quiet}`, `chapters` `{state: open \| folded}`, `graph` `{graph: id}` | Your notes never to the left; glosses and chapters folded, never hidden; regions `marks`/`provenance` always refused. |
| `library.order`, `library.pull` | `{ by: acquired \| author \| title \| year \| marked }`; `{ query }`, `{ ids, label? }`, or `{ clear: true }` | The pulled books are lit on the shelf the way Find lights them. |
| `list.arrange` | `target: { surface }`: `human-memory` (or `notes`) or `discovery`; which list or group is open, and in what order | |
| `graph.direct` | `params: { list }` forwarded to the embedded graph (`{type:'graph.direct', list}`) | The graph applies its own rules and answers `{type:'graph.directed', ok, refused}`; its refusals go into the shell's log in its own words. Step back, Revert and hold-U reach the graph through `{type:'graph.control', op:'revert'\|'untouched'}`. |
| `passages.gather` | `params: { title, passages: [{ ref, quote? }] }`: two to six passages side by side, each on its own leaf (`#gathered`) | Every `ref` opens something in a book, in a chapter the person wrote or on a page of their daybook (not yet a note in a folder). The leaves are the books'; the title and the signature are the agent's. |
| `thread.follow` | `params: { title, stops: [{ ref, why }] }`: three to twenty-four pages in order, along the foot of the page you are on, with why you are on each | Every `ref` as for `passages.gather`. `]` and `[` go along it, and the arrows do where they do not turn pages. The page is the book's; the reasons are the agent's, in its hand. |
| `page.fold` | `params: { text, keep: [block ids] }`: a chapter with all but the paragraphs that carry it folded to thin lines | The words are all there, and pressing a line opens it. The paragraphs kept are in that chapter. |
| `library.group` | `params: { title, groups: [{ name, ids }] }`: two to eight named shelves; what is on none of them stands under *The rest* | Real books only, each on one shelf. Choosing another order ends it. |
| `morning.compose` | `params: { lead, side?, order?, found?, passage?: { ref, quote }, question?: { text, about, words }, day? }`: what leads the morning page (`writing`, `reading`, `found`, `passage` or `question`) and what stands under it: two things, and its question before any other (`#morning`) | It stands for its day only, and is signed and stepped back on that page. The passage is word for word in a book; the question is the agent's own, in its voice and with its name; beside it stand the `words` it is about, yours or a book's, which the app takes from the archive, and it opens there. |
| `view.keep` | `params: { name }` | Keeps the arrangement in force as a named view. |
| `view.revert` | `params: { to: 'last' \| 'all' }` | |

Everything an agent did is listed in plain words under the head's "Arranged by …" (`H`), can be stepped back or reverted, and `U` held shows the interface as it was before any agent touched it.
