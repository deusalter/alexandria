// shaders.js — GLSL ES 3.00 for the water column.
// Conventions: world units (y up); uCenter = camera centre (world); uZoom = device px per world unit;
// uViewport = full backing-store size in device px (also used for the quarter-res scatter target, so
// pixel radii are always full-res device px).

// ---------------------------------------------------------------------------------------------
// The current. Decoration: a smooth sway of every organism around its tether (its layout position).
// Edges evaluate the same function at their endpoints, so chains never detach. uSwayAmp → 0 under D.
// Mirrored exactly in main.js (swayJS) for labels and picking.
export const SWAY = /* glsl */ `
uniform float uDT, uSwayAmp;
vec2 sway(vec2 p, float s){
  float t = uDT;
  vec2 d = vec2(
    sin(p.y * 0.0043 + t * 0.23 + 0.8 * sin(p.x * 0.0021 + t * 0.11)),
    sin(p.x * 0.0037 - t * 0.19 + 0.8 * sin(p.y * 0.0027 - t * 0.13)));
  d += 0.35 * vec2(sin(t * 0.71 + s * 40.0), cos(t * 0.57 + s * 23.0));
  return d * uSwayAmp;
}
`;

export const FULLSCREEN_VS = /* glsl */ `#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------------------------------------
// ORGANISMS — one instanced quad per node. Body frame: body radius = 1.
// type: 0 work (ctenophore) 1 author (pyrosome) 2 passage (dinoflagellate) 3 note (flagellate)
//       4 memory (Noctiluca) 5 scene (salp) 6 character (copepod) 7 motif (medusa)
//       8 hypothesis (dashed lantern) 9 discovery (radiolarian)
export const NODE_VS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aNode;            // type, provenance, weight, crowding gain
uniform sampler2D uPos, uState; uniform int uTexW;
uniform vec2 uCenter, uViewport, uColumn; uniform float uZoom, uTime, uSpacing, uGain, uFocusActive, uDeco, uDpr, uSel, uDof;
uniform vec3 uPal[5];
${SWAY}
out vec2 vP; out vec3 vCol; out float vR, vType, vSeed, vFlash, vMorph, vHub, vFocus, vBlur, vSynth, vTw;
const float TS[10] = float[10](1.45, 1.0, 0.62, 0.52, 0.86, 0.95, 0.8, 1.5, 0.8, 1.1);
void main(){
  int id = gl_InstanceID;
  ivec2 tc = ivec2(id % uTexW, id / uTexW);
  vec4 P = texelFetch(uPos, tc, 0);
  vec4 S = texelFetch(uState, tc, 0);
  int ty = int(aNode.x + 0.5), pr = int(aNode.y + 0.5);
  float w = aNode.z;
  vec2 world = P.xy + sway(P.xy, P.w);
  float rw = uSpacing * 0.17 * TS[ty] * (1.0 + 3.2 * w * w * w);
  float r = min(rw * uZoom, 84.0 * uDpr);
  float age = uTime - S.r;
  float fl = (age > 0.0 && age < 7.0) ? S.g * (1.0 - exp(-age / 0.06)) * exp(-age / 1.1) : 0.0;
  // a negative strength is a decorative twinkle: local to this one organism, never travels
  float tw = fl < 0.0 ? -fl : 0.0; fl = max(fl, 0.0);
  vSynth = aNode.w < 0.0 ? 1.0 : 0.0;
  float grow = smoothstep(S.a, S.a + 0.9, uTime);
  float focus = S.b;
  float fdim = mix(1.0, 0.16 + 1.1 * focus, uFocusActive);
  float fade = min(1.0, r * r / (uDpr * uDpr));
  r = max(r, uDpr * (1.0 + 2.0 * smoothstep(0.62, 0.9, w)));
  vR = r;
  float hubK = smoothstep(0.6, 0.88, w);
  float depth = P.z * (1.0 - 0.75 * hubK);       // 0 = entered the archive recently, 1 = 2011 (lanterns stay lit)
  vec3 col = uPal[pr];
  // the column: deeper water (older colonies) swallows red and green first, and light with them
  float deep = clamp((uColumn.x - P.y) / max(1.0, uColumn.x - uColumn.y), 0.0, 1.0);
  col = mix(col, vec3(0.10, 0.34, 1.0) * dot(col, vec3(0.3, 0.5, 0.2)) * 1.25, 0.45 * deep) * mix(1.0, 0.32, pow(deep, 1.3));
  float lum = dot(col, vec3(0.3, 0.5, 0.2));
  col = mix(col, vec3(0.12, 0.42, 1.0) * lum * 1.15, 0.32 * depth) * mix(1.0, 0.52, depth);
  vCol = col * uGain * fade * fdim * grow * (0.45 + 1.2 * w) * mix(1.0, abs(aNode.w), 1.0 - 0.6 * w) * mix(1.0, 0.5, vSynth);
  vFlash = fl * grow; vTw = tw * grow * uDeco;
  vFocus = focus * uFocusActive;
  vType = float(ty); vSeed = P.w; vHub = smoothstep(0.6, 0.88, w);
  vMorph = smoothstep(2.5 * uDpr, 9.0 * uDpr, r);
  // depth of field: what entered the archive long ago hangs far off in the water, out of focus
  float coc = uDof * uDpr * depth * depth * (1.0 - vMorph);
  float rq = r + coc;
  vBlur = coc / rq;
  vCol *= (r * r) / (rq * rq) * (1.0 + 0.6 * vBlur);
  r = rq;
  float q = mix(2.4, 3.4, vMorph) + vFlash * 1.2 + vTw * 0.8;
  vP = aCorner * q;
  float ang = (P.w - 0.5) * 0.9 + 0.12 * sin(uDT * 0.3 + P.w * 20.0) * uDeco;
  float ca = cos(ang), sa = sin(ang);
  vec2 off = mat2(ca, sa, -sa, ca) * (aCorner * q * r);
  vec2 px = (world - uCenter) * uZoom + off;
  vec2 lim = uViewport * 0.5 + q * r + 4.0;
  vec2 cpx = (world - uCenter) * uZoom;
  if (grow <= 0.0 || abs(cpx.x) > lim.x || abs(cpx.y) > lim.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
}`;

export const NODE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vP; in vec3 vCol; in float vR, vType, vSeed, vFlash, vMorph, vHub, vFocus, vBlur, vSynth, vTw;
uniform float uTime, uDT, uDeco, uDpr;
out vec4 o;
float g(float x, float s){ return exp(-x * x / (s * s)); }
float ring(float d, float r, float w){ float x = (d - r) / w; return exp(-x * x); }
float segd(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float hash(float n){ return fract(sin(n) * 43758.5453); }
vec3 irid(float h){ return 0.5 + 0.5 * cos(6.2831853 * (h + vec3(0.0, 0.33, 0.67))); }
void main(){
  vec2 p = vP;
  float d = length(p);
  float lw = max(0.045, 0.8 / vR);                // ~1 px line, in body radii
  float t = uDT;
  int ty = int(vType + 0.5);
  float I = 0.0;                                   // monochrome body light
  vec3 X = vec3(0.0);                              // coloured extras (iridescence)
  if (ty == 2) {                                   // passage — dinoflagellate (Pyrocystis): theca, girdle, scintillon
    float inside = smoothstep(1.0 + lw, 1.0 - lw, d);
    I += 0.16 * inside + 0.85 * ring(d, 1.0, lw * 1.3);
    I += 0.45 * g(p.y + 0.12 * sin(p.x * 2.6), lw * 1.2) * inside;
    I += 1.6 * g(length(p - vec2(0.18, 0.28)), 0.24);
  } else if (ty == 3) {                            // note — flagellate: small oval + whip
    float e = length(p / vec2(0.72, 1.0));
    I += 0.18 * smoothstep(1.0 + lw, 1.0 - lw, e) + 0.8 * ring(e, 1.0, lw * 1.2) + 1.4 * g(d, 0.28);
    float wv = 0.2 * sin(p.y * 4.5 + t * 4.0 * uDeco + vSeed * 9.0) * (-p.y - 1.0);
    I += 0.6 * g(p.x - wv, lw * 1.1) * step(p.y, -0.95) * smoothstep(-3.0, -1.4, p.y);
  } else if (ty == 4) {                            // memory — Noctiluca: glassy sphere, inner sparks, tentacle
    I += 0.07 * smoothstep(1.0, 0.2, d) + 0.75 * ring(d, 1.0, lw * 1.4) + 0.25 * ring(d, 0.93, lw * 3.0);
    for (int k = 0; k < 6; k++) {
      float fk = float(k);
      vec2 c = vec2(hash(vSeed * 91.0 + fk) - 0.5, hash(vSeed * 37.0 + fk * 3.1) - 0.5) * 1.15;
      float tw = 0.55 + 0.45 * sin(t * (0.8 + hash(fk + vSeed) * 1.7) + fk * 2.0) * uDeco;
      I += 0.9 * tw * g(length(p - c), 0.07 + lw);
    }
    I += 0.6 * g(segd(p, vec2(0.25, -0.97), vec2(0.55 + 0.1 * sin(t * 0.9) * uDeco, -1.75)), lw);
  } else if (ty == 5) {                            // scene — salp: barrel, muscle bands, gut
    float e = length(p / vec2(0.58, 1.0));
    float inside = smoothstep(1.0 + lw, 1.0 - lw, e);
    I += 0.1 * inside + 0.8 * ring(e, 1.0, lw * 1.2);
    I += 0.42 * g(fract(p.y * 2.6 + 0.5) - 0.5, 0.07 + lw * 0.6) * inside * smoothstep(0.95, 0.5, abs(p.y));
    I += 1.5 * g(length(p - vec2(0.0, -0.62)), 0.18);
  } else if (ty == 6) {                            // character — copepod: teardrop, eye, antennae, furca
    float e = length((p - vec2(0.0, 0.1)) / vec2(0.5, 0.85));
    I += 0.14 * smoothstep(1.0 + lw, 1.0 - lw, e) + 0.75 * ring(e, 1.0, lw * 1.2) + 1.8 * g(length(p - vec2(0.0, 0.72)), 0.12);
    I += 0.55 * g(segd(p, vec2(-0.15, 0.85), vec2(-2.1, 0.35)), lw) + 0.55 * g(segd(p, vec2(0.15, 0.85), vec2(2.1, 0.35)), lw);
    I += 0.5 * g(segd(p, vec2(0.0, -0.75), vec2(-0.3, -1.6)), lw) + 0.5 * g(segd(p, vec2(0.0, -0.75), vec2(0.3, -1.6)), lw);
  } else if (ty == 0) {                            // work — ctenophore: eight comb rows, travelling diffraction
    float e = length(p / vec2(0.74, 1.0));
    float inside = smoothstep(1.0 + lw, 1.0 - lw, e);
    I += 0.1 * inside + 0.6 * ring(e, 1.0, lw * 1.2);
    float rows = 0.0; vec3 rc = vec3(0.0);
    for (int k = 0; k < 4; k++) {
      float u = -0.78 + 0.52 * float(k);
      float xr = u * 0.74 * sqrt(max(0.0, 1.0 - p.y * p.y));
      float on = g(p.x - xr, lw * 1.1) * smoothstep(0.96, 0.7, abs(p.y));
      float comb = 0.45 + 0.55 * smoothstep(0.2, 0.9, sin(p.y * 22.0 - t * 5.0 * uDeco + float(k)));
      rows += on * comb;
      rc += on * comb * irid(p.y * 0.9 - t * 0.35 * uDeco + float(k) * 0.21);
    }
    I += 0.55 * rows * (1.0 - 0.6 * uDeco);
    X += 0.75 * rc * uDeco;
    I += 1.2 * g(length(p - vec2(0.0, 0.86)), 0.12) + 0.5 * g(length(p - vec2(0.0, -0.85)), 0.15);
  } else if (ty == 1) {                            // author — pyrosome: a lit tube of zooids, waves of light
    float sd = segd(p, vec2(0.0, -0.95), vec2(0.0, 0.95)) - 0.4;
    float inside = smoothstep(lw, -lw, sd);
    I += 0.08 * inside + 0.6 * g(sd, lw * 1.2);
    vec2 q = vec2(p.x * 6.0, p.y * 5.0 + 0.5 * floor(p.x * 6.0 + 0.5));
    float dots = g(length(fract(q) - 0.5), 0.16);
    float wave = 0.4 + 0.6 * smoothstep(-0.3, 1.0, sin(p.y * 3.0 - t * 1.6 * uDeco + vSeed * 6.0));
    I += 0.75 * dots * inside * wave;
  } else if (ty == 7) {                            // motif — medusa: bell, marginal lights, tentacles
    float pulse = 1.0 + 0.05 * sin(t * 1.1 + vSeed * 30.0) * uDeco;
    vec2 b = vec2(p.x * pulse, p.y);
    float e = length(vec2(b.x, (b.y + 0.15) / 1.0));
    float top = smoothstep(-0.2, -0.1, b.y);
    I += 0.12 * smoothstep(1.0, 0.3, e) * top * (0.6 + 0.4 * b.y) + 0.8 * ring(e, 1.0, lw * 1.3) * top;
    I += 0.3 * ring(e, 0.62, lw * 1.5) * top * step(0.1, b.y);
    for (int k = 0; k < 9; k++) {
      float xk = -0.96 + 0.24 * float(k);
      I += 1.0 * g(length(b - vec2(xk, -0.16)), 0.05 + lw * 0.6);
    }
    float tl = 0.0;
    for (int k = 0; k < 7; k++) {
      float x0 = -0.84 + 0.28 * float(k);
      float yy = -p.y - 0.18;
      float xx = x0 * (1.0 + 0.1 * yy) + 0.16 * sin(yy * 3.2 - t * 1.3 * uDeco + float(k) * 1.7) * yy * 0.6;
      tl += g(p.x - xx, lw) * step(0.0, yy) * smoothstep(3.1, 0.6, yy);
    }
    I += 0.38 * tl;
    float yy = -p.y - 0.18;
    I += 0.5 * g(p.x - 0.1 * sin(yy * 2.0 - t * uDeco), 0.07 + lw) * step(0.0, yy) * smoothstep(1.3, 0.2, yy);
  } else if (ty == 8) {                            // hypothesis — a dim lantern in a broken ring
    float a = atan(p.y, p.x);
    I += 0.55 * ring(d, 1.0, lw * 1.2) * step(0.45, fract(a / 6.2831853 * 11.0 + vSeed));
    I += 0.3 * ring(d, 0.5, lw * 1.2) + 0.9 * g(d, 0.2);
  } else {                                         // discovery — radiolarian: lattice sphere, radial spines
    float a = atan(p.y, p.x);
    float sp = abs(fract(a / 6.2831853 * 14.0 + vSeed) - 0.5) * 6.2831853 / 14.0 * d;
    I += 0.7 * g(sp, lw) * smoothstep(2.9, 1.0, d) * step(0.5, d);
    I += 0.8 * ring(d, 0.55, lw * 1.2) + 0.4 * ring(d, 0.32, lw);
    I += 1.6 * g(d, 0.2);
  }
  // far: a spark (all types). Morphology cross-fades in as the organism grows on screen.
  float spark = mix(1.5 * g(d, 0.62), 0.55 * smoothstep(1.0, 0.8, d) * (0.55 + 0.45 * smoothstep(0.45, 0.95, d)), vBlur);
  // generated filler is glass: its body is drawn at half light and without a nucleus
  float body = mix(spark, I * mix(1.0, 0.62, vSynth), vMorph);
  // lantern of the great hubs (a slow lamp at the core: decoration in its breathing, data in its size)
  float lamp = vHub * (2.6 + 0.5 * sin(uTime * 0.4 + vSeed * 12.0) * uDeco) * g(d, mix(0.55, 0.22, vMorph));
  // the organism's own light scattered in the water around it
  float halo = (0.06 + 0.12 * vHub) * exp(-d * d / 2.2);
  float win = 1.0 - smoothstep(0.75, 1.0, length(vP) / max(1e-3, (vMorph > 0.0 ? mix(2.4, 3.4, vMorph) : 2.4) + vFlash * 1.2 + vTw * 0.8));
  vec3 c = vCol * (body + lamp + halo) + X * length(vCol) * 0.6;
  // a real record carries a lit nucleus: a small warm-white photophore at its heart
  float nuc = (1.0 - vSynth) * g(d, mix(0.34, 0.15, vMorph));
  c += vec3(1.0, 0.94, 0.82) * nuc * (0.5 + 0.9 * length(vCol)) * 0.9;
  // decoration: a twinkle, white-blue, local to this organism only
  c += vTw * vec3(0.55, 0.78, 1.0) * (0.8 * g(d, 0.5) + 0.25 * g(d, 1.6));
  // flash: a burst of light, whiter at the core
  c += vFlash * (vCol * (2.2 * body + 1.6 * halo * 3.0) + vec3(0.55, 0.8, 1.0) * 1.4 * g(d, 0.55) * length(vCol));
  // held focus: a faint ring of attention around the touched neighbourhood
  o = vec4(c * win, 1.0);
}`;

// ---------------------------------------------------------------------------------------------
// SCATTER — the organisms' light in the water: wide gaussians into a quarter-res target.
export const SCATTER_VS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aNode;
uniform sampler2D uPos, uState; uniform int uTexW;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uSpacing, uFocusActive, uDpr, uScatterR, uScatterMax, uScatterGain;
uniform vec3 uPal[5];
${SWAY}
out vec2 vUv; out vec3 vCol;
void main(){
  int id = gl_InstanceID;
  ivec2 tc = ivec2(id % uTexW, id / uTexW);
  vec4 P = texelFetch(uPos, tc, 0);
  vec4 S = texelFetch(uState, tc, 0);
  int pr = int(aNode.y + 0.5); float w = aNode.z;
  vec2 world = P.xy + sway(P.xy, P.w);
  float rw = uSpacing * (1.0 + 4.0 * w * w);
  float R = clamp(rw * uZoom * uScatterR + 10.0 * uDpr, 4.0, uScatterMax * uDpr);
  float age = uTime - S.r;
  float fl = (age > 0.0 && age < 7.0) ? S.g * (1.0 - exp(-age / 0.06)) * exp(-age / 1.4) : 0.0;
  float grow = smoothstep(S.a, S.a + 1.2, uTime);
  float fdim = mix(1.0, 0.12 + 1.2 * S.b, uFocusActive);
  vec3 col = mix(uPal[pr], vec3(0.10, 0.36, 1.0) * 0.8, 0.5) * mix(1.0, 0.5, P.z);   // water carries blue farthest
  float spx = uSpacing * uZoom;                       // device px between neighbours
  float dens = min(1.0, spx * spx / (R * R));          // spread the same light over a larger disc
  vCol = col * abs(aNode.w) * (aNode.w < 0.0 ? 0.45 : 1.0) * uScatterGain * dens * (0.35 + 2.2 * w * w * w + 3.0 * max(fl, 0.0)) * fdim * grow;
  vUv = aCorner;
  vec2 cpx = (world - uCenter) * uZoom;
  vec2 lim = uViewport * 0.5 + R;
  if (grow <= 0.0 || abs(cpx.x) > lim.x || abs(cpx.y) > lim.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = vec4((cpx + aCorner * R) * 2.0 / uViewport, 0.0, 1.0);
}`;
export const SCATTER_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vCol; out vec4 o;
void main(){ float q = dot(vUv, vUv); if (q > 1.0) discard; float w = exp(-q * 4.0) - 0.0183; o = vec4(vCol * w, 1.0); }`;

// ---------------------------------------------------------------------------------------------
// CHAINS — real edges. One instanced strip per edge; a sagging, swaying quadratic curve in world space.
// kind: 0 contains 1 wrote 2 annotates 3 echoes 4 cites 5 recalls 6 drafts 7 inferred 8 bridges
export const EDGE_VS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler2D; precision highp int;
layout(location=0) in vec2 aTS;
layout(location=1) in uvec2 aEnds;
layout(location=2) in vec4 aEdge;      // kind, provenance, confidence, crosses-colonies
layout(location=3) in vec4 aFlash;     // flash start (s), direction*strength, travel time (s), seed
uniform sampler2D uPos, uState; uniform int uTexW;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uSpacing, uIntra, uInter, uBridge, uFocusActive, uDpr, uDeco, uGrowOn, uLongFade, uTree, uBundle;
uniform vec3 uPal[5];
${SWAY}
out float vT, vAcross, vThread, vBead, vPer, vLenPx, vKind, vSeed, vU, vDir, vAfter, vConf;
out vec3 vCol, vPal; out vec2 vConv;
const float KG[10] = float[10](0.5, 0.55, 0.8, 0.75, 0.8, 0.8, 0.8, 0.85, 1.0, 1.0);
const vec3 CURRENT = vec3(0.50, 0.78, 0.95);
void main(){
  int ia = int(aEnds.x), ib = int(aEnds.y);
  ivec2 ta = ivec2(ia % uTexW, ia / uTexW), tb = ivec2(ib % uTexW, ib / uTexW);
  vec4 PA = texelFetch(uPos, ta, 0), PB = texelFetch(uPos, tb, 0);
  vec4 SA = texelFetch(uState, ta, 0), SB = texelFetch(uState, tb, 0);
  int kind = int(aEdge.x + 0.5), pr = int(aEdge.y + 0.5);
  float sd = aFlash.w;
  float bridge = kind == 8 ? 1.0 : 0.0;
  float bundle = kind == 9 ? 1.0 : 0.0;
  vec2 A = PA.xy + sway(PA.xy, PA.w), B = PB.xy + sway(PB.xy, PB.w);
  vec2 AB = B - A; float len = max(length(AB), 1e-3);
  vec2 perp = vec2(-AB.y, AB.x) / len;
  float curv = (sd - 0.5) * 0.32;
  float sag = (bundle > 0.5 ? 0.16 : mix(0.06, 0.3, bridge)) * (0.6 + 0.8 * fract(sd * 7.31));
  vec2 M = 0.5 * (A + B);
  vec2 Cw = M + perp * len * curv - vec2(0.0, len * sag) + sway(M, sd) * 1.8;
  vec2 a = (A - uCenter) * uZoom, b = (B - uCenter) * uZoom, c = (Cw - uCenter) * uZoom;
  float lenPx = 0.5 * (length(c - a) + length(b - c) + length(b - a));
  // visibility
  float grow = mix(1.0, smoothstep(max(SA.a, SB.a) + 0.4, max(SA.a, SB.a) + 1.3, uTime), uGrowOn);
  float wp = floor(aEdge.w + 0.5);
  float tree = floor(wp / 512.0); wp = mod(wp, 512.0);
  float inter = mod(wp, 2.0);
  float cvA = mod(floor(wp / 2.0), 16.0) / 15.0, cvB = floor(wp / 32.0) / 15.0;
  // what is drawn when: the body (spanning-tree chains) always; currents between colonies (aggregates,
  // thickness = number of real chains) from far to mid; any other single chain only once both its ends
  // are in view at mid/near, or while light is passing along it, or when it touches the held organism
  vec2 hvv = uViewport * 0.5 + 40.0 * uDpr;
  vec2 pa0 = (A - uCenter) * uZoom, pb0 = (B - uCenter) * uZoom;
  float inView = (all(lessThan(abs(pa0), hvv)) && all(lessThan(abs(pb0), hvv))) ? 1.0 : 0.0;
  float gain;
  if (bundle > 0.5) gain = uBundle * (0.2 + 0.8 * aEdge.z);
  else if (tree > 0.5) gain = KG[kind] * uTree;
  else gain = KG[kind] * (bridge > 0.5 ? uBridge : mix(uIntra, uInter, inter)) * inView * (1.0 - smoothstep(0.18, 0.4, length(pb0 - pa0) / length(uViewport)));
  float ef = min(SA.b, SB.b);
  float emax = max(SA.b, SB.b);
  gain *= mix(1.0, bundle > 0.5 ? 0.25 : 0.04 + 1.15 * step(0.97, emax) * ef + 0.28 * ef * ef, uFocusActive);
  float diag = length(uViewport);
  gain *= 1.0 - smoothstep(0.45 * diag, 1.1 * diag, lenPx) * (1.0 - ef * uFocusActive) * uLongFade * (1.0 - bundle) * (1.0 - tree);
  // flash
  float u = -1.0, after = 0.0;
  if (aFlash.x > -1e3 && uTime > aFlash.x) {
    u = (uTime - aFlash.x) / max(aFlash.z, 1e-3);
    after = max(0.0, uTime - aFlash.x - aFlash.z);
    if (after > 6.0) u = -1.0;
  }
  float flashing = u > -0.5 ? 1.0 : 0.0;
  // cull: off-screen bbox or invisible
  vec2 lo = min(min(a, b), c), hi = max(max(a, b), c);
  vec2 hv = uViewport * 0.5 + 12.0;
  if ((gain * grow <= 0.002 && flashing < 0.5) || hi.x < -hv.x || lo.x > hv.x || hi.y < -hv.y || lo.y > hv.y) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return;
  }
  float t = aTS.x, it = 1.0 - t;
  vec2 p = it * it * a + 2.0 * it * t * c + t * t * b;
  vec2 tg = 2.0 * it * (c - a) + 2.0 * t * (b - c);
  float tl = length(tg); vec2 n = tl > 1e-5 ? vec2(-tg.y, tg.x) / tl : perp;
  float thread = min(uSpacing * 0.0045 * uZoom, 0.9 * uDpr) * mix(1.0, 1.8, bridge);
  if (bundle > 0.5) thread = mix(0.4, 1.5, sqrt(aEdge.z)) * uDpr;
  float tfade = min(1.0, thread / (0.5 * uDpr)); thread = max(thread, 0.5 * uDpr);
  float bead = clamp(uSpacing * 0.022 * uZoom, 0.6 * uDpr, 2.3 * uDpr) * mix(1.0, 1.4, bridge);
  if (bundle > 0.5) bead = thread * 1.9 + 0.5 * uDpr;
  float conf = bundle > 0.5 ? 1.0 : aEdge.z;
  float per = max(uSpacing * 0.34 * uZoom, (bridge > 0.5 ? 7.0 : 5.0) * uDpr) * (kind == 7 ? mix(3.2, 1.0, conf) : 1.0);
  if (bundle > 0.5) per = (7.0 + 5.0 * sqrt(aEdge.z)) * uDpr;
  float halfW = max(thread, bead * 1.7) + 1.0 * uDpr + flashing * 2.0 * uDpr;
  p += n * aTS.y * halfW;
  vT = t; vAcross = aTS.y * halfW; vThread = thread; vBead = bead; vPer = per; vLenPx = lenPx;
  vConv = vec2(cvA, cvB) * (1.0 - ef * uFocusActive); vKind = float(kind); vSeed = sd; vU = u; vDir = aFlash.y; vAfter = after; vConf = conf;
  vec3 base = bundle > 0.5 ? CURRENT : uPal[pr];
  vPal = base * mix(1.0, 0.7, 0.5 * (PA.z + PB.z));
  vCol = base * gain * grow * mix(tfade, 1.0, 0.35) * mix(1.0, 0.6, 0.5 * (PA.z + PB.z));
  gl_Position = vec4(p * 2.0 / uViewport, 0.0, 1.0);
}`;

export const EDGE_FS = /* glsl */ `#version 300 es
precision highp float;
in float vT, vAcross, vThread, vBead, vPer, vLenPx, vKind, vSeed, vU, vDir, vAfter, vConf;
in vec3 vCol, vPal; in vec2 vConv;
uniform float uTime, uDT, uDeco, uDpr;
out vec4 o;
float hash(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  int kind = int(vKind + 0.5);
  float ac = abs(vAcross);
  float s = vT * vLenPx;
  float line = clamp(vThread + 0.5 - ac, 0.0, 1.0) * min(1.0, vThread * 2.0);
  float ph = s / vPer + vSeed * 7.0;
  float f = fract(ph) - 0.5;
  float bead;
  float br2 = vBead * vBead;
  if (kind == 3) {        // echoes: paired zooids (doublets)
    float f1 = (f - 0.13) * vPer, f2 = (f + 0.13) * vPer;
    bead = exp(-(f1 * f1 + ac * ac) / br2) + exp(-(f2 * f2 + ac * ac) / br2);
  } else {
    float fa = f * vPer;
    bead = exp(-(fa * fa + ac * ac) / br2);
  }
  float res = smoothstep(3.5 * uDpr, 8.0 * uDpr, vPer);
  float across = exp(-ac * ac / br2);
  float meanBead = min(1.0, 1.77 * vBead / vPer) * across * (kind == 3 ? 2.0 : 1.0);
  float I;
  if (kind <= 1) {                       // mucus thread: belonging (contains, wrote)
    I = line * 0.85 + 0.12 * across * res;
  } else if (kind == 7) {                // inferred: no thread, zooids only; spacing = confidence; intermittent
    float idx = floor(ph);
    float blink = mix(0.72, 0.5 + 0.5 * sin(uDT * 1.1 + hash(idx * 1.7 + vSeed * 31.0) * 6.2831853), uDeco);
    I = mix(meanBead * 0.55, bead * 1.15 * (0.35 + 0.65 * blink), res) * 0.8;
  } else if (kind == 9) {                // a current between colonies: an aggregate of real chains
    I = (line * 0.6 + 0.35 * across) ;
  } else if (kind == 8) {                // bridges: a great siphonophore across open water
    I = line * 0.7 + mix(meanBead, bead * 1.6, res);
  } else {                               // a chain of zooids on a fine thread
    I = line * 0.42 + mix(meanBead * 0.8, bead * 1.25, res);
  }
  // where many chains converge on one organism, each gives up its light close to it, so a hub is a knot, not a white-out
  float rA = min(0.45 * vLenPx, 90.0 * uDpr) * vConv.x + 1e-3, rB = min(0.45 * vLenPx, 90.0 * uDpr) * vConv.y + 1e-3;
  float conv = mix(1.0, smoothstep(0.0, rA, s), min(1.0, vConv.x * 1.6) * 0.9) * mix(1.0, smoothstep(0.0, rB, vLenPx - s), min(1.0, vConv.y * 1.6) * 0.9);
  vec3 c = vCol * I * conv;
  if (vU > -0.5) {                       // a signal travelling along this real chain
    float str = abs(vDir);
    float pos = vDir > 0.0 ? vT : 1.0 - vT;
    float hd = (min(vU, 1.0) - pos) * vLenPx;
    float sp = vU < 1.0 ? exp(-hd * hd / (100.0 * uDpr * uDpr)) : 0.0;
    float tr = hd > 0.0 ? exp(-hd / (0.25 * vLenPx + 24.0 * uDpr)) : 0.0;
    float fade = exp(-vAfter / 1.2);
    float body = max(line, mix(meanBead, bead, res)) + 0.35 * across;
    vec3 base = vPal * 1.1 + vec3(0.04, 0.08, 0.12);
    float glow = exp(-ac * ac / (2.2 * uDpr * uDpr));
    c += base * str * (2.4 * sp * (across + 0.5 * glow) + 0.9 * tr * body + 0.25 * tr * glow) * fade;
  }
  o = vec4(c, 1.0);
}`;

// ---------------------------------------------------------------------------------------------
// MARINE SNOW — decoration. Flakes in three parallax depths, falling, lit only by the scattered
// light of nearby organisms (sampled from the scatter target). Never line-shaped between organisms.
export const SNOW_VS = /* glsl */ `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aSnow;     // seed x, seed y, layer 0..1, size seed
uniform sampler2D uScatter;
uniform vec2 uViewport, uCamPx; uniform float uZoomRel, uDT, uDpr, uSnow;
out vec2 vUv; out vec3 vCol; out float vSoft;
void main(){
  float l = aSnow.z;
  float k = mix(0.08, 0.7, l);                         // parallax
  float sL = pow(max(uZoomRel, 0.85), mix(0.12, 0.5, l));
  vec2 vp = uViewport / uDpr;                          // css px
  vec2 T = vp * 1.35;
  vec2 cen = uCamPx * k;
  float fall = mix(5.0, 16.0, l) * (0.7 + 0.6 * aSnow.w);
  vec2 lp = vec2(aSnow.x, aSnow.y) * T + vec2(9.0 * sin(uDT * 0.21 + aSnow.w * 30.0) + 4.0 * sin(uDT * 0.07 + aSnow.x * 9.0), -fall * uDT);
  lp = cen + (fract((lp - cen) / T + 0.5) - 0.5) * T;
  vec2 sp = (lp - cen) * sL;                            // css px from screen centre
  float size = (mix(0.55, 1.2, aSnow.w) + 6.0 * pow(l, 6.0)) * sqrt(sL);
  vSoft = smoothstep(0.75, 1.0, l);
  vec2 uv = sp / vp + 0.5;
  vec3 light = texture(uScatter, uv).rgb;
  float L = dot(light, vec3(0.3, 0.5, 0.2));
  vec3 tint = mix(vec3(0.75, 0.85, 0.9), light / max(L, 1e-4) * 0.5 + 0.35, 0.45);
  float energy = 1.0 / (1.0 + 4.0 * vSoft * size * 0.25);
  vCol = tint * (0.03 + 2.2 * L) * uSnow * mix(0.5, 1.0, l) * energy;
  vUv = aCorner;
  vec2 px = (sp + aCorner * (size + 1.0)) * uDpr;
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
}`;
export const SNOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vCol; in float vSoft; out vec4 o;
void main(){
  float q = length(vUv); if (q > 1.0) discard;
  float a = mix(exp(-q * q * 5.0), smoothstep(1.0, 0.75, q) * (0.6 + 0.4 * smoothstep(0.5, 0.95, q)), vSoft);
  o = vec4(vCol * a, 1.0);
}`;

// ---------------------------------------------------------------------------------------------
// BLOOM (Jimenez 13-tap down / tent up) and COMPOSITE
export const DOWN_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
void main(){
  vec2 t = uTexel;
  vec3 a = texture(uSrc, vUv + t * vec2(-2.0,  2.0)).rgb, b = texture(uSrc, vUv + t * vec2(0.0,  2.0)).rgb, c = texture(uSrc, vUv + t * vec2(2.0,  2.0)).rgb;
  vec3 d = texture(uSrc, vUv + t * vec2(-2.0,  0.0)).rgb, e = texture(uSrc, vUv).rgb, f = texture(uSrc, vUv + t * vec2(2.0,  0.0)).rgb;
  vec3 g = texture(uSrc, vUv + t * vec2(-2.0, -2.0)).rgb, h = texture(uSrc, vUv + t * vec2(0.0, -2.0)).rgb, i = texture(uSrc, vUv + t * vec2(2.0, -2.0)).rgb;
  vec3 j = texture(uSrc, vUv + t * vec2(-1.0,  1.0)).rgb, k = texture(uSrc, vUv + t * vec2(1.0,  1.0)).rgb;
  vec3 l = texture(uSrc, vUv + t * vec2(-1.0, -1.0)).rgb, m = texture(uSrc, vUv + t * vec2(1.0, -1.0)).rgb;
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uThreshold > 0.0) {
    float br = max(s.r, max(s.g, s.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee); soft = soft * soft / (4.0 * uKnee + 1e-4);
    s *= max(soft, br - uThreshold) / max(br, 1e-4);
  }
  o = vec4(max(s, 0.0), 1.0);
}`;
export const UP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uRadius;
void main(){
  vec2 t = uTexel * uRadius;
  vec3 s = texture(uSrc, vUv).rgb * 4.0;
  s += (texture(uSrc, vUv + vec2(t.x, 0.0)).rgb + texture(uSrc, vUv - vec2(t.x, 0.0)).rgb + texture(uSrc, vUv + vec2(0.0, t.y)).rgb + texture(uSrc, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(uSrc, vUv + t).rgb + texture(uSrc, vUv - t).rgb + texture(uSrc, vUv + vec2(t.x, -t.y)).rgb + texture(uSrc, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(s / 16.0, 1.0);
}`;
export const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom, uScatter;
uniform float uBloomAmt, uScatterAmt, uExposure, uDisp, uScope, uAspect, uWaterAmt;
uniform vec2 uWaterY;   // screen-v of the sea surface glow (top) and of the abyss floor (bottom)
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float aces(float x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main(){
  vec2 uv = vUv;
  vec3 c = texture(uScene, uv).rgb;
  vec2 dir = (uv - 0.5);
  vec3 b = vec3(texture(uBloom, uv + dir * uDisp).r, texture(uBloom, uv).g, texture(uBloom, uv - dir * uDisp).b);
  vec3 sc = vec3(texture(uScatter, uv + dir * uDisp * 2.0).r, texture(uScatter, uv).g, texture(uScatter, uv - dir * uDisp * 2.0).b);
  // the water saturates: dense blooms glow, they do not burn out
  sc *= 1.0 / (1.0 + 1.4 * max(max(sc.r, sc.g), sc.b) * uScatterAmt);
  b *= 1.0 / (1.0 + 0.35 * max(max(b.r, b.g), b.b) * uBloomAmt);
  c += b * uBloomAmt + sc * uScatterAmt;
  // the faintest memory of daylight far above the column; the deep stays black
  float wy = smoothstep(uWaterY.y, uWaterY.x, uv.y);
  c += vec3(0.0012, 0.0045, 0.0105) * wy * wy * wy * uWaterAmt;
  c *= uExposure;
  float L = max(max(c.r, c.g), c.b);
  float m = aces(L);
  vec3 col = L > 1e-5 ? c * (m / L) : vec3(0.0);
  col = mix(col, vec3(m), smoothstep(1.2, 7.0, L) * 0.55);     // the hottest cores go white, as in a photograph
  // the microscope's field at near magnification
  vec2 q = dir * vec2(uAspect, 1.0);
  float rr = length(q);
  float field = smoothstep(0.62, 0.43, rr);
  col *= mix(1.0, 0.18 + 0.82 * field, uScope);
  col = max(col - 0.0015, 0.0);
  col = pow(col, vec3(1.0 / 2.2));
  col += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;
