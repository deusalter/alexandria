// A small vault with one of everything an Obsidian vault can show. All of it is made up. writeVault(dir) writes the files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const F = '```', KINDS = ['note', 'abstract', 'info', 'todo', 'tip', 'success', 'question', 'warning', 'failure', 'danger', 'bug', 'example', 'quote'];

/** A picture: a harbour of two colours with a sun, w by h. */
export function png(w, h) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), z = Buffer.alloc(4); n.writeUInt32BE(data.length); z.writeUInt32BE(crc(b)); return Buffer.concat([n, b, z]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(h * (w * 3 + 1)); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sun = (x - w * .7) ** 2 + (y - h * .35) ** 2 < (h * .16) ** 2; rows.set(sun ? [222, 160, 84] : y < h * .6 ? [188, 203, 206] : [70, 98, 110], y * (w * 3 + 1) + 1 + x * 3); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
/** A quiet second of sound. */
export function wav() {
  const n = 8000, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b;
}
/** Two pages with a line on each. */
export function pdf() {
  const page = (words) => { const s = `BT /F1 24 Tf 60 320 Td (${words}) Tj ET`; return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`; };
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 400] /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>', page('Tides, first page'), '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 400] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>', page('Tides, second page'), '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), start = out.length;
  return Buffer.from(`${out}xref\n0 8\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 8 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`, 'latin1');
}

export const NOTES = {
  'Marks/Words.md': `# Words

Plain, *leaning*, _leaning_, **strong**, __strong__, ***both at once***, **strong with *leaning* inside**, ~~struck~~, ==marked==, ==**marked and strong**== and \`code\`.

Two lines in one paragraph
stand under each other, and a backslash \\* is only a star.

HTML: <u>underlined</u>, H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd> + <kbd>K</kbd>, <mark>marked</mark>, <b>strong</b>, <i>leaning</i>, <s>struck</s>, <small>small</small>, <span style="color:red">in a span</span>, a break<br>in the line, 5 &lt; 6 &amp; 7 &mdash; done.

Seen %%not seen%% only here. <!-- Nor is this. -->

%%
A comment over
two lines.
%%

Links: [[Harbour]], [[Harbour|the harbour]], [[Harbour#Tides]], [[Harbour#^low]], [[Harbour#Tides|its tides]], [[#Further down]], [[Not written yet]], [the harbour](Harbour.md), [with a space](Old%20pier.md), [in angles](<Old pier.md>), [a site](https://example.org "Its title"), https://example.org/a_(b), <https://example.org/angles>, [with brackets](https://example.org/a_(b)), [by its number][1], [[Harbour]]s.

[1]: https://example.org/one "One"

Tags: #harbour, #harbour/tides, #2026/log, #to-do, (#inside) and #日記. Not one: #123.

Emoji 🌊 and :wave: as written.

---

***

Another heading
===============

And a smaller one
-----------------

## Further down

### Third
#### Fourth
##### Fifth
###### Sixth

    indented code

Last line.
`,
  'Marks/HTML.md': `# HTML

<details>
<summary>More about the <u>harbour</u></summary>

It folds, and holds what a page holds:

- [ ] a task in it
- [[Harbour]]

</details>

<details open><summary>This one is open</summary>Its words.</details>

<!--
Not for reading,
over two lines.
-->

A <mark style="background: #FFF3A3A6;">mark</mark>, <span style="color:red">a span</span> and <span>one</span>.

As it was written: <b>strong</b>, <font color="red">red</font>, <img src="harbour.png" width="80">, <a href="https://example.org">a site</a>.

<div align="center">In the middle</div>

Not HTML: a < b and c > d, Map<K, V>, 3 <b> 2, AT&T, &nothing; and <script>alert(1)</script>.
`,
  'Marks/Callouts.md': `# Callouts

${KINDS.map((k) => `> [!${k}]\n> What stands in ${/^[aeiou]/.test(k) ? 'an' : 'a'} ${k}.\n`).join('\n')}
> [!tldr] A name of its own
> The same as an abstract.

> [!recipe] A kind of your own
> Obsidian draws it as a note.
`,
  'Marks/Callouts folded.md': `# Callouts folded

> [!tip]+ Open, and it folds
> Its words.

> [!warning]- Folded
> You do not see this.

> [!info] Only a name

> [!example] With much in it
> A paragraph with **strong** words and [[Harbour]].
>
> - one
> - two
>   - and under it
>
> | Day | Height |
> | --- | ---: |
> | Monday | 3.1 |
>
> ${F}js
> const tide = 3.1;
> ${F}
>
> ![[harbour.png|120]]
>
> > [!question] One in another
> > Is it?
> >
> > > [!success] And a third
> > > It is.

> [!note|right] With something after a line
> Its words.

> A quotation
> over two lines
>
> > and one within it
>
> — Somebody

> [!quote]
> A quotation as a callout.
`,
  'Marks/Lists.md': `# Lists

- one
- two
\t- with a tab
\t\t- and deeper
- three
  with a second line

1. first
2. second
   1. under it
   2. and next
3. third

Between them.

7. begins at seven
8. eight

1) with a bracket
2) and next

- An item with a paragraph.

  Its second paragraph.

- An item with code:

  ${F}js
  const a = 1;
  ${F}

- An item with a quotation:
  > said in a list

- An item with a table:

  | a | b |
  | - | - |
  | 1 | 2 |

- An item with a picture:
  ![[harbour.png|100]]

* a star
+ a plus

- [ ] to do
- [x] done
\t- [ ] under it
- [/] half done
- [-] cancelled
- [>] sent on
- [<] planned
- [?] a question
- [!] important
- [*] a star
- ["] a quotation
- [l] a place
- [b] a bookmark
- [i] information
- [S] money
- [I] an idea
- [p] for
- [c] against
- [f] fire
- [k] a key
- [w] a win
- [u] up
- [d] down
- [ ] with a date 📅 2026-12-24 and #task

1. [ ] a task with a number
2. [x] and one done
`,
  'Marks/Tables and code.md': `# Tables and code

| Left | Middle | Right |
| :--- | :---: | ---: |
| a [[Harbour\\|link]] | **strong** | 1 |
| two<br>lines | \`a \\| b\` | 1,234 |
| ![[harbour.png\\|60]] | ==marked== | #harbour |

No bars | at the sides
--- | ---
one | two

| A | very | wide | table | with | many | columns | that | does | not | fit | the | page |
| - | - | - | - | - | - | - | - | - | - | - | - | - |
| something longer | something longer | something longer | something longer | something longer | something longer | something longer | something longer | 9 | 10 | 11 | 12 | 13 |

${F}js
// A remark
export function tide(day) {
  return day % 2 ? 3.1 : "low";
}
${F}

${F}python title="tide.py"
def tide(day):
    return 3.1 if day % 2 else "a very long line that goes on and on, and further than the page is wide, and on again"
${F}

~~~
with waves
~~~

${F}
without a language
${F}
`,
  'Marks/Properties.md': `---
title: Properties of every type
aliases:
  - Every type
  - Props
tags:
  - harbour
  - harbour/tides
cssclasses: [wide, quiet]
text: Some words
long: A longer text that goes on for a while, so that one sees how it breaks at the end of the line, and what stands beside it then.
number: 3.14
done: true
open: false
day: 2026-12-24
moment: 2026-12-24T18:30:00
link: "[[Harbour]]"
links:
  - "[[Harbour]]"
  - "[[Old pier|the pier]]"
site: https://example.org
list: [one, two, "three, with a comma"]
empty:
nested:
  a: 1
  b: two
---

# Properties

Below them the words begin.
`,
  'Marks/Embeds.md': `# Embeds

A whole note:

![[Old pier]]

A heading:

![[Harbour#Tides]]

A block:

![[Harbour#^low]]

An item of a list:

![[Harbour#^rope]]

A picture, then 200 wide, then 160 by 60, then with words, then in Markdown with a width:

![[harbour.png]]

![[harbour.png|200]]

![[harbour.png|160x60]]

![[harbour.png|The harbour at noon]]

![The harbour|140](files/harbour.png)

![[harbour.png|The harbour at noon|180]]

A picture ![[harbour.png|40]] in a line of words, and one from the web: ![A web picture](https://example.org/picture.png)

Nothing there: ![[Never written]] and ![[lost.png]]
`,
  'Marks/Files.md': `# Files

Sound:

![[waves.wav]]

A PDF:

![[Tides.pdf]]

Its second page:

![[Tides.pdf#page=2]]

With a height:

![[Tides.pdf#height=200]]

A film:

![[film.mp4]]

A canvas:

![[Board.canvas]]

A base, and one of its views:

![[Shelf.base]]

![[Shelf.base#Table]]

A list of values:

![[heights.csv]]

Links to them: [[waves.wav]], [[Tides.pdf]], [[Tides.pdf#page=2]], [[Board.canvas]], [[Shelf.base]].

<iframe src="https://example.org/film" width="400" height="200"></iframe>

<details><summary>More</summary>

Hidden words.

</details>
`,
  'Marks/Math and drawings.md': `# Math and drawings

In a line $e^{i\\pi} + 1 = 0$, and it cost $5 and $6.

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

$$\\begin{aligned} a &= b + c \\\\ &= d \\end{aligned}$$

${F}mermaid
flowchart LR
  A[Harbour] --> B{Low tide?}
  B -->|yes| C[Wait]
  B -->|no| D[Sail]
${F}

${F}mermaid
sequenceDiagram
  Pilot->>Ship: Follow me
  Ship-->>Pilot: Aye
${F}
`,
  'Marks/Footnotes.md': `# Footnotes

One with a number[^1], one with a name[^tide], one twice[^1], and one in the line^[Said here, with *leaning* words.].

[^1]: The first, with a [[Harbour|link]].
[^tide]: The second.

    It has a second paragraph.
`,
  'Marks/Bases.md': `# Bases

All of its views:

![[Shelf.base]]

Cards:

![[Shelf.base#Cards]]

A list with groups:

![[Shelf.base#By place]]

![[Shelf.base#Long ones]]
`,
  'Marks/Asked.md': `# Asked

${F}base
filters:
  and:
    - file.hasTag("harbour")
views:
  - type: table
    name: Table
    order:
      - file.name
      - height
${F}

${F}query
tag:#harbour
${F}

${F}dataview
TABLE height FROM #harbour
${F}

Its field:: a value in the words, and [height:: 3.1] in brackets.
`,
  'Harbour.md': `---
tags: [harbour]
height: 3.1
---
# Harbour

The harbour lies open to the west.

## Tides

They come twice a day.

Low water is at noon. ^low

- a boat
- a rope ^rope
  - and its knot

## Boats

Three of them. See [[Old pier]].
`,
  'Old pier.md': `# Old pier

Nobody goes there now. It is part of the [[Harbour]]. #harbour/old
`,
  'files/heights.csv': 'Day,Height\nMonday,3.1\nTuesday,2.9\n',
  'Board.canvas': JSON.stringify({
    nodes: [
      { id: 'g', type: 'group', x: -40, y: -60, width: 620, height: 420, label: 'The harbour', color: '4' },
      { id: 'a', type: 'text', x: 0, y: 0, width: 240, height: 140, text: '# A card\n\nWith **strong** words and [[Harbour]].', color: '1' },
      { id: 'b', type: 'file', x: 300, y: 0, width: 240, height: 300, file: 'Harbour.md' },
      { id: 'c', type: 'file', x: 0, y: 180, width: 240, height: 150, file: 'files/harbour.png' },
      { id: 'd', type: 'link', x: 640, y: 0, width: 240, height: 120, url: 'https://example.org' },
    ],
    edges: [{ id: 'e', fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left', label: 'leads to' }, { id: 'f', fromNode: 'b', fromSide: 'right', toNode: 'd', toSide: 'left', color: '5' }],
  }, null, 2),
  'Shelf.base': `filters:
  and:
    - file.hasTag("harbour")
formulas:
  twice: height * 2
  far: 'if(height > 10, "over the bridge", "under it")'
properties:
  height:
    displayName: Height
views:
  - type: table
    name: Table
    order:
      - file.name
      - height
      - formula.twice
      - seen
      - master
  - type: cards
    name: Cards
    image: note.cover
    order:
      - file.name
      - seen
      - open
      - file.tags
  - type: list
    name: By place
    groupBy:
      property: place
      direction: ASC
    order:
      - file.name
      - seen
  - type: table
    name: Long ones
    filters:
      or:
        - height > 4
        - formula.twice >= 6
    sort:
      - property: height
        direction: DESC
    order:
      - file.name
      - height
      - formula.far
`,
  'Boats/Marten.md': '---\ntags: [harbour/boats]\nheight: 4.25\nseen: 2026-03-14\nopen: true\nplace: North quay\ncover: "[[harbour.png]]"\nmaster: "[[Harbour]]"\n---\n# Marten\n\nA small boat.\n',
  'Boats/Petrel.md': '---\ntags: [harbour/boats]\nheight: 12\nseen: 2025-11-02\nopen: false\nplace: South quay\n---\n# Petrel\n\nThe tallest of them.\n',
  'Boats/Wren.md': '---\ntags: [harbour/boats]\nseen: 2026-08-30\nplace: North quay\n---\n# Wren\n\nNobody has measured it.\n',
};
export const FILES = { 'files/harbour.png': () => png(480, 270), 'files/waves.wav': wav, 'files/Tides.pdf': pdf, 'files/film.mp4': () => Buffer.from('00000018667479706d70343200000000697336366d703432', 'hex') };

export function writeVault(dir) {
  for (const [name, what] of [...Object.entries(NOTES), ...Object.entries(FILES)]) { const to = path.join(dir, name); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, typeof what === 'function' ? what() : what); }
  fs.mkdirSync(path.join(dir, '.obsidian'), { recursive: true }); fs.writeFileSync(path.join(dir, '.obsidian/app.json'), '{}');
  return dir;
}
