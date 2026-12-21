# Vendored libraries (no network at runtime)

| File | What | Import |
|---|---|---|
| `three.module.js` (+ `three.core.js`) | three.js WebGL build (ESM) | `import * as THREE from '/design/shared/vendor/three.module.js'` |
| `three.webgpu.js`, `three.tsl.js` | three.js WebGPU / TSL build | ESM |
| `three-addons/` | three examples/jsm: controls, postprocessing, shaders, lines, utils, math | ESM — needs an import map mapping `three` → `/design/shared/vendor/three.module.js` |
| `regl.min.js` | regl (functional WebGL) | classic `<script>` → `createREGL` |
| `ogl/` | OGL minimal WebGL library (ESM source) | `import { Renderer } from '/design/shared/vendor/ogl/index.js'` |
| `d3-force.min.js` + `d3-quadtree.min.js` + `d3-dispatch.min.js` + `d3-timer.min.js` | d3-force layout (UMD, global `d3`) | classic `<script>` in that dependency order (dispatch, quadtree, timer, force) |
| `d3-delaunay.min.js`, `delaunator.min.js` | Delaunay / Voronoi | classic `<script>` |
| `simplex-noise.js` | simplex noise (ESM) | `import { createNoise2D } from '/design/shared/vendor/simplex-noise.js'` |

Need something else? `npm install <pkg>` at the repo root and copy the browser build here (or into your own folder). Never load from a CDN at runtime.
