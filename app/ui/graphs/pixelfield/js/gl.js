// PIXELFIELD — WebGL2 renderer.
// Everything is drawn as *palette indices* into a low-resolution buffer (one buffer pixel = P device
// pixels), then a composite pass enlarges it by an exact integer and maps indices to inks. Lines are
// GL_LINES in a non-multisampled target (Bresenham-clean), particles are integer-sized point sprites
// snapped to pixel centres, tone is ordered 8x8 Bayer dither anchored to the world grid.

import { beginPrograms } from '../../programs.js';
import { wardrobe, dress } from '../../composed.js';
import { CAME } from '../../came.js';

export const IDX = { PAPER: 0, FIELD: 1, INK: 2, AGENT: 3, RED: 4, DUST: 5 };

const BAYER = /* glsl */`
float bayer8(ivec2 p){ int x = p.x & 7, y = p.y & 7, v = 0;
  for (int b = 0; b < 3; b++) v = (v << 2) | ((((x ^ y) >> b) & 1) << 1) | ((y >> b) & 1);
  return (float(v) + 0.5) / 64.0; }
// four screens an agent may choose for the land tone; each keeps the tone a count, only the grain changes
const float CLUS[16] = float[16](12.,5.,6.,13., 4.,0.,1.,7., 11.,3.,2.,8., 15.,10.,9.,14.);
float screenT(ivec2 p, int sc){
  if (sc == 1) { int y = p.y & 7; int r = ((y & 1) << 2) | (y & 2) | ((y >> 2) & 1); return (float(r) + 0.5) / 8.0; }            // line screen
  if (sc == 2) { return (CLUS[(p.y & 3) * 4 + (p.x & 3)] + 0.5) / 16.0; }                                                         // clustered dot
  if (sc == 3) { int d = (p.x + p.y) & 7; int r = ((d & 1) << 2) | (d & 2) | ((d >> 2) & 1); return (float(r) + 0.5) / 8.0; }    // diagonal
  return bayer8(p);
}
float bayer1(int s){ s = s & 7; int r = ((s & 1) << 2) | (s & 2) | ((s >> 2) & 1); return (float(r) + 0.5) / 8.0; }
`;

/* Seen from afar the land stands up in six steps, one for each tone it is printed in: the more there is, the higher. The eye is a
   little above the south, so what stands at a place on the map is seen as many prints further up as it is high. uStep is how
   many prints one step has; 0, and the map is flat. */
const RELIEF = `
uniform float uStep;
float toneAt(vec2 px){
  vec4 f = textureLod(uField, (uCam + (px - uHalf) / uScale - uBounds.xy) / uBounds.zw, 0.0);
  return 1.0 - exp(-(f.r * uG1 + f.g * uG2));
}
int stepAt(float t){ return t > 0.93 ? 6 : t > 0.76 ? 5 : t > 0.55 ? 4 : t > 0.33 ? 3 : t > 0.17 ? 2 : t > 0.07 ? 1 : 0; }
// how high above the map lies what is seen at a pixel, in prints; 0: the sea, or flat land
int heightAt(vec2 px){
  int s = int(uStep); if (s < 1) return 0;
  for (int k = 6; k > 0; k--) {   // from the highest step down: its level, and then its face
    int lo = (k - 1) * s + 1, hi = k * s;
    if (stepAt(toneAt(px + vec2(0.0, float(hi)))) >= k) return hi;
    if (hi == lo || stepAt(toneAt(px + vec2(0.0, float(lo)))) < k) continue;
    while (hi - lo > 1) { int m = (lo + hi) / 2; if (stepAt(toneAt(px + vec2(0.0, float(m)))) >= k) lo = m; else hi = m; }
    return lo;
  }
  return 0;
}`;

const VIEW = /* glsl */`
uniform vec2 uCam;      // camera centre, snapped so that pan moves whole buffer pixels
uniform float uScale;   // buffer px per world unit
uniform vec2 uHalf;     // integer half-size of the buffer
uniform vec2 uBuf;      // buffer size
uniform highp sampler2D uPos;   // x, y, rank, cluster
uniform lowp sampler2D uAttr;   // type, provenance, weight, flags  (RGBA8)
uniform lowp sampler2D uFocus;  // R8: 0 = recede, 0.5 = neutral, 0.78 = neighbour, 1 = focus
uniform int uTW;
uniform float uShowCount, uSizeMin, uSizeK, uFocusOn;
uniform highp sampler2D uCame;  // when each thing came (../../came.js)
uniform float uBack;            // the moment that is shown
` + CAME + `
vec2 toBuf(vec2 w){ return floor((w - uCam) * uScale + uHalf) + 0.5; }
vec4 toClip(vec2 b){ return vec4(b.x / uBuf.x * 2.0 - 1.0, 1.0 - b.y / uBuf.y * 2.0, 0.0, 1.0); }
ivec2 tcOf(int i){ return ivec2(i % uTW, i / uTW); }
int nodeSize(int i){
  vec4 P = texelFetch(uPos, tcOf(i), 0);
  vec4 A = texelFetch(uAttr, tcOf(i), 0);
  float f = texelFetch(uFocus, tcOf(i), 0).r;
  bool focused = uFocusOn > 0.5 && f > 0.6;
  float fresh = 0.0;
  if (uBack < 1e8) { float came = texelFetch(uCame, tcOf(i), 0).r; if (hasCome(came, uBack) < 0.5) return 0; fresh = isNew(came, uBack); }
  if (P.z >= uShowCount && !focused && fresh < 0.4) return 0;   // what is new is seen, however small
  int s = int(uSizeMin) + 2 * int(floor(A.b * uSizeK)) + 2 * int(fresh * 1.9);
  if (uFocusOn > 0.5 && f < 0.3) s = 1;
  if (focused) s = max(s, 3);
  return min(s, 13);
}
`;

const FS_HEAD = `#version 300 es
precision highp float; precision highp int;
`;
/* Where an agent's composition is worn (../../composed.js) a pixel also says what stands on it, in its fourth number:
   1 a thing, whose number is in the second and third; a half a line; a quarter a mark of yours; 0 nothing. */
const LINE = '0.5', YOURS = '0.25';
const OUT = (idx, what) => `
#ifdef MADE
  o = vec4(${idx} / 255.0, 0.0, 0.0, ${what});
#else
  o = vec4(${idx} / 255.0, 0.0, 0.0, 1.0);
#endif`;

// ---------------------------------------------------------------- programs
const SRC = {
  // world-space density field, computed once per layout (static afterwards)
  splatV: `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D uPos; uniform lowp sampler2D uAttr; uniform int uTW;
uniform vec4 uBounds;  // x0, y0, w, h of the field in world units
uniform float uR;      // quad radius, world units
uniform highp sampler2D uCame; uniform float uBack;
` + CAME + `
out vec2 vQ; flat out vec3 vAmp;
const vec2 C[6] = vec2[6](vec2(-1,-1), vec2(1,-1), vec2(1,1), vec2(-1,-1), vec2(1,1), vec2(-1,1));
void main(){
  int i = gl_VertexID / 6; vec2 c = C[gl_VertexID % 6];
  ivec2 tc = ivec2(i % uTW, i / uTW);
  vec2 w = texelFetch(uPos, tc, 0).xy; vec4 A = texelFetch(uAttr, tc, 0);
  vQ = c * uR;
  float recent = step(13.5, A.a * 255.0 - 16.0 * floor(A.a * 255.0 / 16.0));
  vAmp = vec3(0.55 + A.b, 0.55 + A.b, recent);
  if (uBack < 1e8) vAmp *= hasCome(texelFetch(uCame, tc, 0).r, uBack);   // the land rises where a thing comes
  vec2 uv = (w + vQ - uBounds.xy) / uBounds.zw;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`,
  splatF: FS_HEAD + `
in vec2 vQ; flat in vec3 vAmp; uniform float uS1, uS2; out vec4 o;
void main(){ float d2 = dot(vQ, vQ);
  float a = exp(-d2 / (2.0 * uS1 * uS1)), b = exp(-d2 / (2.0 * uS2 * uS2));
  o = vec4(vAmp.x * a, vAmp.y * b, 0.0, 1.0); }`,

  // currents: every cross-motif relation, aggregated per pair of motifs, splatted along its path into B
  flowV: `#version 300 es
precision highp float;
layout(location=0) in vec4 aQ;   // world x, y, sigma, amplitude (instanced)
uniform vec4 uBounds;
out vec2 vQ; flat out vec2 vSA;
const vec2 C[6] = vec2[6](vec2(-1,-1), vec2(1,-1), vec2(1,1), vec2(-1,-1), vec2(1,1), vec2(-1,1));
void main(){
  vec2 c = C[gl_VertexID % 6]; vQ = c * aQ.z * 3.0; vSA = aQ.zw;
  vec2 uv = (aQ.xy + vQ - uBounds.xy) / uBounds.zw;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`,
  flowF: FS_HEAD + `
in vec2 vQ; flat in vec2 vSA; out vec4 o;
void main(){ o = vec4(0.0, 0.0, vSA.y * exp(-dot(vQ, vQ) / (2.0 * vSA.x * vSA.x)), 0.0); }`,

  fsTri: `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`,

  // the sea and the continents: tone = density, ordered dither anchored to the world grid
  fieldF: FS_HEAD + BAYER + `
uniform vec2 uCam; uniform float uScale; uniform vec2 uHalf; uniform vec2 uBuf; uniform ivec2 uAnchor;
uniform sampler2D uField; uniform vec4 uBounds; uniform float uFieldW, uG1, uG2, uCoast, uFlowW, uGF, uFlowCell, uNight, uSwell; uniform int uScreen;
out vec4 o;` + RELIEF + `
const float LV[7] = float[7](0.0, 1.0/16.0, 0.125, 0.25, 0.5, 0.75, 1.0);
int tierAt(vec2 px){
  vec2 w = uCam + (px - uHalf) / uScale;
  vec4 f = texture(uField, (w - uBounds.xy) / uBounds.zw);
  float D = f.r * uG1 + f.g * uG2;
  float t = (1.0 - exp(-D)) * uFieldW;
  int k = 0;
  if (t > 0.07) k = 1; if (t > 0.17) k = 2; if (t > 0.33) k = 3; if (t > 0.55) k = 4; if (t > 0.76) k = 5; if (t > 0.93) k = 6;
  return k;
}
// the land in steps, lit from the west: 0 to 1, how much of it is printed; below 0 there is only sea
float raised(vec2 px, ivec2 q){
  int s = int(uStep), z = heightAt(px); bool night = uNight > 0.5;
  if (z > 0) {
    int k = (z + s - 1) / s; vec2 g = px + vec2(0.0, float(z));
    bool west = stepAt(toneAt(g - vec2(1.0, 0.0))) < k;
    if (z < k * s) return night ? ((q.x + q.y) & 1) == 0 ? 0.3 : 0.0 : west ? 0.5 : 1.0;   // a face
    bool rim = west || stepAt(toneAt(g + vec2(1.0, 0.0))) < k || stepAt(toneAt(g + vec2(0.0, 1.0))) < k || stepAt(toneAt(g - vec2(0.0, 1.0))) < k;
    if (night) return rim ? 1.0 : float(k) * float(k) / 36.0 * 0.9 + 0.1;
    return float(k) * float(k) / 36.0 * 0.62 + 0.05;   // a level
  }
  if (toneAt(px) > 0.07) return -1.0;
  for (int i = 1; i <= 24; i++) {   // what stands between here and the light throws its shadow
    if (i > 2 * s) break;
    if (stepAt(toneAt(px - vec2(float(i), float(i / 2)))) * s > i) return night ? -1.0 : ((q.x + q.y) & 1) == 0 ? 1.0 : 0.0;
  }
  vec4 f = textureLod(uField, (uCam + (px - uHalf) / uScale - uBounds.xy) / uBounds.zw, 0.0);
  float d = log(f.r * uG1 + f.g * uG2 + 1e-6), near = (d + 5.5) / 2.9;   // and the swell comes in to the coast
  return near > 0.0 && fract(d * 1.05 + uSwell) < 0.3 ? 0.12 + 0.45 * near * near : -1.0;
}
void main(){
  vec2 px = vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y);
  ivec2 q = ivec2(floor(px)) - ivec2(uHalf) + uAnchor;
  float up = uStep > 0.5 ? raised(px, q) : -1.0;
  int k = up < 0.0 ? tierAt(px) : 0;
  int idx = up >= 0.0 && screenT(q, uScreen) < up ? 1 : 0;
  if (k > 0) {
    if (uScreen == 4) {
      // engraved copperplate intaglio: 45-degree hatch on light shelves, perpendicular cross-hatch in dense tiers
      int d1 = (q.x + q.y) & 7, d2 = (q.x - q.y) & 7;
      bool h = false;
      if (k == 1) h = (d1 == 0);
      else if (k == 2) h = ((d1 & 3) == 0);
      else if (k == 3) h = ((d1 & 3) == 0) || (d2 == 0 && (d1 & 1) == 0);
      else if (k == 4) h = ((d1 & 3) == 0) || ((d2 & 3) == 0);
      else if (k == 5) h = ((d1 & 1) == 0) || ((d2 & 3) == 0);
      else h = true;
      if (h) idx = 1;
    } else if (uScreen == 5) {
      // topographic elevation isobars: crisp 1-px contour at every density tier boundary + honest interior stipple
      int nMin = min(min(tierAt(px + vec2(1,0)), tierAt(px - vec2(1,0))), min(tierAt(px + vec2(0,1)), tierAt(px - vec2(0,1))));
      if (nMin < k) idx = 1;
      else if (bayer8(q) < (k == 6 ? 0.68 : LV[k] * 0.42)) idx = 1;
    } else if (screenT(q, uScreen) < LV[k]) {
      idx = 1;
    }
  }
  // the sea carries currents: the tone of a current is the count of real relations between two motifs,
  // printed with a coarser screen (cells of uFlowCell buffer px) so that it never reads as particles
  if (k == 0 && up < 0.0 && uFlowW > 0.0) {
    int cs = int(uFlowCell);
    ivec2 qc = ivec2(floor(vec2(q) / float(cs)));
    vec2 cc = (vec2(qc) * float(cs) + float(cs) * 0.5) - vec2(uAnchor) + uHalf;   // cell centre, buffer px
    vec2 w = uCam + (cc - uHalf) / uScale;
    float b = texture(uField, (w - uBounds.xy) / uBounds.zw).b;
    float t = (1.0 - exp(-b * uGF)) * uFlowW;
    int kf = 0;
    if (t > 0.05) kf = 1; if (t > 0.14) kf = 2; if (t > 0.3) kf = 3; if (t > 0.52) kf = 4; if (t > 0.74) kf = 5; if (t > 0.92) kf = 6;
    // amplitude-modulated halftone: a square per cell whose side grows with the count,
    // capped at cs - 1 so every cell keeps a crisp 1-px paper gutter and currents never fuse into a solid blotch
    float maxSide = float(max(1, cs - 1));
    float side = floor(sqrt(t) * maxSide + 0.5);
    side = min(side, maxSide);
    ivec2 lq = q - qc * cs;
    int o0 = (cs - int(side)) / 2;
    if (side > 0.0 && t > 0.10 && lq.x >= o0 && lq.y >= o0 && lq.x < o0 + int(side) && lq.y < o0 + int(side)) idx = 1;
  }
  if (uCoast > 0.5 && k == 1 && uScreen != 5) {
    int n = min(min(tierAt(px + vec2(1,0)), tierAt(px - vec2(1,0))), min(tierAt(px + vec2(0,1)), tierAt(px - vec2(0,1))));
    if (n == 0 && ((q.x + q.y) & 1) == 0) idx = 1;
  }` + OUT('float(idx)', '0.0') + `
}`,

  // decoration: single-pixel dust adrift on a curl-noise current; never on land, never line-shaped
  dustV: `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aP;  // world x, y, phase
uniform vec2 uCam; uniform float uScale; uniform vec2 uHalf; uniform vec2 uBuf; uniform int uTick;
out vec2 vW; flat out float vOn;
float h(float n){ return fract(sin(n) * 43758.5453); }
void main(){
  vec2 b = floor((aP.xy - uCam) * uScale + uHalf) + 0.5;
  gl_Position = vec4(b.x / uBuf.x * 2.0 - 1.0, 1.0 - b.y / uBuf.y * 2.0, 0.0, 1.0);
  gl_PointSize = 1.0; vW = aP.xy;
  // aperiodic flicker: each mote has its own slow, stepped schedule
  float per = 3.0 + floor(aP.z * 9.0);
  float k = floor(float(uTick) / per);
  vOn = step(0.22, h(k * 17.13 + aP.z * 911.7));
}`,
  dustF: FS_HEAD + `
in vec2 vW; flat in float vOn; uniform sampler2D uField; uniform vec4 uBounds; uniform float uG1, uG2, uFieldW, uDustIdx, uScale; uniform vec2 uCam, uHalf, uBuf; out vec4 o;` + RELIEF + `
void main(){
  if (vOn < 0.5 || heightAt(vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y)) > 0) discard;
  vec4 f = texture(uField, (vW - uBounds.xy) / uBounds.zw);
  if ((1.0 - exp(-(f.r * uG1 + f.g * uG2))) * max(uFieldW, 0.35) > 0.07) discard;  // the sea only
` + OUT('uDustIdx', '0.0') + `
}`,

  // real edges: 1-px lines; dotted at the confidence of an agent's inference; marching ants = direction
  edgeV: `#version 300 es
precision highp float; precision highp int;
` + VIEW + `
uniform highp usampler2D uEN;   // RG32UI: source, target
uniform lowp sampler2D uEA;     // kind, provenance, confidence, flags
uniform highp sampler2D uTieCame;
uniform int uETW; uniform float uInView;
flat out vec4 vAB; flat out vec4 vE; flat out vec2 vClr; flat out float vHas;
void main(){
  int e = gl_VertexID >> 1, end = gl_VertexID & 1;
  ivec2 et = ivec2(e % uETW, e / uETW);
  uvec2 st = texelFetch(uEN, et, 0).xy;
  vec2 a = toBuf(texelFetch(uPos, tcOf(int(st.x)), 0).xy);
  vec2 b = toBuf(texelFetch(uPos, tcOf(int(st.y)), 0).xy);
  vAB = vec4(a, b); vE = texelFetch(uEA, et, 0) * 255.0;
  vHas = uBack > 1e8 ? 1.0 : hasCome(texelFetch(uTieCame, et, 0).r, uBack);
  int sa = nodeSize(int(st.x)), sb = nodeSize(int(st.y));
  vClr = vec2(sa > 0 ? float(sa / 2 + 2) : 0.0, sb > 0 ? float(sb / 2 + 2) : 0.0);
  gl_Position = toClip(end == 0 ? a : b);
  // uInView=1: both ends must be on the sheet; uInView=2 (1:1 grain): at least one end on the sheet (long lines print as stubs)
  bool ia = all(greaterThanEqual(a, vec2(0.0))) && all(lessThanEqual(a, uBuf));
  bool ib = all(greaterThanEqual(b, vec2(0.0))) && all(lessThanEqual(b, uBuf));
  if (vHas <= 0.0 || (uInView > 1.5 ? (!ia && !ib) : (uInView > 0.5 && !(ia && ib)))) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
}`,
  edgeF: FS_HEAD + BAYER + `
flat in vec4 vAB; flat in vec4 vE; flat in vec2 vClr; flat in float vHas;
uniform vec2 uBuf; uniform float uTick, uAnts, uAntSpeed, uAntPer, uAntOn, uMaxLen;
out vec4 o;
void main(){
  vec2 px = vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y);
  vec2 a = vAB.xy, b = vAB.zw, d = b - a;
  bool xm = abs(d.x) >= abs(d.y);
  float len = xm ? abs(d.x) : abs(d.y);
  float k = xm ? abs(px.x - a.x) : abs(px.y - a.y);
  int s = int(floor(k + 0.5));
  if (float(s) < vClr.x || float(s) > len - vClr.y || float(s) > len * vHas) discard;   // stop short of the particles
  // longer than the plate's reach at this grain: print only a stub at each end (the relation is real, its far end is elsewhere)
  if (uMaxLen > 0.0 && length(d) > uMaxLen && float(s) > vClr.x + 6.0 && float(s) < len - vClr.y - 6.0) discard;
  int kind = int(vE.x + 0.5), prov = int(vE.y + 0.5);
  float conf = vE.z / 255.0;
  int ph = s - int(uTick * uAntSpeed);            // pattern travels source -> target
  bool inferred = kind == 7;
  if (inferred && bayer1(uAnts > 0.5 ? ph : s) > conf) discard;
  int per = int(uAntPer); if (uAnts > 0.5 && !inferred && ((ph % per + per) % per) >= int(uAntOn)) discard;
  int idx = 2;
  if (prov >= 2) idx = 3;
  if (kind == 8) idx = 4;` + OUT('float(idx)', LINE) + `
}`,

  // particles: integer-sized glyphs whose shape is the node's type and whose fill is its provenance
  nodeV: `#version 300 es
precision highp float; precision highp int;
` + VIEW + `
uniform float uPass;     // 0 = everything, 1 = focus set only
uniform float uTime;
uniform highp sampler2D uField; uniform vec4 uBounds; uniform float uG1, uG2;` + RELIEF + `
flat out ivec4 vT; flat out int vS;
#ifdef MADE
MADE_TOOLS
flat out int vId;
#endif
void main(){
  int i = gl_VertexID;
  vec4 P = texelFetch(uPos, tcOf(i), 0);
  vec4 A = texelFetch(uAttr, tcOf(i), 0) * 255.0;
  float f = texelFetch(uFocus, tcOf(i), 0).r;
  int S = nodeSize(i);
  if (uPass > 0.5 && f < 0.6) S = 0;
#ifdef MADE
  vId = i;
  if (S > 0) {
    int who = i; vec2 at = toBuf(P.xy), here = vec2(at.x - 0.5 * uBuf.x, 0.5 * uBuf.y - at.y) / (0.5 * uBuf.y); vec3 madeColour = vec3(0.9, 0.0, 0.0); float madeSize = 1.0, madeLight = 0.0;
    MADE_THING
    if (uFocusOn > 0.5 && f > 0.97) madeSize = max(madeSize, 1.0);   // what you have chosen is no smaller than it was
    S = clamp(2 * int(floor((float(S) * madeSize - 1.0) * 0.5 + 0.5)) + 1, 1, 17);
    if (uFocusOn > 0.5 && f > 0.99) S = max(S, uSizeMin > 1.0 ? 17 : uSizeK > 3.0 ? 11 : 7);   // and large enough to show by its filling whose it is (sizeOf in main.js)
  }
#endif
  vS = S; vT = ivec4(int(A.x + 0.5), int(A.y + 0.5), int(A.w + 0.5), uFocusOn > 0.5 && f < 0.3 ? 1 : 0);
  vec2 b = toBuf(P.xy); if (uStep > 0.5) b.y -= float(stepAt(toneAt(b))) * uStep;   // it stands on the land
  gl_Position = S == 0 ? vec4(2.0, 2.0, 0.0, 1.0) : toClip(b);
  gl_PointSize = S <= 1 ? 1.0 : float(S + 2);
}`,
  nodeF: FS_HEAD + BAYER + `
flat in ivec4 vT; flat in int vS;
#ifdef MADE
flat in int vId;
#define THING(idx) vec4(idx / 255.0, float(vId & 255) / 255.0, float((vId >> 8) & 255) / 255.0, 1.0)
#else
#define THING(idx) vec4(idx / 255.0, 0.0, 0.0, 1.0)
#endif
uniform float uTime, uShapes; uniform vec2 uBuf; uniform ivec2 uAnchor; uniform vec2 uHalf;
out vec4 o;
bool shape(int t, ivec2 c, int r){
  int ax = abs(c.x), ay = abs(c.y);
  if (r <= 0) return ax == 0 && ay == 0;
  if (t == 0) return max(ax, ay) <= r;                                  // work: square
  if (t == 1) return ax * ax + ay * ay <= r * r + r;                    // author: disc
  if (t == 2) return ax <= r && ay <= max(r / 2, 0);                    // passage: a bar, a line of text
  if (t == 3) return (ax == 0 || ay == 0) && max(ax, ay) <= r;         // note: plus
  if (t == 4) return ax + ay <= r;                                      // memory: diamond
  if (t == 5) return c.y >= 2 * ax - r && c.y <= r;                     // scene: triangle
  if (t == 6) return ax == ay && ax <= r;                               // character: saltire
  if (t == 7) return (ax == 0 || ay == 0 || ax == ay) && max(ax, ay) <= r;  // motif: asterisk
  if (t == 8) { int m = ax * ax + ay * ay; return m <= r * r + r && m >= (r - 1) * (r - 1) + (r - 1) - 1; }  // hypothesis: ring
  return (ax == 0 || ay == 0 || ax == ay) && max(ax, ay) <= r;         // discovery: star (red)
}
bool fillable(int t){ return t == 0 || t == 1 || t == 2 || t == 4 || t == 5; }
void main(){
  int type = vT.x, prov = vT.y, flags = vT.z;
  int idx = (type == 9) ? 4 : (prov >= 2 ? 3 : 2);
  if (uShapes < 0.5) type = 0;   // far: every resolved particle is a plain square, a city on the map
  if (vS <= 1) {
    if (vT.w == 1) {   // receded: print quietly in the field ink so the surrounding continent stays legible
      o = THING(1.0); return;
    }
    o = THING(float(idx)); return;
  }
  int r = (vS - 1) / 2;
  ivec2 c = ivec2(floor(gl_PointCoord * float(vS + 2))) - (r + 1);
  if (!shape(type, c, r)) { o = vec4(0.0); return; }   // paper halo (index 0)
  // recency is a blink (stepped, never eased): dated within 7 days → 2 Hz, 30 days → 1 Hz, 90 days → 0.5 Hz
  int rc = (flags >> 5) & 3;
  float rate = rc == 3 ? 2.0 : (rc == 2 ? 1.0 : (rc == 1 ? 0.5 : 0.0));
  bool blinkOff = rate > 0.0 && (int(floor(uTime * rate * 2.0)) & 1) == 1;
  // a generated record (no text behind it) is half-printed: every other pixel of its mark is paper
  if ((flags & 16) == 0 && ((c.x + c.y) & 1) == 1) { o = vec4(0.0); return; }
  bool interior = fillable(type) && vS >= 5 && shape(type, c, r - 1);
  if (interior) {
    if (prov == 0 || blinkOff) { o = vec4(0.0); return; }   // book: hollow  |  blink: hollow
    if (prov == 2 && vS >= 7 && ((c.x + c.y) & 1) == 1) { o = vec4(0.0); return; }  // Claude: checker screen
    if (prov == 3 && vS >= 7 && (c.y & 1) == 1) { o = vec4(0.0); return; }         // Codex: line screen
    if (prov == 4 && vS >= 7 && ((c.x - c.y) % 3) != 0) { o = vec4(0.0); return; }  // Antigravity: diagonal
  } else if (blinkOff && vS < 5) discard;
  o = THING(float(idx));
}`,

  // orthogonal routes: one per pair of motifs joined by bridges; axis-aligned staircases, thickness = count
  routeV: `#version 300 es
precision highp float;
layout(location=0) in vec4 aR;   // world x, y, arc (world), packed: thick + 4*axis + 8*dir(0/1) + 16*(1: the ties that are no discoveries, 2: beside discoveries) + 64*(at a corner)
layout(location=1) in vec4 aE;   // the two motif centres this trace joins
uniform vec2 uCam; uniform float uScale; uniform vec2 uHalf; uniform vec2 uBuf; uniform float uLayer, uCull, uFine;
out float vArc; flat out float vDir; out vec2 vW; flat out vec3 vStub; flat out int vTies;
void main(){
  vStub = vec3(0.0);
  vW = aR.xy;
  int pk = int(aR.w + 0.5), thick = pk & 3, axis = (pk >> 2) & 1, dir = (pk >> 3) & 1; vTies = (pk >> 4) & 3; if (uFine < 1.5) thick--;
  vec2 b = floor((aR.xy - uCam) * uScale + uHalf) + 0.5;
  int L = int(uLayer);
  float o = vTies > 0 ? float(L + (vTies == 2 ? uFine < 1.5 ? 3 : 4 : 0)) : float((L + 1) / 2) * ((L & 1) == 1 ? 1.0 : -1.0);
  if (pk >= 64) b += o; else if (axis == 0) b.y += o; else b.x += o;
  vArc = aR.z * uScale; vDir = float(dir);
  gl_Position = L >= thick ? vec4(2.0, 2.0, 0.0, 1.0) : vec4(b.x / uBuf.x * 2.0 - 1.0, 1.0 - b.y / uBuf.y * 2.0, 0.0, 1.0);
  if (uCull > 0.5) {   // mid grain: a trace is printed only while one of its motifs is on the sheet
    vec2 ea = (aE.xy - uCam) * uScale + uHalf, eb = (aE.zw - uCam) * uScale + uHalf;
    bool ia = all(greaterThan(ea, vec2(0.0))) && all(lessThan(ea, uBuf)), ib = all(greaterThan(eb, vec2(0.0))) && all(lessThan(eb, uBuf));
    if (!ia && !ib) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    // one motif on the sheet, the other off it: the trace is printed as a stub leaving the motif on the sheet
    else if (!(ia && ib)) vStub = vec3(ia ? aE.xy : aE.zw, 1.0);
  }
}`,
  routeF: FS_HEAD + `
in float vArc; flat in float vDir; in vec2 vW; flat in vec3 vStub; flat in int vTies; uniform float uTick, uIdx, uAntSpeed, uStub, uScale;
uniform sampler2D uField; uniform vec4 uBounds; uniform float uG1, uG2, uLandCut; uniform vec2 uCam, uHalf, uBuf; out vec4 o;` + RELIEF + `
void main(){
  // a red trace runs in the open sea and goes under the land (where the particles themselves take over)
  vec4 f = texture(uField, (vW - uBounds.xy) / uBounds.zw);
  if (1.0 - exp(-(f.r * uG1 + f.g * uG2)) > uLandCut) discard;
  if (vStub.z > 0.5 && length(vW - vStub.xy) * uScale > uStub) discard;
  if (heightAt(vec2(gl_FragCoord.x, uBuf.y - gl_FragCoord.y)) > 0) discard;
  int s = int(floor(vArc));
  if (vTies > 0 && (s & 3) >= 2) discard;
  int ph = vDir > 0.5 ? s - int(uTick * uAntSpeed) : s + int(uTick * uAntSpeed);   // ants run source motif -> target motif
  if (vTies == 0 && ((ph % 12) + 12) % 12 >= 10) discard;
#ifdef MADE
  float idx = vTies > 0 ? 2.0 : uIdx;
#else
  float idx = vTies > 0 ? 1.0 : uIdx;
#endif` + OUT('idx', LINE) + `
}`,
  // filled square terminals (route ends, bundle ends) with a paper ring
  ptV: `#version 300 es
precision highp float;
layout(location=0) in vec4 aT;   // world x, y, size (buffer px, odd), idx, and 10 more where a way comes to a coast
uniform vec2 uCam; uniform float uScale, uFine; uniform vec2 uHalf; uniform vec2 uBuf; uniform highp sampler2D uField; uniform vec4 uBounds; uniform float uG1, uG2;
flat out float vIdx; flat out float vS;` + RELIEF + `
void main(){
  vec2 b = floor((aT.xy - uCam) * uScale + uHalf) + 0.5; bool port = aT.w > 9.0;
  vIdx = port ? aT.w - 10.0 : aT.w; vS = uFine < 1.5 ? max(3.0, aT.z) : port ? aT.z + 2.0 : min(9.0, aT.z * 2.0 + 1.0);
  if (port && (uFine < 0.5 || heightAt(b) > 0)) b = vec2(-99.0); else if (!port) b.y -= float(stepAt(toneAt(b))) * uStep;
  gl_Position = vec4(b.x / uBuf.x * 2.0 - 1.0, 1.0 - b.y / uBuf.y * 2.0, 0.0, 1.0); gl_PointSize = vS + 2.0;
}`,
  ptF: FS_HEAD + `
flat in float vIdx; flat in float vS; out vec4 o;
void main(){
  int S = int(vS) + 2, r = (S - 1) / 2;
  ivec2 c = ivec2(floor(gl_PointCoord * float(S))) - r;
  if (max(abs(c.x), abs(c.y)) == r) { o = vec4(0.0); return; }
` + OUT('vIdx', LINE) + `
}`,

  // corner marks for hover and selection
  markV: `#version 300 es
precision highp float;
uniform vec2 uAt; uniform vec2 uBuf; uniform float uSize;
void main(){ gl_Position = vec4(uAt.x / uBuf.x * 2.0 - 1.0, 1.0 - uAt.y / uBuf.y * 2.0, 0.0, 1.0); gl_PointSize = uSize; }`,
  markF: FS_HEAD + `
uniform float uSize; uniform float uIdx; out vec4 o;
void main(){
  int S = int(uSize), r = (S - 1) / 2;
  ivec2 c = ivec2(floor(gl_PointCoord * uSize)) - r;
  int ax = abs(c.x), ay = abs(c.y);
  bool ring = max(ax, ay) == r;
  int arm = max(2, r / 2);
  bool corner = ax >= r - arm && ay >= r - arm;
  if (!(ring && corner)) discard;` + OUT('uIdx', YOURS) + `
}`,

  // enlarge by an exact integer; develop between resolutions in Bayer order; map indices to inks
  compF: FS_HEAD + BAYER + `
uniform sampler2D uA, uB; uniform vec2 uSA, uSB; uniform float uPA, uPB, uProg, uWipe;
uniform vec2 uRes; uniform vec3 uPal[6]; uniform vec3 uPalOld[6]; uniform vec3 uLoupe;
uniform vec3 uDev; uniform float uDevProg; uniform vec3 uMask; uniform float uMaskK; uniform int uSignIdx;
uniform int uPlate;
out vec4 o;
#ifdef MADE
uniform int uOne;   // always 1 (../../programs.js)
uniform vec4 uAt[2], uSet[2], uBounds, uTie[3]; uniform vec3 uYours; uniform float uG1, uG2, uLamps; uniform sampler2D uField, uGroups;
MADE_TOOLS
vec4 madeT; float madeP;   // the pixel that was taken, and how large it is
vec4 thingAt(int who, vec2 here){ vec3 madeColour = vec3(0.9, 0.0, 0.0); float madeSize = 1.0, madeLight = 0.0;
  MADE_THING
  return vec4(f_light(madeColour), madeLight); }
#endif
int fetchIdx(sampler2D t, vec2 dev, float P, vec2 S){
  ivec2 c = ivec2(floor(dev / P));
  c = clamp(c, ivec2(0), ivec2(S) - 1);
#ifdef MADE
  madeT = texelFetch(t, ivec2(c.x, int(S.y) - 1 - c.y), 0); madeP = P;
#endif
  return int(texelFetch(t, ivec2(c.x, int(S.y) - 1 - c.y), 0).r * 255.0 + 0.5);
}
int resolveIdx(vec2 dev){
  int idx = fetchIdx(uA, dev, uPA, uSA);
  if (uProg > 0.0) {
    float Pc = max(uPA, uPB);
    if (bayer8(ivec2(floor(dev / Pc))) < uProg) idx = fetchIdx(uB, dev, uPB, uSB);
  }
  if (uLoupe.z > 0.0) {   // the loupe: attention develops the plate one grain finer (B is the finer level)
    vec2 cell = floor(dev / uPA) * uPA + uPA * 0.5;
    float d = length(cell - uLoupe.xy);
    if (d < uLoupe.z) idx = fetchIdx(uB, dev, uPB, uSB);
    if (abs(d - uLoupe.z) < 0.5 * uPA && bayer8(ivec2(floor(dev / uPA))) < 0.5) idx = 2;
  }
  // an agent's develop: a disc of the plate printed one grain finer, coming up in Bayer order like a photograph
  if (uDev.z > 0.0) {
    vec2 cell = floor(dev / uPA) * uPA + uPA * 0.5;
    float d = length(cell - uDev.xy);
    if (d < uDev.z && bayer8(ivec2(floor(dev / uPA))) < uDevProg) idx = fetchIdx(uB, dev, uPB, uSB);
    if (uSignIdx >= 0 && abs(d - uDev.z) < 0.5 * uPA && ((int(floor(dev.x / uPA)) + int(floor(dev.y / uPA))) & 1) == 0) idx = uSignIdx;
  }
  // an agent's mask: outside the disc the plate is thinned to a fraction of its ink (nothing is removed)
  if (uMask.z > 0.0) {
    float d = length(dev - uMask.xy);
    if (d > uMask.z && idx != 0 && bayer8(ivec2(floor(dev / uPA))) >= uMaskK) idx = 0;
  }
  return clamp(idx, 0, 5);
}
void main(){
  vec2 dev = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  int idx = resolveIdx(dev);
#ifdef MADE
  {
    // an agent's composition (../../composed.js): every pixel in a colour of its own, still one flat colour each
    bool finer = madeP != uPA; vec4 at = finer ? uAt[1] : uAt[0], set = finer ? uSet[1] : uSet[0];
    vec2 cell = floor(dev / madeP), mid = (cell + 0.5) * madeP, here = vec2(mid.x - 0.5 * uRes.x, 0.5 * uRes.y - mid.y) / (0.5 * uRes.y);
    vec2 w = at.xy + (cell + 0.5 - set.xy) / at.z, uv = (w - uBounds.xy) / uBounds.zw, madeWorld = (uv - 0.5) * vec2(2.0, -2.0);
    vec4 took = madeT; float took1 = took.r * 255.0, P = madeP; bool over = idx != int(took1 + 0.5) && idx != 0; ivec2 q = ivec2(cell) - ivec2(set.xy) + ivec2(set.zw);
#define LAND(uv) (1.0 - exp(-dot(texture(uField, uv).rg, vec2(uG1, uG2))))
    float madeLand = LAND(uv), madeDither = bayer8(q), madePrinted = idx == 1 ? 1.0 : 0.0, madeShore = 0.0;
#ifdef USES_SHORE
    { vec2 s = 1.0 / (at.z * uBounds.zw); float n = min(min(LAND(uv + vec2(s.x, 0.0)), LAND(uv - vec2(s.x, 0.0))), min(LAND(uv + vec2(0.0, s.y)), LAND(uv - vec2(0.0, s.y)))); madeShore = madeLand > 0.07 && n <= 0.07 ? 1.0 : 0.0; }
#endif
    vec3 c;
    { int who = (textureSize(uFacts, 0).y - 1) * 512 + int(texture(uGroups, uv).r * 255.0 + 0.5); vec3 madeColour = vec3(0.2, 0.0, 0.0);
      MADE_PLATE
      c = f_light(madeColour); }
    if (over) c = uYours;
    else if (idx == 5) { vec3 madeColour = vec3(0.6, 0.0, 0.0); float madeSeen = 0.6;
      MADE_DUST
      c = mix(c, f_light(madeColour), madeSeen); }
    else if (idx >= 2 && took.a > 0.9) c = thingAt(int(took.g * 255.0 + 0.5) + 256 * int(took.b * 255.0 + 0.5), here).rgb;
    else if (idx >= 2 && took.a > 0.4) c = mix(c, uTie[idx - 2].rgb, uTie[idx - 2].a);
    else if (idx >= 2) c = uYours;
    if (uLamps > 0.5 && !(idx >= 2 && took.a > 0.9)) {
      // what a lamp throws on the pixels around it
      vec3 thrown = vec3(0.0);
      for (int k = 0; k < 12 * uOne; k++) {
        vec2 d = k < 4 ? vec2(k < 2 ? 1 - 2 * k : 0, k < 2 ? 0 : 5 - 2 * k) : k < 8 ? vec2((k & 1) == 0 ? 1 : -1, k < 6 ? 1 : -1) : 2.0 * vec2(k < 10 ? 17 - 2 * k : 0, k < 10 ? 0 : 21 - 2 * k);
        int i = finer ? fetchIdx(uB, mid + d * P, P, uSB) : fetchIdx(uA, mid + d * P, P, uSA);
        if (i < 2 || madeT.a < 0.9) continue;
        vec4 lamp = thingAt(int(madeT.g * 255.0 + 0.5) + 256 * int(madeT.b * 255.0 + 0.5), here);
        thrown = max(thrown, lamp.rgb * lamp.a * (k < 4 ? 0.62 : k < 8 ? 0.36 : 0.18));
      }
      c += thrown;
    }
    o = vec4(f_screen(f_knee(c, 0.3, 0.35, 1.0)), 1.0); return;
  }
#endif
  vec3 c = dev.y <= uWipe ? uPal[idx] : uPalOld[idx];
  if (uPlate == 1) {
    // Letterpress relief & laid paper: crisp 1-cell raking northwest highlight / southeast blind-deboss impression
    if (idx == 0) {
      int nNW = resolveIdx(dev - vec2(uPA, uPA));
      int nSE = resolveIdx(dev + vec2(uPA, uPA));
      ivec2 cell = ivec2(floor(dev / uPA));
      if ((cell.y & 3) == 0) c *= 0.976;
      if ((cell.x % 28) == 0) c *= 0.964;
      if (nNW != 0) c *= 0.885;
      else if (nSE != 0) c = mix(c, vec3(1.0), 0.45);
    }
  } else if (uPlate == 2) {
    // Nocturnal phosphor darkroom: warm optical vignette + crisp 1-cell halation around bridges and contours
    vec2 u = (dev / uRes - 0.5) * 2.0;
    float vig = 1.0 - 0.36 * clamp(dot(u, u) * 0.48, 0.0, 1.0);
    if (idx == 0) {
      int nL = resolveIdx(dev - vec2(uPA, 0.0)), nR = resolveIdx(dev + vec2(uPA, 0.0));
      int nU = resolveIdx(dev - vec2(0.0, uPA)), nD = resolveIdx(dev + vec2(0.0, uPA));
      bool nearRed = (nL == 4 || nR == 4 || nU == 4 || nD == 4);
      bool nearInk = (nL == 2 || nR == 2 || nU == 2 || nD == 2 || nL == 3 || nR == 3 || nU == 3 || nD == 3);
      bool nearField = (nL == 1 || nR == 1 || nU == 1 || nD == 1);
      vec3 base = c * vig * (((int(floor(dev.y / max(1.0, uPA * 0.5))) & 1) == 0) ? 1.0 : 0.90);
      if (nearRed) c = mix(base, uPal[4], 0.24);
      else if (nearInk) c = mix(base, uPal[2], 0.14);
      else if (nearField) c = mix(base, uPal[1], 0.12);
      else c = base;
    } else {
      c *= mix(0.86, 1.05, vig);
    }
  }
  o = vec4(c, 1.0);
}`,
};

// ---------------------------------------------------------------- helpers
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);

// The programs are begun as soon as the canvas is there, while the archive is still on its way (index.html).
const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
const able = !!gl && !!gl.getExtension('EXT_color_buffer_float');
const programs = able && beginPrograms(gl, {
  splat: [SRC.splatV, SRC.splatF],
  field: [SRC.fsTri, SRC.fieldF],
  dust: [SRC.dustV, SRC.dustF],
  edge: [SRC.edgeV, SRC.edgeF],
  node: [SRC.nodeV, SRC.nodeF],
  mark: [SRC.markV, SRC.markF],
  flow: [SRC.flowV, SRC.flowF],
  route: [SRC.routeV, SRC.routeF],
  pt: [SRC.ptV, SRC.ptF],
  comp: [SRC.fsTri, SRC.compF],
});

export class Renderer {
  static async open() {
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    if (!able) throw new Error('EXT_color_buffer_float is not available.');
    return new Renderer(await programs.ready());
  }
  constructor(P) {
    this.gl = gl; this.canvas = canvas; this.P = P;
    const plain = P, kept = (vs, fs) => [SRC[vs], SRC[fs]];
    /* What an agent composed (../../composed.js), worn instead of the six inks; null: as it was. */
    this.made = null;
    const change = wardrobe(gl, programs, { field: kept('fsTri', 'fieldF'), dust: kept('dustV', 'dustF'), edge: kept('edgeV', 'edgeF'), node: kept('nodeV', 'nodeF'), mark: kept('markV', 'markF'), route: kept('routeV', 'routeF'), pt: kept('ptV', 'ptF'), comp: kept('fsTri', 'compF') });
    this.wear = async (composed, truths) => {
      const next = await change(composed, truths); if (next === undefined) return false;
      this.made = next && { lamps: !!composed.parts.thing?.uses && composed.parts.thing.gives.includes('light') }; this.worn = next; this.P = next ? { ...plain, ...next } : plain;
      if (this.made) this.setGroups(); return true;
    };
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.queries = []; this.gpuMs = 0;
    this.vao = gl.createVertexArray();
    this.levels = new Map();
    this.pal = new Float32Array(18); this.palOld = new Float32Array(18);
  }

  tex(w, h, ifmt, fmt, type, data, filter = this.gl.NEAREST) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // ---- graph data
  setGraph({ N, E, attr, enodes, eattr, order, bridges }) {
    const gl = this.gl;
    this.N = N; this.E = E;
    this.TW = Math.max(1, Math.ceil(Math.sqrt(N)));
    this.posData = new Float32Array(this.TW * this.TW * 4);
    this.posTex = this.tex(this.TW, this.TW, gl.RGBA32F, gl.RGBA, gl.FLOAT, this.posData);
    const a = new Uint8Array(this.TW * this.TW * 4); if (attr.length) a.set(attr);
    this.attrTex = this.tex(this.TW, this.TW, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, a);
    this.focusData = new Uint8Array(this.TW * this.TW).fill(128);
    this.focusTex = this.tex(this.TW, this.TW, gl.R8, gl.RED, gl.UNSIGNED_BYTE, this.focusData);
    this.ETW = Math.max(1, Math.ceil(Math.sqrt(E)));
    const en = new Uint32Array(this.ETW * this.ETW * 2); if (enodes.length) en.set(enodes);
    this.enTex = this.tex(this.ETW, this.ETW, gl.RG32UI, gl.RG_INTEGER, gl.UNSIGNED_INT, en);
    const ea = new Uint8Array(this.ETW * this.ETW * 4); if (eattr.length) ea.set(eattr);
    this.eaTex = this.tex(this.ETW, this.ETW, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ea);
    const mkIdx = (edges) => { const ix = new Uint32Array(edges.length * 2); for (let k = 0; k < edges.length; k++) { ix[2 * k] = 2 * edges[k]; ix[2 * k + 1] = 2 * edges[k] + 1; } return ix; };
    gl.bindVertexArray(this.vao);
    this.orderBuf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.orderBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mkIdx(order), gl.STATIC_DRAW);
    this.orderCount = order.length;
    this.bridgeBuf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.bridgeBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mkIdx(bridges), gl.STATIC_DRAW);
    this.bridgeCount = bridges.length;
    this.focusBuf = gl.createBuffer(); this.focusCount = 0;
    gl.bindVertexArray(null);
    // dust
    this.dustVao = gl.createVertexArray(); this.dustBuf = gl.createBuffer();
    gl.bindVertexArray(this.dustVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    // when each came, and the moment that is shown
    this.cameTex = this.tex(this.TW, this.TW, gl.R32F, gl.RED, gl.FLOAT, new Float32Array(this.TW * this.TW).fill(-9));
    this.tieCameTex = this.tex(this.ETW, this.ETW, gl.R32F, gl.RED, gl.FLOAT, new Float32Array(this.ETW * this.ETW).fill(-9)); this.back = 1e9;
    // field
    this.FS = 1024;
    this.fieldTex = this.tex(this.FS, this.FS, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR);
    this.fieldFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fieldTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  setPositions(x, y, rank, cluster) {
    const gl = this.gl, d = this.posData;
    for (let i = 0; i < this.N; i++) { d[4 * i] = x[i]; d[4 * i + 1] = y[i]; d[4 * i + 2] = rank[i]; d[4 * i + 3] = cluster[i]; }
    gl.bindTexture(gl.TEXTURE_2D, this.posTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.TW, this.TW, gl.RGBA, gl.FLOAT, d);
  }
  setCame({ things, ties }) {
    const gl = this.gl;
    for (const [tex, w, from] of [[this.cameTex, this.TW, things], [this.tieCameTex, this.ETW, ties]]) {
      const all = new Float32Array(w * w); all.set(from); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, w, gl.RED, gl.FLOAT, all);
    }
  }
  setFocus(arr /* Uint8Array N */) {
    const gl = this.gl; this.focusData.set(arr);
    gl.bindTexture(gl.TEXTURE_2D, this.focusTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.TW, this.TW, gl.RED, gl.UNSIGNED_BYTE, this.focusData);
  }
  setFocusEdges(edges) {
    const gl = this.gl, ix = new Uint32Array(edges.length * 2);
    for (let k = 0; k < edges.length; k++) { ix[2 * k] = 2 * edges[k]; ix[2 * k + 1] = 2 * edges[k] + 1; }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.focusBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    this.focusCount = edges.length;
  }
  // instanced vec4 buffers with their own VAO (location 0)
  vbo(name, divisor = 0) {
    const gl = this.gl;
    if (!this[name]) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
      if (divisor) gl.vertexAttribDivisor(0, divisor);
      gl.bindVertexArray(null);
      this[name] = { vao, buf, count: 0 };
    }
    return this[name];
  }
  setFlow(arr) { const gl = this.gl, b = this.vbo('flowV', 1); gl.bindBuffer(gl.ARRAY_BUFFER, b.buf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); b.count = arr.length / 4; }
  setRoutes(arr) {   // stride 8: x, y, arc, packed, ax, ay, bx, by
    const gl = this.gl;
    if (!this.routeV) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
      gl.bindVertexArray(null); this.routeV = { vao, buf, count: 0 };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.routeV.buf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); this.routeV.count = arr.length / 8;
  }
  setTerms(arr) { const gl = this.gl, b = this.vbo('termV'); gl.bindBuffer(gl.ARRAY_BUFFER, b.buf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW); b.count = arr.length / 4; }
  setDust(arr, count) {
    const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuf);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW); this.dustCount = count;
  }
  /** Whose land each place is: the group of the thing nearest to it, on a map as large as the field. */
  setGroups() {
    const n = 256, near = new Int16Array(n * n).fill(-1), [x0, y0, w, h] = this.bounds, queue = new Int32Array(n * n); let end = 0;
    for (let i = 0; i < this.N; i++) { const x = Math.floor((this.posData[4 * i] - x0) / w * n), y = Math.floor((this.posData[4 * i + 1] - y0) / h * n), at = y * n + x; if (x >= 0 && y >= 0 && x < n && y < n && near[at] < 0) { near[at] = this.posData[4 * i + 3]; queue[end++] = at; } }
    for (let k = 0; k < end; k++) { const at = queue[k], x = at % n, y = (at - x) / n; for (const [on, to] of [[x > 0, at - 1], [x < n - 1, at + 1], [y > 0, at - n], [y < n - 1, at + n]]) if (on && near[to] < 0) { near[to] = near[at]; queue[end++] = to; } }
    if (this.groupTex) this.gl.deleteTexture(this.groupTex);
    this.groupTex = this.tex(n, n, this.gl.R8, this.gl.RED, this.gl.UNSIGNED_BYTE, Uint8Array.from(near, (v) => Math.max(0, v)));
  }
  computeField(bounds, s1, s2, moved = true) {
    const gl = this.gl, P = this.P.splat;
    this.bounds = bounds;
    if (moved) { this.fields = (this.fields || 0) + 1; if (this.made) this.setGroups(); }   // else only what of it has come
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fieldFbo);
    gl.viewport(0, 0, this.FS, this.FS);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.p); gl.bindVertexArray(this.vao);
    this.bindTex(P, 'uPos', this.posTex, 0); this.bindTex(P, 'uAttr', this.attrTex, 1);
    gl.uniform1i(P.u.uTW, this.TW); gl.uniform4fv(P.u.uBounds, bounds); this.bindTex(P, 'uCame', this.cameTex, 2); gl.uniform1f(P.u.uBack, this.back);
    gl.uniform1f(P.u.uR, s2 * 3); gl.uniform1f(P.u.uS1, s1); gl.uniform1f(P.u.uS2, s2);
    if (this.N > 0) gl.drawArrays(gl.TRIANGLES, 0, this.N * 6);
    if (this.flowV && this.flowV.count) {
      const F = this.P.flow; gl.useProgram(F.p); gl.uniform4fv(F.u.uBounds, bounds);
      gl.bindVertexArray(this.flowV.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.flowV.count); gl.bindVertexArray(this.vao);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  bindTex(P, name, tex, unit) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex);
    if (P.u[name] != null) gl.uniform1i(P.u[name], unit);
  }

  level(P, W, H, key = P) {
    const w = Math.ceil(W / P), h = Math.ceil(H / P);
    let L = this.levels.get(key);
    if (L && L.w === w && L.h === h) return L;
    const gl = this.gl;
    if (L) { gl.deleteTexture(L.tex); gl.deleteFramebuffer(L.fbo); }
    const tex = this.tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    L = { P, w, h, tex, fbo }; this.levels.set(key, L);
    return L;
  }

  setPalette(cols, old) {
    for (let i = 0; i < 6; i++) { const c = hex(cols[i]); this.pal.set(c, i * 3); }
    for (let i = 0; i < 6; i++) { const c = hex((old || cols)[i]); this.palOld.set(c, i * 3); }
  }

  // ---- one scene into one level buffer
  drawScene(L, v) {
    const gl = this.gl; L.v = v;
    gl.bindFramebuffer(gl.FRAMEBUFFER, L.fbo);
    gl.viewport(0, 0, L.w, L.h);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    const view = (P) => {
      gl.uniform2f(P.u.uCam, v.cx, v.cy); gl.uniform1f(P.u.uScale, v.scale);
      gl.uniform2f(P.u.uHalf, v.hx, v.hy); gl.uniform2f(P.u.uBuf, L.w, L.h);
      if (P.u.uAnchor) gl.uniform2i(P.u.uAnchor, v.ax, v.ay);
      if (P.u.uStep !== undefined) gl.uniform1f(P.u.uStep, v.step || 0);
    };
    const sees = (P) => { this.bindTex(P, 'uField', this.fieldTex, 3); gl.uniform4fv(P.u.uBounds, this.bounds); gl.uniform1f(P.u.uG1, v.g1); gl.uniform1f(P.u.uG2, v.g2); };
    const nodeU = (P) => {
      view(P);
      this.bindTex(P, 'uPos', this.posTex, 0); this.bindTex(P, 'uAttr', this.attrTex, 1); this.bindTex(P, 'uFocus', this.focusTex, 2);
      gl.uniform1i(P.u.uTW, this.TW);
      gl.uniform1f(P.u.uShowCount, v.showCount); gl.uniform1f(P.u.uSizeMin, v.sizeMin); gl.uniform1f(P.u.uSizeK, v.sizeK);
      gl.uniform1f(P.u.uFocusOn, v.focusOn ? 1 : 0); this.bindTex(P, 'uCame', this.cameTex, 8); gl.uniform1f(P.u.uBack, this.back);
    };
    // 1. field
    let P = this.P.field; gl.useProgram(P.p); view(P);
    this.bindTex(P, 'uField', this.fieldTex, 3);
    gl.uniform4fv(P.u.uBounds, this.bounds);
    gl.uniform1f(P.u.uFieldW, v.fieldW * (v.fieldDim ? 0.68 : 1)); gl.uniform1f(P.u.uG1, v.g1); gl.uniform1f(P.u.uG2, v.g2);
    gl.uniform1f(P.u.uCoast, v.coast ? 1 : 0);
    gl.uniform1f(P.u.uFlowW, (v.flowW || 0) * (v.fieldDim ? 0.45 : 1)); gl.uniform1f(P.u.uGF, v.gF || 1); gl.uniform1f(P.u.uFlowCell, v.flowCell || 2);
    gl.uniform1i(P.u.uScreen, v.screen || 0); gl.uniform1f(P.u.uNight, v.night ? 1 : 0); gl.uniform1f(P.u.uSwell, v.swell || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 2. dust (decoration)
    if ((v.deco || v.dustHL) && this.dustCount) {
      P = this.P.dust; gl.useProgram(P.p); view(P);
      this.bindTex(P, 'uField', this.fieldTex, 3);
      gl.uniform4fv(P.u.uBounds, this.bounds); gl.uniform1f(P.u.uG1, v.g1); gl.uniform1f(P.u.uG2, v.g2); gl.uniform1f(P.u.uFieldW, v.fieldW);
      gl.uniform1i(P.u.uTick, v.tick); gl.uniform1f(P.u.uDustIdx, v.dustHL ? 4 : 5);
      gl.bindVertexArray(this.dustVao);
      gl.drawArrays(gl.POINTS, 0, this.dustCount);
      gl.bindVertexArray(this.vao);
    }
    // 3. edges
    P = this.P.edge; gl.useProgram(P.p); nodeU(P);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.enTex); gl.uniform1i(P.u.uEN, 4);
    this.bindTex(P, 'uEA', this.eaTex, 5); this.bindTex(P, 'uTieCame', this.tieCameTex, 9); gl.uniform1i(P.u.uETW, this.ETW);
    gl.uniform1f(P.u.uTick, v.tick);
    const lines = (buf, count, ants, speed, per = 6, on = 4, inView = false) => {
      if (!count) return;
      gl.uniform1f(P.u.uInView, typeof inView === 'number' ? inView : (inView ? 1 : 0));
      gl.uniform1f(P.u.uAnts, ants ? 1 : 0); gl.uniform1f(P.u.uAntSpeed, speed); gl.uniform1f(P.u.uAntPer, per); gl.uniform1f(P.u.uAntOn, on); gl.uniform1f(P.u.uMaxLen, buf === this.orderBuf || (buf === this.bridgeBuf && this.stubBridges) ? (v.maxLen || 0) : 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
      gl.drawElements(gl.LINES, count * 2, gl.UNSIGNED_INT, 0);
    };
    if (!v.focusOn) lines(this.orderBuf, Math.min(v.edgeCount, this.orderCount), false, 0, 6, 4, v.inView);
    // 3b. aggregates: one orthogonal route per pair of motifs joined by bridges
    const routes = () => {
      if (!(v.routes > 0) || !this.routeV || !this.routeV.count) return;
      const Rp = this.P.route; gl.useProgram(Rp.p); view(Rp);
      gl.uniform1f(Rp.u.uTick, v.tick); gl.uniform1f(Rp.u.uIdx, 4); gl.uniform1f(Rp.u.uAntSpeed, 0.5);
      this.bindTex(Rp, 'uField', this.fieldTex, 3); gl.uniform4fv(Rp.u.uBounds, this.bounds); gl.uniform1f(Rp.u.uG1, v.g1); gl.uniform1f(Rp.u.uG2, v.g2); gl.uniform1f(Rp.u.uLandCut, v.landCut || 0.2);
      gl.uniform1f(Rp.u.uFine, v.fine); gl.uniform1f(Rp.u.uCull, v.routeCull ? 1 : 0); gl.uniform1f(Rp.u.uStub, (v.stubW || 50) * v.scale + 24);
      gl.bindVertexArray(this.routeV.vao);
      for (let L2 = 0; L2 < 3; L2++) { gl.uniform1f(Rp.u.uLayer, L2); gl.drawArrays(gl.LINES, 0, this.routeV.count); }
      gl.bindVertexArray(this.vao);
    };
    const terms = () => {
      if (!this.termV || !this.termV.count || !(v.routes > 0)) return;
      const Tp = this.P.pt; gl.useProgram(Tp.p); view(Tp); sees(Tp); gl.uniform1f(Tp.u.uFine, v.fine);
      gl.bindVertexArray(this.termV.vao); gl.drawArrays(gl.POINTS, 0, this.termV.count); gl.bindVertexArray(this.vao);
    };
    if (!v.fieldDim) routes();
    // 4. nodes
    let Q = this.P.node; gl.useProgram(Q.p); nodeU(Q); sees(Q); if (this.made) dress(gl, this.worn, Q, v.clock, v.still, 6);
    gl.uniform1f(Q.u.uTime, v.time); gl.uniform1f(Q.u.uPass, 0); gl.uniform1f(Q.u.uShapes, v.far ? 0 : 1);
    if (this.N > 0) gl.drawArrays(gl.POINTS, 0, this.N);
    // 5. bridges and the focus neighbourhood on top, with marching ants (direction = data)
    if (!v.fieldDim) terms();
    gl.useProgram(P.p); nodeU(P);
    this.stubBridges = false;
    if (v.bridgeCount > 0 && !v.focusOn) lines(this.bridgeBuf, this.bridgeCount, true, 0.34, 9, 8, v.inView || 1);
    if (v.focusOn) {
      lines(this.focusBuf, this.focusCount, true, 1.0, 6, 4, false);
      gl.useProgram(Q.p); gl.uniform1f(Q.u.uPass, 1);
      if (this.N > 0) gl.drawArrays(gl.POINTS, 0, this.N);
    }
    // 6. marks
    if (v.marks && v.marks.length) {
      const M = this.P.mark; gl.useProgram(M.p);
      gl.uniform2f(M.u.uBuf, L.w, L.h);
      for (const m of v.marks) { gl.uniform2f(M.u.uAt, m.x, m.y); gl.uniform1f(M.u.uSize, m.size); gl.uniform1f(M.u.uIdx, m.idx); gl.drawArrays(gl.POINTS, 0, 1); }
    }
    gl.bindVertexArray(null);
  }

  composite(A, B, prog, Wd, Hd, wipe, loupe, arr = {}) {
    const gl = this.gl, P = this.P.comp;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, Wd, Hd);
    gl.useProgram(P.p); gl.bindVertexArray(this.vao);
    this.bindTex(P, 'uA', A.tex, 0); this.bindTex(P, 'uB', (B || A).tex, 1);
    gl.uniform2f(P.u.uSA, A.w, A.h); gl.uniform2f(P.u.uSB, (B || A).w, (B || A).h);
    gl.uniform1f(P.u.uPA, A.P); gl.uniform1f(P.u.uPB, (B || A).P);
    gl.uniform1f(P.u.uProg, B ? prog : 0);
    gl.uniform1f(P.u.uWipe, wipe);
    gl.uniform3f(P.u.uLoupe, loupe ? loupe[0] : 0, loupe ? loupe[1] : 0, loupe ? loupe[2] : 0);
    const dv = arr.dev, mk = arr.mask;
    gl.uniform3f(P.u.uDev, dv ? dv[0] : 0, dv ? dv[1] : 0, dv ? dv[2] : 0); gl.uniform1f(P.u.uDevProg, dv ? dv[3] : 0);
    gl.uniform3f(P.u.uMask, mk ? mk[0] : 0, mk ? mk[1] : 0, mk ? mk[2] : 0); gl.uniform1f(P.u.uMaskK, mk ? mk[3] : 1);
    gl.uniform1i(P.u.uSignIdx, arr.signIdx == null ? -1 : arr.signIdx);
    gl.uniform1i(P.u.uPlate, arr.plate || 0);
    gl.uniform2f(P.u.uRes, Wd, Hd);
    gl.uniform3fv(P.u.uPal, this.pal); gl.uniform3fv(P.u.uPalOld, this.palOld);
    if (this.made) {
      const two = [A, B || A].map((l) => l.v), v = A.v; dress(gl, this.worn, P, v.clock, v.still, 6);
      gl.uniform4fv(P.u.uAt, two.flatMap((l) => [l.cx, l.cy, l.scale, 0])); gl.uniform4fv(P.u.uSet, two.flatMap((l) => [l.hx, l.hy, l.ax, l.ay]));
      this.bindTex(P, 'uField', this.fieldTex, 3); this.bindTex(P, 'uGroups', this.groupTex, 7); gl.uniform4fv(P.u.uBounds, this.bounds); gl.uniform1f(P.u.uG1, v.g1); gl.uniform1f(P.u.uG2, v.g2);
      gl.uniform4fv(P.u.uTie, this.made.ties); gl.uniform3fv(P.u.uYours, this.made.yours); gl.uniform1f(P.u.uLamps, this.made.lamps ? 1 : 0); gl.uniform1i(P.u.uOne ?? null, 1);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  // GPU timing (EXT_disjoint_timer_query_webgl2), read back a few frames late
  beginTimer() {
    const gl = this.gl, t = this.timer; if (!t || this.activeQ) return;
    const q = gl.createQuery(); gl.beginQuery(t.TIME_ELAPSED_EXT, q); this.activeQ = q;
  }
  endTimer() {
    const gl = this.gl, t = this.timer; if (!t || !this.activeQ) return;
    gl.endQuery(t.TIME_ELAPSED_EXT); this.queries.push(this.activeQ); this.activeQ = null;
    while (this.queries.length) {
      const q = this.queries[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(t.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!disjoint) this.gpuMs = this.gpuMs ? this.gpuMs * 0.9 + (ns / 1e6) * 0.1 : ns / 1e6;
      gl.deleteQuery(q); this.queries.shift();
    }
    if (this.queries.length > 8) { gl.deleteQuery(this.queries.shift()); }
  }
}
