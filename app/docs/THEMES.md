# Theme contract

## Changed (21 Dec 2026), for theme authors

- **Sizes, spaces, times and states come from `ui/css/scale.css`**, by the rules in `design/frame.md`. As each place is
  rebuilt it takes the class `even` and those steps; from then on a theme sets no size, space or time in that place.
  `--label-size`, `--title-size` and `--dur` stay for the places not yet rebuilt.
- **The page of a book is set by the Reader** (`ui/css/page.css`, `design/page.md`): its size, leading, measure and margins are the person's choice
  and the window's, not the theme's. A theme gives it faces, inks and marks, and may set the four tokens under "The page" in §2.
- **Pages may be turned, and two may stand side by side.** What a theme draws beside the text asks `ctx.page.seen(el)` where a paragraph
  stands: its box on the open page with `pageLeft`, or `null` when it is on another page. Draw nothing for `null`.

## Changed (20 Dec 2026, tenth pass — Intelligent UI & final-round review), for theme authors

- **Graph Commission control (`.commission-switch`, `#commission-menu`).** Shown in `.graph-bar` beside the graph chooser only on the five standalone WebGL graphs (`embed: true`); omitted on direction graphs. Styled purely from `--ground-ink`, `--leaf`, `--ink`, `--ink-soft`, `--rule`, `--accent`, and `--p-<agent>`. Offers each agent's named whole-image looks (2–3 words), fresh manner-specific improvisation (`Improvise`), and opt-in idle turn-taking (`Let them take turns`, off by default, disabled under `prefers-reduced-motion`).
- **New agent verbs across every place.** `library.order` (`acquired | author | marked`), `library.pull` (reuses Find's `ctx.matches` dimming path so all eleven themes highlight the pulled set in their own way; shows `.lib-pull` only while active), `layout.arrange` region `chapters` (`open | folded` in Studio, collapsing `.chapters` behind `.ch-fold-btn`), and `list.arrange` on `human-memory`, `agent-memory`, and `discovery` (which list/group is open and in what order, with `.list-arranged` badge only while active). Your own words are never editable (`text.edit` etc. refused). All new verbs undo in one batch on Step back and clear under Hold `U`.
- **Ask (`@`) works on every place.** On Reader and Studio it opens in the left margin (stripping `.pn` paragraph numbers when no text is selected, with `.ask-agents` wrapping cleanly); on Library, Your memory, Agents' memory, Discoveries, and Graph it opens a floating `.summon.composer.summon-bar` with up to three short place-specific suggestions. Arrangement requests apply directly through `AX.hand.direct(...)` and answer in one line with `Step back` beside it.
- **Final-round skeleton fixes.** `Enter` no longer hijacks focused links/buttons; Help (`?`) has an `Esc ×` close button, closes on outside click, and fits within `1280×800`; Discoveries opens on the first item of the first displayed group, steps in displayed order, and centres `.disc` (`margin: 0 auto`) at `2560×1440`; Your notes in books supports `ArrowUp`/`ArrowDown`/`[`/`]` and `AX.restList`; Studio's chapter list no longer draws a stray right-margin tether; `.graph-sel` deduplicates kind/provenance and closes on `Esc`; graph iframes forward `G`, `T`, `D`, and `@`; Mordant's plant syncs night mode via `MX.setNight`, Paper Engine's Planisphere un-hides `.pl-field:has(.pl-card.on)`, and Lucubration's Open Night readout sits opaque at bottom-left.

## Changed (20 Dec 2026, ninth pass), for theme authors

- **No skeleton ellipses on titles or your words.** Agents' memory index rows show whole titles (wrapping naturally); Reader and Studio agent glosses show your whole question and split long agent readings cleanly at a sentence or clause boundary with a `.gloss-toggle` ("Read the rest" / "Show less") button instead of "…". Go to rows wrap without `text-overflow: ellipsis`.
- **Sticky list headings have no top margin.** `.am-index .am-g` uses opaque top padding (`margin-top: 0`), matching `.mem-index .yr` and `.disc-list .dl-h`. Per-theme overrides removing `.am-g` top margin are no longer needed.
- **No opacity dimming on readable text.** `shell.css` replaces opacity dimming on readable text (head labels, menu captions, mode/agent tabs, unwritten/stalled chapters, dismissed discoveries, refuted/abandoned/withdrawn memory rows, hand log entries) with `--ink-soft` / `--ground-soft` / `--soft` at full opacity. Opacity stays only on `:disabled` controls, quiet chrome fade, and non-text decoration.
- **Your notes in books (`.mi:not(:has(.md))`)**: the skeleton switches date-less `.mi` rows to a `1fr auto` grid so book titles and note counts never collide. Per-theme workarounds are no longer needed.
- **Reader tethers clear paragraph numbers.** Left-margin agent tethers stop short of `.pn` where the gutter allows, or route below/above `.pn` when narrow (1024 px).
- **Theme graph registrations win.** `js/graph.js` skips any graph id already registered by a theme (`AX.GRAPHS[id]`), so a theme does not need `Object.defineProperty` to guard its entry. Hosted direction graphs keep their selection cards visible, bridge `#reader`/`#studio`/`#library`/`#human-memory`/`#agent-memory`/`#discovery` navigation into the shell, and Habitus's Haul posts clicks to the shell's `.graph-sel` card (styled with `--leaf`, `--ink`, `--ink-soft`, `--accent`).

## Changed (20 Dec 2026, eighth pass), for theme authors

- **Lists rest on a whole row.** `AX.restList(list)` runs on Your memory (`.mem-index`), Agents' memory
  (`.am-index`) and Discoveries (`.disc-list`) when they open. The list shows a whole row at the top, the
  selection whole, and its group heading in view. Group headings `.yr` / `.dl-h` are now
  `position: sticky`, with `top: var(--stick-top)` and `background-color: var(--list-ground)`. Both
  variables are set inline on the list by `restList`: the ground is the list's own background colour.
  A theme's own sticky child of the list (Fair Sheet's `.fs-marigram`) keeps its place, and headings stick
  under it. Do not set `position` on `.yr` or `.dl-h`. Give a heading an opaque background if your ground
  is a texture, and do not give it a top margin.
- **Paragraph numbers** `.pn`: the skeleton now draws them in `--ink-soft` at full opacity. That is 4.5:1 or
  more wherever a theme leaves them alone. Your own `.pn` colour or opacity must also reach 4.5:1 against
  the reading ground, day and night, and stay small and in the margin.
- **Your note in the Library strip** (`.lib-detail .ld-note p.mk-you`) is never clamped. The skeleton removes
  any `line-clamp`. If the strip is too short, `.ld-note` scrolls inside it. Size the strip or the note so
  that it doesn't have to.

## Changed (20 Dec 2026, seventh pass), for theme authors

- **`--ax-scale` on `<html>`** (and `AX.scale` in JS): 1 up to 1600 wide, then
  `min(1 + (innerWidth − 1600)/1920, innerHeight/900, 1.5)`: 1.167 at 1920×1080, 1.5 at 2560×1440. It is
  reset on resize before the head is fitted. Multiply your library's type, spines, cases, rows and gaps by it, so a
  large monitor shows a larger library, not a small one in a corner. At 1600 and below nothing changes.
- **The reading page is zoomed:** `.reading-body { zoom: var(--ax-scale) }`. Type grows; the line length
  in characters does not. Keep the reader's measure at 60–75 real characters per line; `ch` runs wide in
  some faces (Zwischenraum now 68ch, Fair Sheet 70ch). Theme JS that measures inside `.reading-body` must
  divide `getBoundingClientRect()` by its computed `zoom`, as `layoutMargins` and `fitReading` now do.
- **No ellipsis on a shelf:** whole title, two lines, or the archive's short form. This now holds in
  every theme, the default included.
- **A shelf wider than the screen** (Mordant, Lucubration): the wheel moves it sideways and gives the
  page the wheel back at either end. "‹ N earlier" and "N more ›" are buttons that move one screenful; the
  year rule moves with the books; arrows bring the selection clear of the faded edges.
- **Night:** every panel (hand, Go to, Help, menus, agents' cards) takes night colours and 4.5:1.

## Changed (20 Dec 2026, sixth pass), for theme authors

- **Two head dials.** `html[data-sub]` = `full` | `book` | `none` (the open texts beside Reader and Studio:
  `.sub > .sb` the book, `.sl` the place in it); `html[data-head]` = `w s1 s2 s3 s4 c1 c2 c3 c4` (tools; `s4` hides the wordmark; `s3`
  shows Back's place without the book: `#back-label > .bl-place`, `.bl-more`). At 1280 and wider the book
  is always named (`book` at least) and the tools give way; below 1280 the names go first. `wr` and `c0`
  are gone. Do not set `display` on `.sb`, `.sl`, `.bl-place`, `.bl-more`.
- **The reading page fits the window.** When margin + measure + margin and the gutters are wider than the
  page, `.reading-body` gets inline `--margin-w` (down to 150 px), then `--gutter` (to 20 px), then
  `--measure`. Build your reading-page rules from these three variables, never fixed pixel columns, and
  nothing in the Reader or Studio is cut at 1024.
- **Find and the arrows:** with a word in Find, arrows step only through `ctx.matches`. A shelf must still
  draw `ctx.selected` at full strength even when it does not match (you can click a dimmed spine).
- **Stamp:** two buttons, `.st-btn` ("See them") and `.st-btn.hold-btn` ("Hold: as it was"), 28 px tall.
  Held, the stamp reads "As it was, before any agent · let go to return" and nothing else.
- **Text:** the hand's request list has no heading; its data drawer is labelled "Data"; the Library strip
  shows the work's status only; discovery groups are "New", "Kept", …; the Studio chapter list has no count.

## Changed (19 Dec 2026, fifth pass), for theme authors

- **Head steps are now** `w wr c0 s1 s2 c1 c2 c3 c4`. Open-text names go first; `s1` shortens tool words
  ("Ask", "Hand": `.tl` long / `.ts` short spans inside `.tw`); `s2` tightens spacing; only then icons (`c1`),
  swatch (`c2`), Back arrow only (`c3`), no wordmark (`c4`). Do not set `display` on `.tl` / `.ts`.
- **`#back-label` is never cut.** The skeleton removes any `max-width` / ellipsis on it (`!important`); the
  head condenses instead. Remove your own `#back-label { max-width }` rules when you next touch the theme.
- **Back names the book**: "Reader · Phaedrus", "Studio · <title>" (`AX.bookName(id)`).
- **`.place .sub`** is 11.5 px, the place word's own ink, no opacity, never cut. Style its face if you
  like; do not shrink, fade or clip it.
- **Every head control has a spoken name and a `title`** in every step (`#ask`, `#theme-btn` = "Theme: <name>",
  `#back` = "Back to <destination>" are set by the skeleton).
- **Shelf key cue**: `.shelf:focus-visible::after` draws "← → choose · Enter open". A theme must not use
  `.shelf::after` for anything else, and must keep `.shelf` a positioning parent.
- **Hold "as it was"**: while held, `body.holding` makes graph frames `pointer-events: none`, so the release
  is heard. The stamp's hold button has class `.hold-btn`.
- **A book with no text on file** gets a page: `.no-text` line, `.near` (onward by motif), your note in the
  margin as `.note.book-note`. Style with tokens if needed.
- **Confidence numbers** appear only beside a meter (`.conf`); the Studio word count is at the foot (`.studio-foot`).

## Changed (19 Dec 2026, fourth pass), for theme authors

- **One history.** Every move is a real browser history entry; the shell's Back calls `history.back()`.
  `AX.stack` is still readable (a view of `AX.hist` up to `AX.pos`), but do not push to it. The Back label
  names the destination first ("← Reader · ch. 42"); do not rebuild it.
- **The head fits itself.** `AX.fitHead()` sets `html[data-head]` to `w`, `wr`, `c0`, `c1`, `c2`, `c3` or `c4`
  and steps down until nothing overflows, leaves the screen or overlaps a neighbour. Below 1200 px it
  starts at `c1`. Head controls are made of `.tw` (words) and `.ico` (icons) spans; `#theme-chip` stands
  in for the theme name at `c2`. **Do not set `display` on `#head .tw`, `.ico`, `.place .sub`, `#back-label`
  or `.wordmark`**; style them, and the fitting does the rest. The shell's responsive head rules now
  have plain weight, so a theme's own head sizes win without specificity tricks (Legenda's still works).
- **Open texts in the head.** `.place .sub.sub-reader` / `.sub-studio` name the open book and manuscript
  ("Moby-Dick · ch. 42"); shown only at `w` (`wr`: Reader's only). `AX.lastText(surface)` and
  `AX.textScroll(route)` give what you last had open and where.
- **Focus ring belongs to the skeleton.** `:focus-visible` draws an outline plus a halo with `!important`.
  A theme may set `--focus`, `--focus-head` and `--focus-halo`; it must not style or remove
  `:focus-visible` or set `outline: none` on a control.
- **Controls are at least 28 px tall** (head tools, sort buttons, hand controls, chooser and menu
  options, Open, manuscript links, list buttons). Do not set a smaller `height` or `max-height`.
- **The shelf is one Tab stop.** `.shelf` gets `tabIndex 0`; every control inside it gets `tabIndex -1`
  (also ones a theme adds later). Arrows choose, Enter opens; with `manuscriptsOnShelf` the arrows pass
  through your manuscripts first. A theme's own shelf buttons still work by mouse.
- **`AX.focusTarget`** (a function a surface sets) is where "Skip to the page" (the first Tab stop) lands:
  the Open button in the Library, the column in the Reader, the first evidence link in Discoveries.
- **Discoveries evidence** is in two columns: `.nodes-col.left` (the book, agents) and `.nodes-col.right`
  (your words, received words); each node has `data-side`.
- **Go to** (`#goto`, key G, `#goto-btn` in the head): style it with tokens only.
- **Theme menu** has a `.light-row` with Day / Night buttons named by the theme's conditions.
- **Typing guard:** a printable key within 0.7 s of another is not a shortcut; T, D and H wait 380 ms.
  A theme adding keys through `AX.onKey` gets the same guard.
- `.place .n` (place numbers) is hidden; `.selbar[hidden]` is always hidden.
- **Graphs:** `stepsOf` on a registered graph is no longer read. One Step back in the hand sends one
  `stepBack`; a graph must undo one whole agent request per `stepBack`.

## Changed (19 Dec 2026, third pass), for theme porters

The eight gaps in `design/themes-prep/CONTRACT-GAPS.md` are closed in the skeleton. Remove any
workaround for them from a theme; the ones in the eleven themes here are already gone.

1. **`style` objects take custom properties.** `AX.h('i', { style: { '--c': 0.8 } })` sets `--c`. No
   `decorate` pass needs to re-read numbers from the text.
2. **Light is remembered per theme, and a theme opens in its first condition.** List the condition a
   theme should open in first: `conditions: ['night', 'day']` opens at night until you choose day for
   that theme. `?light=` in the URL still wins.
3. **A theme registers its own graph** with `AX.registerGraph(id, { name, url, hide, css })` at the
   top of `theme.js`, and names it with `graph: id`. `AX.GRAPHS` exists before any theme loads. No
   `DOMContentLoaded` listener, no `get graph()`. The chooser lists the five standalone graphs, then
   each theme's own graph in theme order.
4. **`css` on a graph entry** is injected into the embedded direction beside `hide`, for layout the
   hidden parts leave behind (TACET: `#stage { inset: 0 !important; }`; Legenda: `#leaf { right: 0 !important; }`).
5. **Studio calls `ctx.page.onProgress(p)` on scroll**, as the Reader does. A theme sets it and never
   binds its own scroll listener for it.
6. **The Theme menu's swatch comes from the manifest:** `swatch.chips`, three hex colours (else
   ground, ink, accent). No `.swatch[data-for=…]` rules in any stylesheet.
7. **The Theme menu shows name and swatch only**, two columns, all eleven in view at 1280 x 800.
   `tagline` is no longer shown anywhere (keep it in the manifest as a note to porters if you like).
   Arrow keys move through the menu and show each theme as they go; Enter keeps it, Esc returns.
8. **Corners are no longer forced square.** The skeleton squares form controls only; a theme may
   round what it draws (`border-radius: 50%` for a pin head, not `clip-path`). Square is still the
   default look of every surface the skeleton draws.

Also changed:

- **No epithet beside a place's title, in any theme.** `epithets` is still read, and shown in Help
  (?) beside the place's name. A theme must not draw it on the surface by other means.
- **The hand's line "Presentation only. Never your words."** is in Help, not on the panel.
- **The stamp moves on the Graph place.** `#stamp` stands in `.graph-bar` beside the chooser while
  the Graph is open (`position` is reset there); a theme styling `#stamp` should not set `position`.
- **`manuscriptsOnShelf: true`** in the manifest: the theme's shelf shows your three manuscripts in view, so the library's detail strip does not list them again.
- **With the hand open, the graph frame narrows** to make room for it rather than lying under it.

## Changed (19 Dec 2026), for theme porters

- **The graph chooser belongs to the skeleton.** The Graph place has one small menu that offers the
  graph by name, in the same style as the Theme menu. A theme still names its default with
  `graph: '<id>'`. That default can be any id in `AX.GRAPHS` (now in `js/graph.js`): one of the
  five standalone graphs (`celestial`, `cloisonne`, `murmuration`, `pixelfield`, `planet`) or a
  direction's own graph. Your choice is remembered for each theme and overrides the default. A theme
  may not add its own graph picker.
- **The graph frame lives outside `#main`.** It is one `#graph-host` element, created the first time
  the Graph place opens and kept alive afterwards. Style the place's bar through `.graph-bar`,
  `.graph-btn` and `.graph-switch .menu`. The frame itself is not a theme's to style: do not hide,
  move or filter `#graph-host` or `.graph-frame`. Its loading state shows only the graph's name on
  the ground; a theme may colour it through `--ground` and `--ground-soft`, nothing more.
- ~~The theme's graph epithet appears beside the title only while the theme's own default graph is shown.~~ Superseded: no epithets at rest (third pass).
- **New skeleton class for agents' memory:** `.am-voice` (an agent's words, in `--f-<agent>`, with a
  rule in `--p-<agent>`) and `.am-badge.mk-agent` (its name in the agent's mark). Themes style
  `.mk-agent` as before; `.am-voice` deliberately does not use the full agent block, so the page
  stays calm.

A theme is how Alexandria looks and feels. The skeleton is where things are and how you move.
A theme may change everything about the first and nothing about the second.

A theme is a folder, `design/shell/themes/<id>/`, with two files:

- `theme.css` — every rule scoped to `html[data-theme=<id>]` (and `[data-light=night]` for its night condition). Tokens, marks, and the theme's own furniture classes.
- `theme.js` — one call, `AX.theme({...})`: the manifest and any slot components.

Adding a theme is porting: copy a folder, set the tokens, style the marks, bring slots if the original had a signature picture. The three here (Mordant, Zwischenraum, Progressive Proof) are the worked examples.

## 1. The manifest

```js
AX.theme({
  id: 'mordant', name: 'Mordant', short: 'Mordant',   // short: shown in the head if the name is long
  origin: '04-illuminated',                           // the direction it was ported from
  tagline: 'one line; a note to porters, not shown',
  conditions: ['day', 'night'],                       // one or both; D switches
  conditionNames: { day: 'the impression', night: 'the plate' },
  epithets: { library: 'the bed', ... },              // optional, one or two words; shown in Help only
  swatch: { ground, leaf, ink, accent, chips },       // hex; agents compare themes by it; chips: the menu's three colours
  graph: 'mordant-plant',                             // default graph (an id in AX.GRAPHS)
  reading: 'How to read this theme’s marks.',         // shown only in Help (?)
  slots: { shelf, ornament, furniture },              // optional components
  decorate(main, ctx, AX) {},                         // optional: a pass over each drawn place
});
```

## 2. Tokens (CSS custom properties)

Every theme sets all of these on `html[data-theme=<id>]`.

| Role | Tokens | Notes |
|---|---|---|
| Ground | `--ground`, `--ground-2`, `--ground-ink`, `--ground-soft` | The window behind everything, and the inks for text that sits directly on it. |
| Leaf | `--leaf`, `--ink`, `--ink-soft` | The page that text is read from. `--ink` on `--leaf` is body text. |
| Rule and accent | `--rule`, `--accent` | `--accent` marks the current place, the Open action and focus. |
| Provenance | `--p-book`, `--p-you`, `--ink-you`, `--p-correspondent`, `--p-claude`, `--p-codex`, `--p-antigravity` | One colour per voice. A theme may give the three agents one hue if it tells them apart by something else (Proof does: one vermilion, three screens). |
| Agent grounds | `--g-claude`, `--g-codex`, `--g-antigravity`, `--on-agent` | For themes whose agents speak out of a block. |
| Agent inks on the bare ground | `--v-claude`, `--v-codex`, `--v-antigravity` | `--p-<agent>` unless a theme sets them. At least 4.5:1 on `--ground`. |
| Highlight | `--hl` | Your highlight. May be `transparent` if the theme underlines instead. |
| Head | `--head-bg`, `--head-ink` | The navigation strip's ground and ink. |
| Type | `--f-text` (the book), `--f-you` (your writing and notes), `--f-display` (place and chapter titles), `--f-label` (furniture), `--f-mono`, `--f-claude`, `--f-codex`, `--f-antigravity`, `--label-size`, `--label-case`, `--label-track` | From `design/shared/fonts/` only. |
| The page | `--f-sc`, `--rail-l`, `--rail-r`, `--page-fade` | All optional. `--f-sc`: a face with real small capitals for the opening words, when `--f-text` has none; without it they are made from `--f-text`. `--rail-l`, `--rail-r`: plain numbers, how much of the window's left and right edge the theme draws on, so that margins keep clear. `--page-fade`: how softly text ends at the foot (30px; `0px` for a sheet with an edge). |
| Measure and rhythm | `--text-size`, `--leading`, `--measure`, `--margin-w`, `--gutter`, `--title-size`, `--title-style`, `--title-weight` | Within the limits in §5. |
| Line | `--rule-w`, `--rule-style` | Square by default; a theme may round what it draws (third pass). |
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
| `#stamp`, `[data-arranged-by]`, `#theme-name[data-chosen-by]` | An agent arranged this | Visible, naming the agent, in a still. |

## 4. Slots: where a theme may bring a whole component

| Slot | Gets | Must |
|---|---|---|
| `shelf(el, ctx)` — the library's picture | `ctx.works` (sorted), `ctx.sort`, `ctx.selected`, `ctx.matches` (a Set or null), `ctx.select(id)`, `ctx.open(id)`; set `el._update(ctx)` to refresh on selection and find | Show every work and your three manuscripts; select on click, open on double-click; mark the selected one unmistakably; dim what Find does not match; show titles legibly (at least the selected and hovered). The skeleton always shows Find, the sort and the selected book with its Open action, whatever the picture. |
| `ornament(el, ctx)` — a fixed layer behind everything | `ctx.surface`, `ctx.light` | `pointer-events: none`; never behind the reading column. |
| `furniture(el, ctx)` — around the reading page | `ctx.page` (column, margins, placed items with their heights, `seen(el)`), `ctx.progress`, `ctx.title`; set `ctx.page.onProgress` to follow reading | Stay outside the column and margins, or behind them as a plain leaf; never animate on its own. |
| `decorate(main, ctx)` | the drawn place | Change presentation only (Proof letters its place titles through a screen; the text stays in the DOM for reading aids). |
| Graph | an id in `AX.GRAPHS`, any URL | The graph is a separate choice from the theme (the picker on the Graph place), remembered per theme. Standalone graphs load with `?embed=1`; a direction's own graph loads with `?hud=0`, and the shell hides that direction's own navigation from outside. A graph that speaks `postMessage({type:'graph.direct'})` can be driven by agents through the shell. |

A slot that throws, or is missing, falls back to the skeleton's plain version.

## 5. What a theme may not change

- **Where navigation sits.** The head is at the top, with the seven places named in plain English in this order, then Back, Ask an agent, Theme, the agents' hand, Help. A theme styles it; it does not move, hide, rename or reorder it. Epithets ("the bed", "Tafel B") may stand beside a name, never instead of it.
- **The keys.** One table (`AX.KEYS`), the same in every theme. A theme adds no keys.
- **Position is identity.** Your notes on the right of the text (or under their paragraph); agents on the left. No agent word on your side, no word of yours on theirs.
- **Reading limits.** Body text 17–24 px; leading 1.45–1.8; measure 56–72 characters; body text against its page between 7:1 and 16:1. Nothing behind body text but flat leaf.
- **The meaning of the marks** in §3: whose words, inference against record, and the agent's name in words wherever an agent speaks or arranged something.
- **No standing explanatory copy.** At rest a place shows its content, its name and the navigation. No taglines under titles, no sentence explaining the metaphor, no row of key hints, no captions narrating what the picture already shows, no statistics nobody asked for. How to read a theme goes in its manifest's `reading`, which appears only in Help. A first-visit hint that fades is the skeleton's, not the theme's. No sentence of interface copy should need a second line at 1600 px.

## 6. What an agent may change, and within what

`window.alexandria.direct(list)` takes directives `{ agent, verb, target, params, reason }`. The reason is one short sentence.

| Verb | Does | Limits (refused and logged past them) |
|---|---|---|
| `theme.switch` | `params: { theme, light? }` | A theme that exists, a condition it has. If the person later picks a theme, the agent's choice is marked superseded. |
| `tokens.tune` | `params:` any of `size` 17–24, `leading` 1.45–1.8, `measure` 56–72, `warmth` −1…1, `contrast` 0.85–1 | And the result must keep body text at 7:1 or above; the check is computed on the live colours. |
| `layout.arrange` | `target: { region }`: `notes` `{place: margin \| inline}`, `glosses` `{state: margin \| folded}`, `chrome` `{state: normal \| quiet}`, `graph` `{graph: id}` | Your notes never to the left; glosses folded, never hidden; regions `marks`/`provenance` always refused. |
| `graph.direct` | `params: { list }` forwarded to the embedded graph (`{type:'graph.direct', list}`) | Only a standalone graph takes directions. The graph applies its own rules and answers `{type:'graph.directed', ok, refused}`; its refusals go into the shell's log in its own words. Step back, Revert and hold-U reach the graph through `{type:'graph.control', op:'revert'\|'untouched'}`. |
| `view.keep` | `params: { name }` | Keeps the arrangement in force as a named view. |
| `view.revert` | `params: { to: 'last' \| 'all' }` | |

Everything an agent did is listed in plain words under the head's "Arranged by …" (`H`), can be stepped back or reverted, and `U` held shows the interface as it was before any agent touched it.

## What I widened, and why

The first draft of this contract had one set of inks. Zwischenraum could not live in it: its window is black cloth but its page is a lit print, so text on the ground and text on the leaf need different inks. The contract now has **ground inks and leaf inks** (`--ground-ink`, `--ground-soft` against `--ink`, `--ink-soft`), and the skeleton decides which context each element sits in. I also added the **`furniture` slot** after the first pass, because what makes each theme recognisable on the reading page (Mordant's vine, Zwischenraum's pinned leaf, Proof's resolving fore-edge) lives exactly there, and **`decorate`**, because Proof's lettered titles are a property of the type, not of any one surface.
