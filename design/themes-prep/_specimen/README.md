# Alexandria — Common Specimen (Frozen)

`specimen.html` is the shared, unstyled semantic page that every theme pack in `design/themes-prep/<id>/` restyles via CSS alone (no `<style>` block, no inline `style` attributes).

> **Freeze notice:** Do **not** edit `specimen.html`. If your identity genuinely cannot express itself without a missing semantic hook, stop and report it to the coordinator so the markup is revised once for all eight themes.

## Theme loading & fonts

- **URL query:** `specimen.html?theme=<id>` loads `../<id>/theme.css` into `<link id="theme-css" rel="stylesheet">` and sets `document.documentElement.dataset.theme = id`.
- **Live swap:** Posting `{ type: "alexandria-theme", theme: "<id>" }` (or `null` / `""` to clear) swaps `<link id="theme-css">` live without reloading.
- **Fonts:** `../../shared/fonts/fonts.css` is already linked in `<head>` (declarations only, zero element rules, zero network requests). Reference any vendored family name directly in `theme.css`; do not copy font files.

## Content provenance (verbatim from `design/shared/corpus.js`)

1. Navigation bar — 8 destinations (`Reader` marked current)
2. Reader spread — *Moby-Dick* ch. 42 (`t-moby-dick-42`), blocks 1–5 verbatim; Ines highlight (`a-001`, ¶2) and marginal note; Claude Code inference (`cl-i-01`, confidence `0.80`, ¶4), Codex recorded fact (`cx-i-01`, ¶3), Antigravity research (`ag-r-01`, ¶5)
3. Studio fragment — *The Unlit Coast* / *The White on the Sheet* (`ms-unlit/07`), first 3 paragraphs verbatim, `1,678 words`
4. Library row — 6 works (`w-moby-dick`, `w-urn-burial`, `w-divine-comedy`, `w-emerson-essays`, `w-montaigne`, `w-anatomy`) with author, year, status, and reading progress
5. Memory strip — 4 human entries (`h-2013-01-13`, `h-2019-03-17`, `h-2026-08-14`, `h-2026-12-04`) kept visibly apart from 2 agent-memory hypotheses (`cl-h-09`, `cx-h-02`)
6. Graph embed box — empty 16:10 `.graph-slot` labelled `graph`

## Markup hooks & roles

| Selector / attribute | Element | Semantic role |
| --- | --- | --- |
| `html[data-theme]` | `<html>` | Active theme folder id when loaded via `?theme=` or `postMessage` |
| `.app` | `<body>` | Page root |
| `.site-header` | `<header>` | Top navigation bar wrapper |
| `.brand` | `<a>` | Wordmark link ("Alexandria") |
| `.site-nav` | `<nav>` | Primary navigation landmark |
| `.nav-list` | `<ul>` | List of 8 destinations |
| `.nav-item` | `<li>` | Individual navigation item |
| `.nav-link` | `<a>` | Destination link |
| `.nav-link.is-current` / `[aria-current="page"]` | `<a>` | Current surface ("Reader") |
| `[data-surface]` | `<a>` | One of: `library`, `reader`, `studio`, `agents`, `human-memory`, `agent-memory`, `discovery`, `graph` |
| `.workspace` | `<main>` | Main container holding all 5 content sections in order |
| `.surface` | `<section>` | Base role for each surface section |
| `.surface-head` | `<header>` | Section header block |
| `.surface-label` | `<h2>` / `<p>` | Plain 1–2 word section label |
| **Reader** | | |
| `.reader` / `#reader` | `<section>` | Reader surface |
| `.reader-head` | `<header>` | Work name, chapter label, and chapter title |
| `.reader-work` | `<p>` | Work title (`data-provenance="book"`) |
| `.reader-chapter` | `<p>` | Chapter number ("Chapter 42") |
| `.reader-title` | `<h1>` | Chapter title ("The Whiteness of the Whale") |
| `.reader-spread` | `<div>` | Grid/flex container whose direct children are `.reader-notes-human`, `.reader-body`, `.reader-notes-agents` |
| `.reader-notes-human` | `<aside>` | Human marginalia column (`data-provenance="human"`) |
| `.reader-body` | `<article>` | Book prose column (`data-provenance="book"`) |
| `.reader-body p[data-block]` | `<p>` | Numbered paragraphs `data-block="1"` through `"5"` |
| `.passage-mark` | `<mark>` | Passage highlighted by Ines (`data-provenance="human"`) |
| `.passage-ref` | `<span>` | Anchored span referenced by an agent (`data-ref="claude" | "codex" | "antigravity"`) |
| `.fn-ref` | `<sup>` | Trailing footnote asterisk (`*`) on ¶4 and ¶5 |
| `.reader-notes-agents` / `#agents` | `<aside>` | Container for the 3 agent glosses |
| `.note` | `<article>` | Any marginal note (`.note-human` or `.note-agent`) |
| `.note-meta` | `<header>` | Note metadata row (author, date/location, kind, confidence) |
| `.note-author` | `<span>` | Speaker name (`Ines`, `Claude Code`, `Codex`, `Antigravity`) |
| `.note-date` | `<time>` | ISO `datetime` and display date (human note) |
| `.note-loc` | `<span>` | Paragraph anchor (`¶2`, `¶3`, `¶4`, `¶5`) |
| `.note-kind` | `<span>` | Epistemic label (`Inference`, `Recorded`, `Research`) |
| `.note-confidence` | `<span>` | Confidence wrapper on inferred agent note |
| `.confidence-meter` | `<meter>` | Native meter (`min="0" max="1" value="0.80"`) |
| `.confidence-value` | `<span>` | Numeric confidence string (`0.80`) |
| `.note-body` | `<p>` | Body copy of the note |
| **Studio** | | |
| `.studio` / `#studio` | `<section>` | Writing studio fragment |
| `.studio-head` | `<header>` | Studio header wrapper |
| `.manuscript-title` | `<h2>` | Manuscript title ("The Unlit Coast") |
| `.manuscript-chapter` | `<p>` | Chapter subtitle ("The White on the Sheet") |
| `.word-count` | `<p>` | Word count ("1,678 words") |
| `.studio-body` | `<article>` | Three paragraphs of Ines's prose (`data-provenance="human"`) |
| **Library** | | |
| `.library` / `#library` | `<section>` | Library row surface |
| `.library-row` | `<ol>` | Ordered list of 6 works |
| `.work` | `<li>` | Individual book entry (`data-provenance="book"`, `data-status="rereading" | "reading"`, `data-progress="100" | "34" | "70" | "52" | "22"`) |
| `.work-title` | `<h3>` | Book title |
| `.work-author` | `<p>` | Author name |
| `.work-year` | `<p>` | Publication year / range |
| `.work-reading` | `<div>` | Wrapper for progress bar and percent label |
| `.work-meter` | `<progress>` | Native progress bar (`value` 0–100, `max="100"`) |
| `.work-progress` | `<span>` | Numeric progress percentage (`100%`, `34%`, etc.) |
| **Memory** | | |
| `.memory` / `#memory` | `<section>` | Wrapper holding both distinct memory groups |
| `.memory-group` | `<div>` | Shared container class for each memory store |
| `.memory-human` / `#her-memory` | `<div>` | Human memory group (`data-provenance="human"`) |
| `.memory-agents` / `#agent-memory` | `<div>` | Agent memory group |
| `.memory-list` | `<ol>` | Ordered list of entries inside a group |
| `.memory-entry` | `<li>` | Individual entry (`data-provenance`, plus `data-kind="list" | "journal"` on human, or `data-epistemic="inference" data-confidence="0.40" | "0.93" data-status="weakened" | "confirmed"` on agent) |
| `.memory-meta` | `<header>` | Agent memory metadata wrapper |
| `.memory-author` | `<span>` | Agent name (`Claude Code`, `Codex`) |
| `.memory-date` | `<time>` | ISO `datetime` and display date |
| `.memory-title` | `<h3>` | Human memory entry title |
| `.memory-status` | `<span>` | Hypothesis status (`Weakened`, `Confirmed`) |
| `.memory-confidence` | `<span>` | Numeric confidence (`0.40`, `0.93`) |
| `.memory-text` | `<p>` | Verbatim entry text |
| **Graph** | | |
| `.graph-section` / `#graph` | `<section>` | Graph section wrapper |
| `.graph-frame` | `<figure>` | Frame wrapping the 16:10 box and caption |
| `.graph-slot` | `<div>` | Empty 16:10 box reserved for an embedded knowledge graph |
| `.graph-label` | `<figcaption>` | Plain caption ("graph") |

## Data attributes summary

- `data-provenance`: `book` | `human` | `claude` | `codex` | `antigravity`
- `data-epistemic`: `note` | `fact` | `inference`
- `data-confidence`: `"0.80"` | `"0.40"` | `"0.93"`
- `data-status`: `rereading` | `reading` | `weakened` | `confirmed`
- `data-progress`: `"100"` | `"34"` | `"70"` | `"52"` | `"22"`
- `data-block`: `"1"`–`"5"`
- `data-target`: `"2"`–`"5"`
- `data-ref`: `claude` | `codex` | `antigravity`
- `data-kind`: `list` | `journal`
- `data-surface`: `library` | `reader` | `studio` | `agents` | `human-memory` | `agent-memory` | `discovery` | `graph`

## `.reader-spread` layout patterns

Because `.reader-notes-human`, `.reader-body`, and `.reader-notes-agents` are direct siblings inside `.reader-spread`, CSS Grid can express every direction's margin geometry without touching the HTML:

- **Human left, book center, agents right** (e.g. `06-codex`, `11-score`):
  `grid-template-columns: 1fr minmax(58ch, 66ch) 1fr;` — assign columns 1, 2, 3.
- **Agents left, book center, human right** (e.g. `05-machina`):
  Same 3-column grid; set `.reader-notes-agents { grid-column: 1; grid-row: 1; }`, `.reader-body { grid-column: 2; grid-row: 1; }`, `.reader-notes-human { grid-column: 3; grid-row: 1; }`.
- **Split agent margins** (e.g. `07-gloss`):
  Set `.reader-notes-agents { display: contents; }` and place `[data-provenance="claude"]` in column 1 and `[data-provenance="codex"]` / `[data-provenance="antigravity"]` in column 3.
- **Single outer margin** (e.g. `02-tafel`, `08-chart`, `09-wildcard`, `12-nocturne`):
  2-column grid; span `.reader-body` across rows in column 1 and stack `.reader-notes-human` + `.reader-notes-agents` in column 2.
