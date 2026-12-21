# 01 — Nous Research and the lineage of computational texture

*Research dossier for the Alexandria design exploration. Written 14 December 2026.*

The purpose of this document is to let a frontend designer **apply the principles** of dithered, pixel and 1-bit graphic design to Alexandria. It is not a guide to copying the Nous brand. Section 1 anatomises Nous, section 2 traces the lineage, section 3 is a tested technique cookbook, section 4 covers colour, and section 5 applies all of it to Alexandria.

**How claims are marked**

| Mark | Meaning |
|---|---|
| **[css]** | Read directly from the live CSS or JS of nousresearch.com, hermesagent.com or portal.nousresearch.com on 14 Dec 2026 |
| **[asset]** | Seen by opening the image asset the site serves |
| **[booklet]** | Stated or shown in the *Nous Research Official Branding Booklet*, first edition, dated 5 Feb 2024 (a 14-page PDF linked from the site's `llms.txt`) |
| **[inferred]** | My reading of the evidence; not stated by Nous |
| **[unverified]** | From general knowledge or third-party summaries; not checked against a primary page in this session |

All code in section 3 was run before being written down: the JavaScript in Node, the shaders, SVG filters and CSS in headless Edge at device-pixel ratios 1, 1.25, 1.5 and 2. The one exception is the `.bit` font rule in 3.9, because no pixel font is vendored yet. The harness is in `design/research/_scratch/01-nous/` (`test.html`, `test2.html`, `t.mjs`).

---

## 1. Nous's visual identity, anatomised

### 1.1 The short version

Nous looks like a photocopied zine made by people who also read the classics. Almost everything is **two values**: black and white in 2024, electric blue and white in 2026. Photographs, anime drawings, classical sculpture and old engravings are all pushed through the same 1-bit grinder, so wildly different source material ends up as one family. Type is plain and slightly "wrong" (typewriter Courier, a bitmap serif). The copy is a manifesto. Other AI labs sell calm; Nous sells a cause.

There are two distinct eras, and the difference between them is instructive.

### 1.2 Era A: the 2024 branding booklet [booklet]

- **Credit.** The cover reads "Produced by JOHN GALT in −4.381106710468072, 54.83885212231762, Silhouette Island, Seychelles Ocean, Nous Forward Operations Base 7DELTA, February 5th, 2024, First Edition". The last page says "reach out to John Galt for all things design". "John Galt" is the hero of *Atlas Shrugged*, so this is presumably a pseudonym. **The designer's real identity, and any outside studio, are unverified.** Several searches found no credit, interview or case study.
- **Palette.** Pure black on pure white for 12 of 14 pages. One page, "The Blues of Nous", shows 20 swatches of steel and cyan blue and three photographs tinted in a single blue, like cyanotypes. Values sampled from the page's JPEG, so approximate: `#001027 #03182b #013147 #003b55 #013e5a #004e6d #005177 #00668e #00709e #01779b #2083ad #3d90ba #74a9c9 #7ba9ca #8db5cf #a5c5de #87d3f7 #b6e6fd #c3daec #d3dfeb`.
- **Typefaces.** Three, each with its own page:
  - **Courier New**, "the lead font at Nous Research", "sometimes replaced with the in-house font known as Courier Nous". Logotype lines are labelled "Courier Pro Bold", "Courier Pro Reg" and "Courier Nous Prototype".
  - **Helvetica.**
  - **Mondwest**, "for when you want to change things up". This is a bitmap serif: old-style letterforms drawn on a coarse pixel grid. It is a Pangram Pangram release; third-party directories date it 2020 and credit Steve Marchal [unverified].
- **Logotype.** "NOUS" in a very tall condensed serif whose curves are visibly stair-stepped, as if a small bitmap had been enlarged. The booklet calls it "stylized branding". The typeface is unidentified.
- **The Nous Girl.** A mascot drawn in flat black ink with no greys: bob haircut, headband, a 1960s–70s shōjo-manga face. She sits under a swelling poster-style "NOUS" inside a rounded badge.
- **The sun logo.** The wordmark over a white disc whose edge dissolves into scattered grain, like spray paint or a bad photocopy.
- **Mock interfaces.** A "Nous-Hermes" window copies early Macintosh paint software exactly: striped title bar, tool palette with lasso, marquee, spray can and paint bucket, a pattern strip. Inside it is a glass sphere rendered in ordered dither. A "Nous Forge" node editor uses noise-filled dark nodes and hard offset shadows.
- **Captions as provenance.** A T-shirt design is captioned "SEED: 2226809351 / OUTPUT 288". An index layout repeats "OUTPUT 96 / SEED: 3573860127". The generated origin of the picture is printed on the picture.
- **Ephemera.** An embroidered mission patch ("Operation Subnet 6"), and a CD jewel case for "Nous Hermes 2 Mixtral 8x7B" with a manga warrior and a barcode.
- **Voice.** Every page is footed "TOWARDS SELF-IMPROVEMENT". The design manifesto, set in capitals: "Nous works for the decentralization of good design practice and overall good taste… Technology does not have to be ugly… There will come a day where we can print Rome. *But you'll always have to want it, in order for it to happen.*"
- **Layout habits.** Letter-size pages with a huge empty top-left. Courier is force-justified, so the uneven word gaps become a texture of their own. Rules are rows of hyphens. The final page prints the cover mirrored, as if showing through thin paper, with "THANK YOU FOR VIEWING" stamped across it.

### 1.3 Era B: the December 2026 websites

**Palette [css].** The brand blue is `--hermes-color-blue: #0000f2`, and white is `#f2f2f2`. The full hue set is built from only three channel values, `00`, `79` and `f2`:

| red | orange | yellow | neon | green | cyan | blue | indigo | magenta | pink |
|---|---|---|---|---|---|---|---|---|---|
| `#f20000` | `#f27900` | `#f2f200` | `#79f200` | `#00f279` | `#00f2f2` | `#0000f2` | `#7900f2` | `#f200f2` | `#f20079` |

Plus a neutral `#616191`. Every lighter or darker tone is derived with `color-mix()` against pure white or black at fixed steps of 2, 5, 10, 20, 40, 60, 80, 90 and 98 %. A light "document" theme overrides this with paper `#fdfdfd`, ink `#1a1a1a`, accent `#0847c4`, muted `#4a4a4a` and hairline `#8a8a8a`. An acid yellow `#edff45` appears as an accent fallback.

The colour system is itself quantised: the palette is a coarse cube, and peak white shares its channel value (`f2`) with every hue. That reading is mine [inferred]; the numbers are verified.

**Typefaces [css].**
- **Mona Sans** (GitHub's variable family), loaded in Condensed, normal and Extended widths (`font-stretch: 75%–125%`). It carries body text and labels. In the marketing scope the variable named `--font-mono` points to Mona Sans *Condensed*, which is not a monospace.
- **Oswald** for headings, at weight 300 with tracking −0.04em; the wordmark is tracked −0.08em.
- **Aeonik Fono Pro** for metadata. The font-face family is literally named "Aeonik Fono Pro TRIAL".
- A face named **"Collapse"** is referenced as a display option, and **EB Garamond** is declared on hermesagent.com. I could not find where either is used.
- `text-transform: uppercase` appears 42 times in the homepage CSS, usually with `letter-spacing: .1em`.

Courier and Mondwest are gone from the web CSS. The typewriter survives only in spirit.

**Texture: what is live and what is baked [css].**

| Technique | How it is made | Where |
|---|---|---|
| Dithered pictures | Dithered offline, shipped as ordinary WebP files | Hero and mission images, footer |
| `.dither` checkerboard | `background: repeating-conic-gradient(currentColor 0% 25%, #0000 0% 50%) 0 0/2px 2px` | Utility class; also the portal shell at `opacity: .08` with `mix-blend-mode: color-burn` |
| Speckle overlay `.hw-noise` | Inline SVG: `feTurbulence` (`fractalNoise`, `baseFrequency .72`, 4 octaves) made into hard specks by a `feColorMatrix` whose alpha row is `1 1 1 0 -1.55`; tiled at 12.8rem, blended `plus-lighter` | Over images, which are dimmed to `brightness(.6)` underneath |
| Film grain | A fixed full-viewport WebGL canvas at `opacity: 0.02`. A hash function gives each device pixel a random value; 25 % of pixels are lit in `#eaeaea`. It is drawn once per resize, not animated | Whole page |
| Animated artwork | A three.js fragment shader re-samples the still footer image so that bright specks fall in 6-pixel columns and wisps peel off a hand, then fades the lower part into `vec3(0, 0, 242/255)`. Antialiasing is off, `powerPreference` is `low-power`, and the canvas is hidden when the user prefers reduced motion | Footer |

The most important fact here is that **the dither is baked**. Nous does not compute its signature look in the browser. Only the grain, the checkerboard and the sparkles are live.

**What kind of dithering? [asset, inferred]** No single algorithm. Looking at the served images:

| Image | Subject | Treatment |
|---|---|---|
| `mission-header.webp` | Anime eyes over two beige 1980s computers, palm trees, cloud, four-point sparkles, fragments of window chrome | White on black, 1-bit. A regular dot lattice: ordered dither, about 2–3 px cells |
| `mission-duo-1.webp` | A classical sculpted head with curled hair | Horizontal line screen (scanlines whose thickness carries the tone) plus stray specks |
| `mission-duo-2.webp` | A face in profile with radiating lines and a sphere, like an old engraving | Scanline and dot-mask texture, as if photographed off a CRT. Tiny spectrum-coloured bars on the frame |
| `mission-duo-3.webp` | A figure climbing stairs to a radiant orb, star-chart tiles, mountains | Random-grain threshold with horizontal glitch bands. Thin red, yellow and blue segments along the frame |
| `footer-field.webp` | A hand holding a glowing orb | Duotone: `#0000f2` and white, fine random grain, blocky glitch debris |
| `announcements/default.webp` | A girl wired to a mass of machines, 1980s OVA style | Clean black ink, not dithered |

So the constant is not the algorithm. It is **two values, visible grain, and one ink colour per picture**.

**Layout and motion [css].**
- The page is scaled like a poster. A custom unit `--u` equals `100vw / 2360`, and most measurements are multiples of it, so the composition keeps its proportions at any window size.
- A thin frame (3–5 px) runs round the viewport, with a slow 42-second "bloom" animation. In the portal screenshot it is the brand blue.
- Corners are square or nearly so: `border-radius` is mostly `0`, `3px` or a small token.
- Section labels borrow code syntax: `// OVERVIEW`, `#1`, `⌘K`.
- Blur appears mainly as a transition: hero and footer blur by up to 10 px, driven by scroll progress.
- Small motions are stepped: a `blink` keyframe on `step-end`, and a "marching ants" background.

**Voice [css, text read from the page].** "The Internet's Own AI." "Elevate your soul.md." "Terminal Velocity." "Leading the American Open Source Movement." "Advancing Human Rights and Freedoms." The seal's alt text is "Nous girl seal: Rebellion to tyrants is obedience to God." Short declaratives, puns that assume you know the file formats, and civic grandeur with no hedging.

**Product UI versus marketing [asset].** I saw the product only through the marketing site's own screenshot of Nous Portal, so treat this as partial. The product keeps the two-value discipline but drains the imagery: a flat `#fdfdfd` sheet, all text in blue, light condensed headings at very large size, uppercase micro-labels, rectangular buttons, a ghosted giant "NOUS PORTAL" behind the content, and dithered duotone pictures confined to bordered panels. The terminal product is shown as blue ASCII art on a pale ground. Marketing is a full-bleed tableau; product is a ruled form with a few plates.

**Not assessed.** psyche.network did not respond. worldsim.nousresearch.com returned only an app shell. Nous Chat and Forge were not reachable as live products; Forge appears only as a 2024 mock-up.

### 1.4 Why it feels unlike other AI labs [inferred]

1. **It has enemies.** The copy names an opponent ("gatekeepers", "clandestine labs"). Most labs write as if nobody disagrees with them.
2. **It mixes registers that are normally kept apart**: imageboard anime, Greek sculpture, alchemical engraving, Mac paint software, military patches. The 1-bit treatment is what lets them share a page.
3. **It shows its seams.** Seeds, output numbers, coordinates, "trial" fonts, stair-stepped letter edges. The roughness reads as honesty.
4. **Colour is a flag, not a mood.** One primary at full strength, no gradient between hues.
5. **It is cheap on purpose.** Courier and Helvetica are free with every computer. The 2024 manifesto says good taste can be "spread"; the type choice proves the point.

### 1.5 What transfers

- Decide the **bit depth** first. Unity comes from the number of values, not from the style of the drawings.
- **Bake** what can be baked; compute live only what must respond.
- Let **one saturated ink** replace black for a whole surface, rather than adding accents to a grey design.
- **Print the provenance on the artefact.** For Alexandria this is close to the whole brief.
- Keep the body text ordinary. Nous's oddness is all in display type and imagery.

---

## 2. The lineage

Dithering is older than computers. An engraver's cross-hatching, a mezzotint's rocked ground, a lithographer's stipple and a newspaper halftone all solve the same problem: making tones from ink that is either there or not. Kircher's plates and Haeckel's lithographs, already on Alexandria's reference list, are analogue dithers. The computational lineage starts when the rule for placing the marks is written down.

Entries marked † rest on general knowledge, not on a page read in this session.

| Who / what | What they did | The transferable principle |
|---|---|---|
| **Engraving, mezzotint, stipple** † | Tone from line density and direction | The *direction* of a hatch can carry meaning (form, material) independent of its density. |
| **Ben-Day dots and newspaper halftone** † | Mechanical screens at fixed angles | A visible screen says "this is a reproduction". Use it for quoted material. |
| **Knowlton & Harmon, *Studies in Perception I* (Bell Labs, 1966)** † | A photograph rebuilt from small symbols | An image can be legible at a distance and textual up close: two readings at two scales. |
| **Vera Molnár, Manfred Mohr, Frieder Nake, Georg Nees** † | Plotter drawings from rules plus controlled randomness | State the rule, then vary one parameter. Series beat single images. |
| **Wim Crouwel, *New Alphabet* (1967)** † | Letters redrawn for the coarse CRT grid | Design *for* the constraint and say so, instead of hiding it. |
| **Bill Atkinson: MacPaint, HyperCard, Atkinson dither** | A diffusion kernel that passes on only 6/8 of the error, giving clean whites and deep blacks | Throwing information away on purpose can raise perceived contrast. Lossy can be better. |
| **Susan Kare** | Macintosh icons and fonts on a 32 × 32 grid, black and white only | Every pixel is a decision. A tiny grid forces metaphor over illustration. |
| **Zuzana Licko / Emigre (1985)** † | Bitmap typefaces (Oakland, Emperor) drawn natively for the Mac | Coarse type can be a typeface in its own right, not a degraded copy of a fine one. |
| **April Greiman, *Does It Make Sense?* (1986)** † | Poster-size digital collage with the pixels left showing | Scale a low-resolution thing up until its grain becomes architecture. |
| **Muriel Cooper and the MIT Visible Language Workshop** | "Information Landscapes" (TED5, 1994): type layered in navigable depth, with Ishizaki, Small and Strausfeld | Electronic type is "malleable". Focus, size and depth are information, not decoration. |
| **John Maeda** † | *Design By Numbers*, reactive graphics | Graphic form can be a function of input. The program is the design. |
| **Game Boy (four greens), PC-98 (16 colours at 640 × 400)** † | Rich art from tiny fixed palettes | A small palette plus dithering gives a signature no gradient can. |
| **ASCII, ANSI and teletext art** † | Pictures from character cells | The text grid is already a display. Texture can be *typed*. |
| **Mark Ferrari** † | Colour-cycling pixel landscapes | Motion can come from changing the palette, leaving every pixel in place. |
| **Punk zines, photocopy art, risograph** † | Hard threshold, toner dropout, two spot inks | Degradation records handling. Overprinting two inks yields a free third colour. |
| **Lucas Pope, *Return of the Obra Dinn*** | 1-bit 3D; about 100 hours spent making the dither hold still (see 3.10) | The texture must be *stable under motion* or it hurts. Most effort goes into what nobody notices. |
| **Rune Skovbo Johansen, surface-stable fractal dithering** | Dots that stick to surfaces yet keep constant screen size across zoom | Pattern scale can snap in octaves, so zooming never makes dots swim or swell. |
| **Low←tech Magazine solar site** (design: Marie Otsuka and others) | Dithered images, tinted in the browser, to cut energy; battery level shown as the page background | The designer's stated aim was "to call to attention this act of compression". Texture can be evidence of a real cost. |
| **Teenage Engineering** † | Instruments with tiny pictographic displays | Give each function one small, exact pictogram and no chrome. |
| **Panic Playdate** † | A 400 × 240 1-bit handheld | One bit is enough for a whole product if every asset is made for it. |
| **Hundred Rabbits** † | 1-bit tools built for low power and longevity | Low fidelity is also durability: files that will open in fifty years. |
| ***Redaction* typeface** (Jeremy Mickel, creative direction Forest Young, for Titus Kaphar and Reginald Dwayne Betts; OFL 1.1) | A serif issued in seven grades of increasing degradation (the coarser grades are pixelated; exact grade numbers unverified) | Degradation as a typographic *axis*: the same words at different fidelities. |
| **Departure Mono** (Helena Zhang; OFL), **Geist Pixel** (Vercel; OFL 1.1), **PP Mondwest / NeueBit** (Pangram Pangram) | Contemporary pixel typefaces as vector fonts | Pixel type is now ordinary webfont technology, with a native grid (11 px for Departure Mono). |
| **Zach Lieberman, Casey Reas, Ryoji Ikeda, Kim Asendorf** † | Daily code sketches; Processing; data as black-and-white barcode fields; pixel sorting | Treat the screen as a material with its own grain. Keep making small studies. |

Two further resources worth knowing †: the **Lospec** palette archive, and Surma's essay **"Ditherpunk"**, the best single technical overview.

---

## 3. Technique cookbook for the web (2026)

### 3.1 Four rules before any code

1. **Dither in linear light.** sRGB values are not proportional to light. A 50 % checkerboard of black and white emits half the light of white, which matches sRGB grey `#bcbcbc`, not `#808080`. Convert to linear before thresholding or tones will come out too light.
2. **Work in device pixels.** A dither cell must cover a whole number of physical pixels. On Windows, scale factors of 125 % and 150 % are common, so `1px` in CSS is often 1.25 or 1.5 physical pixels.
3. **Anchor the pattern to the content**, not to the screen (see 3.10).
4. **Use one tonal scale.** Pick a small set of densities (for example 0, ⅛, ¼, ½, ¾, 1) and use them everywhere, as you would a type scale.

### 3.2 Ordered dithering: the Bayer matrices

Each pixel is compared with a threshold taken from a small repeating matrix. It is cheap, needs no neighbours, runs in a shader, and gives the regular cross-hatch look.

```
4 x 4  (divide by 16)        8 x 8  (divide by 64)
 0  8  2 10                   0 32  8 40  2 34 10 42
12  4 14  6                  48 16 56 24 50 18 58 26
 3 11  1  9                  12 44  4 36 14 46  6 38
15  7 13  5                  60 28 52 20 62 30 54 22
                              3 35 11 43  1 33  9 41
                             51 19 59 27 49 17 57 25
                             15 47  7 39 13 45  5 37
                             63 31 55 23 61 29 53 21
```

Use `(value + 0.5) / N²` as the threshold so that black stays black and white stays white. The generator:

```js
// Bayer matrix of size 2^n (n = 2 -> 4x4, n = 3 -> 8x8), values 0 .. 4^n - 1
function bayer(n) {
  let m = [[0]];
  for (let i = 0; i < n; i++) {
    const s = m.length, r = Array.from({ length: s * 2 }, () => new Array(s * 2));
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const v = 4 * m[y][x];
      r[y][x] = v; r[y][x + s] = v + 2; r[y + s][x] = v + 3; r[y + s][x + s] = v + 1;
    }
    m = r;
  }
  return m;
}
```

### 3.3 Blue-noise dithering

A blue-noise threshold map has no low-frequency clumps and no visible grid. It looks like fine stipple, survives scaling and video compression better than Bayer, and is what *Obra Dinn* uses for most surfaces. The reference method is Robert Ulichney's void-and-cluster (1993). The version below is a simplified greedy form of it: each new point goes into the emptiest spot. It tiles, and in testing its low-frequency energy was about 80 times lower than white noise. A 64 × 64 map takes about 30 ms.

```js
// Tiling blue-noise threshold map. Returns Float32Array(n*n) of ranks in [0, 1).
function blueNoise(n = 64, sigma = 1.9, seed = 1) {
  const N = n * n, rank = new Float32Array(N).fill(-1), energy = new Float32Array(N);
  let s = seed >>> 0; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < N; i++) energy[i] = rnd() * 1e-6;          // breaks ties
  const R = Math.ceil(sigma * 4), kern = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++)
    kern.push([dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))]);
  let next = Math.floor(rnd() * N);
  for (let r = 0; r < N; r++) {
    rank[next] = r / N;
    const px = next % n, py = (next / n) | 0;
    for (const [dx, dy, k] of kern) energy[((py + dy + n) % n) * n + ((px + dx + n) % n)] += k;
    let best = Infinity;
    for (let i = 0; i < N; i++) if (rank[i] < 0 && energy[i] < best) { best = energy[i]; next = i; }
  }
  return rank;
}
```

Generate it once at start-up and upload it as an `R8` texture with `NEAREST` filtering and `REPEAT` wrapping. Nothing needs to be downloaded.

### 3.4 Error diffusion: Floyd–Steinberg, Atkinson and friends

Each pixel is rounded to black or white and its rounding error is pushed onto neighbours not yet visited. `*` is the current pixel.

```
Floyd-Steinberg (/16)    Atkinson (/8)         Jarvis-Judice-Ninke (/48)    Sierra Lite (/4)
    .  *  7                 .  *  1  1               .  .  *  7  5               .  *  2
    3  5  1                 1  1  1  .               3  5  7  5  3               1  1  .
                            .  1  .  .               1  3  5  3  1
```

Atkinson's weights sum to 6/8, so a quarter of the error is discarded. Highlights and shadows clip to clean white and black: the early-Macintosh look.

```js
const KERNELS = {
  floydSteinberg: { div: 16, k: [[1,0,7], [-1,1,3], [0,1,5], [1,1,1]] },
  atkinson:       { div: 8,  k: [[1,0,1], [2,0,1], [-1,1,1], [0,1,1], [1,1,1], [0,2,1]] },
  jarvis:         { div: 48, k: [[1,0,7],[2,0,5],[-2,1,3],[-1,1,5],[0,1,7],[1,1,5],[2,1,3],
                                 [-2,2,1],[-1,2,3],[0,2,5],[1,2,3],[2,2,1]] },
  sierraLite:     { div: 4,  k: [[1,0,2], [-1,1,1], [0,1,1]] },
};
// lum: Float32Array of LINEAR luminance 0..1 (length w*h). Returns Uint8Array, 1 = white.
function errorDiffuse(lum, w, h, kernel = KERNELS.atkinson, serpentine = true) {
  const buf = Float32Array.from(lum), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const rev = serpentine && (y & 1), dx = rev ? -1 : 1;
    for (let x = rev ? w - 1 : 0; x >= 0 && x < w; x += dx) {
      const i = y * w + x, on = buf[i] >= 0.5 ? 1 : 0, err = (buf[i] - on) / kernel.div;
      out[i] = on;
      for (const [kx, ky, kw] of kernel.k) {
        const xx = x + kx * dx, yy = y + ky;
        if (xx >= 0 && xx < w && yy < h) buf[yy * w + xx] += err * kw;
      }
    }
  }
  return out;
}
const srgbToLinear = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
// luminance = 0.2126 R + 0.7152 G + 0.0722 B, on linear channels
```

Error diffusion is **sequential**: each pixel depends on the ones before it. It cannot run in a fragment shader, and changing one input pixel reshuffles everything after it. Use it for still plates, computed once into a canvas at low resolution and enlarged with `image-rendering: pixelated`. Never use it for anything that animates.

### 3.5 Dithering in a fragment shader

A complete WebGL2 shader. It pixelates, converts to linear light, thresholds against Bayer, quantises to any number of levels, and maps the result to two colours.

```glsl
#version 300 es
precision highp float;
uniform sampler2D uTex;      // source image or rendered scene
uniform vec2  uRes;          // drawing-buffer size in device px
uniform float uCell;         // dither cell in device px: an integer >= 1
uniform vec2  uPan;          // content offset in device px, integers (see 3.10)
uniform float uLevels;       // 2.0 = 1-bit, 4.0 = four tones
uniform vec3  uInk, uPaper;  // colour shown for black, colour shown for white
out vec4 o;

float bayer8(ivec2 p) {                       // exact 8x8 Bayer threshold, no texture
  int v = 0;
  for (int i = 0; i < 3; i++) { v = (v << 2) | (((p.x ^ p.y) & 1) << 1) | (p.y & 1); p >>= 1; }
  return (float(v) + 0.5) / 64.0;
}
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
float luma(vec2 uv)   { return dot(toLinear(texture(uTex, uv).rgb), vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec2 cell = floor((gl_FragCoord.xy - uPan) / uCell);     // which dither cell
  vec2 uv   = ((cell + 0.5) * uCell + uPan) / uRes;        // one sample per cell = pixelation
  float t   = bayer8(ivec2(cell) & 7);
  float q   = floor(luma(uv) * (uLevels - 1.0) + t) / (uLevels - 1.0);
  o = vec4(mix(uInk, uPaper, q), 1.0);
}
```

Variations, all tested:

```glsl
// Blue noise instead of Bayer (uBlue: 64x64 R8 texture from blueNoise(), NEAREST + REPEAT)
float t = texelFetch(uBlue, ivec2(cell) & 63, 0).r * (255.0 / 256.0) + (0.5 / 256.0);

// A four-tone palette (Game Boy style): set uLevels to 4 and look the colour up
int idx = int(floor(luma(uv) * 3.0 + t));     // 0..3
o = vec4(uPal[idx], 1.0);                     // uniform vec3 uPal[4];

// Halftone dots on a rotated screen (uCell >= 5 reads as halftone; uAngle in radians)
float s = sin(uAngle), c = cos(uAngle);  mat2 R = mat2(c, -s, s, c);
vec2  g = R * (gl_FragCoord.xy - uPan) / uCell;
vec2  centre = (transpose(R) * (floor(g) + 0.5)) * uCell + uPan;
float r   = sqrt((1.0 - luma(centre / uRes)) / 3.14159265);   // dot area = ink coverage
float d   = length(fract(g) - 0.5), aa = 0.75 / uCell;
float ink = 1.0 - smoothstep(r - aa, r + aa, d);
o = vec4(mix(uPaper, uInk, ink), 1.0);

// Line screen (the engraved, scanned look): the lit share of each row equals the luminance
float row = floor((gl_FragCoord.y - uPan.y) / uCell);
float L   = luma(vec2(gl_FragCoord.x / uRes.x, ((row + 0.5) * uCell + uPan.y) / uRes.y));
float lit = step(fract((gl_FragCoord.y - uPan.y) / uCell), L);
o = vec4(mix(uInk, uPaper, lit), 1.0);
```

For WebGL1, which has no integer operations, this float-only Bayer gives identical values (checked against the matrices above):

```glsl
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
#define bayer4(a) (bayer2(0.5 * (a)) * 0.25 + bayer2(a))
#define bayer8(a) (bayer4(0.5 * (a)) * 0.25 + bayer2(a))
// threshold = bayer8(cell) + 1.0 / 128.0
```

Create the context with `antialias: false`, and draw one full-screen triangle.

### 3.6 Textures on ordinary DOM elements

**Tintable 1-bit tiles.** Generate the 65 Bayer densities once as tiny images at exact device resolution and use them as *masks*. The colour then comes from `currentColor`, so one set of tiles serves every theme. This was crisp at all four tested scale factors.

```js
// cell = dither cell size in DEVICE pixels. Call again when devicePixelRatio changes.
function installDitherTiles(cell = 2, root = document.documentElement) {
  const dpr = window.devicePixelRatio || 1, m = bayer(3), S = 8 * cell;
  const c = Object.assign(document.createElement('canvas'), { width: S, height: S });
  const x = c.getContext('2d');
  for (let level = 0; level <= 64; level++) {            // level / 64 = ink coverage
    x.clearRect(0, 0, S, S); x.fillStyle = '#000';
    for (let py = 0; py < 8; py++) for (let px = 0; px < 8; px++)
      if (m[py][px] < level) x.fillRect(px * cell, py * cell, cell, cell);
    root.style.setProperty(`--bayer-${level}`, `url(${c.toDataURL()})`);
  }
  root.style.setProperty('--tile-size', `${S / dpr}px`);
  root.style.setProperty('--dpx', `${1 / dpr}px`);        // one device pixel, in CSS px
}
```

```css
.tex { background: currentColor;
       -webkit-mask: var(--tile) 0 0 / var(--tile-size) var(--tile-size);
               mask: var(--tile) 0 0 / var(--tile-size) var(--tile-size); }
.tex-12 { --tile: var(--bayer-8); }   .tex-25 { --tile: var(--bayer-16); }
.tex-50 { --tile: var(--bayer-32); }  .tex-75 { --tile: var(--bayer-48); }
```

**Dithered shadow instead of blur.** A hard offset block filled at 50 % density. The shadow element sits behind the plate with `z-index: -1`, so the plate itself must not create a stacking context.

```css
.plate { position: relative; background: var(--paper); border: 1px solid; }
.plate > .shadow { position: absolute; inset: 8px -8px -8px 8px; z-index: -1;
  background: currentColor;
  -webkit-mask: var(--bayer-32) 0 0 / var(--tile-size) var(--tile-size);
          mask: var(--bayer-32) 0 0 / var(--tile-size) var(--tile-size); }
```

**Dithered gradients and glows.** CSS cannot threshold, so draw the field once into a canvas sized in dither cells and show it enlarged by a whole number of device pixels.

```js
// Any scalar field -> crisp 1-bit background. fn(u, v) returns ink coverage 0..1.
function ditherField(el, fn, { cell = 2, ink = getComputedStyle(el).color } = {}) {
  const dpr = window.devicePixelRatio || 1, m = bayer(3);
  const cols = Math.round(el.clientWidth * dpr / cell), rows = Math.round(el.clientHeight * dpr / cell);
  const c = Object.assign(document.createElement('canvas'), { width: cols, height: rows });
  const x = c.getContext('2d'); x.fillStyle = ink;
  for (let py = 0; py < rows; py++) for (let px = 0; px < cols; px++)
    if (fn((px + 0.5) / cols, (py + 0.5) / rows) > (m[py & 7][px & 7] + 0.5) / 64) x.fillRect(px, py, 1, 1);
  el.style.background =
    `url(${c.toDataURL()}) 0 0 / ${cols * cell / dpr}px ${rows * cell / dpr}px no-repeat`;
  el.style.imageRendering = 'pixelated';
}
ditherField(edge, (u) => u);                                             // a fade
ditherField(halo, (u, v) => Math.max(0, 1 - Math.hypot(u - .5, v - .5) * 2) ** 2);  // a glow
```

**The zero-JavaScript checkerboard** (Nous's own `.dither` class):

```css
.dither-50 { background: repeating-conic-gradient(currentColor 0% 25%, #0000 0% 50%) 0 0 / 2px 2px; }
```

It is exact at scale factors 1 and 2. At 1.25 and 1.5 it turned to grey mush with moiré bands in testing. Use the generated tiles unless you control the display.

**Scanlines**, if you must (see failure 4 in section 5):

```css
.scan::after { content: ""; position: absolute; inset: 0; pointer-events: none;
  background: linear-gradient(#0000 50%, rgb(0 0 0 / .12) 0) 0 0 / 100% calc(2 * var(--dpx)); }
```

### 3.7 SVG filter approaches

**Bayer threshold as a filter**, applicable to any element, including live text and images. `feImage` must be given a tile already at device resolution; a small tile stretched by the filter is smoothed and the tonal ramp collapses.

```html
<svg width="0" height="0" style="position:absolute" aria-hidden="true">
  <filter id="dither1bit" x="0" y="0" width="100%" height="100%"
          color-interpolation-filters="sRGB" primitiveUnits="userSpaceOnUse">
    <feColorMatrix type="saturate" values="0" result="grey"/>
    <feImage id="bayerImg" x="0" y="0" width="8" height="8" preserveAspectRatio="none" result="tile"/>
    <feTile in="tile" result="bayer"/>
    <feComposite in="grey" in2="bayer" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.5"/>
    <feComponentTransfer>
      <feFuncR type="discrete" tableValues="0 1"/>
      <feFuncG type="discrete" tableValues="0 1"/>
      <feFuncB type="discrete" tableValues="0 1"/>
    </feComponentTransfer>
  </filter>
</svg>
```

```js
// Threshold tile for the filter: grey value = threshold, drawn in device-pixel blocks
function installFilterTile(cell = 2) {
  const dpr = window.devicePixelRatio || 1, m = bayer(3), S = 8 * cell;
  const c = Object.assign(document.createElement('canvas'), { width: S, height: S }), x = c.getContext('2d');
  for (let py = 0; py < 8; py++) for (let px = 0; px < 8; px++) {
    const g = Math.round((m[py][px] + 0.5) / 64 * 255);
    x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(px * cell, py * cell, cell, cell);
  }
  const img = document.getElementById('bayerImg');
  img.setAttribute('href', c.toDataURL());
  img.setAttribute('width', S / dpr); img.setAttribute('height', S / dpr);
}
```

Apply with `filter: url(#dither1bit)`. In testing the ramp was even at scale factors 1, 1.5 and 2 and **broke at 1.25**. It also thresholds in sRGB, not linear light. Treat it as a tool for known displays and for effects, not as the foundation.

**Grain dissolve** (the technique behind Nous's speckle): noise becomes a hard-edged alpha mask, so an element's soft transparency turns into scattered specks.

```html
<filter id="grainThreshold" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
  <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" stitchTiles="stitch" result="n"/>
  <feColorMatrix in="n" type="luminanceToAlpha" result="na"/>
  <feComposite in="SourceAlpha" in2="na" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.5"/>
  <feComponentTransfer><feFuncA type="discrete" tableValues="0 1"/></feComponentTransfer>
  <feComposite in="SourceGraphic" operator="in"/>
</filter>
```

### 3.8 Pixel-snapped scaling and HiDPI

- `image-rendering: pixelated` gives nearest-neighbour enlargement. MDN's description is precise: it scales to the nearest *integer multiple* with nearest-neighbour, then smooths the remainder. So a non-integer enlargement is still slightly soft. Always arrange a whole-number ratio of device pixels to source pixels.
- For 2D canvas, set `ctx.imageSmoothingEnabled = false` before `drawImage`.
- Size canvases from the true device-pixel box:

```js
const ro = new ResizeObserver(([e]) => {
  const css = e.contentBoxSize[0], dev = e.devicePixelContentBoxSize?.[0], dpr = window.devicePixelRatio || 1;
  const w = Math.round(css.inlineSize * dpr), h = Math.round(css.blockSize * dpr);
  canvas.width  = dev && Math.abs(dev.inlineSize - w) <= 1 ? dev.inlineSize : w;   // see note
  canvas.height = dev && Math.abs(dev.blockSize  - h) <= 1 ? dev.blockSize  : h;
  draw();
});
try { ro.observe(canvas, { box: 'device-pixel-content-box' }); } catch { ro.observe(canvas); }
```

  The guard matters for this project. Under `design/tools/shot.mjs --scale 1.25` or `--scale 2`, `devicePixelContentBoxSize` reported plain CSS-pixel sizes (200 × 60 for a 200 × 60 CSS-px canvas), so an unguarded canvas renders at the wrong resolution in captures. On a real display the device box is meant to be the exact value, and the guard lets it through; that case could not be checked in a headless capture.

- Re-install tiles when the scale factor changes (browser zoom, or dragging the window to another monitor):

```js
function onDprChange(cb) {
  const arm = () => matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    .addEventListener('change', () => { cb(window.devicePixelRatio); arm(); }, { once: true });
  arm();
}
```

- An element positioned at a fractional device pixel (a centred box of odd width, a `transform: translate(50%)`) will blur its pattern. Snap textured elements with `Math.round(x * dpr) / dpr`.
- Lossy formats destroy dither. Ship 1-bit art as PNG or generate it; a JPEG or lossy WebP of a dither is larger *and* worse.

### 3.9 Pixel and bitmap webfonts

Modern "pixel" fonts are vector outlines made of squares. They are crisp only when one font pixel covers a whole number of device pixels. Departure Mono's grid is 11 px per em, so valid sizes are 11, 22, 33 CSS px at scale factor 1.

```js
// Nearest crisp size for a pixel font whose design grid is `grid` px per em
function bitSize(targetCssPx, grid = 11) {
  const dpr = window.devicePixelRatio || 1;
  const n = Math.max(1, Math.round(targetCssPx * dpr / grid));
  return grid * n / dpr;          // CSS px at which 1 font pixel = n device pixels
}
```

```css
.bit { font-family: "Departure Mono", monospace; font-size: var(--bit-size);   /* set from bitSize() */
       font-synthesis: none; -webkit-font-smoothing: none; text-rendering: optimizeSpeed;
       letter-spacing: 0; font-kerning: none; }
```

Notes:
- At 125 % scaling the choice near 13 px is between 8.8 px (too small) and 17.6 px. Pixel type has few valid sizes on fractional displays. Design the label system around that.
- `-webkit-font-smoothing: none` works on macOS only. On Windows the edges are crisp only because they land on pixel boundaries.
- Never apply a non-integer `transform: scale()` or fractional `letter-spacing` to pixel type.
- For guaranteed 1-bit text, draw it to a small canvas, threshold the alpha at 50 %, and enlarge with nearest-neighbour.
- Vendor the fonts into `design/shared/fonts/` (the folder is currently empty). Departure Mono, Geist Pixel and Redaction are under the SIL Open Font License. PP Mondwest is commercial.

### 3.10 Temporal stability: the Obra Dinn problem

**The problem.** If the threshold pattern is fixed to the screen and the picture moves beneath it, every pixel near a threshold flips on and off. The texture "swims" and flickers. Lucas Pope wrote that viewers do not think "that's how dither works"; they just feel discomfort.

**What Pope tried** (devlog of 23 Nov 2017), in order:
1. Dithering in texture space: the pattern stuck to objects, but resampling it produced its own swimming.
2. Carrying each pixel's threshold forward along its motion: visible tears.
3. Shifting the screen pattern by exactly one screen per field-of-view of camera rotation: good near the centre. This shipped as the 1-bit "digital" mode.
4. Mapping the pattern on a cube round the camera: stable when turning, poor in corners.
5. Mapping it on a **sphere** round the camera, with the tiling adjusted into rings, thresholding at 2× resolution and averaging down: this shipped as the fullscreen "analog" mode. It tracks rotation but not translation, and the result is no longer strictly 1-bit.

He used an 8 × 8 Bayer matrix for a smoother range of shades and a 128 × 128 blue-noise field for a less ordered look, and raised the render size from 640 × 360 to 800 × 450 for legibility. His own summary: "It feels a little weird to put 100 hours into something that won't be noticed by its absence."

**What this means for an interface:**

- **Scrolling DOM.** A CSS background or mask scrolls with its element, so it is already anchored. Nothing to do, provided scroll positions land on whole device pixels.
- **Panning a canvas.** Pass the camera offset, rounded to whole device pixels, as `uPan` in the shader above. The pattern then travels with the content.
- **Zooming.** Keep the dot size fixed on screen and anchor the pattern at the zoom focus, so the area under the cursor stays still. For a better result, snap pattern scale to powers of two and cross-fade between octaves (Johansen's method).
- **Changing a value over time.** Keep the pattern fixed and change only the level. With a Bayer map, pixels then switch on in a fixed order and never flicker.
- **Never re-seed noise per frame** unless the thing is meant to look live. Nous's film grain is drawn once.
- **Step the time.** A transition played at 10–12 frames per second reads as deliberate frames; at 60 it reads as shimmer.

```js
// Stepped density transition on a .tex element (levels 0..64)
function ditherTo(el, from, to, ms = 320, fps = 12) {
  const frames = Math.max(1, Math.round(ms / 1000 * fps)); let i = 0;
  const id = setInterval(() => {
    const level = Math.round(from + (to - from) * (++i / frames));
    el.style.setProperty('--tile', `var(--bayer-${level})`);
    if (i >= frames) clearInterval(id);
  }, 1000 / fps);
}
```

---

## 4. Colour

### 4.1 How saturated colour works against dithered monochrome

1. **Colour replaces black; it is not added to it.** In Nous's footer the "ink" is `#0000f2` and the paper is white. The dither supplies every intermediate tone, so the hue never has to be tinted, shaded or made transparent.
2. **Density, not opacity.** A 25 % dither of pure ultramarine keeps the hue at full strength. A 25 % *opacity* ultramarine is a different, weaker colour. Replace every alpha tint in the chrome with a density.
3. **One hue per surface or per state.** Hue names a thing (whose voice, which mode). Density gives its amount.
4. **Tiny colour, large monochrome.** Nous's mission images are black and white with a few millimetres of red, yellow and blue along the frame [asset]. A small registration mark of pure colour makes the grey field look deliberate.
5. **Overprint logic.** With two spot colours, define the third as their multiply. It will always harmonise.
6. **Pair by lightness.** Dither two colours only when their lightness differs a lot. Equal-lightness pairs (red with blue, pink with teal) vibrate at pixel scale and fringe on LCD subpixels.
7. **Keep saturated colour off the body text.** Body ink stays near-neutral. Colour belongs to rules, plates, marks and labels.

### 4.2 Five original palettes

Contrast ratios are WCAG ratios, computed. Each palette deliberately has only two saturated hues: agent identity should come from *pattern* (idea 4 in section 5), which keeps colour free for state.

**P1 · Ultramarine Proof** — lucid, daylight, a proof sheet from a blueprint office.

| Role | Hex | Note |
|---|---|---|
| Paper | `#F4F1E8` | warm bone |
| Body ink | `#272B3B` | blue-black |
| Texture ink | `#1A2BD9` | ultramarine; 7.8:1 on paper |
| Signal | `#FF4B1F` | vermilion; 3.0:1, for marks and plates only |
| Quiet | `#6E7388` | 4.2:1, captions of 13 px and up |

Reading pair: **`#272B3B` on `#F4F1E8` (12.4:1)**. Night: `#D9D5C8` on `#12141D` (12.5:1).

**P2 · Phosphor Vigil** — night watch; an amber terminal in a dark room.

| Role | Hex | Note |
|---|---|---|
| Ground | `#101312` | green-black |
| Body ink | `#D4CDB9` | warm bone, not white |
| Texture ink | `#FFB000` | amber; 10.2:1 |
| Signal | `#39FF88` | phosphor green; use at a few pixels only |
| Quiet | `#7C877F` | 5.0:1 |

Reading pair: **`#D4CDB9` on `#101312` (11.8:1)**. This is a night-only palette.

**P3 · Two-Drum Riso** — a zine on newsprint; two spot inks and their overprint.

| Role | Hex | Note |
|---|---|---|
| Paper | `#EFEAD8` | newsprint |
| Body ink | `#26221E` | warm black |
| Spot A | `#FF48B0` | fluorescent pink; 2.6:1, never for text |
| Spot B | `#00838A` | teal; 3.8:1 |
| Overprint A × B | `#00255F` | navy; 12.2:1, usable as a second text colour |

Reading pair: **`#26221E` on `#EFEAD8` (13.1:1)**. Night: `#E4DECB` on `#1B1917` (13.0:1). The two spot values approximate common risograph inks [unverified]; the overprint is their exact multiply.

**P4 · Lichen & Lead** — a herbarium sheet; scholarly, cool, slow.

| Role | Hex | Note |
|---|---|---|
| Paper | `#E9EBDD` | grey-green |
| Body ink | `#1F2622` | lead |
| Texture ink | `#2F4A3A` | moss; 8.0:1 |
| Signal ground | `#C6F432` | acid lichen, used as a fill *behind* dark ink (12.1:1) |
| Counter | `#6A2F8F` | violet; 7.2:1 |

Reading pair: **`#1F2622` on `#E9EBDD` (12.8:1)**. Night: `#D5D9C8` on `#141815` (12.5:1).

**P5 · Kiln at Night** — warm dark; embers, fired clay.

| Role | Hex | Note |
|---|---|---|
| Ground | `#19120F` | brown-black |
| Body ink | `#DDD1BE` | ash |
| Texture ink | `#E2553A` | kiln red; 4.9:1 |
| Spark | `#6FD6FF` | cool blue; 11.2:1, sparingly |
| Quiet | `#8C7B6F` | 4.6:1 |

Reading pair: **`#DDD1BE` on `#19120F` (12.3:1)**. Night-only.

For reference, Nous's own pairs compute to 9.1:1 (`#0000f2` on `#fdfdfd`) and 17.1:1 (`#1a1a1a` on `#fdfdfd`). The second is harsher than Alexandria's brief wants for hours of reading.

---

## 5. Application to Alexandria

### 5.1 Ideas: texture that carries meaning

Each idea maps one property of the texture to one fact about the content. None of them puts texture behind body text.

1. **Rendering regime is provenance.** The book's text and the person's own words are continuous: smooth serif type, solid rules. Everything an agent authored carries a quantised mark: a 1-bit rule, a dithered plate, a pixel-type label. The question "whose words are these?" is answered in peripheral vision before any name is read.
2. **A screen per agent.** Claude Code is an ordered Bayer lattice. Codex is a line screen at a fixed angle, like an engraver's hatch. Antigravity is blue-noise stipple. The three stay distinguishable in one ink, in print, and for colour-blind readers.
3. **Density is confidence.** A hypothesis in an agent's memory is ruled with a bar whose fill density equals its stated confidence: 0.3 is sparse, a confirmed finding is solid. The number is printed beside it.
4. **Disagreement is moiré.** When two agents contest a discovery, their two screens are overprinted on the same plate. Two different screens interfere and produce a visible beat pattern; agreement, by contrast, overprints cleanly. Use this at plate size only, never as a large field.
5. **Bit depth is freshness.** An agent's unverified claim loses tonal levels as it ages: 8 levels, then 4, then 2, until it is a bare 1-bit silhouette asking to be re-examined. Human memory never decays. It is always shown at full fidelity.
6. **Resolution is distance from the source.** A verbatim quotation is shown at full resolution. An agent's paraphrase of it shows its accompanying plate at a coarser cell size; a paraphrase of a paraphrase, coarser again. Opening the source "develops" the plate, coarse to fine, like a progressive image loading.
7. **Solid means sourced.** A citation mark is filled solid when it links to a located passage, 50 % checkerboard when the source is asserted but not located, and hollow when there is none.
8. **Answers develop in the margin.** A summoned agent's reply does not use a spinner. Its marginal block fills by Bayer rank order at 12 frames per second, then resolves into type. The motion happens in the margin, starts only because the person summoned it, and stops for good.
9. **A fore-edge for every book.** Along the outer edge of the reader runs a strip one dither column per page: denser where the person has annotated, with agents' glosses in their own screens. It is a 1-bit fore-edge painting of how the book has been read.
10. **Revision strata.** For manuscripts ingested from git, each chapter gets a thin strip where every commit is a row and churn is density. Heavily reworked passages look worn, like a palimpsest.
11. **Depth without blur.** Marginalia and plates sit on hard dithered shadows. A larger shadow cell means further from the page. When the person enters focus, the periphery dithers out to nothing: receding is literally a loss of bits.
12. **The graph as stipple chart.** At far zoom the knowledge graph is a 1-bit blue-noise density field, like an engraved star chart, where dot density is node density. At middle zoom it gains tones; near, it becomes continuous with readable type. This also gives a clean honesty rule: **a solid line is a real relationship; anything stippled is atmosphere.**
13. **Frontispieces from the text.** The library shows no cover cards. Each work has a small Atkinson-dithered plate generated from its own text (seeded by a hash of its contents), and the plate is "developed" in proportion to how much has been read.
14. **A colophon on everything machine-made.** Following Nous's "SEED / OUTPUT" captions, every generated ornament and every agent artefact carries one line of small type: agent, model, date, seed. Provenance is printed on the object.
15. **No greys, only densities.** The chrome has no opacity tokens. Dividers, disabled states and hover fills come from the six-step density scale in one ink, so every theme, including night, is a two-colour swap.
16. **Export survives.** Because marks are 1-bit, an exported manuscript or dossier prints exactly on any laser printer, agent screens included.

### 5.2 The eight biggest ways this goes wrong

1. **Texture under text.** Any pattern behind running text lowers legibility, and a 50 % dither of ink on paper averages to mid-grey. *Avoid:* the text block is a flat, untextured ground. Keep every pattern at least 24 px clear of body text. Put no text smaller than 18 px on a textured field.
2. **Pixel type for reading.** Bitmap letterforms are tiring beyond a few words. *Avoid:* pixel and mono faces are for labels of three words or fewer, numerals and colophons. Body text is a real serif at a 58–72 character measure.
3. **Shimmer.** Swimming patterns under scroll and zoom, moiré at 125 % and 150 % scaling, grain re-seeded every frame. *Avoid:* device-pixel tiles, content-anchored patterns, static grain, stepped transitions, and a test pass at 100, 125, 150 and 200 %.
4. **Nostalgia cosplay.** Fake Macintosh windows, curved CRT glass, scanlines, VHS glitch. Nous can do this because nostalgia is part of its argument; Alexandria's subject is reading. *Avoid:* take the logic (quantisation, thresholds, grids) and leave the props. No retro window chrome; no scanlines on any reading surface.
5. **Decoration without a mapping.** A texture that encodes nothing is noise, and the brief bans it. *Avoid:* every pattern has a row in a legend saying what it measures. If there is no row, remove the pattern.
6. **Too many dialects.** Bayer, blue noise, halftone, hatch, glitch and ASCII together are a sampler, not a language. *Avoid:* three screens (one per agent), six densities, two cell sizes. Nothing else.
7. **Pattern glare.** Large, high-contrast fine stripes and checkerboards are physically uncomfortable for many people and worse for some with migraine or photosensitivity [unverified: from the visual-stress literature, not checked this session]. Mid densities of 40–60 % are the busiest. *Avoid:* keep large fields at or below 25 % or at or above 75 %; lower the pattern's contrast for ambient areas; offer a "calm texture" setting; honour `prefers-reduced-motion` and `prefers-contrast`.
8. **Meaning that only the eye can get.** Confidence shown only as density is invisible to a screen reader and ambiguous to everyone else. *Avoid:* every encoding has a text twin (the number, the agent's name, the date), and the texture is never the sole carrier.

Two smaller warnings. Dither became a fashionable look for AI products during 2024–26, so the look alone no longer distinguishes anything; the mapping to meaning is what will. And a full-window shader at 2560 × 1440 costs real power, so bake still textures and reserve live shaders for the graph.

---

## Sources

**Read directly (page, stylesheet, script or file fetched)**

- https://nousresearch.com/ — HTML plus its CSS and JS chunks under `/_next/static/immutable/chunks/`
- https://nousresearch.com/llms.txt
- https://nousresearch.com/assets/nous-web/releases/NOUS-BRAND-BOOKLET-firstedition_1.pdf — all 14 pages viewed
- https://nousresearch.com/assets/nous-web/mission-reference/mission-header.webp, `mission-duo-1.webp`, `mission-duo-2.webp`, `mission-duo-3.webp`
- https://nousresearch.com/assets/nous-web/footer-field.webp
- https://nousresearch.com/assets/nous-web/announcements/default.webp
- https://nousresearch.com/assets/nous-web/mobile-home/product-portal.webp and `product-terminal.png`
- https://hermesagent.com/ (redirect target of hermes-agent.nousresearch.com) — HTML and CSS
- https://portal.nousresearch.com/ — HTML and CSS
- https://nousresearch.com/blog — HTML
- https://worldsim.nousresearch.com/ — app shell only
- https://surma.dev/things/ditherpunk/
- https://dukope.com/devlogs/obra-dinn/tig-32/ — Lucas Pope's dithering devlog
- https://solar.lowtechmagazine.com/about/the-solar-website/
- https://github.com/rektdeckard/departure-mono
- https://vercel.com/font
- https://fontsource.org/fonts/redaction/about
- https://developer.mozilla.org/en-US/docs/Web/CSS/image-rendering

**Consulted through search-result summaries only**

- https://runevision.com/tech/dither3d and https://aras-p.info/blog/2025/02/09/Surface-Stable-Fractal-Dither-on-Playdate/
- https://blog.playstation.com/archive/2019/10/17/lucas-pope-on-return-of-the-obra-dinns-art-style
- https://en.wikipedia.org/wiki/Atkinson_dithering and https://en.wikipedia.org/wiki/Bill_Atkinson
- https://www.thehenryford.org/collections/explore/articles/pixels-with-personality-susan-kares-digital-creativity
- https://en.wikipedia.org/wiki/Muriel_Cooper, https://www.moma.org/calendar/exhibitions/1654 and https://www.media.mit.edu/posts/muriel-cooper-lasting-imprint/
- https://eyeondesign.aiga.org/a-typeface-inspired-by-legal-briefs-that-challenges-the-justice-system/ and https://www.itsnicethat.com/articles/jeremy-mickel-mckl-forest-young-redaction-typeface-graphic-design-030519
- https://pangrampangram.com/products/bitmap-mondwest and https://maxibestof.one/typefaces/mondwest
- https://jobs.solana.com/companies/nous-research/jobs/64433916-full-timeui-ux-designer

**Tried and failed**

- https://psyche.network/ — no response
- https://forums.tigsource.com/index.php?topic=40832.msg1363742 — HTTP 403 (the dukope.com mirror was used)
- https://www.mckltype.com/redaction — HTTP 404; https://www.redaction.us/ and https://departuremono.com/ returned only a title
- https://pangrampangram.com/products/mondwest — HTTP 429
