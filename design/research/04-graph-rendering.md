# 04 — Graph rendering technique dossier

*For the artists building Alexandria's fullscreen knowledge graph (BRIEF §5, §7). Target: 5–10k nodes, 15–40k edges, Chromium, WebGL2 or WebGPU, plain JS, no build step, no network.*

**How to read this.** Every GLSL/WGSL/JS block marked **[tested]** was compiled and run in the project's capture tool (headless Edge, ANGLE D3D11, RTX 6000 Ada) with zero shader or console errors. The runnable sources live in `design/research/_scratch/` — copy from there, not from memory:

| File | What it proves |
|---|---|
| `common.js` | test graph generator, community-seeded layout, spatial-hash relaxation, GL helpers |
| `t1-render.html` | position-texture nodes, bezier edges with flow, HDR bloom, ACES, dither (`?dither=1&px=3`, `?mix=0.5`, `?zoom=5`) |
| `t2-gpgpu.html` | WebGL2 ping-pong force simulation (all-pairs repulsion + CSR springs) |
| `t3-webgpu.html` | the same simulation as a raw WGSL compute shader |
| `t4-misc.html` | `?mode=3d` DoF/fog, `?mode=density` isolines, `?mode=pick`, `?mode=labels`, `?mode=worker` (d3-force) |
| `t5-tsl.html` | three.js r187 `WebGPURenderer` + TSL compute (and `?webgl` fallback) |
| `t6-physarum.html` | slime-mould network fed by real edges, with the honesty gate |
| `t7-tf-jfa.html` | `?mode=tf` transform-feedback murmuration, `?mode=jfa` jump-flood Voronoi cloisonné |
| `node-tests.mjs`, `node-tests2.mjs` | timings and numeric checks for the pure-JS recipes |

Blocks marked **[sketch]** are untested variations. Timings are from that one machine; laptop figures are my extrapolation and are labelled as such. `design/shared/graph.js` did not exist when this was written, so the tests use a synthetic graph with the same scale (48 Zipf-sized communities, hubby intra-community links, about 12 % bridges). Adapt field names to `CORPUS.md`.

---

## 1. Performance budgets and architecture

### 1.1 What costs what (measured)

| Work | 5k nodes / 15k edges | 10k nodes / 40k edges |
|---|---|---|
| Community-seeded layout (§2a), main thread | 76 ms | 144–172 ms |
| d3-force, 300 ticks, in a Worker (§2b) | 3.6 s (12 ms/tick) | 9.1 s (30 ms/tick) |
| WebGL2 GPGPU sim, all-pairs O(N²) (§2c) | 0.43 ms/step | 0.83 ms/step |
| WebGPU compute, same kernel | not measured | 1.49 ms/step |
| Non-force layouts (§2e) | under 3 ms | 1–6 ms each |
| Full frame: nebula + 40k 16-segment bezier edges + 10k nodes + 6-level bloom + tonemap | — | 0.6 ms at 1600×1000, 1.1 ms at 3200×2000, 2.5 ms at 5120×2880 |
| Physarum, 131k agents on a 1600×1000 field | 0.11 ms/step | (independent of graph size) |
| Jump-flood Voronoi, 1600×1000, 11 passes | — | 0.45 ms |
| ID-buffer pick, synchronous `readPixels` of one pixel | — | 0.33 ms |
| d3-quadtree: build / one `find` | — | 3.1 ms / 10 µs |
| Label declutter, 200 labels | — | 7.9 ms first pass (text measuring), 0.07 ms steady |

**What this means.** At this scale the GPU is not the constraint on a workstation card; vertex count (10k quads plus 40k × 34 strip vertices ≈ 1.4 M vertices) is trivial. The real costs are:

1. **Fill rate from additive overdraw.** Glow sprites and bloom are fragment-bound. My extrapolation: a laptop RTX 4060-class GPU is roughly 3–4× slower than the test card and an integrated GPU roughly 10–15× slower, so the 2.5 ms 5K frame becomes about 8–10 ms and 25–35 ms respectively. Budget for integrated GPUs by capping the backing store (§7 HiDPI) and halving bloom resolution.
2. **CPU layout.** d3-force is seconds, not milliseconds. Never run it on the main thread.
3. **Labels.** DOM text is the most expensive thing on screen per element. Keep it at or below about 200 visible.
4. **JS per-frame work.** Anything O(N) in JS is fine (10k lerps ≈ 20 µs). Anything O(E) with allocation is not.

Frame budget at 60 fps is 16.6 ms. Aim for under 4 ms GPU and under 2 ms JS on the workstation so a laptop still holds.

### 1.2 Draw-call strategy

Per frame, in this order, into one `RGBA16F` scene target with additive blending (`gl.blendFunc(gl.ONE, gl.ONE)`, depth test off):

1. one full-screen triangle for the background;
2. one instanced draw for all edges (`TRIANGLE_STRIP`, `(SEG+1)*2` vertices, `E` instances);
3. one instanced draw for all nodes (`TRIANGLE_STRIP`, 4 vertices, `N` instances);
4. bloom chain (6 down, 5 up, 1 composite — 12 tiny draws);
5. labels: DOM overlay, or one instanced draw of glyph quads if you go MSDF.

Additive blending is commutative, so it is order-independent with no sorting and no depth buffer. That is the single biggest simplification available, and it is why most recipes below are luminous-on-dark. Light-background styles (paper, herbarium) need either multiply blending (`gl.blendFunc(gl.DST_COLOR, gl.ZERO)`, also commutative) or a sorted or weighted-blended OIT pass. Prefer multiply.

### 1.3 Memory layout: structure of arrays, positions in a texture

Keep the graph as flat typed arrays; never one object per node on the hot path.

```js
// CPU truth (structure of arrays)
x, y            : Float32Array(N)      // current layout
comm, kind      : Uint16Array(N), Uint8Array(N)
src, dst        : Uint32Array(E)       // edge endpoints as node indices
off, adj        : Uint32Array(N+1), Uint32Array(2E)   // CSR adjacency for hover / BFS / GPU springs
```

On the GPU, the recommended pattern (used by `t1-render.html`) is **positions in a float texture, everything else static**:

- `uPos`: one `RGBA32F` texture, `ceil(sqrt(N))` wide. `xy` = layout A, `zw` = layout B. Both node and edge shaders `texelFetch` by index and `mix(P.xy, P.zw, uMix)`.
- Edge instances carry only `uvec2(srcIndex, dstIndex)` plus style. The 40k-edge buffer is uploaded once and never touched again, whatever the layout does.
- `uFocus`: one `R8` texture, one byte per node, for hover/selection emphasis (§5.6).
- A new layout is one `texSubImage2D` of N texels (160 KB at 10k).
- A GPU simulation writes the same texture directly: no readback to draw.

Sampling `RGBA32F` with `NEAREST`/`texelFetch` is core WebGL2. Rendering *to* float needs `EXT_color_buffer_float`; linear filtering of 32F needs `OES_texture_float_linear`; blending into 32F needs `EXT_float_blend`. `RGBA16F` is filterable in core and blendable once `EXT_color_buffer_float` is enabled, so use 16F for everything except simulation state.

### 1.4 Animating layout transitions

Set `zw` to the new layout, animate `uMix` 0→1 with an ease, then copy `zw` into `xy` and reset `uMix` to 0. Zero per-frame CPU work, and edges follow for free.

The classic alternative is two attribute buffers and a mix uniform. It works well for nodes; for edges it means four position attributes per edge and re-uploading 8 floats × E whenever a layout changes:

```glsl
// [sketch] two-attribute-buffer variant, nodes only
layout(location=1) in vec2 aPosA;   // divisor 1
layout(location=2) in vec2 aPosB;   // divisor 1
uniform float uMix;
// ...
vec2 world = mix(aPosA, aPosB, uMix);
```

Make transitions legible rather than a uniform cross-fade:

- **Stagger by cluster:** `m = clamp(uMix * 1.6 - 0.6 * delay, 0, 1)` with `delay` = hashed community id, so communities peel off in sequence.
- **Arc instead of line:** add `perp * sin(m * PI) * 0.15 * distance` so nodes swing rather than pass through each other.
- **Fade edges during the move:** multiply edge intensity by `1 - 0.8 * sin(uMix * PI)`. Mid-transition every layout is a hairball (verified: `?mix=0.5` whites out).

### 1.5 Where layout should run

| Option | When | Honest cost |
|---|---|---|
| **Baked / deterministic (§2a, §2e)** | Default. Same seed → same picture, which matters for a place the person revisits for years. | 1–170 ms, main thread is fine |
| **Worker d3-force, progressive (§2b)** | You want organic force-directed texture. Seed from §2a so the first frame is already good, then cross-fade to snapshots. | 3.6–9 s to converge from scratch; about 60 ticks to polish a seeded layout (1.1 s and 2.7 s measured in Node, which ran slower than the browser) |
| **GPU simulation (§2c)** | The layout is alive: nodes respond to drags, filters, time scrubbing. | Under 1 ms/step on the workstation; my extrapolation is 8–15 ms/step all-pairs at 10k on an integrated GPU, so use 1 step per frame or a grid there |

Vendored libraries worth knowing: `d3-force` + `d3-quadtree`, `d3-delaunay`, `regl`, `ogl` (has `GPGPU`, `Polyline`, `Post`, `Flowmap` extras), three.js r187 in both WebGL and WebGPU/TSL builds with `three-addons` (`UnrealBloomPass`, `OutputPass`, `BokehPass`, `AfterimagePass`, `HalftonePass`, `RenderPixelatedPass`, `Line2`/`LineSegments2` fat lines including `lines/webgpu/`).

State of the art, for orientation. **cosmos.gl** (OpenJS Foundation, MIT; v3.0 announced June 2026) is the reference GPU force-graph engine: its README states that all computation and drawing happen in fragment and vertex shaders and that it handles hundreds of thousands of points. v3 moved rendering to luma.gl (WebGL2) and needs luma.gl peer packages, so it is awkward without a bundler. Its many-body force depends on `EXT_float_blend`; I could not verify the internal quadtree details from primary docs. **sigma.js v3** uses instanced WebGL programs for nodes and edges and GPU colour-ID picking; a v4 alpha moves attributes into data textures (the same idea as §1.3). **deck.gl v9** WebGPU support is still documented as work in progress. **Graphistry** renders in WebGL on the client but lays out on a GPU server. None of these is needed here: 10k nodes is small enough to hand-roll, and hand-rolling is what makes the result distinctive.

---

## 2. Layout recipes

### 2a. Community-seeded layout — the default **[tested: 76 ms at 5k, about 150 ms at 10k/40k]**

Idea: never ask a force simulation to discover structure you already know. Place cluster centres, place members inside clusters, then relax locally.

```js
// g = { N, E, comm:Uint16Array, src, dst:Uint32Array, degree:Uint16Array }
function communityLayout(g, opts = {}) {
  const { N, E, comm, src, dst, degree } = g;
  const spacing = opts.spacing ?? 9, iters = opts.iters ?? 40;
  const GA = Math.PI * (3 - Math.sqrt(5));                       // golden angle
  let C = 0; for (let i = 0; i < N; i++) if (comm[i] >= C) C = comm[i] + 1;

  // 1. sizes, disc radii, inter-community weights
  const size = new Uint32Array(C); for (let i = 0; i < N; i++) size[comm[i]]++;
  const cr = new Float32Array(C);
  for (let c = 0; c < C; c++) cr[c] = spacing * Math.sqrt(size[c] / Math.PI) * 1.15 + spacing;
  const W = new Float32Array(C * C);
  for (let e = 0; e < E; e++) { const a = comm[src[e]], b = comm[dst[e]]; if (a !== b) { W[a * C + b]++; W[b * C + a]++; } }

  // 2. centres: phyllotaxis seed (largest in the middle), then a tiny O(C²) force sim
  const order = Array.from({ length: C }, (_, c) => c).sort((a, b) => size[b] - size[a]);
  const cx = new Float32Array(C), cy = new Float32Array(C);
  let area = 0; for (let c = 0; c < C; c++) area += cr[c] * cr[c];
  const R0 = Math.sqrt(area) * 1.25;
  order.forEach((c, k) => { const r = R0 * Math.sqrt((k + 0.5) / C), t = k * GA; cx[c] = r * Math.cos(t); cy[c] = r * Math.sin(t); });
  for (let it = 0; it < 300; it++) {
    const alpha = 1 - it / 300;
    for (let a = 0; a < C; a++) for (let b = a + 1; b < C; b++) {
      let dx = cx[b] - cx[a], dy = cy[b] - cy[a]; const d = Math.hypot(dx, dy) + 1e-6; dx /= d; dy /= d;
      const min = (cr[a] + cr[b]) * 1.08;
      let f = 0;
      if (d < min) f -= (min - d) * 0.5;                                         // collide
      f += 0.02 * alpha * Math.min(W[a * C + b], 40) * (d - min) / (1 + size[a] + size[b]) * 40;  // related clusters attract
      const ma = size[b] / (size[a] + size[b]), mb = 1 - ma;                     // small clusters move more
      cx[a] += dx * f * ma; cy[a] += dy * f * ma; cx[b] -= dx * f * mb; cy[b] -= dy * f * mb;
    }
    for (let c = 0; c < C; c++) { cx[c] *= 1 - 0.01 * alpha; cy[c] *= 1 - 0.01 * alpha; }
  }

  // 3. members: phyllotaxis disc, hubs at the centre
  const x = new Float32Array(N), y = new Float32Array(N);
  const byDeg = Array.from({ length: N }, (_, i) => i).sort((a, b) => degree[b] - degree[a]);
  const seen = new Uint32Array(C);
  for (const i of byDeg) {
    const c = comm[i], k = seen[c]++;
    const r = (cr[c] - spacing) * Math.sqrt((k + 0.5) / size[c]), t = k * GA + c;
    x[i] = cx[c] + r * Math.cos(t); y[i] = cy[c] + r * Math.sin(t);
  }
  // 4. local relaxation
  relax(x, y, g, { iters, cell: spacing * 1.6, cx, cy, ideal: spacing * 2.2 });
  return { x, y, cx, cy, cr };
}

// Edge springs + short-range repulsion on a uniform grid (linked-list cells) + pull to own cluster centre.
function relax(x, y, g, o) {
  const { N, E, src, dst, comm } = g;
  const cell = o.cell, cell2 = cell * cell, inv = 1 / cell;
  const fx = new Float32Array(N), fy = new Float32Array(N), next = new Int32Array(N);
  let head = new Int32Array(1);
  for (let it = 0; it < o.iters; it++) {
    const alpha = 1 - it / o.iters, maxStep = cell * 0.5 * alpha + 0.01;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (let i = 0; i < N; i++) { if (x[i] < minx) minx = x[i]; if (x[i] > maxx) maxx = x[i]; if (y[i] < miny) miny = y[i]; if (y[i] > maxy) maxy = y[i]; }
    const gw = Math.floor((maxx - minx) * inv) + 1, gh = Math.floor((maxy - miny) * inv) + 1;
    if (head.length < gw * gh) head = new Int32Array(gw * gh);
    head.fill(-1, 0, gw * gh);
    for (let i = 0; i < N; i++) {
      const ci = Math.floor((x[i] - minx) * inv) + gw * Math.floor((y[i] - miny) * inv);
      next[i] = head[ci]; head[ci] = i;
    }
    fx.fill(0); fy.fill(0);
    for (let i = 0; i < N; i++) {                              // repulsion: 3×3 cells only
      const gx = Math.floor((x[i] - minx) * inv), gy = Math.floor((y[i] - miny) * inv);
      for (let oy = -1; oy <= 1; oy++) {
        const yy = gy + oy; if (yy < 0 || yy >= gh) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const xx = gx + ox; if (xx < 0 || xx >= gw) continue;
          for (let j = head[xx + gw * yy]; j >= 0; j = next[j]) {
            if (j <= i) continue;                               // each pair once
            let dx = x[j] - x[i], dy = y[j] - y[i]; const d2 = dx * dx + dy * dy;
            if (d2 >= cell2) continue;
            if (d2 < 1e-6) { dx = (i % 7) - 3 + 0.5; dy = (j % 5) - 2 + 0.5; }
            const d = Math.sqrt(dx * dx + dy * dy), f = 0.5 * (1 - d / cell) * cell / d;
            fx[i] -= dx * f; fy[i] -= dy * f; fx[j] += dx * f; fy[j] += dy * f;
          }
        }
      }
    }
    for (let e = 0; e < E; e++) {                              // springs, weaker across clusters
      const a = src[e], b = dst[e]; const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      const f = (comm[a] === comm[b] ? 0.06 : 0.004) * (d - o.ideal) / d;
      fx[a] += dx * f; fy[a] += dy * f; fx[b] -= dx * f; fy[b] -= dy * f;
    }
    for (let i = 0; i < N; i++) {                              // cluster gravity + clamped, cooling step
      const c = comm[i];
      let sx = fx[i] + (o.cx[c] - x[i]) * 0.02, sy = fy[i] + (o.cy[c] - y[i]) * 0.02;
      const s = Math.sqrt(sx * sx + sy * sy);
      if (s > maxStep) { sx *= maxStep / s; sy *= maxStep / s; }
      x[i] += sx; y[i] += sy;
    }
  }
}
```

Notes: if the data has no community field, run label propagation or Louvain once and cache it. The phyllotaxis seed leaves visible sunflower spirals inside clusters (see `out-t1b.png`); raise `iters` to 80 or jitter the seed if you do not want that signature — or keep it, it is a pleasant one. The layout is fully deterministic.

### 2b. d3-force in a Worker **[tested]**

Real numbers, 300 ticks: **5k/15k = 3.6 s; 10k/40k = 9.1 s** in a Worker in Edge (Node was slower: 14.5 and 43 ms/tick). Barnes–Hut with `theta(0.9)` and a `distanceMax` is what keeps it there; the defaults are noticeably slower. This is a loading-screen cost from random positions. Seed from §2a and run about 60 ticks instead.

```js
// worker source (classic worker; the vendored d3 files are UMD and need this order)
importScripts('/design/shared/vendor/d3-dispatch.min.js', '/design/shared/vendor/d3-quadtree.min.js',
              '/design/shared/vendor/d3-timer.min.js', '/design/shared/vendor/d3-force.min.js');
onmessage = (ev) => {
  const { n, src, dst, x, y, ticks, every } = ev.data;
  const deg = new Uint16Array(n); for (let e = 0; e < src.length; e++) { deg[src[e]]++; deg[dst[e]]++; }
  const nodes = Array.from({ length: n }, (_, i) => (x ? { x: x[i], y: y[i] } : {}));
  const links = Array.from(src, (s, e) => ({ source: s, target: dst[e] }));
  const sim = d3.forceSimulation(nodes)
    .alphaDecay(1 - Math.pow(0.001, 1 / ticks))            // reach alphaMin exactly at the last tick
    .velocityDecay(0.4)
    .force('charge', d3.forceManyBody().strength(-30).theta(0.9).distanceMax(600))
    .force('link', d3.forceLink(links).distance(30)
      .strength((l) => 1 / Math.min(deg[l.source.index], deg[l.target.index])))
    .force('x', d3.forceX().strength(0.02)).force('y', d3.forceY().strength(0.02))
    .stop();
  for (let t = 1; t <= ticks; t++) {
    sim.tick();
    if (t % every === 0 || t === ticks) {                   // progressive snapshots, transferred not copied
      const out = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { out[i * 2] = nodes[i].x; out[i * 2 + 1] = nodes[i].y; }
      postMessage({ tick: t, positions: out }, [out.buffer]);
    }
  }
};
```

On the page, each snapshot goes into the `zw` half of the position texture and `uMix` eases toward it over about 400 ms, so the graph visibly settles. With no network at runtime the worker must load from the static server; if you build it from a Blob, prefix the `importScripts` URLs with `location.origin` (a Blob worker has no base URL — this bit me in testing).

ForceAtlas2 (graphology) gives better hub/cluster separation than d3-force for scale-free graphs and has a worker build with `barnesHutOptimize`, but it is not vendored and I did not time it.

### 2c. GPU n-body and springs

**WebGL2, ping-pong float texture [tested: 0.83 ms/step at 10k/40k; communities emerge from random positions in about 600 steps ≈ 0.5 s].** State is one `RGBA32F` texture (`xy` position, `zw` velocity). Adjacency is CSR in two textures. The fragment shader loops over all nodes for repulsion — 10⁸ texel fetches per step at 10k, which is nothing for a discrete GPU.

```glsl
#version 300 es
precision highp float; precision highp sampler2D; precision highp int;
uniform sampler2D uState;      // xy = position, zw = velocity
uniform sampler2D uAdj;        // RG32F: x = offset into uNbr, y = degree
uniform sampler2D uNbr;        // R32F: neighbour node index
uniform int uN, uTexW, uNbrW;
uniform float uRepel, uSpring, uRest, uGravity, uDamp, uDt, uMaxSpeed;
out vec4 o;
ivec2 tc(int i, int w){ return ivec2(i % w, i / w); }
void main(){
  ivec2 me = ivec2(gl_FragCoord.xy);
  int i = me.y * uTexW + me.x;
  vec4 s = texelFetch(uState, me, 0);
  if (i >= uN) { o = s; return; }
  vec2 p = s.xy, f = vec2(0.0);
  for (int j = 0; j < uN; j++) {                         // all-pairs repulsion, softened 1/r (self term is zero)
    vec2 d = p - texelFetch(uState, tc(j, uTexW), 0).xy;
    f += d * (uRepel / (dot(d, d) + 9.0));
  }
  vec2 a = texelFetch(uAdj, me, 0).xy;
  int off = int(a.x), deg = min(int(a.y), 96);           // cap the loop; hubs beyond the cap lose some springs
  float k = uSpring / sqrt(max(a.y, 1.0));               // degree-normalised so hubs do not collapse
  for (int n = 0; n < deg; n++) {
    int j = int(texelFetch(uNbr, tc(off + n, uNbrW), 0).r);
    vec2 d = texelFetch(uState, tc(j, uTexW), 0).xy - p;
    float l = length(d) + 1e-4;
    f += d / l * (l - uRest) * k;
  }
  f -= p * uGravity;
  vec2 v = (s.zw + f * uDt) * uDamp;
  float sp = length(v); if (sp > uMaxSpeed) v *= uMaxSpeed / sp;
  o = vec4(p + v * uDt, v);
}
```

Working parameters: `uRepel 4, uSpring 0.6, uRest 6, uGravity 0.08, uDamp 0.82, uDt 0.12, uMaxSpeed 60`. Equilibrium radius scales as `sqrt(uRepel · N / uGravity)`; my first guess (`repel 60, gravity 0.03`) flung the graph to a radius of about 4500, so compute this before tuning by eye. Each step: bind FBO B, draw a full-screen triangle sampling A, swap. Draw nodes straight from the state texture with `texelFetch(uState, ivec2(gl_InstanceID % w, gl_InstanceID / w), 0)`. A full readback for labels or picking (`readPixels` of the 100×100 float texture) took 2–2.6 ms; do it a few times per second, or asynchronously with a PBO (§5.5).

For integrated GPUs, replace the all-pairs loop: (a) sample every k-th node with a per-frame rotating offset and scale by k (noisy but cheap); or (b) splat nodes into a coarse mass/centre-of-mass grid with additive blending and take far-field force from the grid, near-field from a few exact neighbours. cosmos.gl's dependence on `EXT_float_blend` for its many-body force suggests it does something of this kind, but I have not confirmed its internals.

**WebGPU compute [tested: 1.49 ms/step at 10k/40k].** Storage buffers remove the degree cap and the index-in-float trick. It was slower than WebGL2 on this machine, plausibly because of storage-buffer bounds checks in the N² loop; the reason to use WebGPU is cleaner code and scatter writes, not speed at this scale.

```wgsl
struct Params { repel: f32, spring: f32, rest: f32, gravity: f32, damp: f32, dt: f32, maxSpeed: f32, count: f32 };
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<vec4f>;        // xy = position, zw = velocity
@group(0) @binding(2) var<storage, read_write> dst: array<vec4f>;
@group(0) @binding(3) var<storage, read> adj: array<vec2u>;        // (offset, degree)
@group(0) @binding(4) var<storage, read> nbr: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let n = u32(P.count);
  if (i >= n) { return; }
  let s = src[i];
  let p = s.xy;
  var f = vec2f(0.0);
  for (var j = 0u; j < n; j++) {
    let d = p - src[j].xy;
    f += d * (P.repel / (dot(d, d) + 9.0));
  }
  let a = adj[i];
  let k = P.spring / sqrt(max(f32(a.y), 1.0));
  for (var e = 0u; e < a.y; e++) {
    let d = src[nbr[a.x + e]].xy - p;
    let l = length(d) + 1e-4;
    f += d / l * (l - P.rest) * k;
  }
  f -= p * P.gravity;
  var v = (s.zw + f * P.dt) * P.damp;
  let sp = length(v);
  if (sp > P.maxSpeed) { v *= P.maxSpeed / sp; }
  dst[i] = vec4f(p + v * P.dt, v);
}
```

Dispatch `ceil(N/64)` workgroups with two bind groups that swap `src`/`dst`. The vertex shader can read the same storage buffer by `@builtin(instance_index)`. See `t3-webgpu.html` for the full pipeline, compilation-info logging and `mapAsync` readback (4.3 ms).

**three.js TSL [tested on r187, both backends].** The vendored build supports this exact pattern, and with `forceWebGL: true` the same code ran on the WebGL2 fallback (I did not check how three implements compute there):

```js
import * as THREE from 'three/webgpu';      // import map: 'three' and 'three/webgpu' → three.webgpu.js, 'three/tsl' → three.tsl.js
import { Fn, instancedArray, instanceIndex, uniform, vec3, sin, cos, time } from 'three/tsl';
const renderer = new THREE.WebGPURenderer(); await renderer.init();
const homeBuf = instancedArray(homeFloat32, 'vec3');     // true layout positions
const posBuf  = instancedArray(N, 'vec3'), velBuf = instancedArray(N, 'vec3');
const stiffness = uniform(4.0), damping = uniform(0.9), dt = uniform(1 / 60);
const update = Fn(() => {
  const p = posBuf.element(instanceIndex), v = velBuf.element(instanceIndex), h = homeBuf.element(instanceIndex);
  const swirl = vec3(sin(p.y.mul(0.05).add(time)), cos(p.x.mul(0.05).sub(time)), 0).mul(6.0);
  v.assign(v.add(h.sub(p).mul(stiffness).add(swirl).mul(dt)).mul(damping));   // .assign(), never JS '='
  p.addAssign(v.mul(dt));
})().compute(N);
const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
material.positionNode = posBuf.toAttribute();
const sprites = new THREE.Sprite(material); sprites.count = N; sprites.frustumCulled = false;
renderer.setAnimationLoop(() => { renderer.compute(update); renderer.render(scene, camera); });
```

Observed quirk: `renderer.getArrayBufferAsync(posBuf.value)` returned 40 000 floats on WebGPU (vec3 padded to 16 bytes) and 30 000 on the WebGL2 fallback. Index readbacks with the right stride per backend, or use `vec4`.

### 2d. 3D layouts

- **Lift a 2D layout.** Keep §2a's x/y and give z a *meaning*: year (strata, tested in `t4-misc.html?mode=3d`), node kind, or provenance (book / human / agent on three sheets). This is the most legible 3D because the plan view is unchanged.
- **Force in 3D.** The §2c kernels extend to `vec3` using two state textures (position, velocity) and two colour attachments, or the WGSL version with `vec4f` pairs. An extra dimension lets clusters separate more easily, but the picture then depends on the camera angle.
- **Sphere.** Cluster centres on a Fibonacci sphere, members in a spherical cap (§2e `celestialSphere`). Looked at from inside it is a planetarium; from outside, a globe.
- **Shells.** Radius = BFS depth from a chosen work, direction from the 2D layout angle.

3D costs you: labels need projection and depth-sorted priority, edges overlap more (use fog, §3.8), and picking needs the ID buffer. Give the camera a preferred "home" pose in which the layout reads as 2D.

### 2e. Non-force layouts with artistic potential **[tested: all NaN-free, 1–6 ms at 10k]**

These are deterministic, instant and *explainable* ("radius is time") — a property force layouts lack. Full source with the spanning tree is in `node-tests2.mjs`.

```js
const GA = Math.PI * (3 - Math.sqrt(5));

// Phyllotaxis: rank k → sunflower position. Rank by importance so hubs sit at the centre.
function phyllotaxis(order, spacing = 6) {
  const x = new Float32Array(order.length), y = new Float32Array(order.length);
  order.forEach((i, k) => { const r = spacing * Math.sqrt(k + 0.5), t = k * GA; x[i] = r * Math.cos(t); y[i] = r * Math.sin(t); });
  return { x, y };
}

// Concentric time: radius = year, angular sector = community (sector width ∝ community size).
function radialByTime(g, y0 = 1850, y1 = 2026, r0 = 120, r1 = 700) {
  const { N, C, comm, year } = g, x = new Float32Array(N), y = new Float32Array(N);
  const sizes = new Uint32Array(C), seen = new Uint32Array(C); for (let i = 0; i < N; i++) sizes[comm[i]]++;
  const start = new Float32Array(C + 1); for (let c = 0; c < C; c++) start[c + 1] = start[c] + sizes[c] / N * Math.PI * 2;
  for (let i = 0; i < N; i++) {
    const c = comm[i], f = (seen[c]++ + 0.5) / sizes[c];
    const a = start[c] + f * (start[c + 1] - start[c]) * 0.92, r = r0 + (year[i] - y0) / (y1 - y0) * (r1 - r0);
    x[i] = r * Math.cos(a); y[i] = r * Math.sin(a);
  }
  return { x, y };
}

// Spiral galaxy: communities ride logarithmic arms (pitch ≈ 14°), with gaussian scatter that tightens toward the rim.
function spiralGalaxy(g, rnd, arms = 4, R = 700) {
  const { N, comm } = g, x = new Float32Array(N), y = new Float32Array(N);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) * 0.87;
  for (let i = 0; i < N; i++) {
    const arm = comm[i] % arms, t = Math.pow(rnd(), 0.7), r = R * t;
    const theta = arm / arms * Math.PI * 2 + Math.log(1 + r / 40) / Math.tan(14 * Math.PI / 180) * 0.25 + gauss() * 0.22 * (1 - 0.6 * t);
    x[i] = r * Math.cos(theta) + gauss() * 8; y[i] = r * Math.sin(theta) + gauss() * 8;
  }
  return { x, y };
}

// Hilbert curve: 1-D order (e.g. sorted by community, then year) → plane, preserving locality.
function hilbertD2XY(order, d) {
  let x = 0, y = 0, t = d;
  for (let s = 1; s < (1 << order); s <<= 1) {
    const rx = 1 & (t >> 1), ry = 1 & (t ^ rx);
    if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } const q = x; x = y; y = q; }
    x += s * rx; y += s * ry; t >>= 2;
  }
  return [x, y];
}

// Poincaré disk from a spanning tree: angle = leaf-count wedge (as in a radial dendrogram),
// hyperbolic radius ∝ depth, euclidean r = tanh(ρ/2). Infinite room at the rim.
//   x[u] = tanh(depth[u] * 0.55 / 2) * cos(angle[u])
// Refocus on disk point a with a Möbius translation z' = (z − a) / (1 − conj(a)·z):
function mobius(zx, zy, ax, ay) {
  const nx = zx - ax, ny = zy - ay, dx = 1 - (ax * zx + ay * zy), dy = -(ax * zy - ay * zx), d = dx * dx + dy * dy;
  return [(nx * dx + ny * dy) / d, (ny * dx - nx * dy) / d];
}

// Celestial sphere: community patches on a Fibonacci sphere; chart it stereographically for a star-atlas plate.
const stereographic = (x, y, z, R) => [2 * R * x / (R + y), 2 * R * z / (R + y)];
```

Also in the test file: **strata** (one band per decade, x by community then degree, a sinusoidal sedimentary wobble); **radial dendrogram / tree of life** (BFS forest from the highest-degree nodes, each child takes a consecutive angular wedge proportional to its leaf count, radius = depth; the test graph had depth 6); the full `celestialSphere`.

The Möbius translation is two lines of GLSL: do it in the vertex shader with the focus point as a uniform and you get smooth hyperbolic focus-plus-context navigation for free. **UMAP-like islands**: real UMAP needs embeddings and is not vendored; §2a already gives the "islands" look. If node embeddings exist, compute a 2D projection offline and ship it as data. I did not test umap-js.

**Honesty note on layouts.** A non-force layout places nodes by attribute, so proximity no longer means relatedness. Say so in the legend ("distance from centre = year"), and let real edges carry the relations.

---

## 3. Rendering recipes

All shaders are GLSL ES 3.00. Shared conventions: `uCenter` = camera centre in world units, `uZoom` = device pixels per world unit, `uViewport` = backing-store size in pixels. Every post pass uses this vertex shader with an empty VAO and `gl.drawArrays(gl.TRIANGLES, 0, 3)`:

```glsl
#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
```

### 3.1 Nodes: instanced discs with gaussian skirt, twinkle, focus **[tested]**

```glsl
#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 aCorner;     // per-vertex quad corner in [-1,1]  (TRIANGLE_STRIP: -1,-1  1,-1  -1,1  1,1)
layout(location=1) in vec4 aColor;      // per-instance rgb + intensity (normalised bytes)
layout(location=2) in vec2 aSizeSeed;   // per-instance radius in px at zoom 1, random seed 0..1
uniform sampler2D uPos, uFocus; uniform int uTexW;
uniform float uMix, uZoom, uTime, uTwinkle, uGain;
uniform vec2 uCenter, uViewport;
out vec2 vUv; out vec3 vColor; out float vR, vQuadR;
vec2 fetchPos(sampler2D pos, int texW, float m, int i){
  vec4 P = texelFetch(pos, ivec2(i % texW, i / texW), 0);
  return mix(P.xy, P.zw, m);
}
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
void main(){
  int id = gl_InstanceID;
  vec2 world = fetchPos(uPos, uTexW, uMix, id);
  float focus = texelFetch(uFocus, ivec2(id % uTexW, id / uTexW), 0).r * 2.0;   // 1.0 = neutral
  float r = aSizeSeed.x * pow(uZoom, 0.5) * mix(0.7, 1.6, clamp(focus - 0.5, 0.0, 1.0));
  float fade = min(1.0, r * r / 0.5625);       // below 0.75 px radius: keep the size, lose energy instead
  r = max(r, 0.75);
  // decorative twinkle: slow (0.1–0.4 Hz), per-node hashed rate + phase, amplitude-limited
  float tw = 1.0 + uTwinkle * 0.3 * sin(uTime * (0.6 + 1.9 * hash11(aSizeSeed.y * 91.7)) + 6.2831853 * aSizeSeed.y);
  vR = r; vQuadR = r * 5.0 + 1.0;
  vUv = aCorner;
  vColor = aColor.rgb * aColor.a * fade * tw * focus * uGain;
  vec2 px = (world - uCenter) * uZoom + aCorner * vQuadR;
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
}
```
```glsl
#version 300 es
precision highp float;
in vec2 vUv; in vec3 vColor; in float vR, vQuadR;
out vec4 o;
void main(){
  float q = length(vUv);
  if (q > 1.0) discard;
  float d = q * vQuadR;                               // px from centre
  float core = clamp(vR - d + 0.5, 0.0, 1.0);          // hard disc, 1 px analytic AA
  float x = d / (vR * 1.8);
  float halo = 0.10 * exp(-x * x) * (1.0 - smoothstep(0.7, 1.0, q)); // gaussian skirt, windowed to the quad
  o = vec4(vColor * (core + halo), 1.0);               // premultiplied; blend ONE, ONE
}
```

Design decisions baked in: radius grows with `zoom^0.5` (semantic, not geometric); sub-pixel points keep their size and lose energy, so far-zoom fields shimmer less; `uTwinkle` is a single uniform the "freeze decoration" toggle sets to 0. Do not use `gl.POINTS` for nodes: point-size limits vary by driver and points are culled by their centre, so large sprites pop at screen edges.

`uGain` is the whiteout guard, and you need it. My first render with a 0.22 halo and no gain was a white blob. Light per pixel grows roughly as `1/zoom` when zooming out (N sprites in a shrinking area), so:

```js
const gain = Math.min(1, Math.max(0.05, cam.zoom / (2.5 * dpr)));   // tested starting point
gl.uniform1f(pNode.u.uGain, Math.sqrt(gain));   // nodes
gl.uniform1f(pEdge.u.uGain, gain);              // edges
```

This is tuned for the §2a layout's density. Denser layouts (radial-by-time was) need a lower reference; derive it as `k · sqrt(layoutArea / N)`.

### 3.2 Edges: thick, antialiased, curved, flowing — one instanced draw **[tested]**

Geometry is a strip of `SEG + 1` cross-sections; each vertex carries `(t, side)`. The vertex shader evaluates a quadratic bezier in screen space and extrudes along the analytic normal. With `SEG = 16` and 40k edges it is 1.36 M vertices and costs well under 1 ms on the test GPU. Use `SEG = 1` for straight edges or far zoom.

```glsl
#version 300 es
precision highp float; precision highp sampler2D; precision highp int;
layout(location=0) in vec2 aTS;         // per-vertex: t along the edge (0..1), side (-1 | +1)
layout(location=1) in uvec2 aEnds;      // per-instance: source index, target index  (vertexAttribIPointer!)
layout(location=2) in vec4 aEdge;       // per-instance: width px, curvature, phase 0..1, type
layout(location=3) in vec4 aColor;      // per-instance rgb + intensity
uniform sampler2D uPos, uFocus; uniform int uTexW;
uniform float uMix, uZoom;
uniform vec2 uCenter, uViewport;
out float vAcross, vHalf, vT, vLen, vPhase, vType; out vec3 vColor;
// + fetchPos() exactly as in the node shader
void main(){
  int ia = int(aEnds.x), ib = int(aEnds.y);
  vec2 A = (fetchPos(uPos, uTexW, uMix, ia) - uCenter) * uZoom;     // px, origin = screen centre
  vec2 B = (fetchPos(uPos, uTexW, uMix, ib) - uCenter) * uZoom;
  float fa = texelFetch(uFocus, ivec2(ia % uTexW, ia / uTexW), 0).r * 2.0;
  float fb = texelFetch(uFocus, ivec2(ib % uTexW, ib / uTexW), 0).r * 2.0;
  vec2 AB = B - A; float len = length(AB);
  vec2 perp = len > 1e-4 ? vec2(-AB.y, AB.x) / len : vec2(0.0, 1.0);
  vec2 C = 0.5 * (A + B) + perp * len * aEdge.y;                    // quadratic control point
  float t = aTS.x, it = 1.0 - t;
  vec2 p   = it * it * A + 2.0 * it * t * C + t * t * B;
  vec2 tan = 2.0 * it * (C - A) + 2.0 * t * (B - C);
  float tl = length(tan);
  vec2 n = tl > 1e-5 ? vec2(-tan.y, tan.x) / tl : perp;
  float w = aEdge.x * clamp(pow(uZoom, 0.35), 0.6, 2.5);
  float fade = min(1.0, w);                 // sub-pixel width → keep 1 px, scale energy (kills moiré and shimmer)
  w = max(w, 1.0);
  float halfW = 0.5 * w;
  p += n * aTS.y * (halfW + 1.0);           // +1 px fringe for the AA ramp
  vAcross = aTS.y * (halfW + 1.0); vHalf = halfW; vT = t; vLen = len; vPhase = aEdge.z; vType = aEdge.w;
  vColor = aColor.rgb * aColor.a * fade * min(fa, fb);      // an edge is only as focused as its dimmer end
  gl_Position = vec4(p * 2.0 / uViewport, 0.0, 1.0);
}
```
```glsl
#version 300 es
precision highp float;
in float vAcross, vHalf, vT, vLen, vPhase, vType; in vec3 vColor;
uniform float uTime, uFlow, uGain;
out vec4 o;
void main(){
  float a = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);            // analytic AA across the line
  // edge-type encoding (static, learnable): type 1 = dashed, 12 px period in screen space
  if (vType > 0.5 && vType < 1.5) a *= step(0.45, fract(vT * vLen / 12.0));
  // relational flow: ONE pulse per edge, always source → target, constant px speed, comet tail behind the head
  float cycle = max(vLen, 60.0) + 240.0;                              // px travelled per loop (adds a rest gap)
  float head  = fract(uTime * 45.0 / cycle + vPhase) * cycle;         // px along the edge
  float back  = head - vT * vLen;                                     // distance behind the head
  float pulse = back > 0.0 ? exp(-back / 28.0) : 0.0;
  vec3 c = vColor * a * (0.55 * uGain + uFlow * 3.0 * pulse * sqrt(uGain));
  o = vec4(c, 1.0);
}
```

Buffer setup detail that is easy to get wrong: integer attributes need `gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_INT, 0, 0)`, not `vertexAttribPointer`.

Because each instance is one curve, there are no joins and no miters to compute. You only need miter/round-join machinery (Terrell's instanced lines, `regl-gpu-lines`, three's `Line2`) for multi-segment polylines such as bundled routes, contours or dendrite paths; for those, `LineSegments2` from the vendored `three-addons/lines/` is the pragmatic choice.

**Cheap edge bundling [sketch — a variation of the tested shader].** Real FDEB compares every edge with every other edge on each iteration and is slow on the CPU (one comparison paper reports 32.5 s for force-directed bundling against 45 ms for KDEEB and 5 ms for CUBu on the same dataset); KDE-based bundling is image-space and GPU-friendly but a project in itself. Hierarchical bundling through cluster centres gets most of the look for nothing: make inter-community edges cubic beziers whose inner control points are pulled toward the two cluster centres by a bundling strength β (Holten's idea, with a two-level hierarchy).

```glsl
// extra per-instance attribute: vec4 aCentres = (centre of src community, centre of dst community), world units
uniform float uBundle;                                   // 0 = straight … 0.85 = tight bundles
vec2 Ca = (aCentres.xy - uCenter) * uZoom, Cb = (aCentres.zw - uCenter) * uZoom;
vec2 P1 = mix(A, Ca, uBundle), P2 = mix(B, Cb, uBundle);
float it = 1.0 - t;
vec2 p   = it*it*it*A + 3.0*it*it*t*P1 + 3.0*it*t*t*P2 + t*t*t*B;
vec2 tan = 3.0*it*it*(P1 - A) + 6.0*it*t*(P2 - P1) + 3.0*t*t*(B - P2);
```

Animate `uBundle` with zoom (tight when far, relaxed when near) so bundles dissolve into individual relations as you approach. Bundling hides which exact endpoints an edge has; restore it on hover by setting the hovered node's edges to β = 0.

### 3.3 Decorative versus relational motion

This is BRIEF §5's honesty rule, made operational. Adopt it or write your own equivalent explicitly:

| Channel | Reserved for | Decoration may not |
|---|---|---|
| A continuous stroke from one node to another | a real edge | draw any node-to-node stroke |
| Directed travel along a stroke (the comet pulse) | a real directed relation, source → target | move anything along a real edge's path |
| Dash pattern, edge hue | relation type | vary per frame |
| Node position (after transitions settle) | the layout rule stated in the legend | displace a node beyond its own radius without a visible tether or return |
| Node size | degree / importance | pulse in size |

Decoration gets what is left: sub-0.5 Hz non-directional scintillation inside a node's own footprint, background fields, and particles that never trace node-to-node paths. Give decoration a different temporal signature (slow, aperiodic, phase-hashed) from relational motion (constant pixel speed, directional, one pulse per edge). And provide the **truth toggle**: one key sets `uTwinkle`, `uFlow`-independent ambient motion and background time to 0. Whatever still moves or connects is data. All shaders above expose those uniforms.

### 3.4 Bloom and tonemapping **[tested]**

Render the scene to `RGBA16F`, then a 13-tap downsample chain (Jimenez, *Call of Duty: Advanced Warfare*; weights as in the LearnOpenGL write-up) and a 3×3 tent upsample accumulated additively.

```glsl
// DOWNSAMPLE (uTexel = 1 / source size; uThreshold > 0 only on the first pass)
#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
void main(){
  vec2 t = uTexel;
  vec3 a = texture(uSrc, vUv + t * vec2(-2.0,  2.0)).rgb, b = texture(uSrc, vUv + t * vec2(0.0,  2.0)).rgb, c = texture(uSrc, vUv + t * vec2(2.0,  2.0)).rgb;
  vec3 d = texture(uSrc, vUv + t * vec2(-2.0,  0.0)).rgb, e = texture(uSrc, vUv).rgb,                        f = texture(uSrc, vUv + t * vec2(2.0,  0.0)).rgb;
  vec3 g = texture(uSrc, vUv + t * vec2(-2.0, -2.0)).rgb, h = texture(uSrc, vUv + t * vec2(0.0, -2.0)).rgb, i = texture(uSrc, vUv + t * vec2(2.0, -2.0)).rgb;
  vec3 j = texture(uSrc, vUv + t * vec2(-1.0,  1.0)).rgb, k = texture(uSrc, vUv + t * vec2(1.0,  1.0)).rgb;
  vec3 l = texture(uSrc, vUv + t * vec2(-1.0, -1.0)).rgb, m = texture(uSrc, vUv + t * vec2(1.0, -1.0)).rgb;
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uThreshold > 0.0) {                              // soft-knee bright pass
    float br = max(s.r, max(s.g, s.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee); soft = soft * soft / (4.0 * uKnee + 1e-4);
    s *= max(soft, br - uThreshold) / max(br, 1e-4);
  }
  o = vec4(max(s, 0.0), 1.0);
}
```
```glsl
// UPSAMPLE (drawn with blend ONE, ONE onto the next-larger mip; uTexel = 1 / source size)
#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uRadius;
void main(){
  vec2 t = uTexel * uRadius;
  vec3 s = texture(uSrc, vUv).rgb * 4.0;
  s += (texture(uSrc, vUv + vec2(t.x, 0.0)).rgb + texture(uSrc, vUv - vec2(t.x, 0.0)).rgb + texture(uSrc, vUv + vec2(0.0, t.y)).rgb + texture(uSrc, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(uSrc, vUv + t).rgb + texture(uSrc, vUv - t).rgb + texture(uSrc, vUv + vec2(t.x, -t.y)).rgb + texture(uSrc, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(s / 16.0, 1.0);
}
```
Per frame: with blending off, run the downsample from the scene into `mips[0]` (threshold 0.35, knee 0.25) and then from each mip into the next (threshold 0); with blending `ONE, ONE`, run the upsample from `mips[i]` into `mips[i-1]` for `i = MIPS-1 … 1`. `mips[0]` is then the bloom texture. Targets are `RGBA16F`, `LINEAR`, `CLAMP_TO_EDGE`, at 1/2 … 1/64 size; the loop is in `t1-render.html`.

Composite, tonemap, and de-band:

```glsl
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }   // Narkowicz fit
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }            // interleaved gradient noise
// main:
vec3 c = texture(uScene, uv).rgb + texture(uBloom, uv).rgb * uBloomAmt;   // uBloomAmt ≈ 0.5
c = aces(c * uExposure);
c = pow(c, vec3(1.0 / 2.2));
c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;                                  // kills banding in dark gradients
```

ACES desaturates bright colours toward white, which suits stars and plankton. For saturated zine palettes use a hue-preserving curve instead: tonemap luminance only (`c *= aces(vec3(L)).r / L`) or plain Reinhard on luminance. Bloom is not a fix for whiteout; fix exposure first (§3.1), then add bloom.

### 3.5 Dither and quantisation **[tested]**

Bayer 8×8 generated arithmetically (verified to reproduce the standard 4×4 matrix and to be a permutation of 0..63):

```glsl
float bayer8(ivec2 p){ int x = p.x & 7, y = p.y & 7, v = 0;
  for (int b = 0; b < 3; b++) v = (v << 2) | ((((x ^ y) >> b) & 1) << 1) | ((y >> b) & 1);
  return (float(v) + 0.5) / 64.0; }
// main, after tonemap + gamma:
vec2 cell = floor(gl_FragCoord.xy / uPixel);                       // uPixel = block size in device px
vec2 uv = (cell + 0.5) * uPixel / vec2(textureSize(uScene, 0));    // pixelate: sample once per block
// 1-bit, two inks:
float l = smoothstep(0.10, 0.85, dot(c, vec3(0.2126, 0.7152, 0.0722)));   // set black/white points BEFORE quantising
c = mix(vec3(0.035, 0.03, 0.06), vec3(0.96, 0.93, 0.84), step(bayer8(ivec2(cell)), l));
// or n levels per channel:
c = floor(c * (levels - 1.0) + 0.5 + (bayer8(ivec2(cell)) - 0.5)) / (levels - 1.0);
```

Lessons from the test renders: without the `smoothstep` black point the nebula background dithers into a uniform dot screen over the whole frame; and a 1-bit dither of a blown-out additive image is a white disc (`out-t1c.png`), so 1-bit styles need *lower* exposure and no halo. Bayer reads as "computational / zine"; for an organic stipple use blue noise: `step(texture(uBlue, gl_FragCoord.xy / 64.0).r, l)` with a 64×64 `REPEAT`/`NEAREST` texture (Christoph Peters publishes free void-and-cluster textures — check the licence on the page, and vendor the file). Interleaved gradient noise above is a texture-free middle ground. Lock the dither to the screen, not the world, or it will crawl when panning — unless crawl is the effect you want. Scale `uPixel` by `devicePixelRatio`. The vendored `RenderPixelatedPass` and `HalftonePass` are ready-made alternatives in three.js.

### 3.6 Depth of field and fog for 3D point clouds **[tested]**

With additive sprites, depth of field is a vertex-shader trick: grow each sprite by its circle of confusion and divide its brightness by the area ratio. No blur pass, no sorting.

```glsl
#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 aPos;
layout(location=2) in vec4 aColor;
uniform mat4 uView, uProj; uniform vec2 uViewport;
uniform float uSize, uFocus, uAperture, uMaxCoc, uFog;
out vec2 vUv; out vec3 vColor; out float vBlur;
void main(){
  vec4 v = uView * vec4(aPos, 1.0);
  float depth = max(-v.z, 1e-3);                              // distance along the view axis
  float pxPerUnit = uProj[1][1] * 0.5 * uViewport.y / depth;  // world unit → px at this depth
  float r   = max(uSize * pxPerUnit, 0.6);                    // in-focus radius, px
  float coc = min(uAperture * abs(depth - uFocus) / depth, uMaxCoc);   // circle-of-confusion radius, px
  float R   = r + coc;
  vBlur = coc / R;
  float energy = (r * r) / (R * R);                           // same light spread over a bigger disc
  float fog = exp(-uFog * depth);
  vColor = aColor.rgb * energy * fog * min(1.0, uSize * pxPerUnit / 0.6);
  vUv = aCorner;
  vec4 clip = uProj * v;
  clip.xy += aCorner * (R + 1.0) * 2.0 / uViewport * clip.w;  // expand in screen space
  gl_Position = clip;
}
```
```glsl
#version 300 es
precision highp float;
in vec2 vUv; in vec3 vColor; in float vBlur; out vec4 o;
void main(){
  float q = length(vUv); if (q > 1.0) discard;
  float sharp = exp(-q * q * 4.0) * 2.2;                                            // in focus: gaussian core
  float bokeh = smoothstep(1.0, 0.9, q) * (0.75 + 0.5 * smoothstep(0.6, 0.95, q)); // out of focus: flat disc, bright rim
  o = vec4(vColor * mix(sharp, bokeh, smoothstep(0.15, 0.6, vBlur)), 1.0);
}
```

Tested values: `uSize 1.6` world units, `uAperture 26`, `uMaxCoc 28` px, `uFog 0.0006`, focus distance ≈ 0.8 × orbit distance. **Cap the CoC**: every blurred sprite is `(2R)²` pixels of overdraw, and a foreground node at CoC 100 px costs 40 000 px. Set `uFocus` from the hovered or selected node's depth and ease it with the spring in §5.2 — a focus pull is the most cinematic thing a 3D graph can do. Edges in 3D: project both ends in the vertex shader and extrude in screen space exactly as in §3.2, applying fog per vertex. Skip DoF on edges; fade them by CoC instead.

### 3.7 Background that stays subordinate **[tested]**

```glsl
#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = R * p * 2.03 + 17.0; a *= 0.5; } return s; }
void main(){
  vec2 px = (vUv - 0.5) * uViewport;
  // parallax: the backdrop follows the camera at 25 % speed and zooms with a damped exponent → reads as "far away"
  vec2 p = (px / pow(uZoom, 0.25) + uCenter * 0.25) / 900.0;
  vec2 warp = vec2(fbm(p * 1.3 + uTime * 0.004), fbm(p * 1.3 + 7.7 - uTime * 0.003));
  float n = fbm(p * 2.0 + 1.6 * warp);
  float m = smoothstep(0.35, 0.85, n);
  vec3 col = mix(vec3(0.004, 0.006, 0.012), vec3(0.020, 0.030, 0.060), m) + vec3(0.030, 0.012, 0.020) * smoothstep(0.55, 0.95, fbm(p * 3.1 - warp));
  float vig = smoothstep(1.25, 0.25, length((vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0)));
  o = vec4(col * mix(0.35, 1.0, vig), 1.0);       // peak ≈ 0.08 linear: an order of magnitude under node cores
}
```

Rules for subordination: peak luminance at most a tenth of a node core; spatial frequency at least 10× lower than node spacing; drift periods of minutes; no point-like or line-like features (they would read as nodes or edges). Better still, derive the background from the data: use the density field of §4.2 as the nebula's mask so the clouds sit where knowledge is — then it is no longer decoration. Variants: **caustics** = `pow(abs(sin(warped fbm × k)), 8)` layered twice at different scales; **paper** = high-frequency fbm at 2–3 % contrast plus sparse fibre streaks, composited with multiply.

---

## 4. Semantic zoom and labels

### 4.1 Level-of-detail design

Define zoom as `z` = CSS px per world unit, with §2a's default spacing of 9 units. Use `smoothstep` bands on `log2(z)` so nothing ever pops:

| Band | z (px/unit) | Shown | Hidden / reduced |
|---|---|---|---|
| **Far** — fields, constellations | < 0.6 | density field / hulls (§4.2); cluster names (≤ 20, large, letterspaced); only inter-cluster edges, bundled; nodes as sub-pixel dust | intra-cluster edges; node labels |
| **Mid** — works and motifs | 0.6–4 | individual nodes sized by degree; hub labels (≤ 60); intra-cluster edges at low gain; field as a faint underlay | passage-level labels |
| **Near** — passages and notes | > 4 | all labels in view (decluttered, ≤ 200); edge types (dash/hue) and flow pulses; node kind glyphs; provenance colouring | field; bundling (β → 0) |

Cross-fade rules:

- Each layer's weight is `smoothstep(lo, hi, log2(z))` with bands overlapping by about one octave. Compute weights once per frame in JS and pass them as uniforms.
- Fade by *importance*: a node label appears when `importance · z > threshold`, so hubs surface first and names arrive in order of significance. This is what makes zooming feel like reading deeper.
- Never change a mark's identity at a threshold (dot → icon). Cross-fade both for an octave.
- Edges: `alpha ∝ uGain` (§3.1), plus fade any edge whose on-screen length exceeds about 1.5 viewport diagonals at near zoom (`vLen` is available) — those are strokes passing through, not relations you can follow.

### 4.2 Cluster fields at far zoom: density splat → isolines **[tested]**

Splat every node as a wide gaussian into a quarter-resolution `RGBA16F` target with additive blending, colour-weighted. One draw, well under 0.1 ms.

```glsl
// splat fragment (quad vUv in [-1,1]); rgb = colour-weighted, a = density
void main(){ float w = exp(-dot(vUv, vUv) * 4.5); o = vec4(vColor * w, w); }
```
```glsl
// field → contours (full-res pass sampling the low-res field with LINEAR)
#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uField; uniform float uLevels, uGain;
void main(){
  vec4 f = texture(uField, vUv);
  float d = f.a * uGain;                                   // smooth scalar density
  vec3 hue = f.rgb / max(f.a, 1e-4);                       // density-weighted mean community colour
  float v = sqrt(d) * uLevels;                             // sqrt: more contour steps in sparse areas
  float band = floor(v) / uLevels;                         // hypsometric tint steps
  float line = 1.0 - smoothstep(0.0, 1.5, abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5));   // ≈1.5 px isolines at integer v
  float index = step(4.5, mod(floor(v + 0.5), 5.0));       // every 5th contour is an index contour
  vec3 c = hue * (0.05 + 0.30 * band) * smoothstep(0.0, 1.0, v);
  c += hue * line * (0.25 + 0.5 * index) * step(0.5, v);
  o = vec4(c, 1.0);
}
```

Tested with a 46 px splat radius, `uLevels 9`, `uGain 0.05` (`out-t4-density.png`, `out-t4-labels.png`). The `fwidth` division keeps lines a constant width regardless of gradient. Options: **metaballs/hulls** = `smoothstep(th - e, th + e, d)` with one threshold; **per-cluster hulls that never merge** = splat community id into separate channels or use the jump-flood Voronoi of §6.8 as a mask; **constant world-size field** = splat radius in world units (the field zooms with the graph) versus the constant-pixel radius used here (the field re-generalises at every zoom like a map — usually nicer). The field is computed from real node positions, so it is data, not decoration; say that in the legend.

### 4.3 Label rendering options, ranked

1. **DOM overlay, ≤ 200 labels [tested].** Real typography for free: the vendored fonts, OpenType features, small caps, italics, `text-shadow` halos, sub-pixel positioning, selection. Position with `transform: translate3d()` only, never `left/top`. Fade with a CSS opacity transition. This is the right answer for Alexandria: labels here are literature, and they should be set as well as the reader's page.
2. **Canvas2D → texture atlas.** Rasterise each visible label once into an atlas canvas at device resolution, upload, draw instanced quads. Use when labels must sit *inside* the WebGL composite (bloom, dither, DoF, 1-bit quantisation — a DOM label will not be dithered). Re-rasterise on zoom-band change, not per frame. Scale quads by at most ±20 % between rasterisations.
3. **MSDF glyph atlas.** One instanced draw for thousands of glyphs, crisp at any scale, cheap outlines and glows. Fragment: `float sd = median(t.r, t.g, t.b); float a = clamp((sd - 0.5) * screenPxRange + 0.5, 0.0, 1.0);`, where `screenPxRange` must stay above 1 (above 2 for clean AA, per msdfgen's notes). Cost: atlases must be generated offline with `msdf-atlas-gen` for each vendored font, and you implement layout and kerning yourself, losing OpenType niceties. Only worth it for more than about 500 simultaneous labels or for labels in 3D. `ogl/extras/Text.js` (vendored) does MSDF layout if you supply the atlas.

For far-zoom cluster names, consider curved text along the hull: an SVG `<textPath>` overlay for ≤ 20 labels is cheap and looks engraved.

### 4.4 Label declutter routine **[tested: 200 labels, 0 overlaps, 7.9 ms first pass, 0.07 ms steady; 197/200 survive a 12 px pan]**

Greedy placement in static priority order against a coarse grid of accepted rectangles, with hysteresis: labels already shown claim their space first, which is what stops flicker.

```js
// order: node ids sorted by priority (degree, recency …) ONCE. toScreen(i) → [sx, sy] in CSS px.
// shown: Map(id → span) of labels currently visible. label(i) → string. host: the overlay element; pool: spare spans.
const meas = document.createElement('canvas').getContext('2d'); meas.font = '12px Georgia';   // same font as the labels
const widthCache = new Float32Array(N);
function declutter({ max = 200, cell = 48, pad = 3, h = 14 } = {}) {
  const gw = Math.ceil(W / cell) + 1, gh = Math.ceil(H / cell) + 1, grid = new Array(gw * gh);
  const acc = [];                                         // accepted: [id, x0, y0, x1, y1]
  const tryPlace = (i) => {
    const [sx, sy] = toScreen(i);
    if (sx < -50 || sy < 0 || sx > W || sy > H) return;
    const w = widthCache[i] || (widthCache[i] = meas.measureText(label(i)).width);
    const x0 = sx + 6 - pad, y0 = sy - h / 2 - pad, x1 = sx + 6 + w + pad, y1 = sy + h / 2 + pad;
    const c0 = Math.max(0, Math.floor(x0 / cell)), c1 = Math.min(gw - 1, Math.floor(x1 / cell));
    const r0 = Math.max(0, Math.floor(y0 / cell)), r1 = Math.min(gh - 1, Math.floor(y1 / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const list = grid[r * gw + c]; if (!list) continue;
      for (const k of list) { const a = acc[k]; if (x0 < a[3] && x1 > a[1] && y0 < a[4] && y1 > a[2]) return; }
    }
    const k = acc.push([i, x0, y0, x1, y1]) - 1;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) (grid[r * gw + c] ||= []).push(k);
  };
  for (const i of shown.keys()) tryPlace(i);             // hysteresis: incumbents first
  for (const i of order) { if (acc.length >= max) break; if (!shown.has(i)) tryPlace(i); }
  return acc;
}
function applyLabels(acc) {                               // pooled spans; opacity transition does the fading
  const keep = new Set(acc.map((a) => a[0]));
  for (const [i, el] of shown) if (!keep.has(i)) { el.classList.remove('on'); shown.delete(i); pool.push(el); }
  for (const a of acc) {
    let el = shown.get(a[0]);
    if (!el) { el = pool.pop() || host.appendChild(document.createElement('span')); el.textContent = label(a[0]);
               shown.set(a[0], el); requestAnimationFrame(() => el.classList.add('on')); }
    el.style.transform = `translate3d(${Math.round(a[1] + 3)}px, ${Math.round(a[2] + 3)}px, 0)`;   // + pad
  }
}
```

Run `declutter` at about 8 Hz and on camera settle; update `transform` of already-accepted labels every frame. Refinements: evict an incumbent only if a challenger's priority exceeds it by a margin; try four anchor positions (E, W, N, S) before rejecting; filter `order` to the current zoom band's importance threshold first; mark node discs as occupied rectangles too so labels do not cover hubs. Round to whole pixels while the camera is still and leave fractional during motion to avoid shimmer.

---

## 5. Camera and interaction

### 5.1 Inertial pan/zoom

Keep zoom in log space so equal wheel deltas give equal perceived steps, smooth exponentially, and re-anchor every frame so the world point under the cursor stays put (invariant verified numerically: error 0).

```js
const cam = { x: 0, y: 0, zoom: 1, logZ: 0, targetLogZ: 0, vx: 0, vy: 0, anchor: null, dragging: false };
const toWorld = (sx, sy) => [cam.x + (sx - W / 2) / cam.zoom, cam.y - (sy - H / 2) / cam.zoom];   // y up
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  cam.targetLogZ = Math.min(Math.log(400), Math.max(Math.log(0.05), cam.targetLogZ - e.deltaY * 0.0015));
  cam.anchor = { sx: e.offsetX, sy: e.offsetY, w: toWorld(e.offsetX, e.offsetY) };
}, { passive: false });
canvas.addEventListener('pointerdown', (e) => { cam.dragging = true; cam.vx = cam.vy = 0; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!cam.dragging) return;
  const dx = -e.movementX / cam.zoom, dy = e.movementY / cam.zoom;
  cam.x += dx; cam.y += dy;
  const dt = Math.max(1 / 240, lastFrameDt);                      // lastFrameDt: seconds, kept by your rAF loop
  cam.vx += (dx / dt - cam.vx) * 0.35; cam.vy += (dy / dt - cam.vy) * 0.35;
});
canvas.addEventListener('pointerup', () => { cam.dragging = false; });
function updateCamera(dt) {
  const k = 1 - Math.exp(-dt / 0.09);                             // 90 ms time constant, frame-rate independent
  cam.logZ += (cam.targetLogZ - cam.logZ) * k; cam.zoom = Math.exp(cam.logZ);
  if (cam.anchor) {                                               // zoom about the cursor
    cam.x = cam.anchor.w[0] - (cam.anchor.sx - W / 2) / cam.zoom;
    cam.y = cam.anchor.w[1] + (cam.anchor.sy - H / 2) / cam.zoom;
    if (Math.abs(cam.targetLogZ - cam.logZ) < 1e-4) cam.anchor = null;
  }
  if (!cam.dragging) {                                            // glide after release
    cam.x += cam.vx * dt; cam.y += cam.vy * dt;
    const decay = Math.exp(-dt / 0.325); cam.vx *= decay; cam.vy *= decay;
  }
}
```

This block is assembled from tested parts (the anchor maths and smoothing) but was not run as a whole **[sketch]**. Always use `1 - exp(-dt/τ)`, never a constant lerp factor: the capture tool's headless rAF ran at 240 Hz, and a per-frame constant would behave four times "stiffer" there than on a 60 Hz laptop.

### 5.2 Critically damped spring, exact **[tested: no overshoot; identical at 60 and 120 Hz to 6 decimals]**

For anything with momentum that must never overshoot — focus distance, orbit angles, a node being dragged, `uMix`:

```js
function springTo(state, target, omega, dt) {       // state = { x, v }; omega ≈ 2π / settle-time-ish (8 → ≈0.6 s)
  const d = state.x - target, e = Math.exp(-omega * dt), c = (state.v + omega * d) * dt;
  state.x = target + (d + c) * e;
  state.v = (state.v - omega * c) * e;
}
```

### 5.3 Smooth fly-to (van Wijk & Nuij) **[tested]**

The optimal path between two views zooms out, pans, and zooms in along a hyperbolic trajectory in (position, view-width) space. Adapted from d3-interpolate's `interpolateZoom` (ISC licence, © Mike Bostock). A view is `{x, y, w}` with `w` = visible world width.

```js
function flyTo(a, b, rho = Math.SQRT2) {
  const rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  const { cosh, sinh, tanh } = Math;
  let S, at;
  if (d2 < 1e-12) {                                   // same centre: pure exponential zoom
    S = Math.log(b.w / a.w) / rho;
    at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) });
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    const b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / rho;
    at = (t) => {
      const s = t * S, u = a.w / (rho2 * d1) * (cosh(r0) * tanh(rho * s + r0) - sinh(r0));
      return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * cosh(r0) / cosh(rho * s + r0) };
    };
  }
  return { at, length: Math.abs(S) };                 // perceptual path length
}
// use: cam.x = p.x; cam.y = p.y; cam.zoom = viewportWidth / p.w;
```

Check: flying from `{0,0,w:100}` to `{5000,2000,w:60}` passes through `w ≈ 5215` at the midpoint and lands exactly. Duration: d3 uses `length · 1000 · rho / √2` ms; for a contemplative app multiply by 1.5–2. `rho` ≈ 1.41 is the paper's recommended value; lower (1.0–1.2) zooms out less and feels calmer. The raw path has non-zero velocity at both ends (Reach & North discuss this), so drive `t` through an ease: `t³(t(6t − 15) + 10)`.

### 5.4 Orbit camera (3D) and ambient drift

**Orbit.** State = target (vec3), yaw, pitch, log-distance; apply §5.1 smoothing to each; clamp pitch to ±85°. Dolly in log space. Pan moves the target in the camera plane scaled by `distance · tan(fov/2) / (H/2)` per pixel. The tested `perspective`/`lookAt` helpers are in `t4-misc.html`; three's `OrbitControls` with `enableDamping` is the shortcut.

**Ambient mode [sketch, built on tested `flyTo`].** A slow tour between cluster centroids with a Lissajous micro-drift so the camera never comes to a dead stop:

```js
function ambientDrift(cam, clusters /* [{x, y, r}] */, viewW) {
  let leg = null, t = 0, dwell = 0, k = 0;
  return function update(dt, time) {
    if (!leg) {
      const c = clusters[k = (k + 1 + Math.floor(Math.random() * 3)) % clusters.length];
      leg = flyTo({ x: cam.x, y: cam.y, w: viewW / cam.zoom }, { x: c.x, y: c.y, w: c.r * 3.2 }, 1.1);
      leg.T = Math.max(14, leg.length * 9);            // seconds — deliberately slow
      t = 0;
    }
    t = Math.min(1, t + dt / leg.T);
    const e = t * t * t * (t * (6 * t - 15) + 10);     // smootherstep: zero velocity and acceleration at both ends
    const p = leg.at(e);
    cam.x = p.x + Math.sin(time * 0.071) * 0.012 * p.w;           // incommensurate periods: 88 s and 56 s
    cam.y = p.y + Math.sin(time * 0.113 + 1.3) * 0.009 * p.w;
    cam.zoom = viewW / (p.w * (1 + 0.03 * Math.sin(time * 0.05)));
    if (t >= 1 && (dwell += dt) > 20) { leg = null; dwell = 0; }
  };
}
```

Screensaver hygiene: choose the next cluster by graph adjacency (travel *along* a real inter-cluster relation, and brighten that bundle while travelling — the tour then teaches the structure); the camera moving is not "decoration" under the honesty rule as long as nothing in the scene pretends to be data; any input cancels the tour and hands velocity to the inertial camera; pause the loop on `visibilitychange` — but note that "leave it running on a second monitor" means the window is visible though unfocused, so do **not** pause on `blur`. For 3D: a slow orbit (one revolution per 5–8 minutes) with a breathing pitch and occasional focus pulls.

### 5.5 Picking

**Spatial index (default for 2D) [tested: build 3.1 ms, 10 µs per query, 200/200 correct].** Works without touching the GPU and gives nearest-within-radius, which feels better than exact-pixel hit tests on tiny nodes.

```js
const ids = Array.from({ length: N }, (_, i) => i);
let qt = d3.quadtree(ids, (i) => x[i], (i) => y[i]);          // rebuild when the layout settles (3 ms)
function pick(sx, sy) { const [wx, wy] = toWorld(sx, sy); return qt.find(wx, wy, 8 / cam.zoom) ?? -1; }   // 8 px radius
```

`find` returns only the single nearest datum; for rectangle or lasso queries use `qt.visit` with bounds pruning, or reuse the uniform grid from §2a. `kdbush`/`flatbush` are faster static indexes but are not vendored and unnecessary at 10k. During a `uMix` transition or GPU simulation the CPU positions are stale: suppress hover while moving, or pick with the ID buffer.

**ID buffer (3D, GPU-simulated layouts, non-disc marks) [tested: 198/200 exact, 0.33 ms per synchronous read].** Draw nodes into an `RGBA8` target with the id encoded in the colour, blending off:

```glsl
flat out int vId;   /* vertex: */ vId = gl_InstanceID + 1;
/* fragment: */ if (dot(vUv, vUv) > 1.0) discard;
o = vec4(float(vId & 255), float((vId >> 8) & 255), float((vId >> 16) & 255), 255.0) / 255.0;
```
```js
function pickSync(sx, sy) {                                // CSS px from top-left; note the Y flip
  gl.bindFramebuffer(gl.FRAMEBUFFER, idTarget.fbo);
  gl.readPixels(sx * dpr, H - 1 - sy * dpr, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return (px[0] | (px[1] << 8) | (px[2] << 16)) - 1;       // −1 = nothing
}
// pickAsync(sx, sy): same read into a PIXEL_PACK_BUFFER, then fenceSync + clientWaitSync polled per frame and
// getBufferSubData when signalled — no pipeline stall, answer 1–3 frames later. Tested version: t4-misc.html.
```

Render the ID pass only when the pointer moved and the camera is not animating; draw pick discs a few pixels larger than the visible node; the ID target must not be multisampled or filtered. Edges can be picked the same way with ids offset by N. The synchronous read was only 0.33 ms here, but it forces a full pipeline flush and will cost more on a loaded integrated GPU.

### 5.6 Hover neighbourhoods **[sketch using the tested focus texture]**

One byte per node in `uFocus`; the tested shaders decode `r * 2` so 128 is neutral. Edges take the `min` of their endpoints, so an edge lights only if both ends are in the neighbourhood.

```js
function buildCSR(N, src, dst) {
  const off = new Uint32Array(N + 1);
  for (let e = 0; e < src.length; e++) { off[src[e] + 1]++; off[dst[e] + 1]++; }
  for (let i = 0; i < N; i++) off[i + 1] += off[i];
  const adj = new Uint32Array(src.length * 2), fill = off.slice(0, N);
  for (let e = 0; e < src.length; e++) { adj[fill[src[e]]++] = dst[e]; adj[fill[dst[e]]++] = src[e]; }
  return { off, adj };
}
function setFocus(node) {                         // node < 0 clears
  if (node < 0) target.fill(128);
  else {
    target.fill(26);                              // everything else recedes to 20 %
    for (let k = off[node]; k < off[node + 1]; k++) {
      const v = adj[k];
      for (let j = off[v]; j < off[v + 1]; j++) if (target[adj[j]] < 110) target[adj[j]] = 110;   // 2-hop: slightly under neutral
    }
    for (let k = off[node]; k < off[node + 1]; k++) target[adj[k]] = 200;                          // 1-hop
    target[node] = 255;
  }
}
function updateFocus(dt) {                        // ease displayed → target, then one tiny upload
  const k = 1 - Math.exp(-dt / 0.12);
  for (let i = 0; i < N; i++) shownF[i] += (target[i] - shownF[i]) * k;       // shownF: Float32Array
  for (let i = 0; i < N; i++) focusData[i] = shownF[i];                        // Uint8Array(TEXW*TEXW)
  gl.bindTexture(gl.TEXTURE_2D, focusTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, TEXW, gl.RED, gl.UNSIGNED_BYTE, focusData);
}
```

`UNPACK_ALIGNMENT 1` matters for single-channel uploads whose width is not a multiple of 4. Add a 60–100 ms hover-intent delay so sweeping the pointer across the graph does not strobe. For a hub with hundreds of neighbours, 2-hop is most of the graph: cap 2-hop at the top-k by edge weight.

---

## 6. Artistic technique menu

Each entry: the look, a recipe from the parts above, and **what stays reserved for truth**. All of them inherit the table in §3.3; entries note only additions and hazards.

**6.1 Bioluminescent plankton.** Near-black blue-green water; nodes are dinoflagellates that flash when disturbed. *Recipe:* §3.1 nodes with a two-lobe falloff (tight core + wide dim skirt), colour from a narrow cyan-to-green ramp with a rare warm outlier for one node kind; §3.7 background as slow caustics; bloom threshold low (0.2). Pointer movement injects into a low-res "disturbance" texture (splat at cursor, decay ×0.96 per frame) sampled in the node vertex shader to brighten nodes near recent motion. Edges invisible at rest; they appear as a travelling pulse only (`0.55 → 0.0` base term in the edge shader). *Reserved:* a pulse travelling between two organisms is a real relation; disturbance glow is the person's own touch (self-evidently caused by them); resting flicker is decoration and stops with the truth toggle.

**6.2 Cajal neurons.** Ink on cream paper: each important node is a soma with a dendritic arbor. *Recipe:* multiply blending on a paper background. For hubs, grow an arbor by **space colonization** (Runions et al.) where the attraction points are sampled *along that node's real edges* — tested in `node-tests2.mjs`: a degree-276 hub with 1656 attractors grew a skeleton that hit the 4000-segment cap in 107 ms, so grow lazily for visible hubs and cache. Render skeletons as tapered polylines (`LineSegments2`, width ∝ subtree size^0.5, the Murray's-law look). Minor nodes are plain stippled dots. Loop: `for each live attractor → nearest skeleton node within influence radius; each such node grows one segment toward the mean direction of its attractors; attractors within kill distance die`. *Reserved:* every dendrite tip terminates at a true neighbour — the arbor is a re-routing of real edges, never free growth. Hazard: L-system or DLA branching that does not end at real neighbours is a lie about connectivity; if you want free filigree, keep it shorter than the node's own radius and in a lighter ink.

**6.3 Mycelium / physarum transport network.** A living ochre network that thickens along well-travelled relations. *Recipe:* `t6-physarum.html` **[tested, 131k agents, 0.11 ms/step]**. Agents in an `RGBA32F` texture (position, heading); each step: sense three points ahead in the trail field, turn, move, deposit one additive point, then 3×3 diffuse × decay. Typical parameters (after Jones 2010; treat as starting values): sensor angle 22.5°, rotation 45°, sensor offset 9 px, step 1 px, decay 0.9. Real edges are rasterised once into a "food" texture. **The hazard is real and I reproduced it:** with a weak food term the agents ignore the graph and invent their own classic slime-mould network of connections that do not exist. The fix is the gate in the tested shader — trail only counts where a real edge exists, and agents that leave every edge are returned to their birth point on one:

```glsl
float sense(vec2 p, float a){
  vec2 q = p + vec2(cos(a), sin(a)) * uSO / uRes;
  float f = texture(uFood, q).r, t = texture(uTrail, q).r;
  return min(f, 1.0) * (1.0 + t);                 // gated: no food, no signal
}
// ... after the move:
if (max(F, max(Lf, Rt)) < 0.02 && texture(uFood, a.xy).r < 0.02) o = texelFetch(uSpawn, ivec2(gl_FragCoord.xy), 0);
```

*Reserved:* trail exists only on real edges; trail thickness = traffic, which you should seed from edge weight (spawn agents per edge ∝ weight) so "thick" means "strong relation". Re-rasterise the food texture when the camera moves, or run the simulation in world space on a fixed texture and sample it.

**6.4 Star atlas with engraved constellations.** A celestial chart plate: stars by magnitude, constellation figures, a graticule. *Recipe:* §2e `celestialSphere` + stereographic chart, or §2a as a flat plate. Nodes as crisp discs with six magnitude classes (size steps, not continuous) and four-ray diffraction spikes for the brightest (`max(0, 1 − |x|·k) · exp(−|y|·j)` on both axes). Constellation lines are the **real edges of each community's maximum-weight spanning tree**, drawn as thin engraved strokes that stop short of the star discs (shorten each end by the node radius — a classic atlas convention). Non-tree edges appear on hover. Graticule and plate border in a second, cooler ink. *Reserved:* a constellation line is always a real edge (a chosen subset — say so in the legend). Hazard: figurative constellation drawings (a whale, a ship) laid over clusters are decoration and must be in a visibly different register — hairline, low-contrast, no endpoints on stars.

**6.5 Cosmic web filaments.** Knowledge as large-scale structure: voids, walls, filaments. *Recipe:* splat nodes *and* edge samples into the density field of §4.2 (edges as thin additive lines into the same low-res target), blur by the bloom chain, then render ridges: approximate the Hessian from five taps of the density, take its most negative eigenvalue `λ = (dxx + dyy)/2 − sqrt(((dxx − dyy)/2)² + dxy²)`, and shade `smoothstep(0, k, −λ)` in purples with nodes as hot points. *Reserved:* filaments are density ridges of real edges, so a filament means "many relations run here"; individual edges reappear at near zoom. Hazard: ridges of *node* density alone suggest connections between merely adjacent clusters — include edge samples in the splat, or do not call them filaments.

**6.6 Pixelated / dithered particle fields.** The Nous-zine register: big pixels, two or three inks, ordered dither. *Recipe:* render §3.1–3.2 to a low-res target (width/3 or /4), no bloom, low exposure, then §3.5 with `uPixel` 3–4 and Bayer; or keep full-res geometry and dither only the density field and halos. Snap node positions to the pixel grid in the vertex shader (`floor(px / uPixel) * uPixel`) to stop sub-pixel crawl. Animate the *threshold* (`bayer + 0.05·sin(time)`) for a breathing, shimmering field. *Reserved:* with only two inks you lose hue and brightness, so edge type must move to dash pattern and node kind to **shape** (square, diamond, cross — 5×5 pixel glyphs). Keep labels outside the dither (DOM) or rasterise them in a pixel font.

**6.7 Ink in water / sumi diffusion.** Nodes are ink drops that bleed; relations are capillary paths. *Recipe:* a 2D dye field (half-res `RGBA16F` ping-pong). Each frame: advect by a curl-noise velocity field (the tested `curl()` in `t7-tf-jfa.html`), diffuse slightly, decay ×0.995, and re-inject dye at node positions and along real edges (draw the §3.2 edge pass into the dye target at low alpha). Composite with multiply on paper; add an edge-darkening term `|∇dye|` for the tide-line that makes ink read as ink. A reaction–diffusion (Gray-Scott) variant gives coral-like fronts instead of soft blooms. *Reserved:* dye is injected only at real nodes and edges; advection strength must stay low enough that a bloom never bridges to an unrelated node (cap displacement at about half the mean node spacing), and the crisp node/edge layer is drawn on top, unadvected. Hazard: ink merging between two neighbouring but unconnected clusters reads as kinship.

**6.8 Stained glass / Voronoi cloisonné.** Every node owns a cell of glass; communities are panes bounded by heavy lead. *Recipe:* **[tested, 0.45 ms for a 1600×1000 Voronoi of 10k seeds]** jump flooding: draw nodes as 1 px points storing `(gl_FragCoord.xy, id)`, then `ceil(log2(maxDim))` passes with halving step:

```glsl
uniform sampler2D uSrc; uniform int uStep; out vec4 o;
void main(){
  ivec2 size = textureSize(uSrc, 0), p = ivec2(gl_FragCoord.xy);
  vec4 best = vec4(0.0); float bd = 1e20;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 q = p + ivec2(x, y) * uStep;
    if (q.x < 0 || q.y < 0 || q.x >= size.x || q.y >= size.y) continue;
    vec4 s = texelFetch(uSrc, q, 0);
    if (s.z < 0.5) continue;                                 // empty (ids start at 1)
    float d = distance(s.xy, gl_FragCoord.xy);
    if (d < bd) { bd = d; best = s; }
  }
  o = best;
}
```

The display pass looks up each pixel's node colour and community from a data texture, draws thin cames where the neighbouring pixel has a different id and heavy lead where it has a different community, and fades glass with distance from the seed (see `out-t7-jfa.png`). Add a slow light-through-glass modulation (low-frequency fbm × cell colour). `d3-delaunay` (vendored) is the CPU alternative if you need polygon geometry. *Reserved:* cell = node, pane = community, cell area ≈ inverse local density. **Shared cell walls are adjacency in the layout, not relations** — the strongest false signal in this style. Draw real edges as gold wire *over* the leading, or brighten the came between two cells only when a real edge joins them.

**6.9 Woven tapestry.** Edges as threads in a weave; clusters as figured motifs. *Recipe:* use a layout with a natural grid (§2e strata or Hilbert). Route each edge as an orthogonal two-segment path (horizontal weft from source, vertical warp into target) with rounded corners. Over/under: in the fragment shader, `over = (int(floor(warpIndex)) + int(floor(weftIndex))) & 1`, and darken the under-thread within 2 px of a crossing to fake depth. Thread texture: a sine twist along the length, `0.85 + 0.15·sin(vT·vLen·0.8 + side·3)`. A woven ground of faint regular threads fills empty areas. *Reserved:* a coloured thread running from one motif to another is a real edge; thread colour = relation type; the ground weave is a single neutral colour never used for real threads. Hazard: orthogonal routing makes many edges share long collinear runs — offset parallel threads by one thread width, or the count of relations becomes unreadable.

**6.10 Topographic map of knowledge density.** A survey sheet: contours, hypsometric tints, spot heights, place names. *Recipe:* §4.2 as the main image (`out-t4-density.png`), with a paper palette, index contours every fifth line, contour labels along the lines at mid zoom, hub nodes as triangulation points with spot heights (degree), cluster names as letterspaced region names, real edges as roads (hierarchy by weight: double line, single line, dashed track). Hill-shade from the density gradient: `dot(normalize(vec3(-dFdx(d), -dFdy(d), k)), lightDir)`. *Reserved:* height = node density (data); roads = real edges; nothing else is line-like. Lowest-risk style in this list, because cartographic convention already separates terrain from routes.

**6.11 Herbarium / pressed specimens.** Each cluster is a pressed plant on a sheet: stem, branches, leaves, a typed label. *Recipe:* per cluster, a spanning tree of real edges laid out as a tidy tree with organic curvature (cubic bezier branches, slight gravitropic droop, alternate phyllotaxis — rotate successive children by the golden angle); nodes are leaves or flower heads, glyph chosen by node kind, size by degree. Multiply-blend on warm paper with a faint cast shadow (the same geometry offset 2 px, blurred, 10 % black) and paper-tape strips. A specimen label (DOM) per sheet: cluster name, counts, date range. *Reserved:* a stem segment between two organs is a real edge (tree subset); cross-specimen relations are drawn as fine red thread between sheets — the conventional mark of a curator's cross-reference, and visually unlike stems. Non-tree intra-cluster edges need a home too: dotted pencil lines on hover.

**6.12 Murmuration.** Nodes are birds; the flock wheels, yet every bird has a home. *Recipe:* **[tested]** transform feedback in `t7-tf-jfa.html?mode=tf`: per-particle state `(pos, vel)` in a buffer, static `aHome`, update in a vertex shader with `RASTERIZER_DISCARD`:

```glsl
vec2 acc = (aHome - p) * uSpring + curl(p * 0.006 + vec2(uTime * 0.03, 0.0)) * uFlow;
v = (v + acc * uDt) * uDamp;
vState = vec4(p + v * uDt, v);
```

with `uSpring 3, uFlow 60, uDamp 0.94`. Sprites are stretched along velocity. True boids need neighbour queries; at 10k a curl-noise flow plus home spring reads as a murmuration without them. *Reserved:* home position is truth. The tested draw shader tints each bird by its displacement from home (`vStray`), so decoration is self-declaring: a warm bird is where it belongs, a blue one is in flight. On hover or with the truth toggle, `uFlow → 0` and the flock lands on the layout within about a second. Edges are drawn between *home* positions, never between flying birds. API pitfall found in testing: a buffer that is a transform-feedback destination must not also be bound to `ARRAY_BUFFER` (not merely via a VAO) or every draw fails with `GL_INVALID_OPERATION`; unbind after any `getBufferSubData`.

**6.13 Cloud-chamber tracks.** Relations appear as ionisation trails that form and fade. *Recipe:* an accumulation buffer (`RGBA16F`, multiplied by 0.97–0.99 each frame via a full-screen quad with `blendFunc(ZERO, SRC_COLOR)`, or three's `AfterimagePass`). Each frame draw only the *heads* of the §3.2 pulses (a few pixels around `head`) into it; the fade produces the track. Curve the tracks into spirals by using a larger `aEdge.y` curvature with sign = relation type (the magnetic-field look: positive and negative particles curl opposite ways). Add droplet grain: multiply the track by blue noise thresholded at the trail's age. Nodes are faint; the tracks are the image. *Reserved:* every track follows a real edge's path source → target; curl direction = relation type; track brightness = weight. Background "cosmic ray" streaks would be a lie — if you want ambient events, make them point-like (a brief droplet), never line-like.

**6.14 Coral / radiolarian skeleton growth.** Haeckel plates: each cluster a radially symmetric lattice. *Recipe:* per cluster, map members to polar coordinates (angle from the layout, radius from degree rank) and impose k-fold symmetry *on the ornament only*: draw the cluster's real structure once, and draw k−1 rotated copies at 12 % opacity as a "ghost lattice" behind it. Skeleton struts: §3.2 edges with a width profile `w(t) = w0·(1 + 0.6·cos(2πt))`, thicker at the nodes like bone. Pores: the jump-flood distance field (§6.8) thresholded into rings around nodes. Growth animation on load: reveal by BFS depth (`alpha = smoothstep(depth, depth + 1, uGrow)`). Present as a plate with engraved numerals and a legend. *Reserved:* full-opacity struts are real edges; the rotated ghost copies are explicitly decoration (fixed low opacity, never hoverable, removed by the truth toggle). Hazard: perfect symmetry implies the data is symmetric — the ghost-copy convention is the honest way to get the Haeckel look.

**6.15 Aurora ribbons.** Communities as curtains of light; relations as rays within and between them. *Recipe:* for each community, a ribbon mesh following a smooth spline through its members ordered by angle or year (a triangle strip, about 64 segments), extruded upward in screen space with a vertical falloff `exp(−h·3)` and fine vertical ray structure `0.6 + 0.4·fbm(vec2(u·40 + drift, time·0.1))`. Additive, heavy bloom, slow lateral drift of the ray texture only. Nodes sit on the ribbon's lower hem as bright points; inter-community edges are thin arcs between hems. This is BRIEF §3's banned "aurora blobs as decoration" unless the ribbon *is* the data — so bind it: hem position = member positions, height = cluster cohesion (internal edge density), brightness = recent activity. *Reserved:* curtain shape, height and brightness are all data; only the ray shimmer inside the curtain is decoration.

**6.16 Engraved cosmological diagram (Kircher).** Concentric rings, radial divisions, banderole labels. *Recipe:* §2e `radialByTime` with ring lines at decade boundaries, sector dividers between communities, small-caps ring labels on `<textPath>`. Hatching instead of fills: shade by `step(fract((x + y)·freq), density)` and cross-hatch above a second threshold. Edges as chords routed through the centre with §3.2 curvature ∝ angular distance (hierarchical bundling toward the hub of the diagram). Line weight modulated by a low-frequency noise for a hand-cut feel. One ink plus one rubric colour. *Reserved:* ring = time, sector = community, chord = real edge; rubric red is reserved for the current selection and its relations — nothing else is ever red.

**6.17 Warburg panel.** Black cloth, pinned plates, threads. *Recipe:* near zoom only. The hovered node's 1-hop neighbourhood becomes rectangular "plates" (DOM or textured quads with a few words of the passage) arranged by a small collision layout; real edges are straight red threads with tiny pin heads and a slight catenary sag (quadratic bezier with the control point lowered by `len·0.04`). The rest of the graph falls back to dim dust. *Reserved:* a thread is a real edge; plate adjacency without a thread is juxtaposition only, and the direction's copy should say so — which is exactly Warburg's distinction.

**Cross-cutting GPU toolkit.** **Curl noise:** velocity = `(∂ψ/∂y, −∂ψ/∂x)` of a noise potential — divergence-free, so particles neither clump nor thin out (Bridson et al.). **Reaction–diffusion:** Gray-Scott in a ping-pong `RG16F` target, a 9-point Laplacian, 8–16 steps per frame at half resolution; seed `v` at nodes and modulate feed/kill by the density field to get coral in dense regions and spots in sparse ones. **Temporal accumulation for thin lines:** jitter the camera by a sub-pixel Halton offset each frame and blend `mix(history, current, 0.1)` while the camera is still — supersampled hairlines for free; reset on camera motion (full TAA with reprojection is overkill for a 2D graph). three's `TAARenderPass` and `SSAARenderPass` are vendored.

---

## 7. Pitfalls

- **Hairball.** 40k edges at uniform alpha is grey felt (`out-t1b.png` at near zoom, before fading). In order of payoff: show inter-cluster edges only at far zoom; `uGain`; fade edges longer than the viewport; hierarchical bundling; neighbourhood-on-hover as the primary way to read individual relations; draw at most the top-k edges per node by weight at mid zoom. Do not try to make every edge visible at once.
- **Moiré and shimmer from thin lines.** Never draw a line narrower than 1 px: clamp the width and scale intensity instead (done in the tested shaders). Avoid regular fans of many straight edges from one hub — curvature variation and per-edge alpha jitter break the interference pattern. Dashes defined in screen pixels (as tested) do not swim when zooming; dashes in world units alias at far zoom.
- **Additive whiteout.** Observed immediately in testing. Fixes, in order: density-aware gain (§3.1); small halos (0.10, not 0.22); an HDR target plus tonemap so overlap rolls off instead of clipping; a bloom threshold; exposure that follows zoom. A 1-bit dither of a blown-out frame is a white disc.
- **Mid-transition clutter.** `uMix = 0.5` between two layouts is denser than either. Fade edges, stagger clusters, keep transitions under about 1.2 s.
- **Label jitter and flicker.** Hysteresis in declutter; a separate, slower cadence for *which* labels than for *where*; whole-pixel rounding at rest; opacity transitions; measure text once and cache.
- **HiDPI cost.** Fragment cost scales with DPR². Measured: 0.6 ms at 1600×1000 → 2.5 ms at 5120×2880 on the workstation. Cap: `dpr = Math.min(devicePixelRatio, 2)`, and on weak GPUs render the scene at DPR 1–1.5 and let only the final composite and DOM labels be native. Bloom mips and density fields never need more than half resolution. Remember every pixel-denominated uniform (`uPixel`, line widths, pick radius, `readPixels` coordinates) must be multiplied by DPR. Use `ResizeObserver` with `devicePixelContentBoxSize` for an exact backing-store size.
- **Precision at deep zoom.** Positions are float32 and the shader computes `(world − uCenter) · uZoom`. At |world| ≈ 1000 the float spacing is about 6e-5 units, so jitter appears near zoom ≈ 4000 px/unit — far beyond the useful range if layouts stay within ±2000 units. Keep them there. If you need more: store positions relative to their cluster centre and pass the centre minus the camera, computed in JS doubles, as a uniform or per-instance attribute (camera-relative rendering). In 3D, keep `far/near` under about 5000, or skip the depth buffer entirely as the additive recipes do.
- **Frame-rate assumptions.** The capture tool's headless rAF ran at **240 Hz**. Anything stepped per frame runs four times faster there than at 60 Hz. Drive everything by `dt` (clamped to about 50 ms), step simulations on a fixed timestep accumulator, and note that `shot.mjs --fps` is capped by the display rate — use `readPixels`-bracketed timings (as in `t1-render.html`) to measure real cost. `gl.finish()` did **not** block in Chromium here (it reported 0.01 ms per frame); a 1-pixel `readPixels` does.
- **Headless capture and `preserveDrawingBuffer`.** `shot.mjs` screenshots worked without `preserveDrawingBuffer` because Playwright captures the compositor. `canvas.toDataURL()`/`toBlob()` from script return blank unless called in the same task as the draw or the context was created with `preserveDrawingBuffer: true` (which costs a copy per frame — enable it only for an export mode). Screenshots are taken at an arbitrary moment: expose a `?t=12.5` parameter that pins the animation clock so shots are reproducible, and a `?still` flag that disables ambient motion.
- **Context loss.** It happens on GPU driver resets, sleep/wake and laptop GPU switching — exactly the "left running on a second monitor" scenario. `canvas.addEventListener('webglcontextlost', (e) => e.preventDefault())` and on `webglcontextrestored` rebuild every program, buffer, texture and FBO from the CPU-side typed arrays. GPU-simulated state is lost: keep the last readback (or the seed layout) to restart from. Test with the `WEBGL_lose_context` extension. WebGPU equivalent: `device.lost.then(...)` and recreate the device.
- **WebGPU availability and fallbacks.** As of late 2026 WebGPU ships in Chrome/Edge on Windows, macOS and ChromeOS, in Safari 26, and in Firefox on Windows (141+) and Apple-silicon macOS (145+); Linux is still partial. The app shell is Chromium, so it should be present, but still: check `navigator.gpu`, treat a `null` from `requestAdapter()` as "no WebGPU", listen for `uncapturederror`, log `getCompilationInfo()` (WGSL errors are otherwise silent), and keep a WebGL2 path. Chromium logged that `powerPreference` is currently ignored by `requestAdapter()` on Windows (crbug 369219127), so on dual-GPU laptops you cannot rely on it to select the discrete GPU. three.js's `WebGPURenderer` falls back to WebGL2 automatically, and the TSL compute example ran on both backends — the least-effort way to have both. Raw WebGL2 is still the most predictable target and was the faster one in the one head-to-head I ran.
- **Extension checks (WebGL2).** `EXT_color_buffer_float` is required for every float render target here; check it at start-up and show a designed failure state. `OES_texture_float_linear` only if you linearly sample 32F; `EXT_float_blend` only if you blend into 32F. All were present on the test machine; integrated GPUs generally have them, but verify on the target laptop.
- **Small WebGL traps met while writing the tests.** Integer attributes need `vertexAttribIPointer`. `transformFeedbackVaryings` must be called before `linkProgram`. A Blob-URL worker cannot resolve root-relative `importScripts` paths. A uniform that is optimised out has a `null` location (harmless, but it hides typos). `gl_VertexID`-based full-screen triangles need a bound (empty) VAO.
- **Determinism.** Seed every random choice (`mulberry32` in `common.js`). A person's knowledge map that rearranges itself on each launch destroys spatial memory, which is the main thing a persistent graph view offers.

---

## Sources

Tools and libraries
- cosmos.gl README — https://raw.githubusercontent.com/cosmosgl/graph/main/README.md and repository https://github.com/cosmosgl/graph
- OpenJS Foundation, "cosmos.gl v3" (June 2026) — https://openjsf.org/blog/cosmos-gl-v3
- Cosmos v2 wiki — https://github.com/cosmograph-org/cosmos/wiki/Cosmos-v2-(Beta-version)
- sigma.js renderers and v2→v3 migration — https://www.sigmajs.org/docs/advanced/renderers , https://www.sigmajs.org/docs/advanced/migration-v2-v3 ; v4 alpha rendering notes — https://v4.sigmajs.org/concepts/rendering/
- graphology ForceAtlas2 — https://npmjs.com/package/graphology-layout-forceatlas2 ; ForceAtlas2 paper — https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4051631/
- deck.gl WebGPU status — https://deck.gl/docs/developer-guide/webgpu ; OpenJS on deck.gl v9 — https://openjsf.org/blog/deckgl-v9
- PyGraphistry — https://pypi.org/project/graphistry/ ; RAPIDS cuGraph ForceAtlas2 — https://medium.com/rapids-ai/large-graph-visualization-with-rapids-cugraph-590d07edce33
- three.js TSL docs — https://threejs.org/docs/pages/TSL.html.md ; WebGPURenderer manual — https://threejs.org/manual/pages/webgpurenderer.html ; forum threads on TSL compute — https://discourse.threejs.org/t/learning-compute-shaders-in-tsl/90013 , https://discourse.threejs.org/t/tsl-computeshader-does-not-assign-to-storage-buffer/83299
- flatbush — https://www.github.com/mourner/flatbush ; d3-quadtree — https://d3js.org/d3-quadtree
- WebGPU browser support — https://web.dev/blog/webgpu-supported-major-browsers ; implementation status — https://github.com/gpuweb/gpuweb/wiki/implementation-status

Camera
- d3-interpolate `zoom.js` (van Wijk & Nuij implementation, ISC) — https://raw.githubusercontent.com/d3/d3-interpolate/main/src/zoom.js ; docs — https://d3js.org/d3-interpolate/zoom
- Reach & North, "Smooth, Efficient, and Interruptible Zooming and Panning" — https://arxiv.org/pdf/1801.09358
- van Wijk & Nuij, "Smooth and efficient zooming and panning" (InfoVis 2003) — https://typeset.io/pdf/smooth-and-efficient-zooming-and-panning-339ds7zmn1.pdf

Rendering
- "Physically Based Bloom" (LearnOpenGL, after Jimenez) — https://learnopengl.com/Guest-Articles/2022/Phys.-Based-Bloom
- Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare" — https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/
- Instanced line rendering: regl-gpu-lines — https://github.com/rreusser/regl-gpu-lines/ ; WebGPU instanced lines — https://rreusser.github.io/notebooks/webgpu-lines ; Observable walkthrough — https://observablehq.com/@brickmaker/webgl-lines-instancing ; Cesium, robust polylines — https://cesium.com/blog/2013/04/22/robust-polyline-rendering-with-webgl/
- msdfgen — https://github.com/Chlumsky/msdfgen ; msdf-atlas-gen — https://github.com/Chlumsky/msdf-atlas-gen ; Red Blob Games on SDF fonts — https://www.redblobgames.com/articles/sdf-fonts/
- Free blue-noise textures (Christoph Peters) — https://momentsingraphics.de/BlueNoise.html

Simulation and generative techniques
- Sage Jenson, physarum — https://cargocollective.com/sagejenson/physarum ; Jones, "Characteristics of pattern formation and evolution in approximations of Physarum transport networks" (Artificial Life, 2010) — https://uwe-repository.worktribe.com/output/980579
- Bridson, Hourihan, Nordenstam, "Curl-noise for procedural fluid flow" (SIGGRAPH 2007) — https://www.dneg.com/wp-content/uploads/2022/11/2007.pdf
- Runions, Lane, Prusinkiewicz, "Modeling trees with a space colonization algorithm" — https://www.algorithmicbotany.org/papers/colonization.egwnp2007.pdf
- Edge bundling: Holten, "Hierarchical Edge Bundles" — https://research.tue.nl/en/publications/hierarchical-edge-bundles-visualization-of-adjacency-relations-in/ ; Holten & van Wijk, "Force-Directed Edge Bundling" — https://diglib.eg.org/handle/10.1111/v28i3pp0983-0990 ; CUBu — https://webspace.science.uu.nl/~telea001/InfoVis/CUBu ; KDEEB/streaming notes — https://webspace.science.uu.nl/~telea001/uploads/PAPERS/PacificVis17/paper.pdf ; Edge-Path Bundling — https://arxiv.org/pdf/2108.05467

Cited from memory, not re-fetched for this dossier (treat details as unverified): Rong & Tan, "Jump Flooding in GPU with Applications to Voronoi Diagram and Distance Transform" (I3D 2006); Narkowicz, "ACES Filmic Tone Mapping Curve" (2015); Terrell (wwwtyro), "Instanced Line Rendering"; Rougier, "Shader-Based Antialiased, Dashed, Stroked Polylines" (JCGT 2013); the specific Jones parameter values in §6.3.
