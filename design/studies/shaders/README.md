# Materials: procedural shader studies for Alexandria

Twenty-two original WebGL2 materials, each with a job in the interface: ground, margin, threshold, provenance, ageing, agent presence or transition. Every study is a self-contained GLSL ES 3.00 module rendered by one small runtime (`runtime.js`, no dependencies, no build step, no network). Open `index.html` for the wall. Click a tile for the stage, which has live controls, the note on meaning, the legibility-safe settings and a usage snippet to copy.

## Embed (three lines)

```js
import { mount } from '/design/studies/shaders/runtime.js';
import paper from '/design/studies/shaders/studies/paper.js';
const m = mount(document.querySelector('canvas'), paper, paper.presets.safe, { frozen: true });
```

`mount(canvas, study, params?, opts?)` returns a handle with `set(key, value)`, `setSeed(n)`, `setPointer(x, y, down)`, `freeze(t?)`, `play()`, `reset()`, `renderNow()`, `readPixels()`, `bench(n)` and `destroy()`. The options are:

- `frozen`: render once, then hold still. A simulation runs its warm-up first. A frozen study costs nothing per frame.
- `time`: the moment to freeze at.
- `seed`: integer seed.
- `shared`: draw through one shared GL context and blit, for walls of many tiles.
- `maxDpr`: DPR cap, default 2.
- `scale`: extra resolution multiplier; `0.5` gives half resolution.
- `fps`: frame-rate cap. `speed`: time scale.
- `autoPointer`: a synthetic wandering pointer.
- `textures`: replace a generated texture with your own canvas, for example the text mask of a rubbing or the specimen of a cyanotype.
- `measure`: GPU timer query.
- `alpha`: create the context with alpha.

Canvases pause when they leave the viewport or the tab is hidden. `prefers-reduced-motion` freezes everything. `load(id)` imports a study by id. `capabilities()` reports float render targets, timer-query support and the renderer.

The conventions every study shares:

- `px` is device pixels with a top-left origin.
- Param `foo` becomes the uniform `uFoo`.
- Colours are hex and arrive as `vec3`.
- Every study has a `seed`, 3–6 named params plus colours, a `safe` preset and a `legible` string stating where it may sit under text.

## URLs

| URL | What it shows |
|---|---|
| `index.html` | The wall. Tiles animate only while visible. `?theme=light` or `?theme=dark` forces a theme; the Day/Night toggle is in the masthead. |
| `index.html#<id>` | The stage: the study fullscreen with its panel. ← and → step through the studies. **F** freezes, **H** hides the chrome, **R** reseeds, **Esc** returns to the wall. |
| `index.html?solo=<id>` | Chrome-free view for screenshots, video and iframes. It also accepts `&p.<param>=v`, `&preset=<name>`, `&seed=n`, `&frozen=1&t=12`, `&bare=1` (no demo text), `&auto=0` (no synthetic pointer), `&warm=n` and `&scale=0.5`. |
| `index.html?bench=1[&only=a,b]` | Benchmarks every study and logs `BENCH {...}` rows (see Performance). |

## Catalogue

Params are listed without their colours; every study also takes colour params, which the panel shows. "Safe" is the preset to use when the material sits near or under reading text. Measured contrasts are listed after the tables.

### Grounds: what a page or a graph stands on

| id | Params | Suggested meaning in Alexandria | Legibility-safe |
|---|---|---|---|
| **paper** | stock (laid / wove / litho stone), tooth, fibre, foxing, deckle | The reading ground. The stock says whose page it is: laid for the library's books, wove for the writer's own manuscript. Foxing is honest age and grows only on what has not been opened in years. | tooth 0.25, fibre 0.2, foxing 0, deckle 0. Costs under 4% of body contrast. |
| **vellum** | side, follicle, veins, cockle, edge, tone | Human Memory, the one store no machine rewrites. Dyed dark, it is the night page of a Black Hours. | follicle 0.35, veins 0.15, cockle 0.3, edge 0. |
| **chart** | scale, interval, hachure, waterline, shoal, drift | Ground for the knowledge graph as a hydrographic chart: clusters are islands and the unread is open water. Every mark is a measurement of the height field. | hachure ≤ 0.5, waterline ≤ 0.4, drift 0. Put labels on the sea. Not for running text. |
| **caustics** | intensity, scale, depth, speed, calm | The graph's ambient sea state. Ray-density caustics are never dot-shaped and never straight, so they cannot be mistaken for nodes or edges. | intensity ≤ 0.45, depth ≥ 0.5, calm ≥ 0.6, speed ≤ 0.5. Under labels only. |
| **nebula** | nebula, stars, twinkle, drift, calm | The dark page behind a star-plate graph, in ochre and oxidised teal rather than "AI purple". Its stars are never brighter than a real node. | nebula ≤ 0.5, stars ≤ 0.6, twinkle 0, calm ≥ 0.6. |

### Impressions: how a voice meets the surface

| id | Params | Suggested meaning | Legibility-safe |
|---|---|---|---|
| **ink** | bleed, wet, age | The person's own hand. A note is wet for the minute after it is written, then dry for years, and it browns (iron-gall) only in Human Memory. | bleed ≤ 0.25, age ≤ 0.5, at ≥ 18 px. Never bleed body text under 16 px. |
| **impression** | mode, split, depth, squash, bite, varnish, margin, light | Provenance as print. The person's words stand in relief; an agent's are bitten out of its own ground. Asphaltum stop-out marks a passage the agents may not touch. | Relief at depth ≤ 0.5, squash ≤ 0.4, from 16 px. White-line needs ≥ 18 px and weight ≥ 500. |
| **engraving** | mode (lines / stipple), pitch, swell, cross, follow, turn, flick, angle, gamma, source | Plates and frontispieces. The Kircher rule for the graph: depth is hatch density, and nothing is blurred. | A plate, not a ground. pitch ≥ 4, swell ≤ 0.8, 24 px gutter. |
| **rubbing** | tamp, wear, crease | Verbatim quotation: white-on-black reversal means "this is exactly what the stone says". | Capitals ≥ 22 px, wear ≤ 0.4, tamp ≥ 0.75 (≈ 14:1). |
| **goldleaf** | shell, burnish, crinkle, wear, height, field | Sealing: an act only a person performs. The glint moves only under the pointer. | ≤ 2% of any reading surface. field 1, crinkle ≤ 0.4, wear ≤ 0.2. |
| **cyanotype** | exposure, bloom, lift, coat | Material that entered by direct contact: an ingested repository, a scanned leaf, a passage pasted whole. | Reversed text at exposure 1 is ≈ 9:1. bloom ≤ 0.3, lift 0. Never put dark text on the blue. |
| **riso** | misregister, screen, grain, density, pull | Two voices on one sheet. Where the writer's ink and an agent's ink coincide, they literally overprint. | misregister ≤ 2 px under 28 px type; pull 0. |

### Screens: how the machine shows its hand

| id | Params | Suggested meaning | Legibility-safe |
|---|---|---|---|
| **dither** | layout (one screen / sampler of all seven), screen (7), cell, levels, angle, contrast, drift, anchor, source | A rendering regime: anything an agent made, or any image quoted from elsewhere, is shown quantised. The sampler preset shows all seven screens side by side. | Never behind body text. cell 2–3, drift 0, levels 2. |
| **signatures** | agent, confidence, ramp, cell, angle | Whose words are these? Claude Code is a Bayer lattice, Codex a ruled line and Antigravity a blue-noise stipple. Coverage is stated confidence, and the number is always printed beside it. | Rules and bars ≥ 24 px from body text. Keep large fields sparse or solid. |
| **moire** | figure, pitch, ratio, angle, weight, reach, reveal, drift | Discovery, drawn by nobody: it is the beat of two readings laid over each other. The same figure marks two agents contesting a claim. | Plate-sized only. weight ≤ 0.35 or reach ≤ 0.3, drift 0. |
| **derez** | age, sweep, depth, focus | An unexamined agent memory losing resolution in octaves and tone in levels. Attention (the pointer) develops it back. Human memory never passes through it. | age ≤ 0.2 leaves body text intact. Keep the plain words one click away. |

### Living margins: things that grow, flow or answer

| id | Params | Suggested meaning | Legibility-safe |
|---|---|---|---|
| **marbling** | pattern (stones / gel-git / nonpareil / French curl / free), comb, sharp, speckle, speed | Endpapers: the threshold between the library and a book, seeded from the work's text so each sheet is unique and stable. Exact invertible ebru, sharp at any size. | Never under text. Frozen, pale palette, speckle ≤ 0.3 behind a title. |
| **watercolour** | brush, load, water, flow, edge (tide-line), granulate, dry, hue | The highlight that is not a yellow bar. It is wet while the thought is new and dries, edge first, into a permanent stain. Paintable. | load ≤ 0.35 with pale pigments. Let it dry (or mount frozen) before it sits under reading. |
| **reaction** | feed, kill, scale, reach | A discovery taking hold: Gray-Scott growth from the initial letter illuminates the margin, and a mask keeps it out of the text block. | The text block is flat by construction (12.4:1). reach ≤ 0.6; freeze once grown. |
| **physarum** | appetite, sensor, reach, memory, deposit, gain | An agent reading toward your notes. Slime-mould agents leave the fore-edge and network between the reader's annotations. | The text block is masked with a 1.5 em moat. gain ≤ 0.6. |
| **bioluminescence** | sensitivity, persistence, turbulence, radius, density, bloom, idle | Agent presence without a spinner: water that flashes where it is sheared, tires and recovers. | Night grounds only. density ≤ 0.5, bloom ≤ 0.3, idle 0 (≥ 12:1 at rest). |
| **radiolarian** | form (radiolarian / centric diatom / plate of seven), pores, poreSize, shells, spines, length, morph, glow ("scatter"), iris, drift | Node form-grammar for a dark-field graph: pores from passages, shells from drafts and spines from citations, so similar works look alike before a label is read. | A figure, not a ground. At 24–64 px: shells ≤ 2, pores ≤ 120, glow ≤ 0.8. Silica on the field is ≈ 15:1. |

Every study also has named presets (for example *old sheet*, *black hours*, *a century on*, *Claude bar 0.62*, *two screens disagree*, *one sheet: nonpareil*, *plate of seven*, *Müller's law*, *sampler (all seven)*), listed in the panel.

### Measured contrast under text

These were measured by reading back the demo text region and comparing glyph ink with the surrounding ground pixel by pixel, at the safe preset, in headless Edge.

| Study | Mean | 1st percentile | Notes |
|---|---|---|---|
| paper | 13.4:1 | 12.8:1 | Worst single pixel 7.1:1. |
| vellum | 11.1:1 | 10.2:1 | |
| nebula | 11.7:1 | 10.0:1 | The worst pixel (2.4:1) is a decorative star under a glyph. |
| caustics | 10.5:1 | 7.6:1 | The default preset gave only 2.0:1 at the 1st percentile, so the reading demo now applies `safe` (see Changes). |
| reaction | 12.4:1 | n/a | The text block is masked, so this is ink on flat ground. |

## Performance

**How it was measured.** `index.html?bench=1` mounts each study bare at a 1600×1000 CSS window, DPR capped at 1, with the synthetic pointer on so the simulations are busy. It then records:

1. **GPU ms per frame** from `EXT_disjoint_timer_query_webgl2` (available here). It covers the median and 95th percentile of the last 60 frames, with simulation steps included.
2. **Wall-clock ms per frame at 1×**: 40 frames drawn back to back and forced to completion with a 1-px `readPixels`. The cost is the slope between two run lengths, which removes the fixed readback cost.
3. The same figure at **2× linear resolution** (3200×2000 device px, four times the pixels). This approximates a 1600×1000 window on a DPR-2 laptop panel.

**On what.** Headless Microsoft Edge (Chromium/ANGLE on D3D11) on an **NVIDIA RTX 6000 Ada desktop GPU**. **No laptop GPU was available.** The laptop figures below are an extrapolation, not a measurement.

| Study | GPU p50 (ms) | GPU p95 | Wall 1× | Wall 4× px | Sim |
|---|---|---|---|---|---|
| paper | 0.13 | 0.14 | 0.15 | 0.72 | |
| vellum | 0.22 | 0.23 | 0.29 | 1.59 | |
| chart | 0.22 | 0.23 | 0.58 | 1.43 | |
| caustics | 0.05 | 0.05 | 0.08 | 0.39 | |
| nebula | 0.16 | 0.16 | 0.19 | 0.86 | |
| ink | 0.08 | 0.09 | 0.18 | 0.71 | |
| impression | 0.16 | 0.16 | 0.27 | 1.08 | |
| engraving | 0.03 | 0.03 | 0.11 | 0.32 | |
| rubbing | 0.23 | 0.23 | 0.45 | 1.69 | |
| goldleaf | 0.14 | 0.15 | 0.28 | 0.90 | |
| cyanotype | 0.12 | 0.13 | 0.16 | 0.70 | |
| riso | 0.15 | 0.16 | 0.33 | 1.09 | |
| dither | 0.04 | 0.04 | 0.11 | 0.33 | |
| signatures | 0.01 | 0.01 | 0.01 | 0.04 | |
| moire | 0.03 | 0.03 | 0.03 | 0.18 | |
| derez | 0.03 | 0.03 | 0.02 | 0.14 | |
| marbling | 0.09 | 0.10 | 0.22 | 0.64 | |
| watercolour | 0.29 | 0.30 | 0.51 | 1.79 | 3 steps/frame, half-res RGBA16F |
| reaction | 0.16 | 0.17 | 0.37 | 0.42 | 12 steps/frame, half-res RGBA16F |
| physarum | 0.18 | 0.20 | 0.28 | 0.39 | 2 steps/frame, agents RGBA32F + half-res trail |
| bioluminescence | 0.08 | 0.08 | 0.13 | 0.32 | 1 step/frame, half-res RGBA16F |
| radiolarian | 0.21 | 0.21 | 0.43 | 1.95 | |

**What this means for a laptop.** On this GPU the most expensive study costs under 2% of a 60 fps frame (0.3 ms), and under 12% at four times the pixels (1.95 ms). A discrete laptop GPU (RTX 3050/4050 class) has roughly 10–15× less fill rate and bandwidth. That puts every study at about 0.5–4.5 ms at 1600×1000 on DPR 1, which is comfortably 60 fps. An integrated GPU (Iris Xe, Radeon 680M, Apple M1) is about 15–40× slower than this card:

- At DPR 1, the estimate is 2–12 ms for the heaviest five (radiolarian, watercolour, rubbing, vellum, chart). They should hold 60 fps, but that is not measured.
- At DPR 2, those five could exceed the frame budget. Mount them frozen (most grounds should be frozen anyway), or with `scale: 0.5` or `maxDpr: 1.5`.

The light studies (signatures, moire, derez, engraving, dither, caustics) stay cheap at any DPR. The wall caps its tiles at DPR 1.5 and 40 fps, and only visible tiles draw. The stage shows a live GPU readout for the open study.

## Files

- `runtime.js`: mount, the shared context, ping-pong buffers, pause when offscreen, frozen mode, timer queries, bench.
- `common.glsl.js`: shared GLSL: PCG hashes, value, gradient and 3D noise, fbm, Worley (F1/F2/id), Bayer, sRGB↔linear, `overprint`, `deband`, `aastep`.
- `textures.js`: void-and-cluster blue noise, the reading passages (Melville, Browne, Augustine, Plato, Emerson, Dante), and the typesetter for text masks.
- `studies/*.js`: one module per study; `studies/index.js` sets the order and groups.
- `index.html`, `gallery.css`, `gallery.js`: the wall, the stage, solo and bench.
- `meta.json`: the catalogue for the design index.
- `shots/<id>.png` for all 22 studies, plus these extras:
  - `radiolarian-plate.png`, `dither-sampler.png`, `marbling-nonpareil.png`;
  - `wall-light.png`, `wall-dark.png`;
  - `stage-radiolarian.png`, `stage-paper.png`.
- `shots/*.webm`: six-second videos of marbling, radiolarian (plate of seven), reaction, physarum, bioluminescence (driven by pointer drags) and caustics.

## Known issues

- **Nothing has been measured on a laptop GPU.** The performance figures come from a desktop RTX 6000 Ada, and the laptop numbers are extrapolated.
- **Watercolour is the weakest study.** Strokes still read slightly tube-like. A faint lighter band remains just inside a drying edge, and overlapping pigments mix toward grey-lilac rather than glazing cleanly. The edge, granulation and bloom behaviour is right; the brush is not yet a brush.
- **Bioluminescence** fills a fast stroke as a fairly uniform veil rather than breaking into filaments. Translucent sheets do appear where the water shears twice.
- **Cyanotype:** the dry-brush edge fingers are a little regular, like a comb, at some seeds.
- **Impression:** the asphaltum varnish band is convincing at full size but reads as a brown smear in small tiles.
- **Marbling** at its default timeline shows only the first drops for the first few seconds. Shots and videos use `&t=` to show a finished sheet. On the wall, the programme plays from the start.
- **Physarum** wants RGBA32F render targets for its agent positions. The runtime steps formats down from RGBA32F to RGBA16F to RGBA8 when an extension is missing. At RGBA16F the agents lose sub-pixel precision; at RGBA8 the simulations would be badly quantised. This has not been tested on a device without float render targets.
- Timer queries are often disabled in browsers for security. Without them the stage shows CPU submit time and points at `?bench=1`, whose wall-clock figures need no extension.

## Changes since handoff

The previous designer built the runtime, the gallery, the shared GLSL and texture code, and 22 studies. I kept all of it, including the API, the URL scheme, the wall design and the study order. The changes below follow from reviewing each study at full size.

**Runtime and gallery**
- `study.autoLift` and `study.autoPhase` control the duty cycle of the synthetic pointer, so a painted study (watercolour) is not pressed most of the time. Setting `study.autoPointer: false` opts a study out of it. Moiré uses this so its composition stays centred unless a real pointer is present.
- `study.demo.preset` applies a named preset whenever the reading demo text is overlaid. Caustics uses its `safe` preset: the default preset measured only 2.0:1 at the 1st percentile under text, and with `safe` it measures 7.6:1.
- The reading-demo measure no longer indents its first line (`text-indent: 0`). The indent pushed the first line of the measure out of alignment.

**Radiolarian (rewritten)**
- **Lattice:** the pores are now a spherical Fibonacci set, found per pixel by closed-form inverse mapping (Keinert et al. 2015). The sphere turns in 3D without a seam, and the pore count is continuous, so `morph` re-divides pores into a seeded relative instead of cross-fading.
- **Look:**
  - dark-field compositing: glass is visible only where it scatters, and the far wall shows through;
  - tapered SDF spines with small thorns;
  - an analytic pixel size instead of `fwidth`, which removed seams between cells.
- **New forms:** a centric diatom, and a "plate of seven" that alternates radiolaria and diatoms.
- **New presets:** Müller's law, amber, and on paper (negative).

**Watercolour**
- **Pigment physics:**
  - wet edges are pinned, so water does not creep into dry paper;
  - pigment diffusion is masked to wet neighbours, which removed the pale band inside edges;
  - washes start with hard edges.
- **Paper:** the felt tooth is now noise, replacing the Worley tooth that granulated like reptile skin.
- **Brush:** dry-brush deposit at speed, and pressure from speed.
- **Edge:** reconstructed at full resolution, with a new `edge` (tide-line) param.

**Ink and impression**
- Ink now absorbs by Beer–Lambert law instead of linear overprint, so dense strokes reach true black-brown instead of grey.
- The ink body is denser. Feathering runs along sparse, longer fibres. The defaults are age 0.3 and a darker iron-gall ink.
- Impression uses the same absorption for its relief ink. Its stop-out varnish is now an asphaltum band brushed over the attribution line, with a pooled rim.

**Engraving (fragment shader rewritten)**
- **Subject:** the built-in subject is now a Kircher-like frontispiece:
  - a sky of concentric rings and rays;
  - a receding floor;
  - a spinning globe with parallels, meridians and land.
- **Hatching:** each form carries its own phase field, so lines follow the form. Lines resolve to their mean tone below about 2 px instead of aliasing, and flicks appear in the lights.
- **Params:** new `turn` param; default pitch 5.5.

**Rubbing**
- Pits and spalls are rarer and more ragged, and cracks are hairlines.
- Pad loading follows the tamping, so the ground reads as dabbed rather than sprayed.

**Bioluminescence**
- Turbulence now rotates the velocity instead of adding curl noise, which used to run away.
- The stimulus is shear only and graded, so a stroke leaves translucent veils instead of flat filled bands. New `turbulence` param.

**Dither**
- New `layout` param and *sampler (all seven)* preset. The sampler shows all seven screens side by side, each column recentred on the subject, with a tone ramp and IBM Plex Mono labels.

**Cyanotype**
- The brushed coating edge has dry-brush bristle fingers.

**Studies left unchanged**

Paper, vellum, chart, nebula, goldleaf, riso, signatures, derez, marbling, reaction and physarum were reviewed and kept as handed over.
