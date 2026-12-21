// shaders.js — GLSL ES 3.00 for the concordance loom.
// Heights: z is toward the viewer in world units. Depth = 0.5 - 0.1 z (higher is nearer).

export const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uView;     // backing store px
uniform vec3 uCam;      // centre x, centre y, zoom (device px per world unit)
uniform vec3 uTilt;     // sin, cos, focal distance (px)
uniform float uTime;
uniform float uDeco;    // 1 = decoration on, 0 = data only
uniform float uFell;    // y of the fell: the cloth is woven above it, bare warp below
uniform float uIndiv;   // 0..1 single relations are drawn (near zoom)
uniform float uFocusOn; // 0..1 a selection/hover is active
uniform float uPull;    // 0..1 the selected thread is being pulled
uniform vec3 uLight;    // direction toward the light
uniform float uDark;    // 1 = black warp, 0 = linen ground
uniform float uL;       // cloth length
uniform float uWidth;   // cloth width (slots)

vec4 project(vec3 p) {
  float X = (p.x - uCam.x) * uCam.z;
  float Y = (p.y - uCam.y) * uCam.z;
  float Zs = p.z * uCam.z;
  float Yr = Y * uTilt.y - Zs * uTilt.x;
  float Zr = Y * uTilt.x + Zs * uTilt.y;
  float w = 1.0 - Zr / uTilt.z;
  return vec4(X * 2.0 / uView.x * 1.0, -Yr * 2.0 / uView.y, (-0.2 * p.z) * w, w);
}
float depthOf(float z) { return 0.5 - 0.1 * z; }
float h11(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
// each kind of relation is woven in its own structure: over (true) or under warp k
bool overAt(float k, float kind, float ph) {
  float m = k + ph;
  if (kind < 0.5) return mod(m, 2.0) < 0.5;           // contains
  if (kind < 1.5) return mod(m, 3.0) > 0.5;           // wrote: 2/1
  if (kind < 2.5) return mod(m, 2.0) < 0.5;           // annotates
  if (kind < 3.5) return mod(m, 2.0) < 0.5;           // echoes: plain weave 1/1
  if (kind < 4.5) return mod(m, 4.0) < 1.5;           // cites: 2/2 twill
  if (kind < 5.5) return mod(m, 4.0) > 0.5;           // recalls: 3/1 weft float
  if (kind < 6.5) return mod(m, 4.0) < 0.5;           // drafts: 1/3, mostly beneath
  if (kind < 7.5) return mod(m, 2.0) < 0.5;           // inferred: plain, ikat-dyed
  return mod(m, 6.0) > 0.5;                           // bridges: brocade float 5/1
}
// brocade dye index (0 linen, 3–6 kinds, 7/9/10 inferred by an agent, 8 gold bridge, 11 silver bridge) → weave kind
float kindOfDye(float d) { if (d < 0.5) return 1.0; if (d < 6.5) return d; if (d > 7.5 && d < 8.5) return 8.0; if (d > 10.5) return 8.0; return 7.0; }
`;

// Kajiya–Kay thread shading shared by warps, wefts and the ground.
export const THREAD = /* glsl */ `
// T: thread tangent (3D), v: across-thread coordinate -1..1, albedo linear, sheen 0..1, exponent p
vec3 shadeThread(vec3 albedo, vec3 T, vec2 across, float v, float sheen, float p, float fibre, float metal) {
  float nz = sqrt(max(0.0, 1.0 - v * v));
  vec3 N = normalize(vec3(across * v, nz));
  vec3 L = normalize(uLight);
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 H = normalize(L + V);
  float diff = max(0.0, dot(N, L));
  float wrap = 0.3 + 0.7 * diff;
  // the highlight sits where the cylinder's normal bisects light and eye (a stripe along the thread);
  // fibres in a plied yarn lie at a twist angle, which spreads it (Kajiya–Kay along the twisted tangent)
  float nh = max(0.0, dot(N, H));
  vec3 Tt = normalize(T + N * (0.35 + 0.2 * fibre));
  float th = dot(Tt, H);
  float kk = pow(max(0.0, sqrt(max(0.0, 1.0 - th * th))), p);
  float spec = kk * pow(nh, 22.0) * 0.9 + pow(nh, p * 2.0) * 0.4;
  vec3 specCol = mix(vec3(1.0, 0.97, 0.9), albedo * 1.5 + 0.08, metal);
  float rim = 0.5 + 0.5 * nz;                 // self-shadowed flanks
  vec3 c = albedo * wrap * rim + specCol * spec * sheen;
  return c;
}
`;

// ---------------- ground weave (undyed weft at every row, full-screen) ----------------
export const GROUND_VS = /* glsl */ `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }
`;
export const GROUND_FS = COMMON + THREAD + /* glsl */ `
uniform vec4 uCloth;   // x0, y0 (head top), x1, y1 (end of the cloth)
uniform vec3 uGroundCol;
uniform float uShuttle; // shuttle x
uniform float uBeat;    // 0..1 the reed beating in the last pick
uniform sampler2D uBroc; // the summary weave: r dye, g density, b second dye, a its share
uniform sampler2D uBrocC; // the same in blocks of 4 × 4, for far and mid zoom
uniform float uBlock;     // 1: picks come from the blocks (far, mid); 0: from single cells (near)
uniform vec3 uDyeCol[12];
out vec4 o;
vec2 screenToWorld(vec2 fc) {
  float px = fc.x - uView.x * 0.5;
  float py = (uView.y - fc.y) - uView.y * 0.5;
  float Y = py / (uTilt.y + py * uTilt.x / uTilt.z);
  float w = 1.0 - Y * uTilt.x / uTilt.z;
  float X = px * w;
  return vec2(uCam.x + X / uCam.z, uCam.y + Y / uCam.z);
}
void main() {
  vec2 p = screenToWorld(gl_FragCoord.xy);
  if (p.x < uCloth.x - 3.0 || p.x > uCloth.z + 3.0 || p.y < uCloth.y) discard;
  float fell = min(uCloth.w, uFell);
  if (p.y > fell) {
    // below the fell: the shed, the shuttle and the reed
    if (uDeco < 0.01 || p.y > fell + 6.5) discard;
    float ry = fell + 3.6 - 2.9 * uBeat;
    float bar = 1.0 - smoothstep(0.38, 0.46, abs(p.y - ry));
    float dent = (1.0 - smoothstep(0.04, 0.09, abs(fract(p.x) - 0.5))) * step(abs(p.y - ry - 1.4), 1.6);
    vec2 q = vec2((p.x - uShuttle) / 7.0, (p.y - fell - 1.55) / 0.78);
    float boat = dot(q * vec2(1.0, 1.0 + 0.6 * q.x * q.x), q);
    float inBoat = 1.0 - smoothstep(0.96, 1.0, boat);
    if (inBoat < 0.02 && bar < 0.02 && dent < 0.02) discard;
    vec3 steel = vec3(0.22, 0.22, 0.23), wood = vec3(0.42, 0.25, 0.11);
    vec3 c; float z;
    if (inBoat > 0.02) {
      float nz = sqrt(max(0.0, 1.0 - boat));
      vec3 N = normalize(vec3(q.x * 0.5, q.y, nz));
      float grain = 0.85 + 0.15 * sin(p.x * 3.0 + vnoise(p.x * 0.7) * 4.0);
      vec3 L = normalize(uLight);
      c = wood * grain * (0.35 + 0.8 * max(0.0, dot(N, L))) + pow(max(0.0, dot(N, normalize(L + vec3(0, 0, 1)))), 30.0) * 0.25;
      z = 0.9 + 0.5 * nz; o = vec4(c * uDeco, inBoat * uDeco);
    } else if (bar > 0.02) {
      float v = (p.y - ry) / 0.42;
      c = steel * (0.6 + 0.5 * (1.0 - v * v)) + vec3(0.25) * pow(max(0.0, 1.0 - abs(v + 0.3) * 3.0), 3.0);
      z = 0.75; o = vec4(c, bar * uDeco);
    } else { c = steel * 1.4; z = 0.7; o = vec4(c, dent * uDeco); }
    gl_FragDepth = depthOf(z);
    return;
  }
  float pitch = 0.5;
  float r = floor(p.y / pitch);
  float v = (fract(p.y / pitch) - 0.5) * 2.0;       // -1..1 across the pick
  float pxPerPick = uCam.z * pitch;
  // below ~2.5 px a pick cannot be drawn honestly: the cloth becomes even patches of colour
  float far_ = 1.0 - smoothstep(1.4, 2.6, pxPerPick);
  float k = floor(p.x + 0.5);
  float d = p.x - k;

  // ---- far: the block weave. Each block of 4 warps × 4 rows is a patch of brocade in its commonest dye,
  // with as many of its four picks laid as its count calls for (the picks sampled at about 2–3 px) ----
  ivec2 cs = textureSize(uBrocC, 0);
  vec2 bq = vec2((p.x + 0.5) / 4.0, p.y / 4.0);
  vec4 bc = vec4(0.0);
  if (p.y >= 0.0 && bq.x >= 0.0 && bq.x < float(cs.x)) bc = texelFetch(uBrocC, ivec2(int(bq.x), min(int(bq.y), cs.y - 1)), 0);
  float tB = pow(bc.g * 255.0 / 40.0, 2.0);
  float fill = tB > 0.2 ? clamp(sqrt(tB) / 4.2, 0.25, 1.0) : 0.0;
  vec2 fb = fract(bq);
  float sub = floor(fb.y * 4.0);
  float prio = sub > 0.5 && sub < 1.5 ? 0.0 : sub > 1.5 && sub < 2.5 ? 1.0 : sub < 0.5 ? 2.0 : 3.0;
  float rowOn = step(prio + 0.5, fill * 4.0 + 0.01);
  float bd1 = floor(bc.r * 255.0 + 0.5), bd2 = floor(bc.b * 255.0 + 0.5);
  float bdye = (mod(sub, 2.0) > 0.5 && bc.a > 0.28) ? bd2 : bd1;
  float pickRound = sqrt(max(0.0, 1.0 - pow(fract(fb.y * 4.0) * 2.0 - 1.0, 2.0)));
  float gapX = smoothstep(0.0, 0.05, fb.x) * smoothstep(1.0, 0.95, fb.x);
  vec3 farPatch = uDyeCol[int(bdye)] * mix(1.0, (0.72 + 0.34 * pickRound) * (0.86 + 0.14 * gapX), uDeco);
  // ---- the summary weave (data) ----
  ivec2 bs = textureSize(uBroc, 0);
  vec4 b = vec4(0.0);
  if (p.y >= 0.0 && k >= 0.0 && k < float(bs.x)) b = texelFetch(uBroc, ivec2(int(k), min(int(floor(p.y)), bs.y - 1)), 0);
  float cnt = pow(b.g * 255.0 / 64.0, 2.0);
  float d1 = floor(b.r * 255.0 + 0.5), d2 = floor(b.b * 255.0 + 0.5), share = b.a;
  float pin = mod(r, 2.0);
  float dye = (pin > 0.5 && share > 0.28) ? d2 : d1;
  float brocade = (cnt > 0.25 && (pin < 0.5 || cnt > 1.5)) ? 1.0 : 0.0;
  // far and mid: the picks come from the blocks; near they dissolve, cell by cell, into the single cells
  float fromBlock = 0.0;
  if (h21(vec2(k, floor(p.y)) + 0.37) < uBlock) { brocade = rowOn; dye = bdye; fromBlock = 1.0; }
  vec3 c1 = uDyeCol[int(d1)], c2 = uDyeCol[int(d2)];


  // ---- near and mid: real picks ----
  float slub = 0.06 * (vnoise(r * 0.73 + floor(p.x * 0.11) * 3.1) - 0.5) * uDeco;
  float half_ = brocade > 0.5 ? 0.47 : 0.44 + slub;
  float vv = v / half_;
  float edge = fwidth(vv) * 1.2;
  float cov = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, abs(vv));
  float vc = clamp(vv, -1.0, 1.0);
  vec3 cNear; float zNear;
  if (brocade > 0.5) {
    // a brocade pick: dyed in the commonest kind of relation here, woven in that kind's structure
    // a block is an aggregate: it is woven weft-faced (long floats) so its patch reads whole; a single cell keeps its kind's structure
    float kind = fromBlock > 0.5 ? 8.0 : kindOfDye(dye);
    float z0 = overAt(k, kind, 0.0) ? 0.44 : -0.3;
    float z1 = overAt(k + (d > 0.0 ? 1.0 : -1.0), kind, 0.0) ? 0.44 : -0.3;
    float zc = mix(z0, z1, 0.5 - 0.5 * cos(3.14159 * abs(d)));
    zNear = zc + 0.12 * sqrt(max(0.0, 1.0 - vc * vc));
    float fib = vnoise2(vec2(p.x * 22.0 + vc * 1.8, r * 5.0)) * uDeco;
    vec3 alb = uDyeCol[int(dye)] * (0.9 + 0.18 * fib) * (0.94 + 0.1 * vnoise(p.x * 0.13 + r * 0.31) * uDeco);
    vec3 T = normalize(vec3(1.0, 0.0, (z1 - z0) * 0.8 * sign(d) * sin(3.14159 * abs(d))));
    float metal = (dye > 7.5 && dye < 8.5) || dye > 10.5 ? 0.7 : 0.0;
    cNear = shadeThread(alb, T, vec2(0.0, 1.0), vc, 0.45 + metal * 0.5, 30.0, fib, metal);
  } else {
    if (uDeco < 0.01) cov = 0.0;
    float o0 = mod(r + k, 2.0) < 0.5 ? 1.0 : -1.0;
    float zc = 0.2 * o0 * cos(3.14159 * d);
    zNear = zc + 0.11 * sqrt(max(0.0, 1.0 - vc * vc)) - 0.03;
    float fib = vnoise2(vec2(p.x * 26.0 + vc * 1.8, r * 7.0)) * uDeco;
    vec3 alb = uGroundCol * (0.86 + 0.22 * fib) * (0.92 + 0.12 * h11(r * 1.37) * uDeco);
    vec3 T = normalize(vec3(1.0, 0.0, -0.2 * o0 * sin(3.14159 * d) * 3.14));
    cNear = shadeThread(alb, T, vec2(0.0, 1.0), vc, 0.18, 22.0, fib, 0.0);
  }

  vec3 farGround = uGroundCol * 0.62;
  vec3 cFar = mix(farGround * uDeco, farPatch, rowOn);
  float covFar = max(uDeco, rowOn);
  float blockOn = rowOn;

  vec3 c = mix(cNear, cFar, far_);
  float cv = mix(cov, covFar, far_);
  if (cv < 0.02) discard;
  gl_FragDepth = depthOf(mix(zNear, blockOn > 0.5 ? 0.5 : -0.05, far_));
  o = vec4(c, cv);
}
`;

// ---------------- warps ----------------
export const WARP_VS = COMMON + /* glsl */ `
layout(location=0) in vec4 aA;   // x, dyed y0, dyed y1, width
layout(location=1) in vec4 aB;   // r, g, b, kind
layout(location=2) in vec4 aC;   // node, seed, yTop, yBot
uniform float uSeg;
uniform float uFocusSlot;        // slot of the lifted warp (-1 none)
uniform vec3 uGroundWarp;
out vec2 vW; out float vV; flat out vec4 vCol; flat out vec4 vInfo; out float vPx;
void main() {
  int seg = gl_VertexID >> 1; float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float t = float(seg) / uSeg;
  float y = mix(aC.z, aC.w, t);
  float kind = aB.w;
  float sway = uDeco * 0.05 * sin(y * 0.045 + uTime * 0.23 + aC.y * 6.28) * sin(uTime * 0.11 + aC.y * 3.0);
  float lift = (uFocusSlot >= 0.0 && abs(aA.x - uFocusSlot) < 0.1) ? uPull : 0.0;
  float x = aA.x + sway;
  float halfW = aA.w * 0.5;
  float px = halfW * 2.0 * uCam.z;                     // width in px
  float wpx = max(px, 1.0) / uCam.z * 0.5;             // never under one pixel wide
  vec3 P = vec3(x + side * wpx * 1.15, y, 0.0 + lift * 0.9);
  gl_Position = project(P);
  vW = vec2(x, P.y); vV = side * 1.15; vCol = vec4(aB.rgb, kind); vInfo = vec4(aA.y, aA.z, aC.x, lift); vPx = px;
}
`;
export const WARP_FS = COMMON + THREAD + /* glsl */ `
in vec2 vW; in float vV; flat in vec4 vCol; flat in vec4 vInfo; in float vPx;
uniform vec3 uGroundWarp;
uniform sampler2D uFocus;
uniform sampler2D uMask;
uniform float uMaskRows;
out vec4 o;
float focusOf(float n) { if (n < 0.0) return 0.0; int i = int(n); return texelFetch(uFocus, ivec2(i & 1023, i >> 10), 0).r; }
void main() {
  float v = vV;
  float edge = max(fwidth(v), 1e-3);
  float cov = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, abs(v));
  cov *= min(1.0, vPx);                                 // sub-pixel threads fade instead of shimmering
  if (cov < 0.01) discard;
  float vc = clamp(v, -1.0, 1.0);
  float kind = vCol.a;
  // motif cords are dyed between the first and last pass bound to them; every other warp is
  // space-dyed: coloured only where it carries knots (the mask), undyed between
  float ext = smoothstep(vInfo.x - 0.9, vInfo.x - 0.2, vW.y) * (1.0 - smoothstep(vInfo.y + 0.2, vInfo.y + 0.9, vW.y));
  float m = texture(uMask, vec2((floor(vW.x + 0.5) + 0.5) / uWidth, (vW.y + 0.5) / uMaskRows)).r;
  float dyed = (kind > 1.5 && kind < 2.5) ? ext : smoothstep(0.04, 0.55, m) * step(-0.5, vW.y) * step(vW.y, uL + 0.5);
  dyed *= step(vW.y, uFell + 0.4);                       // below the fell the warp is bare: not woven yet
  if (kind > 4.5) dyed = 0.0;
  vec3 alb = mix(uGroundWarp, vCol.rgb, dyed);
  if (kind > 5.5) alb = vCol.rgb;                       // selvedge cords
  // warps rise and fall over the ground picks
  // the warp dips under every ground pick that passes over it (plain weave, two picks per row)
  float r = floor(vW.y / 0.5);
  float slot = floor(vW.x + 0.5);
  float ph = mod(r + slot, 2.0) < 0.5 ? -1.0 : 1.0;
  float zc = 0.1 * ph * sin(3.14159 * fract(vW.y / 0.5)) * uDeco + vInfo.w * 0.9;
  float rad = kind > 1.5 && kind < 2.5 ? 0.42 : 0.3;
  float z = zc + rad * sqrt(max(0.0, 1.0 - vc * vc));
  gl_FragDepth = depthOf(z);
  float fib = vnoise2(vec2(vc * 2.2 + vW.y * 5.5, vW.x * 3.0 + vW.y * 0.7)) * uDeco;
  float ply = 0.5 + 0.5 * sin((vW.y * 6.5 + vc * 1.4) * 6.2831);
  float plyW = clamp(uCam.z * 0.06 - 0.2, 0.0, 1.0) * uDeco;
  alb *= mix(1.0, 0.82 + 0.3 * ply, plyW * 0.6) * (0.9 + 0.2 * fib);
  float f = focusOf(vInfo.z);
  float dim = mix(1.0, mix(0.38, 1.0, max(step(0.5, f), vInfo.w)), uFocusOn);
  float sheen = kind > 1.5 && kind < 2.5 ? 0.55 : 0.3;
  vec3 c = shadeThread(alb, vec3(0.0, 1.0, 0.0), vec2(1.0, 0.0), vc, sheen, 28.0, fib, 0.0);
  c *= dim;
  c += vInfo.w * vec3(0.06, 0.05, 0.03);
  o = vec4(c, cov);
}
`;

// ---------------- wefts (one instanced strip per real edge) ----------------
export const WEFT_VS = COMMON + /* glsl */ `
layout(location=0) in vec4 aA;    // x0 y0 x1 y1
layout(location=1) in vec4 aB;    // fan0 fan1 mode kind
layout(location=2) in vec4 aC;    // prov conf eid width
layout(location=3) in uvec2 aN;   // node a, node b
layout(location=4) in vec4 aD;    // dye of the motif region the pass leaves (rgb), spare
uniform float uK;                 // points per instance
uniform float uSmax;              // max steps
uniform float uKindMixV;
uniform sampler2D uFocus;
uniform float uLayE;              // the relation the shuttle is laying now (-1 none)
uniform float uLayX;              // how far across it has got
out vec2 vW; out float vV; out vec3 vT; out float vU; flat out vec4 vStyle; flat out vec4 vF; out float vPx; flat out vec3 vDye; flat out vec3 vEnds; flat out float vAlpha;
float focusOf(uint n) { int i = int(n); return texelFetch(uFocus, ivec2(i & 1023, i >> 10), 0).r; }
const float GW = 0.19;
// path point p in [0, K-1]; returns xy and d(xy)/dparam direction
void pathAt(float p, float K, out vec2 P, out vec2 D) {
  float x0 = aA.x, y0 = aA.y, x1 = aA.z, y1 = aA.w, mode = aB.z, eid = aC.z;
  float dx = x1 - x0, dy = y1 - y0;
  if (mode > 3.5) {                                 // a cord: straight, laid on the face
    float u = clamp(p / (K - 1.0), 0.0, 1.0);
    P = vec2(mix(x0, x1, u), y0); D = vec2(1.0, 0.0); return;
  }
  if (mode > 2.5) {                                 // loop along its own warp: a float beside the thread
    float u = clamp(p / (K - 1.0), 0.0, 1.0);
    float b = 0.44 + 0.04 * h11(eid);
    float s = sin(3.14159 * u);
    P = vec2(x0 + b * pow(s, 0.35), y0 + dy * smoothstep(0.0, 1.0, u));
    float ds = 3.14159 * cos(3.14159 * u) * 0.35 * pow(max(s, 1e-3), -0.65) * b;
    D = vec2(ds, dy * 6.0 * u * (1.0 - u));
    if (length(D) < 1e-4) D = vec2(0.0, 1.0);
    return;
  }
  if (aB.w > 7.5 && mode < 0.5) {                  // a discovery is couched on the face: one smooth laid thread
    float u = clamp(p / (K - 1.0), 0.0, 1.0);
    P = vec2(mix(x0, x1, u), y0 + dy * u * u * (3.0 - 2.0 * u));
    D = vec2(dx, dy * 6.0 * u * (1.0 - u)); return;
  }
  float S = (mode < 0.5 && abs(dy) > 0.15) ? clamp(dx, 1.0, uSmax) : 0.0;
  if (S < 0.5) {                                    // a straight pass
    float u = clamp(p / (K - 1.0), 0.0, 1.0);
    P = vec2(mix(x0, x1, u), mix(y0, y1, u)); D = vec2(dx, dy); return;
  }
  if (p < 0.5) { P = vec2(x0, y0); D = vec2(1.0, 0.0); return; }
  float last = 7.0 * S + 1.0;
  if (p >= last - 0.5) { P = vec2(x1, y1); D = vec2(1.0, 0.0); return; }
  float q = p - 1.0;
  float j = floor(q / 7.0), r = q - j * 7.0;
  float u = r / 6.0;
  float gx = x0 + floor((j + 0.5) * dx / S) + 0.5 + (h11(eid * 7.1 + j) - 0.5) * 0.16;
  gx = clamp(gx, x0 + 0.3, x1 - 0.3);
  float x = gx - GW + 2.0 * GW * u;
  float su = u * u * (3.0 - 2.0 * u);
  P = vec2(x, y0 + dy * (j + su) / S);
  D = vec2(2.0 * GW, dy / S * 6.0 * u * (1.0 - u));
  if (abs(D.y) < 1e-4) D = vec2(1.0, 0.0);
}
void main() {
  int pi = gl_VertexID >> 1; float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float K = uK;
  float mode = aB.z, kind = aB.w;
  vec2 P, D;
  pathAt(float(pi), K, P, D);
  bool cord = mode > 3.5;
  float fa = cord ? 0.0 : focusOf(aN.x), fb = cord ? 0.0 : focusOf(aN.y);
  // touches the focused node, and its other end is one of the (at most forty) relations drawn for it
  float touch = step(0.9, max(fa, fb)) * step(0.55, min(fa, fb));
  float near_ = max(step(0.5, fa), step(0.5, fb));
  // a single relation is drawn on its own only near (both knots in view), when it touches the focus,
  // or while the shuttle lays it; otherwise its region's brocade and its cord stand for it
  float lay = step(abs(aC.z - uLayE), 0.5) * (cord ? 0.0 : 1.0);
  vec4 e0 = project(vec3(aA.xy, 0.0)), e1 = project(vec3(aA.zw, 0.0));
  vec2 n0 = e0.xy / e0.w, n1 = e1.xy / e1.w;
  float inView = step(max(max(abs(n0.x), abs(n0.y)), max(abs(n1.x), abs(n1.y))), 1.05);
  float in0 = step(abs(n0.x), 1.0) * step(abs(n0.y), 1.1), in1 = step(abs(n1.x), 1.0) * step(abs(n1.y), 1.1);
  float endIn = max(in0, in1);
  // nearer than the whole cloth, a cord that leaves the view is drawn as a stub from its end in view (labelled at its tip)
  if (cord) {
    float stub = mix(1e5, 0.16 * uView.x / uCam.z, uKindMixV);
    if (in0 > 0.5 && in1 < 0.5) P.x = min(P.x, aA.x + stub);
    if (in1 > 0.5 && in0 < 0.5) P.x = max(P.x, aA.z - stub);
  }
  float alpha = cord ? mix(1.0, mix(0.0, 0.85, endIn) * mix(0.25, 1.0, smoothstep(0.36, 0.72, aC.w)), uKindMixV) * mix(1.0, 0.75, uIndiv) : (mode > 1.5 && mode < 2.5) ? 1.0 : max(uIndiv * inView, max(touch * step(0.02, uFocusOn), lay));
  if (lay > 0.5) P.x = min(P.x, uLayX);
  // a pulled thread goes taut: its steps straighten into one direct line between its two knots
  float taut = touch * uPull * uFocusOn * step(mode, 0.5);
  if (taut > 0.0) {
    float uu = clamp((P.x - aA.x) / max(aA.z - aA.x, 1e-3), 0.0, 1.0);
    P = mix(P, vec2(P.x, mix(aA.y, aA.w, uu)), taut);
    D = mix(D, vec2(aA.z - aA.x, aA.w - aA.y), taut);
  }
  // fan: passes leaving one knot spread a little, then merge back into it
  float len = max(aA.z - aA.x, 0.001);
  float sa = smoothstep(0.0, 0.9, P.x - aA.x), sb = smoothstep(0.0, 0.9, aA.z - P.x);
  float fan = mix(aB.x, aB.y, clamp((P.x - aA.x) / len, 0.0, 1.0)) * min(sa, sb);
  // slack: decoration, a pass is never perfectly straight; a pulled thread is taut
  float slack = uDeco * (1.0 - touch * uPull) * 0.06 * sin(P.x * 0.37 + aC.z * 1.7 + uTime * 0.15) * min(sa, sb);
  P.y += fan + slack;
  vec2 T = normalize(D);
  vec2 Nn = vec2(-T.y, T.x);
  // far away a pass thickens into a weft-faced pick (tapestry); close up it is a single fine thread
  // the heading band thickens far away into weft-faced picks; everything else keeps its true weight
  float w = aC.w * ((mode > 1.5 && mode < 2.5) ? mix(2.3, 1.0, uKindMixV) : 1.0) * (1.0 + 0.35 * touch * uFocusOn + 0.6 * lay);
  float px = w * uCam.z;
  // a cord is drawn like a line on a map: its weight follows its count, and it never grows past a few pixels
  if (cord) px = min(px, 1.0 + 3.0 * aC.w);
  float hw = max(px, 1.0) / uCam.z * 0.5 * 1.2;
  // woven only above the fell
  float visible = max(step(max(aA.y, aA.w), uFell), lay) * step(0.01, alpha);
  vec3 W3 = vec3(P + Nn * side * hw, 0.0);
  W3.z = touch * uPull * 1.1 * uFocusOn + lay * 0.6;
  gl_Position = project(W3);
  if (visible < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vAlpha = alpha;
  vW = W3.xy; vV = side * 1.2; vT = vec3(T, 0.0); vU = P.x + P.y;
  vStyle = vec4(aC.x, aC.y, aC.z, kind);
  vF = vec4(touch, near_, mode, w);
  vPx = px;
  vDye = aD.rgb;
  vEnds = vec3(aA.x, aA.z, lay);
}
`;
export const WEFT_FS = COMMON + THREAD + /* glsl */ `
in vec2 vW; in float vV; in vec3 vT; in float vU; flat in vec4 vStyle; flat in vec4 vF; in float vPx; flat in vec3 vDye; flat in vec3 vEnds; flat in float vAlpha;
uniform vec3 uDyeCol[12];
uniform float uCordHi;           // the hovered cord (its id), if any
uniform float uKindMix;
uniform float uBack;              // 1: long passes between regions travel on the reverse           // 0 far: dye of the motif region; 1 mid/near: dye of the relation's kind
uniform vec3 uKindCol[9];
uniform vec3 uProvCol[5];
uniform vec3 uGold; uniform vec3 uSilver;
uniform float uShowKind[9];
out vec4 o;
void main() {
  float kind = vStyle.w, prov = vStyle.x, conf = vStyle.y, eid = vStyle.z;
  float v = vV;
  float edge = max(fwidth(v), 1e-3);
  float cov = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, abs(v));
  cov *= min(1.0, vPx * 1.1) * vAlpha;
  if (cov < 0.01) discard;
  float vc = clamp(v, -1.0, 1.0);
  if (vF.z > 3.5) {
    // a cord: every relation between two regions, twisted as two plies in its two commonest dyes
    float along = vU;
    float share = vDye.x;
    vec3 c1 = uDyeCol[int(vStyle.x)], c2 = uDyeCol[int(vStyle.y)];
    float tw = fract(along * 1.1 + vc * 0.42);
    float plyW = clamp(vPx * 0.3 - 0.6, 0.0, 1.0);
    vec3 alb = mix(mix(c2, c1, share), tw < share ? c1 : c2, plyW);
    // couched with a small stitch every 2.4 units: gold where it carries bridges she made, silver where an agent proposed them
    float st = abs(fract(along / 2.4) - 0.5);
    float stW = clamp(vPx * 0.25 - 0.5, 0.0, 1.0);
    float stitch = (1.0 - smoothstep(0.035, 0.07, st)) * stW;
    float hasB = step(0.5, vDye.y + vDye.z);
    vec3 sc = vDye.y > 0.5 ? uGold : (vDye.z > 0.5 ? uSilver : vec3(0.1, 0.08, 0.06));
    alb = mix(alb, sc, max(stitch, hasB * 0.18 * (1.0 - stW)));
    float metal = stitch * hasB;
    float z = 0.66 + 0.3 * sqrt(max(0.0, 1.0 - vc * vc));
    gl_FragDepth = depthOf(z);
    float fibC = vnoise2(vec2(along * 6.0 + vc * 1.5, vStyle.z)) * uDeco;
    alb *= 0.92 + 0.16 * fibC;
    vec3 c = shadeThread(alb, vec3(vT.xy, 0.0), normalize(vec2(-vT.y, vT.x)), vc, 0.5 + metal * 0.6, 30.0, fibC, metal);
    float hi = step(abs(vStyle.z - uCordHi), 0.5);
    c *= mix(1.0, 0.3, uFocusOn * (1.0 - hi)) * (1.0 + 0.45 * hi);
    o = vec4(c, cov);
    return;
  }
  float ph = floor(h11(eid * 3.3) * 8.0);
  float k = floor(vW.x + 0.5);
  float d = vW.x - k;
  float H = kind > 7.5 ? 0.46 : 0.38;
  bool couched = kind > 7.5 && vF.z < 0.5;
  float z0 = overAt(k, kind, ph) ? H : -H;
  float z1 = overAt(k + (d > 0.0 ? 1.0 : -1.0), kind, ph) ? H : -H;
  float zc = mix(z0, z1, 0.5 - 0.5 * cos(3.14159 * abs(d)));
  if (couched) { z0 = 0.5; z1 = 0.5; zc = 0.5; }
  float vertical = couched ? 0.0 : smoothstep(0.55, 0.9, abs(vT.y));
  // climbing between rows, the pass travels on the reverse of the cloth (as a brocade weft does)
  // and shows through the ground only in glimpses; pulled, or with the ground gone, it is plain to see
  zc = mix(zc, mix(0.05, -0.36, uDeco * (1.0 - vF.x * uFocusOn)), vertical);
  float touch = vF.x;
  // a pass that leaves its region comes to the face only near its two knots and crosses on the back
  float endD = min(vW.x - vEnds.x, vEnds.y - vW.x);
  float back = vEnds.z * uBack * uDeco * (1.0 - touch * uFocusOn) * smoothstep(1.2, 2.6, endD);
  zc = mix(zc, -0.42, back);
  zc += touch * uPull * uFocusOn * 1.1 + vEnds.z * 0.6;
  float rad = kind > 7.5 ? 0.2 : 0.15;
  float z = zc + rad * sqrt(max(0.0, 1.0 - vc * vc)) + 0.04 + h11(eid * 1.7) * 0.03;
  gl_FragDepth = depthOf(z);
  // ---- fibre and dye ----
  vec3 alb;
  float metal = 0.0, sheen = 0.42, pexp = 34.0;
  float along = vU;
  float fib = vnoise2(vec2(along * 7.0 + vc * 1.5, eid)) * uDeco;
  if (kind > 7.5) {
    // gold- or silver-wrapped: a flat metal strip wound on a silk core
    alb = prov > 1.5 ? uSilver : uGold;
    float wrapS = 0.5 + 0.5 * sin((along * 9.0 - vc * 1.2) * 6.2831);
    float wrapW = clamp(vPx * 0.25 - 0.3, 0.0, 1.0);
    alb *= mix(1.0, 0.62 + 0.55 * wrapS, wrapW);
    metal = 1.0; sheen = 1.15; pexp = 46.0;
    // couching: small silk stitches tie the laid metal thread down every so often
    float st = abs(fract(along / 1.7) - 0.5);
    float stW = clamp(vPx * 0.2 - 0.4, 0.0, 1.0);
    float stitch = (1.0 - smoothstep(0.03, 0.06, st)) * stW;
    alb = mix(alb, vec3(0.16, 0.06, 0.04), stitch * 0.85);
    metal *= 1.0 - stitch;
  } else if (kind > 6.5) {
    // agent-inferred: ikat — the dye was resisted before weaving; doubt blurs and thins it
    alb = mix(vDye, uProvCol[int(clamp(prov, 0.0, 4.0))], uKindMix);
    float blur = 0.05 + 0.55 * (1.0 - conf);
    float n = vnoise(along * (1.1 + 0.6 * h11(eid)) + eid * 1.3) + (vnoise(along * 4.3 + eid) - 0.5) * 0.35 * blur;
    float thr = mix(0.15, 0.62, 1.0 - conf);
    float m = smoothstep(thr - blur * 0.5, thr + blur * 0.5, n + vc * blur * 0.35 * (h11(floor(along * 3.0) + eid) - 0.5));
    vec3 undyed = vec3(0.78, 0.72, 0.6);
    alb = mix(undyed * mix(0.55, 1.0, 1.0 - uDark * 0.4), alb, m);
    sheen = 0.32;
  } else {
    alb = mix(vDye, uKindCol[int(kind)], uKindMix);
    // dye takes unevenly along a hank: abrash, a slow shift of shade along the thread
    alb *= 0.9 + 0.2 * vnoise(along * 0.21 + eid * 0.7) * uDeco;
  }
  float ply = 0.5 + 0.5 * sin((along * 7.5 + vc * 1.3) * 6.2831);
  float plyW = clamp(vPx * 0.15 - 0.3, 0.0, 1.0) * uDeco;
  alb *= mix(1.0, 0.8 + 0.32 * ply, plyW * (1.0 - metal) * 0.7) * (0.9 + 0.18 * fib);
  vec3 T3 = normalize(vec3(vT.xy, (z1 - z0) * 0.8 * sign(d) * sin(3.14159 * abs(d)) * (1.0 - vertical)));
  vec2 across = normalize(vec2(-vT.y, vT.x));
  vec3 c = shadeThread(alb, T3, across, vc, sheen, pexp, fib, metal);
  // focus: everything not touching the selection recedes; what touches it brightens
  float dim = mix(1.0, mix(0.22, 1.0, max(touch, vF.y * 0.6)), uFocusOn);
  c *= dim;
  c *= 1.0 + touch * uFocusOn * 0.45 + vEnds.z * 0.55;
  o = vec4(c, cov);
}
`;

// ---------------- knots (nodes) ----------------
export const KNOT_VS = COMMON + /* glsl */ `
layout(location=0) in vec4 aA;   // x y size type
layout(location=1) in vec4 aB;   // r g b node
uniform sampler2D uFocus;
uniform float uFocusSlot;
out vec2 vQ; flat out vec4 vCol; flat out vec4 vInfo;
float focusOf(float n) { int i = int(n); return texelFetch(uFocus, ivec2(i & 1023, i >> 10), 0).r; }
void main() {
  int c = gl_VertexID; vec2 q = vec2(float(c & 1), float((c >> 1) & 1)) * 2.0 - 1.0;
  float type = aA.w;
  float f = focusOf(aB.w);
  float gen = step(aA.z, 0.0);                 // a generated knot (no record behind it) has a negative size
  float s = abs(aA.z) * (1.0 + 0.6 * step(0.85, f) * uFocusOn);
  // khipu knots: long knots for memories, figure-eights for scenes, rounder beads otherwise
  vec2 ext = vec2(0.36, 0.42) * s;
  if (type > 3.5 && type < 4.5) ext = vec2(0.34, 0.9) * s;          // memory: long knot
  else if (type > 4.5 && type < 5.5) ext = vec2(0.36, 0.7) * s;     // scene: figure-eight
  else if (type > 2.5 && type < 3.5) ext = vec2(0.3, 0.3) * s;      // note: pendant
  float lift = (uFocusSlot >= 0.0 && abs(aA.x - uFocusSlot) < 0.1) ? uPull * 0.9 : 0.0;
  float minPx = 1.6 / uCam.z;
  vec2 e2 = max(ext, vec2(minPx));
  vec2 off = type > 2.5 && type < 3.5 ? vec2(0.32, 0.0) : vec2(0.0);  // notes hang beside the thread
  vec3 P = vec3(aA.xy + off + q * e2, 0.62 + lift + step(0.85, f) * uFocusOn * uPull * 0.5);
  gl_Position = project(P);
  if (aA.y > uFell + 0.3) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vQ = q; vCol = vec4(aB.rgb, type); vInfo = vec4(f, ext.x * uCam.z, lift, gen);
}
`;
export const KNOT_FS = COMMON + /* glsl */ `
in vec2 vQ; flat in vec4 vCol; flat in vec4 vInfo;
uniform vec3 uGold;
out vec4 o;
void main() {
  float type = vCol.a;
  vec2 q = vQ;
  float r2;
  if (type > 4.5 && type < 5.5) { vec2 a = vec2(q.x, abs(q.y) * 2.0 - 1.0); r2 = dot(a * vec2(1.0, 1.1), a * vec2(1.0, 1.1)); }  // two lobes
  else if (type > 7.5) { r2 = pow(abs(q.x) + abs(q.y), 2.0) * 0.92; }          // hypothesis/discovery: diamond knot
  else r2 = dot(q, q);
  float edge = fwidth(r2) * 1.2 + 1e-3;
  float cov = 1.0 - smoothstep(1.0 - edge, 1.0, r2);
  // a generated knot is only a loose loop of undyed thread: hollow, so it can never be mistaken for a record
  float gen = vInfo.w;
  float hole = gen * smoothstep(0.30 - edge, 0.30 + edge, r2) ;
  if (gen > 0.5) cov *= mix(1.0, hole, clamp(vInfo.y * 0.5 - 0.6, 0.0, 1.0));
  if (cov < 0.01) discard;
  float nz = sqrt(max(0.0, 1.0 - r2));
  vec3 N = normalize(vec3(q * 0.9, nz));
  vec3 L = normalize(uLight);
  float diff = 0.3 + 0.7 * max(0.0, dot(N, L));
  float spec = pow(max(0.0, dot(N, normalize(L + vec3(0, 0, 1)))), 30.0);
  vec3 alb = mix(vCol.rgb, vec3(0.42, 0.38, 0.32) * (0.6 + 0.6 * (1.0 - uDark)), gen * 0.75);
  // turns of the knot: wraps across a long knot
  float turns = 0.5 + 0.5 * sin((q.y * (type > 3.5 && type < 4.5 ? 5.0 : 2.5) + q.x * 0.6) * 6.2831);
  float tw = clamp(vInfo.y * 0.12 - 0.4, 0.0, 1.0) * uDeco;
  alb *= mix(1.0, 0.75 + 0.4 * turns, tw);
  float isGold = step(0.5, abs(vCol.r - uGold.r) < 0.01 && abs(vCol.g - uGold.g) < 0.01 ? 1.0 : 0.0);
  vec3 c = alb * diff + mix(vec3(0.35), alb * 1.4, isGold) * spec * (0.6 + isGold);
  float f = vInfo.x;
  float dim = mix(1.0, mix(0.3, 1.0, step(0.5, f)), uFocusOn);
  c *= dim * (1.0 + step(0.85, f) * uFocusOn * 0.5);
  gl_FragDepth = depthOf(0.62 + vInfo.z + 0.25 * nz + step(0.85, f) * uFocusOn * uPull * 0.5);
  o = vec4(c, cov);
}
`;

// ---------------- composite: AO + raking shadow + light pool + grade ----------------
export const POST_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uColor; uniform sampler2D uDepth;
uniform vec2 uView; uniform float uZoom; uniform float uTime; uniform float uDeco; uniform float uDark;
uniform vec3 uLight; uniform vec3 uBg; uniform vec2 uPool; uniform float uPoolR; uniform float uExposure;
uniform vec3 uCamW;   // camera centre (world) and zoom (device px per unit), for the drape
uniform vec3 uHang;   // cloth top y, bottom y (world), and how far out we are (1 = far): the hung cloth swings toward the hem
// the cloth hangs in long soft folds (decoration): a height field across the warp, slowly varying down it
float drape(vec2 w) {
  return 3.0 * sin(w.x * 0.043 + 1.1 * sin(w.y * 0.009 + 0.4)) + 1.3 * sin(w.x * 0.097 + 1.7 + 0.8 * sin(w.y * 0.016 + 1.0));
}
out vec4 o;
float hAt(vec2 uv) { float d = texture(uDepth, uv).r; return (0.5 - d) * 10.0; }
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec2 uv = gl_FragCoord.xy / uView;
  vec2 w = vec2(uCamW.x + (gl_FragCoord.x - uView.x * 0.5) / uCamW.z, uCamW.y - (gl_FragCoord.y - uView.y * 0.5) / uCamW.z);
  // hung from the beam: the folds come forward more toward the hem, so the hem scallops (decoration, far only)
  float ramp = clamp((w.y - uHang.x) / max(uHang.y - uHang.x, 1.0), 0.0, 1.0);
  float hangPx = uDeco * uHang.z * 11.0 * ramp * ramp * drape(vec2(w.x, 0.0)) / 4.3;
  uv.y += hangPx / uView.y;
  w.y -= hangPx / uCamW.z;
  vec4 col = texture(uColor, uv);
  float h = hAt(uv);
  bool bg = h < -3.0;
  vec3 c = col.rgb;
  vec2 px = 1.0 / uView;
  // height-based ambient occlusion: crossings and gaps between threads darken
  float occ = 0.0;
  float rad = clamp(uZoom * 0.45, 1.5, 9.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854 + 0.3;
    vec2 o2 = vec2(cos(a), sin(a)) * rad * px;
    float hn = hAt(uv + o2);
    if (hn < -3.0) hn = -0.6;
    occ += clamp((hn - (bg ? -0.6 : h)) * 1.4, 0.0, 1.0);
  }
  occ /= 8.0;
  // raking light: march toward the light over the height field
  vec2 ld = normalize(uLight.xy) * vec2(1.0, -1.0);
  float tanE = uLight.z / max(length(uLight.xy), 1e-3);
  float sh = 0.0;
  float hh = bg ? -0.6 : h;
  for (int i = 1; i <= 6; i++) {
    float dpx = float(i) * clamp(uZoom * 0.12, 0.8, 4.0);
    float hn = hAt(uv + ld * dpx * px);
    if (hn < -3.0) continue;
    float rise = hn - hh - dpx / uZoom * tanE;
    sh = max(sh, clamp(rise * 3.0, 0.0, 1.0));
  }
  if (bg) {
    c = uBg;
    // the cloth casts a soft shadow on the table near its edges
    c *= 1.0 - 0.5 * occ - 0.35 * sh;
  } else {
    c *= 1.0 - 0.62 * occ;
    c *= 1.0 - 0.42 * sh;
    // drape: folds turn toward and away from the raking light; silk takes a broad sheen where a fold faces it
    float slope = drape(w + vec2(0.5, 0.0)) - drape(w - vec2(0.5, 0.0));
    float lx = normalize(uLight.xy).x;
    float lam = clamp(1.0 + 3.2 * slope * lx, 0.32, 1.75);
    float sheen = exp(-pow((slope * lx - 0.16) * 8.0, 2.0)) * 0.7;
    c *= mix(1.0, lam + sheen * (0.6 + 0.8 * dot(c, vec3(0.33))), uDeco);
  }
  // a pool of light drifting across the cloth (decoration; fixed when D is off)
  vec2 q = (gl_FragCoord.xy - uPool) / uPoolR;
  float pool = exp(-dot(q, q));
  c *= mix(1.0, 0.72 + 0.55 * pool, uDeco * 0.85);
  c *= uExposure;
  c = aces(c);
  // vignette
  vec2 vq = uv - 0.5;
  c *= 1.0 - 0.32 * dot(vq, vq) * (0.4 + 0.6 * uDeco);
  c = pow(c, vec3(1.0 / 2.2));
  // fine grain (decoration) + dither (always, to stop banding)
  float n = h21(gl_FragCoord.xy + fract(uTime) * 91.0) - 0.5;
  c += n * (0.012 * uDeco + 1.0 / 255.0);
  o = vec4(c, 1.0);
}
`;
