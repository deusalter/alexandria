# Lucubration

*Direction 12 · working title "nocturne"*

**Premise.** Alexandria is one continuous night, and the only light in it is attention: what Ines attends to is lit, what she has stopped attending to keeps a cooling afterglow, and every voice in the archive is told apart by the *physical kind* of light it gives off.

*Lucubration* (Latin *lucubratio*, from *lucubrare*, "to work by lamplight") is the old word for study done at night by a lamp, and for the writing that comes of it. It names the activity, not a mood: this is a working room, not a planetarium.

---

## 1. The world

There is no paper anywhere. The ground of every surface is a dyed dark, a rocked mezzotint plate dyed indigo (`#10132E` in shadow), raked by lamplight into warm relief. Directly behind words the light is held off by something: each block of text lies in the shadow of an object standing between the light and the plate (lamp-black `#15120E` under the lamp, never brighter than `#272727`). Every surface is a **lit region** inside one field. Nothing has a border; regions end by falloff. The eight surfaces sit at fixed places in the night, so moving between them is the lamp being carried across the dark in a true direction.

```
                         ·  GRAPH  ·
                    (the open night, north)

   LIBRARY  ·  ·  ·  ·  READER  ·  ·  ·  ·  AGENT MEMORY
  (the stacks,        (the desk lamp;      (three borrowed
   west)               summons arrive       lights, east)
                       here)                     ·
                          ·                  DISCOVERY
   HUMAN MEMORY  ·  ·   STUDIO              (foci, north-east)
  (the long exposure,  (her own flame,
   south-west)          south)
```

- **The lamp** is the person's attention: a warm pool of light that is always where she is working. In the Reader and the Studio it is a still, wide pool around the measure; it never moves while she reads or types.
- **Carrying the lamp** (navigation): press `1`–`8`, click a point on the small night-chart in the lower left, or press `N` to see the whole night from above and drag the lamp to a region. The world travels in its true direction; the region you leave goes dark by falloff, the next one is lit as the pool arrives.
- **Purkinje shift.** In real low light the eye shifts toward blue and loses colour. The ground does the same: the dark far from the lamp is blue-black and colourless; the dark near it is a warm umber. Colour belongs only to what is attended to. This is rendered live in a WebGL ground shader (one pass, lights as uniforms) that also carries a static, sub-perceptual dither so the gradients never band. Under the measure the ground is flat and capped (see Round two, below).

## 2. The grammar of light (the provenance system)

Every voice in Alexandria is a different *physical kind* of light. Colour is the weakest of four redundant channels; face, mark and behaviour carry it in greyscale.

| Voice | Kind of light | Behaviour | Face | Mark (greyscale-safe) | Night ink |
|---|---|---|---|---|---|
| **The book** | *Incident* — lamplight falling on print. Has no light of its own. | Steady. Visible where the lamp is. | Literata, roman, old-style figures | none: the default | `#D3CAB7` |
| **Ines** | *Emitted* — a flame. Her words are their own source. | Never dims, never needs a lamp, never moves. | Roboto Serif (wide, even, lining figures; GRAD axis) | a small flame (filled teardrop) | `#E0CFAE` (text) · `#E9A95B` (mark) |
| **Claude Code** | *Reflected* — moonlight. Borrowed from her lamp and given back changed. | Latent until her lamp is held to it (hover / focus); arrives as a slow fade line by line. | Newsreader *italic* | a disc whose lit **phase** is its confidence | `#B7C3D3` |
| **Codex** | *Transmitted* — light through a slit; a spectrum. | Latent; arrives behind a hard scanning edge, line by line. | Commit Mono | a slit with five spectral lines; lines lit = confidence | `#CBC6DC` |
| **Antigravity** | *Phosphorescent* — light stored and re-emitted later (the milky sea). | Latent; arrives as grains that brighten and settle. | Archivo, wide (wdth 108) | a stipple cluster; dots lit = confidence | `#A2C8B5` |
| **Correspondents** | *Lamplight on a letter*: someone else's emitted light, carried | Steady | Roboto Serif italic | a hollow flame | `#CFC2A6` |

**Confidence** is never brightness of the text (that would punish legibility). It is the **reach** of an agent's light — how much of its seal is lit — and the number is always printed beside the seal. Low-confidence work is exactly as readable as high-confidence work once the lamp is held to it.

**What she does to a light:**

- **Keep** — *kindle*. Her flame touches the agent's mark; the seal gains a warm rim and a dated line "kept by Ines". The agent's words keep their own face and colour: she endorses, she does not ventriloquise.
- **Contest** — *occult*. A dark bar is drawn through the seal (Peirce's cut, an occultation) and her reason is written beside it in her flame. The words stay on the page, fully legible.
- **Dismiss** — *let it go dark*. The words dim to a residue line (date, agent, first words) that can be re-lit. Nothing an agent said is ever silently deleted.

**Memory is afterglow.** Anything she once lit keeps a glow whose *colour temperature* falls with age, along a real blackbody curve: today is 4200 K (warm white), 2011 is about 1300 K (deep ember red). The ember colour appears only on marks, dates and memory beads — never on body text. Opening a memory re-lights it at full reading light: attention rekindles.

## 3. Typography and the reading-comfort solution

Light text on a dark ground fails in four known ways: **halation** (light strokes bleed and look bolder), **sparkle** (hairlines and thin serifs flicker), **glare** (pure white on pure black), and **fatigue** (low contrast or saturated colour). Each has a specific answer here:

1. **Face.** The book is Literata: large x-height, open counters, low stroke contrast, sturdy serifs, made for screens. Tested on the night ground against Vollkorn, Roboto Serif, Charis SIL, Gentium Book Plus and Libre Caslon (specimen in `work/spec.png`); it held its shapes best without sparkling. No hairline face is used for anything set below 28 px.
2. **Weight compensation.** On the night ground the book is set at `wght 360` (it would be 400 on a light ground): halation adds apparent weight, so the drawn weight is reduced to keep the same perceived colour. Ines's face (Roboto Serif) uses its **grade** axis instead — `GRAD -30` at night, `0` by day — which thins the strokes without changing the advance widths, so her manuscript never reflows when the condition changes.
3. **Tinted, not white, on tinted, not black.** Body ink `#D3CAB7` (a warm silver) on lamp-black `#15120E`. Neither end is neutral; both lean toward the lamp.
4. **Measured contrast** (WCAG 2, `work/contrast.mjs`). At night: body text **11.5:1**, Ines **12.2:1**, Claude 10.5, Codex 11.3, Antigravity 10.2, dim labels 5.2. That is above 7:1 for comfortable sustained reading by older eyes, and deliberately below the 15–21:1 of white on black, where glare and halation start. Latent agent glosses are 5.0:1 at rest and reach about 10:1 when lit. By day: body 10.9:1 in the shade pool (12.3:1 on north light), Ines 9.6, Claude 7.0, Codex 7.0, Antigravity 7.6. The full table is in §15.
5. **Size, leading, measure.** Reader body 21 px / 1.62 (34 px), measure 33 em ≈ 64 characters per line (measured in the prototype and reported in the reader's colophon). Studio body 20 px / 1.7 at ≈ 64 characters.
6. **Stillness.** No texture under body text, no animation in the text field, no glow on text (no `text-shadow` anywhere on reading text). The lamp pool around the measure is static and wide; its falloff starts outside the margins.
7. **Old-style figures and true small capitals** (Literata `onum`, `smcp`, `c2sc`) in the book; lining figures in Ines's face (she is a cataloguer: her numbers line up).

| Role | Face | Size / leading |
|---|---|---|
| Book body | Literata 360, opsz 20, onum | 21/34 px |
| Ines body (Studio, memory) | Roboto Serif 400, GRAD −30, opsz 20 | 20/34 px |
| Ines margin note | Roboto Serif 400, opsz 14 | 15/23 px |
| Claude gloss | Newsreader italic 420, opsz 16 | 16/24 px |
| Codex gloss | Commit Mono 400 | 13.5/22 px |
| Antigravity gloss | Archivo 380, wdth 108 | 14.5/23 px |
| Titles (lit inscriptions) | Cormorant Garamond 500, only ≥ 40 px | 44–96 px |
| Furniture, labels | Literata small caps, tracked +0.08em | 13 px (nothing readable is smaller) |

## 4. Daylight condition

By day the metaphor turns over instead of being undone. Daylight is everywhere, so the lamp is no longer needed; what the reader needs by day is **shade**. The ground is an even, cool north-light (`#E7E4DB`, smooth, untextured — light, not paper), and the measure sits in a soft **pool of shade** (`#DCD7CA`) that cuts glare exactly where the lamp used to add light. Inks become the same voices' daylight forms: book `#28231C`, Ines `#3B2A16`, Claude `#2C4360`, Codex `#463C63`, Antigravity `#1B4436`. Faces, marks and behaviours are unchanged. `D` toggles; the condition is remembered.

## 5. Navigation

No tabs, no sidebar. The night-chart in the lower-left is eight small points in their true positions; the lit one is where you are. `1`–`8` carry the lamp. `N` opens the whole night (an overview) where every region is a dim pool joined to its neighbours by dotted paths; the cursor is the lamp, the nearest pool warms and shows what lives there, and a click goes there. Moves always travel in the true direction, at a fixed speed per unit distance (≈ 700 ms for one step), with the light arriving slightly before the content.

## 6. The summoning ritual

1. **Select** a passage (or type `@` in the Studio). A small *lamp-stand* rises under the selection: four lights — her note (flame), Claude (phase), Codex (slit), Antigravity (stipple). Keys `n`, `c`, `x`, `a`.
2. **Show it to…** The selected span is *held to the light*: it gains a warm underlight and a ray is drawn from it into the margin. The prompt she types is set in her flame face beneath the ray.
3. **The answer arrives in the agent's own kind of light**, in the margin beside the passage, never over it: Claude's lines fade up slowly (reflection); Codex's are revealed behind a hard scanning edge (transmission); Antigravity's appear as grains that brighten and settle (phosphorescence). Streaming is word-by-word at a realistic rate.
4. **Residue.** When she closes it, the answer contracts to its gloss (≤ 40 words, signed), which stays latent in the margin; the cross-references become rays to their targets; the memory items it wrote **travel east** as a small point of the agent's light toward Agent Memory (visible on the night-chart). Keep / contest / dismiss as in §2.
5. Two agents may answer the same passage; their glosses stand side by side and nobody adjudicates.

## 7. Marginalia

The right margin is a first-class lit place, 300–340 px wide. Her notes stand at the height of their anchor, in her flame face, with the ember-coloured date (afterglow). Agent glosses are latent (dim) until the lamp — hovering, or `j/k` keyboard focus on a paragraph — is held to them. Her highlights are not yellow bars: the span is *underlit*, a warm wash from below the baseline, as if the lamp had been brought close to those words.

## 8. Discovery: the burning point

From Kircher's *Ars Magna Lucis et Umbrae*: rays from several mirrors converging on one burning point. A discovery is literally a **conjunction of lights**: its three to six source passages stand around the field, each sending a ray; where the rays converge is the thesis.

- **New** — the rays are cold phosphor and do not quite meet yet; the discovery announced itself (no badge) as a faint new point at the edge of the night-chart that was not there yesterday, rising slowly over a minute.
- **Kept** — the rays meet in one point, and the point takes her flame: **in focus**.
- **Contested** — the rays cross at several points: **aberration**. Her objection is written at the smear.
- **Dismissed** — the rays are dark ghost lines; only the agent's one-line reason and hers remain.

## 9. Human memory and agent memory

**Human memory is a long exposure.** Since 9 January 2011 she has carried one lamp; its path, photographed with the shutter left open, is a single trail of light spiralling out from 2011 at the centre to today at the outer end. Each of the 93 entries is a bead on the trail at its date; the trail's colour cools along the blackbody curve toward the past. Selecting a bead rekindles it: the entry opens beside the spiral at full reading light, in her face. The agents' arrival (2 March 2025) is marked where three faint borrowed lights begin to run beside the trail. Nothing machine-written is ever on the trail.

**Agent memory is borrowed light, photographed.** Since round two it is one long-exposure image per agent, the same photograph as her memory but taken of borrowed light: each hypothesis is a trail left on the plate, its height is how sure the agent was (sure, half, dark), and its texture is the agent's light (Claude a moonlit streak, Codex slit-bars with a spectral fringe, Antigravity grains). Where she kept a hypothesis her flame burns on the trail and the trail warms after it; where she rejected one, an occulting disc with the contest rim sits on it and the trail dims after it; an abandoned hypothesis fades out. Selecting a trail opens its evidence (lit for, in shadow against), its history and her verdict, at reading light. Understanding, readings and dossiers sit under the image as quieter text.

## 10. The graph: the night people leave running

- **Points.** A real record with a page behind it is a star with a small cross; a record grown around the archive to make up the requested count (`?n=`) is a plain grain with nothing behind it. Her things are small fires coloured by age; the agents' are moon, slit and phosphor marks.
- **Rays and bundles.** Between clusters, all the rays are drawn as one bundle whose thickness is their number. A single ray is drawn only when both of its ends are in view, plus every ray of the held thing. A hub never shows more than 40 rays: they are chosen by kind and destination, and the rest are listed by group in the inspector ("12 more contains → Whiteness").
- **Entering and leaving.** Pressing `8` from the desk enters the graph on the passage being read, close, then pulls back. `Enter` on a held thing falls into its page: the page scales up out of the night and the reader (or studio) is there. `Enter` on a grown grain answers honestly, naming the nearest real record.
- **Semantic zoom.** Far: bundles and cluster names. Middle: single rays where both ends are in sight. Near: every passage and note in the lamp, labelled.
- **Ambient** (`A`, or `?ambient=1`): the HUD fades, the lamp walks real rays by itself, and now and then a caption quotes the record it is on. With `?hud=0` it is a screensaver that is also a walk through the archive.
- **URL:** `?n=` (tested at 10,000), `?zoom=far|mid|near`, `?focus=<id>`, `?ambient=1`, `?hud=0`.
- **Honesty rule (on the graph, one sentence):** "Every point and every ray you see is in the archive; only the crossed stars have a page behind them, and nothing here is mist." There is no haze layer any more; the only diffuse light is the lamp on the ground.

## 11. Palette

Night (default):

| Hex | Name / role |
|---|---|
| `#10132E` | indigo dye — the plate in shadow, wherever the lamp is not |
| `#15120E` | lamp-black — a cast shadow under the lamp, where a block of words lies |
| `#272727` | the ceiling of any shadow: no light behind words is brighter (luminance 0.020) |
| `#D3CAB7` | lamplit print — the book's words |
| `#A39B8A` | lamplit print, dim — furniture, labels (5.4:1 on the worst well) |
| `#9C9483` | faint — key hints and inactive tabs (5.0:1) |
| `#9A958C` | latent — an agent gloss before it is lit (5.0:1) |
| `#E0CFAE` | flame — Ines's words |
| `#E9A95B` | flame core — her marks (teardrop, caret, kept rim) only |
| `#B7C3D3` | moonlight — Claude Code |
| `#CBC6DC` | slit-light — Codex |
| `#A2C8B5` | sea-phosphor — Antigravity |
| `#B4472F` | occultation rim — contest, and nothing else (as text it is `#E0805F`) |
| 1300 K → 4200 K | afterglow — age of a memory or mark (blackbody ramp) |

Day: `#E7E4DB` north light · `#DCD7CA` shade pool · `#28231C` print · `#3B2A16` her ink · `#2C4360` Claude · `#463C63` Codex · `#1B4436` Antigravity · `#9C3A24` occultation (`#8E3220` as text) · `#5A5446` dim · `#8A4614` flame.

## 12. Motion

What moves: the lamp between regions (440 ms + 170 ms per step, never more than 820 ms; ease-in-out, light first, content second; any key or click mid-move finishes it at once); the spine opening into the column and the fall from the graph into a page (see Round two); dust in the lamp's beam; agent arrivals (each in its own kind); the lamp in the graph; a new discovery rising on the night-chart (60 s, imperceptibly). What never moves: body text, the lamp pool around a measure, marks, margins. No pulsing, no breathing. `prefers-reduced-motion` makes every transition a cross-fade of 150 ms and holds the dust still.

## 13. Influences → principles

- **The Blue Qur'an and the Black Hours** — the dyed dark page is a deluxe form with its own colour, not an inverted white one. *Took:* the ground is a colour (indigo, as the Blue Qur'an's vellum is dyed), not #000. *Refused:* gold lettering on black; there is no gold in the system.
- **Ink rubbings (Forest of Steles)** — a light-on-dark text announces it has been lifted from something harder. *Took:* titles as pale inscriptions; the book's text as something the lamp reveals, not owns.
- **Georges de La Tour** — one source, and everything ordered by its distance from it. *Took:* the lamp as the single organising light; the Purkinje warm-to-cold falloff.
- **Kircher, *Ars Magna Lucis et Umbrae*** — the catoptric diagram: rays, mirrors, burning points. *Took:* Discovery as convergence; agents as reflection and transmission.
- **Mezzotint** — the image is scraped from black toward light. *Took:* nothing is drawn on the dark; things are *lit* out of it.
- **James Turrell** — light as a material with edges made only of falloff. *Took:* no borders; regions end by gradient.
- **Long-exposure photography / light painting** — time recorded as a trail of a moving lamp. *Took:* Human Memory.
- **Variable-star photometry** — a star known by its light curve. *Took:* hypotheses as light curves.
- **Milky seas** (in the corpus: `d-29`) — light stored and re-emitted. *Took:* Antigravity's phosphorescence.
- **Blackbody radiation** — colour as temperature as time. *Took:* afterglow.
- **Lighthouse light characters** (her novel's ch. 20, "Character of the Light") — a light is identified by its behaviour, not its colour alone. *Took:* each voice is known by how its light behaves.

## 14. Refusals

- No paper, no leaf, no card: nothing in the night has an edge.
- No gold, no "luxury dark mode", no neon, no glassmorphism, no blur panels, no glow on reading text, no star-field wallpaper (the graph's points are all real things, shaded beads rather than twinkling stars).
- No chat thread: an answer is light that falls in the margin.
- No animation in the reading or writing field.
- No colour-only distinction anywhere.
- No IDE dark grey (`#1E1E1E`) and no GitHub navy: the ground is an indigo dye, raked warm where the lamp falls.

## 15. Measured figures

Contrast (WCAG 2), from `work/contrast.mjs`, against the brightest a well can ever be, `#272727` (night), and the shade pool `#DCD7CA` (day). The figure on lamp-black `#15120E` is in brackets.

| Ink | Night | Day |
|---|---|---|
| Book body | `#D3CAB7` **9.18** (11.47) | `#28231C` **10.85** (12.26 on north light) |
| Ines | `#E0CFAE` 9.75 | `#3B2A16` 9.56 |
| Claude Code | `#B7C3D3` 8.37 | `#2C4360` 7.03 |
| Codex | `#CBC6DC` 9.00 | `#463C63` 7.00 |
| Antigravity | `#A2C8B5` 8.16 | `#1B4436` 7.59 |
| Secondary text (book-2) | `#B4AC9B` 6.63 | `#4A4337` 6.80 |
| Labels (dim) | `#A39B8A` 5.42 | `#5A5446` 5.24 |
| Key hints (faint) | `#9C9483` 4.96 | `#5E5749` 4.98 |
| Latent gloss | `#9A958C` 5.02 | `#605A4E` 4.76 |
| Flame (dates, marks) | `#E9A95B` 7.32 | `#8A4614` 4.93 |
| Occultation as text | `#E0805F` 5.28 | `#8E3220` 5.56 |

Reader measure: Literata 21 px on 34 px leading, column 33 em = 693 px, **about 64 characters per line**. The prototype measures the characters per line live and prints the figure in the chapter colophon. Above 2200 px wide the size goes to 23 px. Studio: Roboto Serif 20 px on 1.7, 33.5 em, about 60 characters per line, shown live in the status line.

Graph: 5,000 nodes and 17,520 edges in raw WebGL2, bundles on a 2D layer. It measured about 240 fps (p95 4.3 ms) in headless Chromium at 1600×1000 (the tour's fps step). `?n=10000` runs, near and ambient, without console errors.

## 16. Unresolved, honestly

- **Shadows are rectangles.** Every caster is a simple shape (frisket, leaf, shutter), so a page with many separate blocks, such as agent memory, reads as several overlapping cards in shadow. They have a cause and a direction now, but no object is ever shown, only its shadow.
- **The far graph's lamp blows out the field it is held to.** With the lamp on Whiteness at far zoom, its book records and her flames add up to near white; the agents' moons and slits are clearest in the fields the lamp is not on.
- **Spine titles on mid-grey spines** (Moby-Dick) are better but still only about 3:1: neither dark nor pale ink stands far from a grey of that value.
- **Codex's slit is thin.** Its three blades are recognisable as a slit at window scale but are far less present than Claude's moonlight. A wider, more architectural slit would cost legibility at the answer's edges.
- **Day is less developed than night.** It has its own light (window pane, burning point as a hot spot, rays by day, dust in the pane) and its own inks, but it was looked at less and its studio is the plainest frame.
- **Agent memory tags are dense.** Every trail carries its confidence and id at the right edge; with nine hypotheses the labels crowd near the half line.
- **The studio is darker than the reader.** The flame sits beside the paragraph being written; with no caret it rests low in the left margin, and the right of the studio is mostly indigo.
- **Graph rays cross the HUD.** Long rays run under the key and the honesty rule; the HUD has a dark mask but rays still pass behind its text at reduced strength.
- **Agents' answers are composed, not generated.** A summons replays a corpus summons when the agent, passage and quote match. Codex's counts are computed from the corpus. There is no live model.
- Nothing has been checked below 1280 px.

## 17. How to drive

Open `design/directions/12-nocturne/index.html` through the repository's static server, so that `/design/shared/...` resolves. Each route is a hash: `#library #reader #studio #summon #human-memory #agent-memory #discovery #graph`.

- **Everywhere:** `1`–`8` travel to the regions in that order. While typing, use `Alt+1`–`8`. `N` shows the whole night (`Esc` stays where you are). `D` switches between night lamp and day shade, and the choice is remembered. The night-chart in the lower left is clickable.
- **Reader (the desk):**
  - `j` / `k` move the lamp a paragraph at a time; `F` is hyperfocus. The texts on the desk are along the top.
  - Selecting words raises the lamp-stand. `n` writes her note; `c`, `x` or `a` summon Claude Code, Codex or Antigravity. Type the question and press `Enter`.
  - On an open answer, `k` keeps it, `o` contests it, `g` lets it go dark, and `Esc` folds it to a gloss. Click a gloss to reopen it.
- **Summon (`#summon`):** Claude Code's answer on the polar-bear footnote is already in, and after about a second Ines asks Codex to count. Scroll the margin to see both.
- **Studio:**
  - The text is editable.
  - End a paragraph with `@claude …`, `@codex …` or `@antigravity …` and press `Enter`. The status line confirms who will be summoned. Then `k`, `o` or `g` give a verdict, and `Esc` folds the answer.
  - `Ctrl+.` is hyperfocus (or `F` when not typing). `Esc` leaves the text.
- **Library:** move the mouse along the shelf or use `←` / `→` or the wheel to carry the lamp. `Enter` opens a book at the desk, or a manuscript in the studio. The three sort orders are above the shelf.
- **Long exposure:** hover a bead to see it; click it, or use `←` / `→`, to rekindle it.
- **Borrowed light:** `c`, `x` and `a` switch agent; `↑` / `↓` (or `j` / `k`) move through its hypotheses.
- **Burning points:** `←` / `→` move through the 30 discoveries. `k`, `o` and `g` give a verdict, and the rays converge, aberrate or go dark. Click a source to go to it.
- **Open night (graph):** drag to pan, use the wheel or `+` / `−` to zoom, and click to hold the lamp to a thing. `Enter` falls into its page (or, on a grown grain, says which real record is nearest). `A` starts the ambient walk and `Esc` clears. From the desk, `8` enters on the passage being read. URL: `?n=10000&zoom=near&focus=t-moby-dick-42:26`, `?ambient=1&hud=0`.
- **Tour:** `node design/tools/shot.mjs design/directions/12-nocturne/index.html - --steps design/directions/12-nocturne/shots/tour.json`.

---

## 18. Round two

The critique was that this was "a beautiful system that the eye cannot yet see": lit regions a few code values apart, on a ground that read as a dark theme. Round two makes the light overwhelming everywhere except directly behind the words, and makes each idea something you see from across the room rather than something you are told.

### What changed, and why

1. **The ground is a lit plate, not a dark page** (`js/ground.js`). One WebGL2 pass renders a rocked mezzotint plate dyed indigo. The lamp rakes across its burr, so there is relief, penumbra, a warm bounce off the desk and a cold indigo fill. Dust hangs in the beam (`#dust`, 240 motes lit by lamp, flame and burning-point lights). It uses the shared study `design/studies/shaders/common.glsl.js` for noise, blackbody colour and sRGB conversion.
2. **Wells: darkness exactly behind the words.** A mask is built from the DOM, line by line (`Range.getClientRects`), blurred into an umbra, and the light is held off inside it. A well is capped at luminance 0.020 in the light's own hue (`#272727` at worst), so every contrast figure is measured against the brightest a well can ever be. Faded or hidden elements leave no well.
3. **The voices are kinds of light at window scale.** When an agent answers, its light falls on that part of the night and the lamp dims to half: Claude's answer stands in a cold moon with a corona, Codex's between three slit blades with a spectral edge, Antigravity's in phosphor. You can tell who is answering from across the room.
4. **Agent memory is an image.** The table of sparklines became one long exposure per agent (see §9). Kept hypotheses burn with her flame; rejected ones are occulted; the photograph is the record.
5. **Discovery focuses real light.** Each source sends a real ray (a tapering beam on the plate, not a line on top of it) to the burning point, which burns as a hot spot. Kept: the rays meet. Contested: chromatic aberration, so the rays fail to meet. New: cold rays. Dismissed: dark. The line-art is still drawn, but the light is what you see.
6. **The studio is written by a flame.** Ines's own flame stands in the left margin beside the paragraph under the caret. Typing feeds it: it grows and brightens, and it gutters down over a few seconds when she stops. That is the answer to "what is it to write by this light?": the light is hers, it moves with her sentence, and it lasts only as long as she keeps writing.
7. **The graph is the night people leave running** (rewritten, §10): stars with a cross for real records, plain grains for grown ones, bundles by cluster pair, a hub capped at 40 rays with the rest listed, enter from the reading and pull back, fall into a page, ambient captions quoting real records, and the URL parameters.
8. **Day is designed, not inverted.** By day the plate is north light through a window: a pane of brightness falls across it, the wells become shade, the burning point is a hot spot under a lens shade, rays still show, and the dust is in the pane. Every day ink was re-measured (§15).
9. **Type and contrast.** Every readable thing is at least 13 px, and at least 4.5:1 against the worst well. Body text is at least 7:1 in both conditions (the day Antigravity ink moved from `#1F4B3C` 6.86 to `#1B4436` 7.59). Measure stays at 58–72 characters (reader ~64, studio ~60, both reported live).
10. **2560.** The library scales its shelf up to 2.1× and its type up a step; discovery scales its geometry by 1.3 and its type with it; agent memory accounts for the 1.32 zoom. See `shots/11-2560-library.png` and `shots/11b-2560-discovery.png`.

### Transitions with a real in-between

All are interruptible (a second `go` finishes the running animations at once), stay under 900 ms, and become a 150 ms cross-fade under reduced motion.

- **Spine to column** (library → reader or studio, 640 ms): the spine you took keeps its colour and opens out into the reading column's well while the shelf goes dark (`shots/01c`).
- **Entering the graph from the reading** (reader → graph): the graph opens close on the passage you were reading, then pulls back to middle distance (`shots/08b`, `08c`).
- **Falling into a page** (graph → reader or studio, 380 + 480 ms): the camera falls toward the star, the night blurs out, and the page scales up out of it (`shots/08g`, `08h`).
- Travel between regions keeps its true direction, now 440 ms + 170 ms per step, capped at 820 ms.

### The Musts, answered

| Must | Answer |
|---|---|
| Light overwhelming except behind the words | Raked mezzotint plate, penumbra, bounce, dust, warm against cold; capped wells behind every line of text. |
| Ground dyed, not black | Indigo `#10132E` in shadow; lamp-black only inside wells under the lamp. |
| Five kinds of light at window scale | Lamp (book), flame (Ines), moon (Claude), slit (Codex), phosphor (Antigravity) are real lights on the plate when each speaks. |
| Agent memory is an image | Long exposure of hypothesis trails; flames and occultations on them. |
| Discovery focuses real light | Ray lights converge on a burning hot spot; contested rays aberrate and miss. |
| Studio: writing by this light | Her flame beside the paragraph being written, fed by typing. |
| Graph: the night left running | Ambient walk with captions quoting real records; `?ambient=1&hud=0`; 10,000 things. |
| Day as designed as night | North-light window pane, shade wells, day rays and hot spot, day inks at ≥ 7:1 for body. |
| ≥ 13 px and ≥ 4.5:1 | Every font size raised to 13 px; contrast table §15 against the worst well. |
| 2560 | Library and discovery type and geometry scaled. |

Declined: none outright. Partly met: Codex's slit is recognisable but thin, and the day condition, though designed, has had less looking than the night (§16).

### Still weak

See §16: the shadows are plain rectangles; the far graph's lamp blows out the field it is held to; Codex's slit is thin; day is less developed; agent-memory tags are dense; the studio is darker than the reader; graph rays cross the HUD.

### The last pass: shadows with a cause, and a far graph made of light

**Cast shadows** (`js/app.js`, "the cast shadows"). The dark behind words used to hug each line, like a censor's smudge with no cause. Now every block of text lies in the shadow of something standing between its light and the plate. Words that stand close in a column or a row share one object, so there is one silhouette per block, never one per line. Each silhouette is drawn seven times, sliding away from its light and blurring as it goes. The edge is sharp where the object meets the plate and softens with distance, and the whole shadow moves when the light moves: move the lamp along the shelf and the shadows under the shelf swing.
| Light | Object | Shadow |
|---|---|---|
| Lamp, her flame, a burning point | a ruled frisket (the printer's mask) | firm: falls about 54 px, penumbra 3 → 33 px |
| Claude's moon | a pressed leaf, rounded | soft and long: 120 px, penumbra 10 → 100 px |
| Codex's slit | a shutter, square-cornered | hard and short: 22 px, penumbra 1 → 5 px |
| Antigravity's phosphor | almost nothing | a near-contact shadow, 6 px |

Inside the silhouette the plate is held to the same ceiling as before (`#272727`, Y 0.020), so the contrast table in §15 is unchanged; `work/contrast.mjs` was re-run and every row passes.

**The far graph** (`js/graph.js`).
- **Width.** The fields now spread across the whole width to the right of the key. Each field keeps its own shape; only the field centres are spread, by up to 2.4 times horizontally depending on the window.
- **Light.** Far off, each record is seen by the light it gives, so each field's light is made of its own records:
  - her things are small warm flames;
  - Claude's are moon discs with a corona;
  - Codex's are hard horizontal slit-bars with a red and blue spectral edge;
  - Antigravity's are clusters of green grains;
  - the book's own things give no light and are lit only by the lamp.
- **What the light means.** A field's size is its count. Its colour and texture tell you whose it is: Datum, more than half hers, burns warmest; in Mothers and The footnote, where the agents hold one record in six or seven, moons and slits are easy to pick out. The agents hold only about a tenth of the archive, so their light is a minority everywhere, and that is true. Under each name, a line says how many records are hers and how many are the agents'.
- **Bundles.** At far zoom they fall to about a fifth of their strength. They strengthen as you come closer, and a field under the lamp (hovered, or holding the selected thing) shows all of its own bundles at full strength.
- **Honesty.** Every light is a real record's, so the honesty rule stands unchanged.
- **Shots.** `shots/08-graph-far.png` is the first graph shot in `meta.json`.

**Small fixes.**
- The night-chart's label now sits under the chart instead of beside its dot, so it never overprints another point.
- The dates in agent memory's history are on one line (a 158 px column, no wrapping).
- Spine titles choose dark or pale ink from the spine as it is actually lit, measured at the middle of the spine, so the choice changes where the two inks' contrasts cross (luminance 0.176). Titles also reach full strength sooner as the lamp approaches.
- **Dense displays.** The graph's lights and grains are sized in CSS px (`gl_PointSize` × devicePixelRatio), and each ray is drawn again one device pixel over, so the far, near and ambient views look the same at 1× and 2×. The plate, lamp, dust, discovery rays and the other canvases were already in CSS px.
- **Long exposure clears its legend.** The spiral's top, with its year labels, is held at least 36 px below the legend line; where the window is short (1440×900) the spiral shrinks and moves down to fit, so the 2026 ring no longer runs through the legend.
