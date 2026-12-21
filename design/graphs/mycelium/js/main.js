// main.js — Plasmodium: the archive as a living transport network.
import { buildWorld, TYPES, KINDS, PROVS, SEG_S, SEG_STALK, SEG_LINK, SEG_CORD, SEG_DIRECT, SEG_BRIDGE } from './data.js';
import * as SH from './shaders.js';
import { program, texture, target, freeTarget, bindTex, packRGBA } from './gl.js';
import { UI } from './ui.js';

const A = window.ALEXANDRIA;
const Q = new URLSearchParams(location.search);
const qn = (k, d) => (Q.has(k) && Q.get(k) !== '' && !isNaN(+Q.get(k))) ? +Q.get(k) : d;
const P = {
  n: Math.max(500, Math.min(20000, qn('n', 5000))), nAsked: qn('n', 5000), seed: qn('seed', 1),
  zoom: Q.get('zoom'), focus: Q.get('focus'), ambient: Q.get('ambient') === '1', hud: Q.has('hud') ? Q.get('hud') !== '0' : false,
  field: qn('field', 0), dpr: qn('dpr', 0), grow: Q.get('grow'), deco: Q.get('deco'), legend: Q.get('legend'), still: Q.has('still'),
  agents: qn('agents', 0), tier: Q.has('tier') ? qn('tier', 0) : undefined,
};
const fastForward = P.grow === '0' || ((P.zoom || P.focus || P.ambient || Q.has('t')) && P.grow !== '1');

const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
const ui = new UI();
if (!gl) { ui.fail('This plate needs WebGL2.', 'Your browser or GPU did not offer a WebGL2 context.'); throw new Error('no webgl2'); }
if (!gl.getExtension('EXT_color_buffer_float')) { ui.fail('This plate needs float render targets.', 'EXT_color_buffer_float is not available on this GPU.'); throw new Error('no float targets'); }
gl.getExtension('EXT_float_blend');
const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');

// ------------------------------------------------------------------ world
ui.loading('preparing the plate', 0);
await new Promise((r) => setTimeout(r, 30));
const W = buildWorld(A, { n: P.n, seed: P.seed, agentsBudget: P.agents || undefined });
const { N, E, G, C } = W;
console.log(`[plate] ${N} bodies, ${E} relations, ${G} vein segments, no invented junctions, ${W.agentCount} agents, ${W.FW * W.FH} fringe hyphae, built in ${W.ms.toFixed(0)} ms`);

// per-segment: dominant agent among inferred edges, and the walk direction for each edge
const segProvCount = new Uint16Array(G * 3);
const edgeDir = []; // per edge: Int8Array of +1 / -1 per segment in its route
for (let e = 0; e < E; e++) {
  const list = W.edgeSegs[e]; const dirs = new Int8Array(list.length);
  let cur = W.src[e];
  for (let k = 0; k < list.length; k++) {
    const s = list[k], v0 = W.segEnds[s * 2], v1 = W.segEnds[s * 2 + 1];
    if (W.segCls[s] === SEG_BRIDGE || W.segCls[s] === SEG_DIRECT) { dirs[k] = v0 === W.src[e] ? 1 : -1; }
    else if (cur === v0) { dirs[k] = 1; cur = v1; } else { dirs[k] = -1; cur = v0; }
    if (KINDS[W.ekind[e]] === 'inferred') { const p = W.eprov[e] - 2; if (p >= 0) segProvCount[s * 3 + p]++; }
  }
  edgeDir.push(dirs);
}

// ------------------------------------------------------------------ GPU resources
const FS = P.field || 3072;
const RW = 1024;
const route = packRGBA(W.route, G * SEG_S, RW);
const routeTex = texture(gl, route.w, route.h, gl.RGBA32F, gl.RGBA, gl.FLOAT, route.data);
const SEGW = RW, SEGH = Math.ceil(G * 3 / RW);
const segData = new Float32Array(SEGW * SEGH * 4);
const retract = new Float32Array(G * 2); // start, duration of a retraction (re-foraging)
for (let s = 0; s < G; s++) { retract[s * 2] = -1e9; retract[s * 2 + 1] = 1; }
function writeSeg(s) {
  const o = s * 12;
  segData[o] = W.segLen[s]; segData[o + 1] = W.segStart[s]; segData[o + 2] = W.segDur[s]; segData[o + 3] = W.segDir[s];
  segData[o + 4] = W.segEst[s]; segData[o + 5] = W.segInf[s]; segData[o + 6] = W.segBr[s]; segData[o + 7] = W.segConf[s];
  segData[o + 8] = retract[s * 2]; segData[o + 9] = retract[s * 2 + 1]; segData[o + 10] = W.segN[s];
}
for (let s = 0; s < G; s++) writeSeg(s);
const segTex = texture(gl, SEGW, SEGH, gl.RGBA32F, gl.RGBA, gl.FLOAT, segData);
function uploadSegs() { gl.bindTexture(gl.TEXTURE_2D, segTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SEGW, SEGH, gl.RGBA, gl.FLOAT, segData); }

const INFOW = 1024, INFOH = Math.ceil(G / INFOW);
const segInfo = new Uint8Array(INFOW * INFOH * 4);
for (let s = 0; s < G; s++) {
  segInfo[s * 4] = W.segCls[s];
  const c0 = segProvCount[s * 3], c1 = segProvCount[s * 3 + 1], c2 = segProvCount[s * 3 + 2];
  segInfo[s * 4 + 1] = c0 >= c1 && c0 >= c2 ? 0 : c1 >= c2 ? 1 : 2;
}
const segInfoTex = texture(gl, INFOW, INFOH, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, segInfo);
const segFocus = new Uint8Array(INFOW * INFOH);
const segFocusTex = texture(gl, INFOW, INFOH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, segFocus);
const NFW = 256, NFH = Math.ceil(N / NFW);
const nodeFocus = new Uint8Array(NFW * NFH);
const nodeFocusTex = texture(gl, NFW, NFH, gl.R8, gl.RED, gl.UNSIGNED_BYTE, nodeFocus);

let agA = target(gl, W.AW, W.AH, gl.RGBA32F, gl.RGBA, gl.FLOAT, W.agents);
let agB = target(gl, W.AW, W.AH, gl.RGBA32F, gl.RGBA, gl.FLOAT, W.agents);
let frA = target(gl, W.FW, W.FH, gl.RGBA32F, gl.RGBA, gl.FLOAT, W.fringe);
let frB = target(gl, W.FW, W.FH, gl.RGBA32F, gl.RGBA, gl.FLOAT, W.fringe);
const frSpawn = texture(gl, W.FW, W.FH, gl.RGBA32F, gl.RGBA, gl.FLOAT, W.fspawn);
let trA = target(gl, FS, FS, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR);
let trB = target(gl, FS, FS, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR);
const mask = target(gl, FS / 4, FS / 4, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.LINEAR);

const pAgent = program(gl, SH.FS_TRI, SH.AGENT_FS, 'agent');
const pDep = program(gl, SH.DEPOSIT_VS, SH.DEPOSIT_FS, 'deposit');
const pFr = program(gl, SH.FS_TRI, SH.FRINGE_FS, 'fringe');
const pFrDep = program(gl, SH.FRINGE_DEP_VS, SH.DEPOSIT_FS, 'fringe-deposit');
const pDiff = program(gl, SH.FS_TRI, SH.DIFFUSE_FS, 'diffuse');
const pMask = program(gl, SH.MASK_VS, SH.MASK_FS, 'mask');
const pField = program(gl, SH.FS_TRI, SH.FIELD_FS, 'field');
const pTube = program(gl, SH.TUBE_VS, SH.TUBE_FS, 'tube');
const pNode = program(gl, SH.NODE_VS, SH.NODE_FS, 'node');
const pDown = program(gl, SH.FS_TRI, SH.DOWN_FS, 'down');
const pUp = program(gl, SH.FS_TRI, SH.UP_FS, 'up');
const pComp = program(gl, SH.FS_TRI, SH.COMPOSITE_FS, 'composite');
const pChord = program(gl, SH.CHORD_VS, SH.CHORD_FS, 'chord');

const triVAO = gl.createVertexArray();
const quadBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
// nodes
const nodeA = new Float32Array(N * 4), nodeK = new Float32Array(N * 4);
for (let i = 0; i < N; i++) {
  nodeA[i * 4] = W.x[i]; nodeA[i * 4 + 1] = W.y[i]; nodeA[i * 4 + 2] = W.rad[i]; nodeA[i * 4 + 3] = ((i * 2654435761) >>> 0) / 4294967296 * 0.999 + (W.g.nodes[i].ref ? 1 : 0);
  nodeK[i * 4] = W.type[i]; nodeK[i * 4 + 1] = W.nprov[i]; nodeK[i * 4 + 2] = W.nweight[i]; nodeK[i * 4 + 3] = W.nodeArrive[i];
}
const nodeVAO = gl.createVertexArray(); gl.bindVertexArray(nodeVAO);
gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const nodeABuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nodeABuf); gl.bufferData(gl.ARRAY_BUFFER, nodeA, gl.STATIC_DRAW);
gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
const nodeKBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nodeKBuf); gl.bufferData(gl.ARRAY_BUFFER, nodeK, gl.DYNAMIC_DRAW);
gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(2, 1);
gl.bindVertexArray(null);
// tubes: strip of SEG_S cross-sections
const ts = new Float32Array(SEG_S * 2 * 2);
for (let q = 0; q < SEG_S; q++) { ts[q * 4] = q; ts[q * 4 + 1] = -1; ts[q * 4 + 2] = q; ts[q * 4 + 3] = 1; }
const tsBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, tsBuf); gl.bufferData(gl.ARRAY_BUFFER, ts, gl.STATIC_DRAW);
// draw order: thick first, rhizomorphs last
const order = Array.from({ length: G }, (_, s) => s).sort((a, b) => {
  const ba = W.segCls[a] === SEG_BRIDGE, bb = W.segCls[b] === SEG_BRIDGE; if (ba !== bb) return ba ? 1 : -1; return W.segHW[b] - W.segHW[a]; });
function makeTubeVAO(ids) {
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, tsBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ids), gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
  gl.bindVertexArray(null); return { vao, buf: b, count: ids.length };
}
const tubeAll = makeTubeVAO(order);
// chords (true node-to-node strokes for the focused relations)
const CH_S = 24, chTS = new Float32Array(CH_S * 4); for (let q = 0; q < CH_S; q++) { const t = q / (CH_S - 1); chTS.set([t, -1, t, 1], q * 4); }
const chordVAO = gl.createVertexArray(); gl.bindVertexArray(chordVAO);
const chTSBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, chTSBuf); gl.bufferData(gl.ARRAY_BUFFER, chTS, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
const chEnds = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, chEnds); gl.bufferData(gl.ARRAY_BUFFER, 64 * 16, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
const chInfo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, chInfo); gl.bufferData(gl.ARRAY_BUFFER, 64 * 16, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(2, 1);
gl.bindVertexArray(null); let chordCount = 0;
const tubeErase = makeTubeVAO(new Array(Math.min(G, 65536)).fill(0)); tubeErase.count = 0; let eraseUntil = -1;
const tubeFocus = makeTubeVAO(new Array(Math.min(G, 65536)).fill(0)); tubeFocus.count = 0;

// mask of bodies for the fringe tether (drawn once)
gl.bindFramebuffer(gl.FRAMEBUFFER, mask.fbo); gl.viewport(0, 0, mask.w, mask.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
gl.useProgram(pMask.p); gl.uniform4f(pMask.u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size);
gl.bindVertexArray(nodeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N); gl.bindVertexArray(null);
for (const t of [trA, trB]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }

// screen targets
let scene = null, mips = [], VW = 0, VH = 0, dpr = 1;
// automatic quality tiers: 0 full; 1 the organism lives at 30 Hz and the plate renders at <=1.25x; 2 at 20 Hz and 1x.
// Chosen by watching the real frame time after the plate has grown (or forced with ?tier=); the data drawn never changes.
const TIERS = [{ hz: 60, dpr: 2 }, { hz: 30, dpr: 1.25 }, { hz: 20, dpr: 1 }];
let tier = Math.max(0, Math.min(2, +(P.tier ?? 0) || 0)), tierForced = P.tier !== undefined, tierWatch = { t: 0, sum: 0, n: 0 };
function resize() {
  dpr = P.dpr || Math.min(devicePixelRatio || 1, TIERS[tier].dpr);
  const w = Math.max(2, Math.round(innerWidth * dpr)), h = Math.max(2, Math.round(innerHeight * dpr));
  if (w === VW && h === VH) return;
  VW = w; VH = h; canvas.width = w; canvas.height = h;
  freeTarget(gl, scene); mips.forEach((m) => freeTarget(gl, m)); mips = [];
  scene = target(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR);
  let mw = w, mh = h;
  for (let i = 0; i < 5; i++) { mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1); mips.push(target(gl, mw, mh, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR)); }
  zoomFar = Math.min(innerWidth, innerHeight) / (W.plate.r * 2 * 1.035);
}
let zoomFar = 1;
resize();
addEventListener('resize', () => { resize(); ui.dirtyLabels = true; });

// ------------------------------------------------------------------ simulation
const STAIN = { claude: [0.86, 0.30, 0.42], codex: [0.28, 0.48, 0.95], antigravity: [0.25, 0.74, 0.50] }; // safranin, methylene blue, malachite green
let simTime = 0, tick = 0, simAcc = 0;
const state = { live: 1, liveT: 1, hover: 0, hoverT: 0, deco: P.deco !== '0', near: 0, mid: 0 };
function simStep() {
  gl.disable(gl.BLEND);
  // 1. vein agents: sense, turn, move — inside their own corridor only
  gl.bindFramebuffer(gl.FRAMEBUFFER, agB.fbo); gl.viewport(0, 0, W.AW, W.AH);
  gl.useProgram(pAgent.p); let u = pAgent.u;
  bindTex(gl, 0, agA.tex, u.uAg); bindTex(gl, 1, trA.tex, u.uTrail); bindTex(gl, 2, routeTex, u.uRoute); bindTex(gl, 3, segTex, u.uSeg);
  gl.uniform1i(u.uRouteW, RW); gl.uniform1i(u.uSegW, SEGW);
  gl.uniform4f(u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size);
  gl.uniform1f(u.uTime, simTime); gl.uniform1f(u.uTick, tick % 10000);
  gl.uniform1f(u.uSA, 0.5); gl.uniform1f(u.uRA, 0.38); gl.uniform1f(u.uSSc, 1.0); gl.uniform1f(u.uSOc, 1.0);
  gl.bindVertexArray(triVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); [agA, agB] = [agB, agA];
  // 2. fringe hyphae (decoration, tethered)
  gl.bindFramebuffer(gl.FRAMEBUFFER, frB.fbo); gl.viewport(0, 0, W.FW, W.FH);
  gl.useProgram(pFr.p); u = pFr.u;
  bindTex(gl, 0, frA.tex, u.uFr); bindTex(gl, 1, frSpawn, u.uSpawn); bindTex(gl, 2, trA.tex, u.uTrail); bindTex(gl, 3, mask.tex, u.uMask);
  gl.uniform4f(u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size); gl.uniform1f(u.uTick, tick % 10000); gl.uniform1f(u.uOn, state.deco ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3); [frA, frB] = [frB, frA];
  // 3. deposit
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, trA.fbo); gl.viewport(0, 0, FS, FS);
  gl.useProgram(pDep.p); u = pDep.u;
  bindTex(gl, 0, agA.tex, u.uAg); bindTex(gl, 2, routeTex, u.uRoute); bindTex(gl, 3, segTex, u.uSeg);
  gl.uniform1i(u.uRouteW, RW); gl.uniform1i(u.uSegW, SEGW); gl.uniform1i(u.uAW, W.AW);
  gl.uniform4f(u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size);
  gl.uniform1f(u.uTime, simTime); gl.uniform1f(u.uDep, 0.06 * (FS / 2048) * (FS / 2048) * (W.N > 6500 ? 0.62 : 1)); gl.uniform1f(u.uPulse, state.deco ? 1 : 0);
  gl.drawArrays(gl.POINTS, 0, W.AW * W.AH);
  if (state.deco) {
    gl.useProgram(pFrDep.p); u = pFrDep.u;
    bindTex(gl, 0, frA.tex, u.uFr); bindTex(gl, 1, frSpawn, u.uSpawn); gl.uniform1i(u.uFW, W.FW);
    gl.uniform4f(u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size); gl.uniform1f(u.uDep, 0.07 * (FS / 2048) * (FS / 2048));
    gl.uniform1f(u.uTime, simTime); gl.uniform1f(u.uGrowEnd, W.growEnd); gl.uniform1f(u.uFrOn, fringeOn);
    gl.drawArrays(gl.POINTS, 0, W.FW * W.FH);
  }
  // 4. diffuse + decay
  gl.disable(gl.BLEND);
  gl.bindFramebuffer(gl.FRAMEBUFFER, trB.fbo); gl.useProgram(pDiff.p); bindTex(gl, 0, trA.tex, pDiff.u.uTrail);
  gl.uniform4f(pDiff.u.uDecay, 0.955, state.deco ? 0.90 : 0.5, 0.94, 0.955);
  gl.drawArrays(gl.TRIANGLES, 0, 3); [trA, trB] = [trB, trA];
  // 5. re-foraging: where the organism has withdrawn, its trail is wiped (no ghost veins)
  if (tubeErase.count && simTime < eraseUntil) {
    gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, trA.fbo); gl.viewport(0, 0, FS, FS);
    gl.useProgram(pTube.p); const v = pTube.u;
    bindTex(gl, 0, routeTex, v.uRoute); bindTex(gl, 1, segTex, v.uSeg); bindTex(gl, 2, segFocusTex, v.uSegFocus); bindTex(gl, 3, segInfoTex, v.uSegInfo);
    gl.uniform1i(v.uRouteW, RW); gl.uniform1i(v.uSegW, SEGW); gl.uniform1i(v.uFocW, INFOW); gl.uniform1i(v.uInfoW, INFOW);
    gl.uniform2f(v.uCenter, W.field.x + W.field.size / 2, W.field.y + W.field.size / 2); gl.uniform2f(v.uViewport, FS, FS); gl.uniform1f(v.uZoom, FS / W.field.size);
    gl.uniform1f(v.uGrowT, simTime); gl.uniform1f(v.uSkel, 0); gl.uniform1f(v.uPad, 2.5); gl.uniform1f(v.uErase, 1); gl.uniform1f(v.uThin, 0);
    gl.bindVertexArray(tubeErase.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, SEG_S * 2, tubeErase.count);
    gl.uniform1f(v.uPad, 0); gl.uniform1f(v.uErase, 0); gl.bindVertexArray(null); gl.disable(gl.BLEND);
  }
  if (fringeOn < 1 && simTime > fringeBack) fringeOn = Math.min(1, fringeOn + 1 / 180);
  simTime += 1 / 60; tick++;
}

// ------------------------------------------------------------------ camera
const cam = { x: W.plate.x, y: W.plate.y, z: 1, lz: 0, tlz: 0, vx: 0, vy: 0, anchor: null, drag: false, fly: null, keys: new Set() };
cam.z = zoomFar; cam.lz = cam.tlz = Math.log(zoomFar);
const zMin = () => zoomFar * 0.6, zMax = () => zoomFar * 34;   // a ceiling just past the microscope: no empty magnification
const toWorld = (sx, sy) => [cam.x + (sx - innerWidth / 2) / cam.z, cam.y - (sy - innerHeight / 2) / cam.z];
const toScreen = (wx, wy) => [innerWidth / 2 + (wx - cam.x) * cam.z, innerHeight / 2 - (wy - cam.y) * cam.z];
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
function flyTo(b, durScale = 1, onDone) {
  const a = { x: cam.x, y: cam.y, w: innerWidth / cam.z };
  const rho = 1.25, rho2 = rho * rho, rho4 = rho2 * rho2;
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  let S, at;
  if (d2 < 1e-6) { S = Math.log(b.w / a.w) / rho; at = (t) => ({ x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(rho * t * S) }); }
  else {
    const d1 = Math.sqrt(d2), b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1), b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1); S = (r1 - r0) / rho;
    at = (t) => { const s = t * S, u = a.w / (rho2 * d1) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * Math.cosh(r0) / Math.cosh(rho * s + r0) }; };
  }
  // a flight you asked for is a designed moment under 0.9 s (any input interrupts it); ambient travel may take its time;
  // with reduced motion an asked-for flight is a cut
  let T = Math.max(0.6, Math.abs(S) * 1.05 * durScale);
  if (durScale < 2) T = REDUCED_MOTION ? 0.001 : Math.min(0.88, Math.max(0.45, T * 0.6));
  cam.fly = { at, T, t: 0, onDone }; cam.anchor = null; cam.vx = cam.vy = 0;
}
function setCamView(v) { cam.x = v.x; cam.y = v.y; cam.z = innerWidth / v.w; cam.lz = cam.tlz = Math.log(cam.z); }
function updateCamera(dt) {
  if (cam.fly) {
    const f = cam.fly; f.t = Math.min(1, f.t + dt / f.T); const t = f.t, e = t * t * t * (t * (6 * t - 15) + 10);
    setCamView(f.at(e)); if (f.t >= 1) { cam.fly = null; f.onDone && f.onDone(); }
    return;
  }
  const k = 1 - Math.exp(-dt / 0.1);
  // keyboard pan / zoom
  const sp = 620 / cam.z, kk = 1 - Math.exp(-dt / 0.12);
  const tx = (cam.keys.has('right') ? sp : 0) - (cam.keys.has('left') ? sp : 0), ty = (cam.keys.has('up') ? sp : 0) - (cam.keys.has('down') ? sp : 0);
  if (tx || ty) { cam.vx += (tx - cam.vx) * kk; cam.vy += (ty - cam.vy) * kk; }
  if (cam.keys.has('in')) cam.tlz += dt * 1.6; if (cam.keys.has('out')) cam.tlz -= dt * 1.6;
  cam.tlz = Math.min(Math.log(zMax()), Math.max(Math.log(zMin()), cam.tlz));
  cam.lz += (cam.tlz - cam.lz) * k; cam.z = Math.exp(cam.lz);
  if (cam.anchor) {
    cam.x = cam.anchor.w[0] - (cam.anchor.sx - innerWidth / 2) / cam.z; cam.y = cam.anchor.w[1] + (cam.anchor.sy - innerHeight / 2) / cam.z;
    if (Math.abs(cam.tlz - cam.lz) < 1e-4) cam.anchor = null;
  }
  if (!cam.drag) { cam.x += cam.vx * dt; cam.y += cam.vy * dt; const d = Math.exp(-dt / 0.33); cam.vx *= d; cam.vy *= d; }
  // keep the plate in reach
  const lim = W.plate.r * 1.15; const dx = cam.x - W.plate.x, dy = cam.y - W.plate.y, dd = Math.hypot(dx, dy);
  if (dd > lim) { cam.x = W.plate.x + dx / dd * lim; cam.y = W.plate.y + dy / dd * lim; }
}
const viewOf = (x, y, w) => ({ x, y, w });
function nodeView(i, near = true) { return viewOf(W.x[i], W.y[i], innerWidth / (zoomFar * (near ? 22 : 7))); }
function colonyView(c) { return viewOf(W.ccx[c], W.ccy[c], Math.max(W.cr[c] * 2.9, innerWidth / (zoomFar * 7))); }
const farView = () => viewOf(W.plate.x, W.plate.y, innerWidth / zoomFar);

// ------------------------------------------------------------------ focus (hover / selection)
let hovered = -1, selected = -1, focusNode = -1;
const LIT_MAX = 40;
// which relations of a body are lit: all of them up to LIT_MAX; for a hub, one per (kind, destination colony)
// group first, then the strongest, so every kind of tie is represented and the rest are listed, not drawn
function litRelations(i) {
  const all = []; for (let k = W.off[i]; k < W.off[i + 1]; k++) all.push(k);
  if (all.length <= LIT_MAX) return { lit: all, all };
  const score = (k) => { const e = W.adjE[k], nb = W.adjN[k]; const kd = KINDS[W.ekind[e]];
    return (kd === 'bridges' ? 3 : 0) + (W.comm[nb] !== W.comm[i] ? 1.5 : 0) + (W.g.nodes[nb].ref ? 1 : 0) + W.nweight[nb] + W.ew[e] * W.econf[e]; };
  const groups = new Map(); for (const k of all) { const e = W.adjE[k]; const key = W.ekind[e] * 1000 + W.comm[W.adjN[k]]; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(k); }
  for (const g of groups.values()) g.sort((p, q) => score(q) - score(p));
  const lit = []; const gl_ = [...groups.values()].sort((p, q) => q.length - p.length);
  for (let round = 0; lit.length < LIT_MAX; round++) { let any = false; for (const g of gl_) { if (round < g.length && lit.length < LIT_MAX) { lit.push(g[round]); any = true; } } if (!any) break; }
  return { lit, all, groups };
}
function setFocus(i) {
  if (i === focusNode) return; focusNode = i;
  nodeFocus.fill(0); segFocus.fill(0);
  const ids = []; const ends = new Float32Array(LIT_MAX * 4), info = new Float32Array(LIT_MAX * 4); let nc = 0;
  if (i >= 0) {
    nodeFocus[i] = 255;
    const { lit, all } = litRelations(i);
    for (const k of all) { const nb = W.adjN[k]; if (nodeFocus[nb] < 120) nodeFocus[nb] = 120; }   // every neighbour stays in colour
    for (const k of lit) {
      const nb = W.adjN[k], e = W.adjE[k]; nodeFocus[nb] = 200;
      const list = W.edgeSegs[e], dirs = edgeDir[e];
      for (let q = 0; q < list.length; q++) {
        const s = list[q]; if (!segFocus[s]) ids.push(s); segFocus[s] = 255;
        segInfo[s * 4 + 2] = dirs[q] > 0 ? 0 : 255;   // pulse travels source → target along the real relation
      }
      // a true chord when the relation is carried by other veins (its own ends are not otherwise explicit)
      if (list.length > 1 && nc < LIT_MAX) {
        const s0 = W.src[e], t0 = W.dst[e]; const kd = KINDS[W.ekind[e]], pv = PROVS[W.eprov[e]];
        ends.set([W.x[s0], W.y[s0], W.x[t0], W.y[t0]], nc * 4);
        const ci = kd === 'inferred' ? (pv === 'claude' ? 1 : pv === 'codex' ? 2 : 3) : kd === 'bridges' ? 4 : 0;
        info.set([ci, W.econf[e], (((e * 2654435761) >>> 0) / 4294967296 - 0.5) * 0.18, 0], nc * 4); nc++;
      }
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, chEnds); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ends); gl.bindBuffer(gl.ARRAY_BUFFER, chInfo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, info); chordCount = nc;
  gl.bindTexture(gl.TEXTURE_2D, nodeFocusTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NFW, NFH, gl.RED, gl.UNSIGNED_BYTE, nodeFocus);
  gl.bindTexture(gl.TEXTURE_2D, segFocusTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, INFOW, INFOH, gl.RED, gl.UNSIGNED_BYTE, segFocus);
  gl.bindTexture(gl.TEXTURE_2D, segInfoTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, INFOW, INFOH, gl.RGBA, gl.UNSIGNED_BYTE, segInfo);
  ids.sort((a, b) => W.segHW[b] - W.segHW[a]);
  const n = Math.min(ids.length, 65536); gl.bindBuffer(gl.ARRAY_BUFFER, tubeFocus.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(ids.slice(0, n))); tubeFocus.count = n;
  state.hoverT = i >= 0 ? 1 : 0;
}
function pick(sx, sy, px = 12) {
  const [wx, wy] = toWorld(sx, sy); const r = px / cam.z + 8;
  let best = -1, bd = Infinity;
  W.grid.near(wx, wy, r, (j) => { const d = Math.hypot(W.x[j] - wx, W.y[j] - wy) - W.rad[j]; const lim = px / cam.z; if (d < lim && d < bd) { bd = d; best = j; } });
  return best;
}

// ------------------------------------------------------------------ re-foraging (ambient): a colony withdraws to its centre and regrows
function forage(c) {
  let h = -1; for (let i = 0; i < N; i++) if (W.comm[i] === c && (h < 0 || W.deg[i] > W.deg[h])) h = i;
  if (h < 0) return;
  const inCol = (v) => v < N && W.comm[v] === c;
  const dist = new Map([[h, 0]]); const queue = [[0, h]];
  while (queue.length) { queue.sort((a, b) => a[0] - b[0]); const [d, v] = queue.shift(); if (d > dist.get(v)) continue;
    for (const [u, L] of W.vAdj[v]) { if (!inCol(u)) continue; const nd = d + L / W.SPEED; if (nd < (dist.get(u) ?? Infinity)) { dist.set(u, nd); queue.push([nd, u]); } } }
  let maxA = 0; for (const d of dist.values()) maxA = Math.max(maxA, d);
  const now = simTime, out = 0.7, back = 1.3;          // the margin withdraws first; then it regrows from the centre
  const regrow = now + 0.4 + maxA * out + 1.8;
  const er = [];
  for (let s = 0; s < G; s++) {
    const v0 = W.segEnds[s * 2], v1 = W.segEnds[s * 2 + 1];
    if (!dist.has(v0) || !dist.has(v1) || W.segCls[s] === SEG_CORD || W.segCls[s] === SEG_BRIDGE) continue;
    er.push(s);
    const a0 = dist.get(v0), a1 = dist.get(v1), far = Math.max(a0, a1);
    W.segDir[s] = a0 <= a1 ? 0 : 1;
    W.segDur[s] = Math.max(0.2, W.segLen[s] / W.SPEED * back);
    retract[s * 2] = now + 0.4 + (maxA - far) * out; retract[s * 2 + 1] = Math.max(0.25, W.segLen[s] / W.SPEED * out);
    W.segStart[s] = regrow + Math.min(a0, a1) * back;
    writeSeg(s);
  }
  uploadSegs();
  const n = Math.min(er.length, 65536); gl.bindBuffer(gl.ARRAY_BUFFER, tubeErase.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(er.slice(0, n))); tubeErase.count = n;
  eraseUntil = regrow;
  return { until: regrow + maxA * back + 1 };
}

// ------------------------------------------------------------------ the years (ambient act): the plate is wiped and regrown in the order the archive was made
let gate = 0, fringeOn = 1, fringeBack = 0;
const Y0 = 2011, Y1 = 2026;
function replayYears(perYear = 1.5) {
  const now = simTime, wipe = 2.2, T0 = now + wipe + 0.8;
  const yr = (i) => Math.min(Y1, Math.max(Y0, W.g.nodes[i].year || Y0));
  for (let s = 0; s < G; s++) {
    const a = W.segEnds[s * 2], b = W.segEnds[s * 2 + 1];
    const ya = yr(a), yb = yr(b), y = Math.max(ya, yb);            // a relation cannot be older than either of its ends
    retract[s * 2] = now + Math.random() * 0.6; retract[s * 2 + 1] = wipe * (0.6 + 0.4 * Math.random());
    W.segStart[s] = T0 + (y - Y0 + ((s * 0.618) % 1) * 0.9) * perYear; W.segDur[s] = Math.max(0.25, Math.min(2.2, W.segLen[s] / W.SPEED));
    W.segDir[s] = ya <= yb ? 0 : 1;                                   // it grows out of the older body toward the newer one
    writeSeg(s);
  }
  uploadSegs();
  for (let i = 0; i < N; i++) nodeK[i * 4 + 3] = T0 + (yr(i) - Y0 + ((i * 0.381) % 1) * 0.9) * perYear;
  gl.bindBuffer(gl.ARRAY_BUFFER, nodeKBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nodeK); gate = 1;
  const er = []; for (let s = 0; s < G; s++) if (W.segCls[s] !== SEG_BRIDGE) er.push(s);
  const n = Math.min(er.length, 65536); gl.bindBuffer(gl.ARRAY_BUFFER, tubeErase.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(er.slice(0, n))); tubeErase.count = n; eraseUntil = T0 + 0.2;
  fringeOn = 0; fringeBack = T0 + (Y1 - Y0) * perYear;
  return { t0: T0, perYear, end: T0 + (Y1 - Y0 + 1) * perYear + 2.5, year: () => Math.min(Y1, Math.max(Y0, Math.floor(Y0 + (simTime - T0) / perYear))) };
}

// ------------------------------------------------------------------ rendering
const timers = { q: [], gpu: 0, last: 0 };
function render(time, dt) {
  const zr = Math.log2(cam.z / zoomFar);
  const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  state.mid = sm(0.9, 2.4, zr); state.near = sm(3.2, 4.8, zr);
  const k = 1 - Math.exp(-dt / 0.35); state.live += (state.liveT - state.live) * k; state.hover += (state.hoverT - state.hover) * (1 - Math.exp(-dt / 0.15)); state.selT = (state.selT || 0) + ((selected >= 0 ? 1 : 0) - (state.selT || 0)) * (1 - Math.exp(-dt / 0.18));
  const live = state.live, skel = 1 - live;
  const zDev = cam.z * dpr;
  gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo); gl.viewport(0, 0, VW, VH);
  gl.disable(gl.BLEND);
  // 1. plate
  gl.useProgram(pField.p); let u = pField.u;
  bindTex(gl, 0, trA.tex, u.uTrail);
  gl.uniform4f(u.uField, W.field.x, W.field.y, W.field.size, 1 / W.field.size);
  gl.uniform2f(u.uCenter, cam.x, cam.y); gl.uniform2f(u.uViewport, VW, VH); gl.uniform1f(u.uZoom, zDev);
  gl.uniform1f(u.uTime, time); gl.uniform1f(u.uLive, live);
  const tubeA = Math.max(skel, sm(1.8, 3.6, zr));
  gl.uniform1f(u.uFilm, live * (1 - 0.7 * state.near));
  gl.uniform1f(u.uFringe, live * (state.deco ? 1 : 0) * (1 - state.near) * (1 - 0.5 * state.mid)); gl.uniform1f(u.uDim, 1 - 0.62 * state.hover); gl.uniform1f(u.uExpo, 1.0);
  gl.uniform1f(u.uNear, state.near); gl.uniform3f(u.uPlate, W.plate.x, W.plate.y, W.plate.r);
  gl.bindVertexArray(triVAO); gl.drawArrays(gl.TRIANGLES, 0, 3);
  // 2. veins as geometry (skeleton / near)
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(pTube.p); u = pTube.u;
  bindTex(gl, 0, routeTex, u.uRoute); bindTex(gl, 1, segTex, u.uSeg); bindTex(gl, 2, segFocusTex, u.uSegFocus); bindTex(gl, 3, segInfoTex, u.uSegInfo);
  gl.uniform1i(u.uRouteW, RW); gl.uniform1i(u.uSegW, SEGW); gl.uniform1i(u.uFocW, INFOW); gl.uniform1i(u.uInfoW, INFOW);
  gl.uniform2f(u.uCenter, cam.x, cam.y); gl.uniform2f(u.uViewport, VW, VH); gl.uniform1f(u.uZoom, zDev);
  gl.uniform1f(u.uTime, time); gl.uniform1f(u.uGrowT, simTime); gl.uniform1f(u.uSkel, skel); gl.uniform1f(u.uLive, live);
  gl.uniform1f(u.uNear, state.near); gl.uniform1f(u.uHover, 0); gl.uniform1f(u.uSheath, live); gl.uniform1f(u.uZr, zr);
  gl.uniform3fv(u.uStain0, STAIN.claude); gl.uniform3fv(u.uStain1, STAIN.codex); gl.uniform3fv(u.uStain2, STAIN.antigravity);
  gl.uniform1f(u.uAlpha, tubeA * (1 - 0.7 * state.hover)); gl.uniform1f(u.uAlphaLine, 1 - 0.7 * state.hover); gl.uniform1f(u.uPad, 0); gl.uniform1f(u.uErase, 0); gl.uniform1f(u.uThin, state.selT || 0);
  gl.bindVertexArray(tubeAll.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, SEG_S * 2, tubeAll.count);
  // 3. bodies
  gl.useProgram(pNode.p); u = pNode.u;
  bindTex(gl, 4, nodeFocusTex, u.uFocus); gl.uniform1i(u.uFocW, NFW);
  gl.uniform2f(u.uCenter, cam.x, cam.y); gl.uniform2f(u.uViewport, VW, VH); gl.uniform1f(u.uZoom, zDev);
  gl.uniform1f(u.uTime, simTime); gl.uniform1f(u.uHover, state.hover); gl.uniform1f(u.uSkel, skel); gl.uniform1f(u.uLive, live);
  gl.uniform1f(u.uNear, state.near); gl.uniform1f(u.uMid, state.mid); gl.uniform1f(u.uGate, gate);
  gl.uniform3fv(u.uStain0, STAIN.claude); gl.uniform3fv(u.uStain1, STAIN.codex); gl.uniform3fv(u.uStain2, STAIN.antigravity);
  // 4. the focused neighbourhood's routes, over everything
  if (state.hover > 0.01 && tubeFocus.count) {
    gl.useProgram(pTube.p); u = pTube.u; gl.uniform1f(u.uAlpha, 1); gl.uniform1f(u.uAlphaLine, 1); gl.uniform1f(u.uHover, state.hover); gl.uniform1f(u.uThin, 0);
    gl.bindVertexArray(tubeFocus.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, SEG_S * 2, tubeFocus.count);
  }
  if (state.hover > 0.01 && chordCount) {
    gl.useProgram(pChord.p); u = pChord.u; gl.uniform2f(u.uCenter, cam.x, cam.y); gl.uniform2f(u.uViewport, VW, VH); gl.uniform1f(u.uZoom, zDev);
    gl.uniform1f(u.uTime, time); gl.uniform1f(u.uHover, state.hover);
    gl.uniform3fv(u.uStain0, STAIN.claude); gl.uniform3fv(u.uStain1, STAIN.codex); gl.uniform3fv(u.uStain2, STAIN.antigravity);
    gl.bindVertexArray(chordVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CH_S * 2, chordCount);
  }
  gl.useProgram(pNode.p);
  gl.bindVertexArray(nodeVAO); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, N);
  gl.bindVertexArray(null);
  // 5. bloom (wet highlights only)
  gl.disable(gl.BLEND); gl.useProgram(pDown.p); gl.bindVertexArray(triVAO);
  let srcT = scene;
  for (let i = 0; i < mips.length; i++) {
    const m = mips[i]; gl.bindFramebuffer(gl.FRAMEBUFFER, m.fbo); gl.viewport(0, 0, m.w, m.h);
    bindTex(gl, 0, srcT.tex, pDown.u.uSrc); gl.uniform2f(pDown.u.uTexel, 1 / srcT.w, 1 / srcT.h);
    gl.uniform1f(pDown.u.uThreshold, i === 0 ? 0.85 : 0); gl.uniform1f(pDown.u.uKnee, 0.35);
    gl.drawArrays(gl.TRIANGLES, 0, 3); srcT = m;
  }
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(pUp.p);
  for (let i = mips.length - 1; i > 0; i--) {
    const s = mips[i], d = mips[i - 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h);
    bindTex(gl, 0, s.tex, pUp.u.uSrc); gl.uniform2f(pUp.u.uTexel, 1 / s.w, 1 / s.h); gl.uniform1f(pUp.u.uRadius, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.disable(gl.BLEND);
  // 6. composite
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, VW, VH);
  gl.useProgram(pComp.p); u = pComp.u;
  bindTex(gl, 0, scene.tex, u.uScene); bindTex(gl, 1, mips[0].tex, u.uBloom);
  gl.uniform1f(u.uBloomAmt, 0.32 * live + 0.05); gl.uniform1f(u.uGrain, 0.012 * live); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uNear, state.near * live);
  gl.uniform2f(u.uViewport, VW, VH);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ------------------------------------------------------------------ boot: fast-forward for reproducible views
if (fastForward) { const target = W.growEnd + 2.5; while (simTime < target) simStep(); }

// ------------------------------------------------------------------ interaction & UI
const ctx = {
  W, A, P, cam, state, gl, toWorld, toScreen, flyTo, nodeView, colonyView, farView, setCamView, pick, setFocus, forage, replayYears,
  get zoomFar() { return zoomFar; }, get simTime() { return simTime; }, get hovered() { return hovered; }, set hovered(v) { hovered = v; },
  get selected() { return selected; }, set selected(v) { selected = v; }, STAIN, litRelations, LIT_MAX,
  stats: { frame: 0, gpu: 0, sim: 0, fps: 0, steps: 0, field: FS, get tier() { return tier; } },
};
ui.init(ctx);

// initial view
if (P.focus) {
  const f = P.focus; let i = W.g.nodes.findIndex((n) => n.ref === f || n.id === f);
  const c = W.g.clusters.findIndex((cl) => cl.name.toLowerCase() === f.toLowerCase() || cl.id === f || cl.motif === f);
  if (i >= 0 && !P.zoom) { setCamView(nodeView(i, true)); ui.enterFrom(i); }   // enter from where you were: on the thing being read, then pull back
  else if (i >= 0) { setCamView(P.zoom === 'mid' ? nodeView(i, false) : P.zoom === 'far' ? farView() : nodeView(i, true)); }
  else if (c >= 0) { setCamView(P.zoom === 'near' ? viewOf(W.ccx[c], W.ccy[c], innerWidth / (zoomFar * 26)) : P.zoom === 'far' ? farView() : colonyView(c)); }
} else if (P.zoom === 'mid') { const c = 0; setCamView(viewOf(W.ccx[c] + W.cr[c] * 0.1, W.ccy[c], innerWidth / (zoomFar * 4.2))); }
else if (P.zoom === 'near') { const h = W.g.nodes.findIndex((n) => n.ref === 't-moby-dick-42:10'); setCamView(nodeView(h >= 0 ? h : W.inoc, true)); }
else setCamView(farView());

// ------------------------------------------------------------------ loop
let last = performance.now(), frames = 0, fpsT = 0, fpsN = 0;
const ft = []; let errChecked = false;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0.0005, (now - last) / 1000)); last = now;
  ft.push(dt * 1000); if (ft.length > 120) ft.shift();
  resize();
  ui.beforeFrame(dt, now / 1000);
  updateCamera(dt);
  // simulation on a fixed 60 Hz step (decoration freezes with D; the skeleton does not need it)
  if (state.liveT > 0 || state.live > 0.02) {
    const hz = TIERS[tier].hz; simAcc += dt; let n = 0; while (simAcc >= 1 / hz && n < 3) { simStep(); simAcc -= 1 / hz; n++; } if (n >= 3) simAcc = 0;
    ctx.stats.steps = n;
  }
  let q = null;
  if (timerExt && P.hud !== false && ui.hudOn) { q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); }
  render(now / 1000, dt);
  if (q) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); timers.q.push(q); }
  while (timers.q.length) {
    const q0 = timers.q[0]; const avail = gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE); const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
    if (!avail) break; if (!disjoint) ctx.stats.gpu = gl.getQueryParameter(q0, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q0); timers.q.shift();
  }
  const s = ft.slice().sort((a, b) => a - b); ctx.stats.frame = ft.reduce((a, b) => a + b, 0) / ft.length; ctx.stats.p95 = s[Math.floor(s.length * 0.95)] || 0;
  ui.afterFrame(dt, now / 1000);
  // quality governor: two seconds averaging under ~40 fps (once grown, page visible) steps down one tier, never back up
  if (!tierForced && tier < 2 && now > 4000 && !document.hidden) {
    tierWatch.sum += (now - (tierWatch.prev || now)); tierWatch.n++; tierWatch.t += dt;
    if (tierWatch.t > 2) { const mean = tierWatch.sum / tierWatch.n; if (mean > 25) { tier++; console.info(`[plate] frame ${mean.toFixed(1)} ms: quality tier ${tier}`); } tierWatch.t = 0; tierWatch.sum = 0; tierWatch.n = 0; }
  }
  tierWatch.prev = now;
  if (!errChecked && frames++ > 3) { const e = gl.getError(); if (e) console.error('GL error', e); errChecked = true; }
  requestAnimationFrame(frame);
}
ui.loaded(fastForward);
requestAnimationFrame(frame);

// context loss: show a designed message; a reload rebuilds everything deterministically
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ui.fail('The plate went dark.', 'The GPU context was lost. Reload to grow it again — it will grow the same way.'); });

// expose for measurements in the capture tool
window.__plate = { ctx, ui, simStep: () => simStep(), bench(nSteps = 200) {
  const px = new Uint8Array(4); const sync = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
  sync(); let t0 = performance.now(); for (let i = 0; i < nSteps; i++) simStep(); sync(); const sim = (performance.now() - t0) / nSteps;
  t0 = performance.now(); for (let i = 0; i < 60; i++) render(performance.now() / 1000, 1 / 60); sync(); const ren = (performance.now() - t0) / 60;
  return { simMsPerStep: +sim.toFixed(3), renderMs: +ren.toFixed(3), vw: VW, vh: VH, agents: W.agentCount, segs: G, field: FS };
} };
