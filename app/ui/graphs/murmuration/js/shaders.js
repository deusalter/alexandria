// GLSL for Murmuration. Conventions: world units with y up; uCenter = camera centre (world);
// uZoom = device px per world unit; uViewport = backing-store size in device px.
// Everything that flies is evaluated from (cluster, sheet-uv, time) so it is deterministic.
import { TIES } from '../../composed.js';

export const TRI_VS = `#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------------------------------------
import { CAME } from '../../came.js';

// Shared flight model. Cluster table uClu: 8 texels per cluster row.
//   k0: home centre xy, flock radius, seed        k1: turn period (restlessness), turn fraction, wander, flight scale (tightness)
//   k2: lean vector xy, lean amount, lean freq    k3: circulation, wave number, wave amp, bend
//   k4: unit vector to the most-related flock, stretch toward it, 0
//   k7: settle ramp (0 flying … 1 landed), arrival 0..1, featured 0..1, whether any of it is there (looking back) 0..1
const COMMON = `
uniform sampler2D uClu;
uniform float uWind;
uniform sampler2D uCame;   // when what a bird stands for came (../../came.js)
uniform float uBack;       // the moment that is shown
${CAME}
vec4 clu(int c, int k){ return texelFetch(uClu, ivec2(k, c), 0); }
float hh(float x){ return fract(sin(x) * 43758.5453123); }
float h3(float k, float sd, float j){ return hh(k * 12.9898 + sd * 78.233 + j * 37.719); }
vec2 flockCenter(int c, float t){
  vec4 a = clu(c, 0), b = clu(c, 1), l = clu(c, 2);
  float sd = a.w;
  float wAmp = 0.85 + 0.55 * uWind;
  vec2 w = vec2(sin(t * 0.051 + sd * 6.2832) + 0.5 * sin(t * 0.117 + sd * 17.0),
                sin(t * 0.043 + sd * 3.1)    + 0.5 * sin(t * 0.093 + sd * 11.0));
  // subtle shared wind-swell coupling across the sky
  vec2 swell = vec2(sin(t * 0.19 + sd * 1.4), 0.35 * cos(t * 0.15 + sd * 1.9)) * (0.14 * uWind * a.z);
  float lean = l.z * (0.5 - 0.5 * cos(t * l.w + sd * 5.0));
  return a.xy + w * (b.z * a.z * wAmp) + swell + l.xy * lean;
}
// orientation keys of the flock's sheet: yaw, pitch (edge-on = dark band), roll, stretch
vec4 keyAt(float k, float sd){
  return vec4((h3(k, sd, 1.0) - 0.5) * 2.5, 0.28 + h3(k, sd, 2.0) * 1.18, (h3(k, sd, 3.0) - 0.5) * 1.15, 0.95 + h3(k, sd, 4.0) * 1.35);
}
float gDepth = 0.0, gBand = 0.0, gEdge = 0.0, gRim = 0.0;
// a dark band: a wave of banking birds that sweeps across the body, compressing it as it passes
float bandPulse(vec2 q, float t, float per, float sd, out vec2 dir, out float u){
  float bp = t / (per * 0.52) + sd * 3.0, bk = floor(bp), bf = fract(bp) / 0.48;
  float th = h3(bk, sd, 5.0) * 6.2832;
  dir = vec2(cos(th), sin(th));
  u = dot(q, dir) - mix(-1.85, 1.85, bf);
  return bf < 1.0 ? smoothstep(0.0, 0.14, bf) * (1.0 - smoothstep(0.84, 1.0, bf)) : 0.0;
}
vec2 flightPos(int c, vec2 uv, float t){
  vec4 a = clu(c, 0), b = clu(c, 1), e = clu(c, 3), d4 = clu(c, 4);
  float sd = a.w;
  float x = t / b.x + sd * 7.0;
  float k = floor(x), f = fract(x);
  float tr = smoothstep(1.0 - b.y, 1.0, f); tr = tr * tr * (3.0 - 2.0 * tr);      // sudden collective turn
  vec4 K = mix(keyAt(k, sd), keyAt(k + 1.0, sd), tr);
  K.x += (0.48 + 0.18 * uWind) * sin(t * 0.061 + sd * 9.0);                        // long calm glide + wind lean
  K.y += 0.14 * sin(t * 0.13 + sd * 4.0);
  float ca = cos(t * e.x), sa = sin(t * e.x);                                       // birds circulate in the sheet
  vec2 q = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
  float rad = length(uv);
  // sculptural murmuration silhouette: varied sweeping ribbons, hooked crescents & organic vortex curls
  float sPh = t * 0.22 + sd * 13.7;
  float shapeVar = hh(sd * 29.1);
  float taper = mix(1.06, 0.24 + 0.20 * sin(sPh), smoothstep(0.16, 1.02, abs(q.x)));
  q.y *= taper;
  float crescent = (0.30 + 0.28 * sin(t * 0.17 + sd * 9.3)) * (q.x * q.x - 0.30) * mix(0.75, 1.30, shapeVar);
  float sCurve = (0.24 + 0.12 * uWind) * sin(q.x * (2.2 + 0.7 * shapeVar) - t * 0.36 + sd * 5.1) * smoothstep(0.05, 0.95, abs(q.x));
  float curlLobe = 0.16 * sin(q.x * 3.4 + t * 0.44 + sd * 8.3) * smoothstep(0.20, 0.96, rad) * (0.5 + 0.5 * shapeVar);
  q.y += crescent + sCurve + curlLobe;
  // feathered outer rim: perimeter birds peel and trail into delicate comet-like wisps in the wind
  float outer = smoothstep(0.56, 1.0, rad);
  float wAng = atan(uv.y, uv.x);
  vec2 wisp = vec2(cos(wAng * 2.0 + t * 0.38 + sd * 7.3) + 0.45 * uWind * sin(wAng + t * 0.5),
                   sin(wAng * 3.0 - t * 0.31 + sd * 11.1)) * outer * (0.24 + 0.13 * uWind);
  q += wisp;
  q.x *= K.w; q.y /= sqrt(K.w);
  q.x += e.z * (1.0 + 0.35 * uWind) * sin(q.x * e.y - t * 1.35 + sd * 20.0);       // travelling density wave
  vec2 bd; float bu;
  float bon = bandPulse(q, t, b.x, sd, bd, bu);
  float g1 = exp(-bu * bu / (2.0 * 0.15 * 0.15));
  q -= bd * 0.88 * bu * g1 * bon;                                                   // the birds crowd into the band
  float microWave = 0.5 + 0.5 * sin(dot(q, vec2(2.6, -1.8)) - t * 1.75 + sd * 19.0);
  gBand = clamp(bon * exp(-bu * bu / (2.0 * 0.08 * 0.08)) + 0.16 * pow(microWave, 4.0) * (1.0 - outer), 0.0, 1.15);
  // 3-D silk-scarf folding: estimate local slope so edge-on folds darken dramatically while face-on veils breathe open
  float phX = q.x * 1.90 + t * 0.33 + sd * 3.0;
  float phY = q.y * 2.40 - t * 0.25 + sd;
  float twist = sin(t * 0.18 + sd * 2.0) * (1.0 + 0.25 * uWind);
  float z = e.w * (0.70 * sin(phX) + 0.44 * cos(phY)) + 0.45 * q.x * q.y * twist;
  float dzdx = e.w * (0.70 * 1.90 * cos(phX)) + 0.45 * q.y * twist;
  float dzdy = e.w * (-0.44 * 2.40 * sin(phY)) + 0.45 * q.x * twist;
  vec3 Nloc = normalize(vec3(-dzdx, -dzdy, 1.0));
  float cp = cos(K.y), sp = sin(K.y);
  vec3 P = vec3(q.x, q.y * cp - z * sp, q.y * sp + z * cp);
  vec3 Nr = vec3(Nloc.x, Nloc.y * cp - Nloc.z * sp, Nloc.y * sp + Nloc.z * cp);
  float cr = cos(K.z), sr = sin(K.z);
  P = vec3(P.x * cr + P.z * sr, P.y, -P.x * sr + P.z * cr);
  Nr = vec3(Nr.x * cr + Nr.z * sr, Nr.y, -Nr.x * sr + Nr.z * cr);
  float cy = cos(K.x), sy = sin(K.x);
  vec2 xy = vec2(P.x * cy - P.y * sy, P.x * sy + P.y * cy);
  gDepth = clamp(P.z * cy, -1.3, 1.3);
  gEdge = pow(1.0 - clamp(abs(Nr.z), 0.0, 1.0), 1.55);                              // 0 face-on lacy veil .. 1 edge-on dark ridge
  // sunward lower rim + banking wave crest: catches low dusk/aurora light on turning wings
  gRim = max(outer * smoothstep(0.18, -0.75, xy.y / max(length(xy), 0.25)), gBand * 0.55);
  // data: the flock is drawn out toward the flock it shares most relations with, by how much of it points outward
  xy += d4.xy * dot(xy, d4.xy) * (d4.z - 1.0);
  return flockCenter(c, t) + xy * (a.z * b.w);
}
float settleOf(float S, float st){ float r = clamp(S * 1.9 - st * 0.9, 0.0, 1.0); return r * r * (3.0 - 2.0 * r); }
`;

// streams between flocks: every stream bird IS one real relation (source -> target).
// uPair row 0 = (cluster a, cluster b, speed, phase), row 1 = (period, side, duty, half-width)
const STREAM = `
uniform sampler2D uPair;
vec4 stream(int pr, float ph, float lane, float t, vec2 pa, vec2 pb){
  vec4 B0 = texelFetch(uPair, ivec2(pr, 0), 0), B1 = texelFetch(uPair, ivec2(pr, 1), 0);
  float f = fract(t / B1.x + B0.w);
  float env = smoothstep(0.0, 0.1, f) * (1.0 - smoothstep(B1.z - 0.1, B1.z, f));
  float tt = fract(t * B0.z + ph);
  // all the pair's birds share two guide points between the flocks' centres, so the stream
  // gathers into one lane in the open sky and frays out only where it meets each flock
  vec2 c0 = flockCenter(int(B0.x + 0.5), t), c1 = flockCenter(int(B0.y + 0.5), t);
  if (dot(pa - c1, pa - c1) < dot(pa - c0, pa - c0)) { vec2 sw = c0; c0 = c1; c1 = sw; }
  vec2 d = c1 - c0; float L = length(d);
  vec2 n = L > 1e-3 ? vec2(-d.y, d.x) / L : vec2(0.0, 1.0);
  vec2 g0 = c0 + d * 0.3 + n * L * 0.13 * B1.y, g1 = c0 + d * 0.7 + n * L * 0.13 * B1.y;
  pa = mix(c0, pa, 0.3); pb = mix(c1, pb, 0.3);
  float it = 1.0 - tt;
  vec2 P = it * it * it * pa + 3.0 * it * it * tt * g0 + 3.0 * it * tt * tt * g1 + tt * tt * tt * pb;
  float w = B1.w * (1.0 - 0.55 * sin(3.14159 * tt)) * (0.85 + 0.15 * sin(t * 0.7 + ph * 31.0));
  P += n * w * lane;
  return vec4(P, tt, env);
}
`;

const CURL = `
float vh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vh(i), vh(i + vec2(1, 0)), f.x), mix(vh(i + vec2(0, 1)), vh(i + vec2(1, 1)), f.x), f.y); }
float psi(vec2 p){ return vn(p) + 0.5 * vn(p * 2.07 + 11.3); }
vec2 curl(vec2 p){ const float e = 0.05;
  return vec2(psi(p + vec2(0.0, e)) - psi(p - vec2(0.0, e)), psi(p - vec2(e, 0.0)) - psi(p + vec2(e, 0.0))) / (2.0 * e); }
`;

// ---------------------------------------------------------------------------------------------
// Simulation step (ping-pong RGBA32F: xy position, zw velocity)
export const SIM_FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uState, uHome, uMeta, uMeta2, uFocus;
uniform int uTexW, uNTexW, uP;
uniform float uTime, uDt, uDeco, uCarry;
uniform vec2 uOrigin;
out vec4 o;
${COMMON}
${STREAM}
${CURL}
vec4 stateOf(int i){ return texelFetch(uState, ivec2(i % uTexW, i / uTexW), 0); }
void main(){
  ivec2 me = ivec2(gl_FragCoord.xy);
  int i = me.y * uTexW + me.x;
  vec4 S = texelFetch(uState, me, 0);
  if (i >= uP) { o = S; return; }
  vec4 H = texelFetch(uHome, me, 0), M = texelFetch(uMeta, me, 0), M2 = texelFetch(uMeta2, me, 0);
  int c = int(M.x + 0.5), kind = int(M.y + 0.5), ref = int(M.z + 0.5);
  float seed = M.w;
  vec4 C7 = clu(c, 7);
  int leader = kind == 0 ? i : kind == 1 ? ref : int(H.x + 0.5);
  vec4 F = texelFetch(uFocus, ivec2(leader % uNTexW, leader / uNTexW), 0);
  float s = max(settleOf(C7.x, M2.x), F.g);
  float om = mix(7.0, 10.5, hh(seed * 13.1));
  vec2 target;
  vec4 R = vec4(0.0), R0 = vec4(0.0);
  if (kind == 2) {
    vec2 pa = stateOf(int(H.x + 0.5)).xy, pb = stateOf(int(H.y + 0.5)).xy;
    R = stream(ref, M2.w, H.z, uTime, pa, pb);
    R0 = stream(ref, M2.w, H.z, uTime - uDt, pa, pb);
    target = R.xy; om = 9.0; s = 0.0;
  } else {
    vec2 fl = flightPos(c, H.zw, uTime - M2.y);
    target = mix(fl, H.xy, s);
    om = mix(om, F.g > 0.5 ? 9.0 : 3.3, s);
  }
  vec2 origin = uOrigin + (vec2(hh(seed * 7.0), hh(seed * 11.0)) - 0.5) * vec2(1400.0, 700.0);
  target = mix(origin, target, C7.y);
  if (uBack < 1e8 && kind != 2) {
    // looking back: what comes on a day flies in from the edge of the sky, all that comes at one time from one side
    float came = texelFetch(uCame, me, 0).r, side = 6.2832 * hh(floor(came * 5.0) * 3.7 + float(c) * 1.9), k = clu(c, 0).z;
    vec2 away = flockCenter(c, uTime) + vec2(cos(side), 0.55 * sin(side)) * (k * 2.2 + 260.0) + (vec2(hh(seed * 7.0), hh(seed * 11.0)) - 0.5) * k * 1.1;
    target = mix(away, target, hasCome(came, uBack));
  }
  vec2 p = S.xy, v = S.zw;
  if (kind != 2) p += clu(c, 6).xy * uCarry * (1.0 - s) * C7.y;       // an arranged flock travels as one body
  vec2 d = target - p;
  vec2 acc = om * om * d - 2.0 * om * v;
  float landing = s * (1.0 - s) * 4.0;                                    // roosting vortex while landing
  acc += vec2(-d.y, d.x) * om * om * 0.55 * landing * (hh(float(c) * 7.7 + 1.0) > 0.5 ? 1.0 : -1.0);
  acc += curl(p * 0.0042 + vec2(uTime * 0.021, -uTime * 0.014)) * (kind == 2 ? 60.0 : 900.0) * (1.0 - s) * uDeco * C7.y;
  v += acc * uDt;
  float sp = length(v); if (sp > 1500.0) v *= 1500.0 / sp;
  p += v * uDt;
  if (kind == 2 && R.z < R0.z) { p = R.xy; v = vec2(0.0); }
  if (kind != 2 && s >= 0.999 && length(p - H.xy) < 1.5) { p = mix(p, H.xy, 0.5); v *= 0.4; }
  o = vec4(p, v);
}`;

// ---------------------------------------------------------------------------------------------
// Inks are absorbances (−ln reflectance): the frame is sky · exp(−Σ absorbance), Beer–Lambert.
const INKS = `
const vec3 INK_FLIGHT = vec3(2.21, 2.16, 2.04);
const vec3 INK_BOOK   = vec3(1.43, 1.47, 1.51);
const vec3 INK_HUMAN  = vec3(2.04, 2.30, 2.53);
const vec3 INK_CLAUDE = vec3(0.50, 1.39, 2.10);
const vec3 INK_CODEX  = vec3(2.30, 1.00, 0.92);
const vec3 INK_ANTI   = vec3(0.95, 1.75, 0.75);
const vec3 INK_BRIDGE = vec3(0.22, 1.50, 2.25);
const vec3 INK_GEN    = vec3(0.62, 0.64, 0.66);
vec3 provInk(int p){ return p == 0 ? INK_BOOK : p == 1 ? INK_HUMAN : p == 2 ? INK_CLAUDE : p == 3 ? INK_CODEX : INK_ANTI; }
`;

// Every bird is worked out once, into a point of four textures (FLIGHT_FS), and then drawn as a square (BIRD_VS). Where it is
// and how it looks takes far longer to find out than where its corners are.
export const FLIGHT_FS = `#version 300 es
#undef F_PIXELS                           // a point here is a bird: there are no pixels to measure (F_LINE in formula.js)
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uState, uHome, uMeta, uMeta2, uFocus;
uniform int uTexW, uNTexW, uSel, uSel2, uHov;
uniform ivec4 uBody;                      // the followers: from which on, how many are drawn, every how many-th, how many are not
uniform vec2 uCenter, uViewport;
uniform float uZoom, uZ0, uDpr, uTime, uDeco, uFocusOn, uNight, uGlint, uVpScale, uMist, uAurora;
layout(location=0) out vec4 wAt;      // where it is in the picture, and which way it flies
layout(location=1) out vec4 wSize;    // half its square (0: it is not to be seen), the bird, the light it lands as, and its shape: twice that, and how far it has landed
layout(location=2) out vec4 wInk;     // and how dense it is
layout(location=3) out vec4 wLook;    // wings, ring, glow (or the light an agent gave it), gild
${COMMON}
${STREAM}
${INKS}
#ifdef MADE
MADE_TOOLS
#endif
vec4 stateOf(int i){ return texelFetch(uState, ivec2(i % uTexW, i / uTexW), 0); }
float settledOfNode(int i){
  ivec2 tc = ivec2(i % uTexW, i / uTexW);
  vec4 M = texelFetch(uMeta, tc, 0), M2 = texelFetch(uMeta2, tc, 0);
  vec4 F = texelFetch(uFocus, ivec2(i % uNTexW, i / uNTexW), 0);
  return max(settleOf(clu(int(M.x + 0.5), 7).x, M2.x), F.g);
}
void main(){
  wAt = wSize = wInk = wLook = vec4(0.0);
  int i = int(gl_FragCoord.y) * uTexW + int(gl_FragCoord.x);
  if (i >= uBody.x) i = i < uBody.x + uBody.y ? uBody.x + (i - uBody.x) * uBody.z : i + uBody.w;
  ivec2 tc = ivec2(i % uTexW, i / uTexW);
  vec4 S = texelFetch(uState, tc, 0);
#ifndef MADE
  // a bird far outside the window, further than the largest is wide, is left out before anything is worked out
  if (any(greaterThan(abs(S.xy - uCenter) * uZoom, uViewport * 0.5 + 600.0 * uDpr))) return;
#endif
  vec4 H = texelFetch(uHome, tc, 0), M = texelFetch(uMeta, tc, 0), M2 = texelFetch(uMeta2, tc, 0);
  int c = int(M.x + 0.5), kind = int(M.y + 0.5), ref = int(M.z + 0.5);
  float seed = M.w, there = 1.0, fresh = 0.0;
  if (uBack < 1e8) {
    float came = texelFetch(uCame, tc, 0).r; there = hasCome(came, uBack); fresh = isNew(came, uBack);
    if (there <= 0.0) return;
  }
  int leader = kind == 0 ? i : kind == 1 ? ref : int(H.x + 0.5);
  vec4 F = texelFetch(uFocus, ivec2(leader % uNTexW, leader / uNTexW), 0);
  float s = max(settleOf(clu(c, 7).x, M2.x), F.g);
  vec2 p = S.xy, v = S.zw;
  float zs = uZoom / uZ0;
  float wgt = M2.z;
  float vp = max(0.75, uVpScale);
  float bird = (3.25 + 1.85 * wgt) * pow(zs, 0.55) * uDpr * vp;
  float node = 0.0, land = 0.0, a = 1.0, glow = 0.0;
  vec3 ink = INK_FLIGHT;
  int shape = 0;
  vec4 C5 = clu(c, 5);                                   // arrangement: mass, dim, gild, scale
  float flockZ = clu(c, 4).w;                            // depth plane (-1 far/folded .. +1 near/promoted)
  float gild = 0.0, dep = 0.0, band = 0.0, edge = 0.0, rimL = 0.0, inkMul = 1.0;
  vec3 aerial = vec3(1.0);
  if (kind != 2 && s < 0.999 && uDeco > 0.5) {
    // depth in the body: nearer birds are larger and darker; edge-on folds darken into velvet bands while face-on veils open
    flightPos(c, H.zw, uTime - M2.y);
    dep = gDepth * (1.0 - s); band = gBand * (1.0 - s); edge = gEdge * (1.0 - s); rimL = gRim * (1.0 - s);
    float z01 = clamp(flockZ * 0.5 + 0.5, 0.0, 1.0);
    bird *= (1.0 + 0.30 * dep) * (1.0 + 0.28 * band) * mix(0.84, 1.16, z01) * mix(C5.w, 1.0, s) * (1.0 + 0.12 * uAurora);
    inkMul = (1.0 + 0.25 * dep) * (1.0 + 1.25 * band) * mix(0.62, 1.64, edge) * (1.0 + 0.92 * uAurora);
    // atmospheric perspective: distant flocks soften into twilight haze or silver sea-haar; near flocks hold velvet charcoal;
    // under aurora, every flock holds dense near-black silhouette contrast across both bright curtains and dark sky
    vec3 farTint = mix(vec3(0.70, 0.66, 0.56), vec3(0.36, 0.37, 0.38), uMist);
    vec3 nearTint = mix(vec3(1.18, 1.14, 1.08), vec3(1.26, 1.24, 1.18), uMist);
    aerial = mix(farTint, nearTint, z01);
    aerial = mix(aerial, mix(vec3(0.98, 0.96, 0.96), vec3(1.24, 1.22, 1.18), z01), uAurora);
    // natural dusk wing-glints along the sunward rim and banking waves, amplified when gilded (suppressed under aurora so cores stay jet-black)
    float rad = length(H.zw);
    float rim = smoothstep(0.46, 0.96, rad);
    float front = smoothstep(-0.08, 0.85, dep);
    float glintBase = uGlint * (1.0 - uNight * 0.85) * (1.0 - uAurora) * (1.0 - s);
    if (kind == 0) {
      float wave = 0.5 + 0.5 * sin(uTime * (1.25 + 1.15 * hh(seed * 7.3)) + seed * 43.0);
      float glint = smoothstep(0.64, 0.95, wave);
      float natRim = glintBase * (0.34 * rimL + 0.40 * glint * rim * (0.35 + 0.65 * z01));
      gild = natRim + C5.z * (1.0 - s) * glint * (0.50 + 0.95 * max(rim, front));
    } else {
      float rimSpark = step(0.945, hh(seed * 19.3 + floor(uTime * 0.75))) * smoothstep(0.58, 0.98, rad);
      float natSpark = glintBase * rimSpark * (0.28 + 0.48 * rimL);
      gild = natSpark + C5.z * (1.0 - s) * rimSpark * 1.15;
    }
  }
  if (kind == 0) {
    float dispPx = length(p - H.xy) * uZoom;
    land = s * (1.0 - smoothstep(1.0, 12.0 * uDpr, dispPx));
    int code = int(M2.w + 0.5);
    bool real = code >= 64; if (real) code -= 64;
    shape = code / 8;
    vec3 pin = provInk(code - shape * 8);
    node = (0.75 + 3.4 * sqrt(wgt)) * pow(zs, 0.5) * uDpr * pow(vp, 0.55);
    if (!real) {                                         // a generated stand-in: grey, smaller, no hand's colour
      pin = INK_GEN; node *= 0.72; bird *= 0.9;
      ink = INK_FLIGHT * mix(0.78, 1.08, uAurora);
    } else glow = uNight * land * (0.3 + 0.5 * sqrt(wgt));
    ink = mix(ink, pin, land);
    a *= mix(C5.y, 1.0, s);
  } else if (kind == 1) {
    // followers lend the flock its mass: as many as the arrangement asks for, never when landed
    bird *= 0.70;
    float edgeSoft = mix(1.0, 0.54, smoothstep(0.64, 1.0, length(H.zw)));
    a = 0.28 * float(uBody.z) * (1.0 + 0.38 * uAurora) * edgeSoft * (1.0 - s) * uDeco * C5.y * step(hh(seed * 5.1), C5.x);
  } else {
    int ia = int(H.x + 0.5), ib = int(H.y + 0.5);
    vec4 R = stream(ref, M2.w, H.z, uTime, stateOf(ia).xy, stateOf(ib).xy);
    vec4 P2 = texelFetch(uPair, ivec2(ref, 2), 0);
    float sentAu = uAurora * step(0.5, P2.y);
    float sa = settledOfNode(ia), sb = settledOfNode(ib);
    float env = mix(R.w, 1.0, sentAu);
    a = mix(0.62, 1.55, sentAu) * P2.x * env * smoothstep(0.0, 0.05, R.z) * (1.0 - smoothstep(0.95, 1.0, R.z)) * uDeco * (1.0 - sa) * (1.0 - sb);
    bird *= mix(0.66, 1.32, sentAu);
    ink = H.w > 7.5 ? INK_BRIDGE * 0.82 : INK_FLIGHT * mix(0.80, 1.25, sentAu);
    gild = mix(0.0, 2.9, sentAu) * (1.0 - sa) * (1.0 - sb);
    shape = sentAu > 0.5 ? 4 : 3;
  }
  ink *= mix(aerial * inkMul, vec3(1.0), land);
  // what came on this day catches the light
  a *= there; if (kind != 2) { gild += fresh * (kind == 0 ? 2.6 : 0.9) * (1.0 - s); bird *= 1.0 + 0.45 * fresh; node *= 1.0 + 0.35 * fresh; }
#ifdef MADE
  // an agent's composition (../../composed.js): the bird is painted, or gives light, instead of standing in the way of it
  int who = leader;
  vec2 here = (p - uCenter) * uZoom / (0.5 * uViewport.y), madeMove = vec2(0.0);
  float madeRim = length(H.zw), madeTurn = clamp(gEdge, 0.0, 1.0), madeSize = 1.0, madeLight = 0.0, madeSeen = 1.0;
  vec3 madeColour = vec3(0.75, 0.0, 0.0);
  MADE_BIRD
  if (kind == 0) madeSeen = max(madeSeen, 0.25);   // a thing can be faint, and is never gone
  if (i == uSel || i == uSel2) madeSeen = 1.0;   // what you have chosen is there, whatever the agent thinks of it
  ink = f_light(madeColour); bird *= madeSize; node *= mix(1.0, madeSize, 0.5); a *= madeSeen; if (kind == 1) a = min(1.0, a * 2.1);
  if (madeMove != vec2(0.0)) {   // within its flock, never out of it
    vec4 F0 = clu(c, 0); vec2 gone = p + madeMove * F0.z * (1.0 - s) - F0.xy;
    float far = length(gone), most = max(1.25 * F0.z, length(p - F0.xy)); if (far > most) gone *= most / far;
    p = F0.xy + gone;
  }
  glow = 0.0; gild = 0.0;
#endif
  if (uFocusOn > 0.5) a *= F.r < 0.3 ? 0.2 : 1.0;
  float ring = (i == uSel || i == uSel2) ? 1.0 : (i == uHov ? 0.55 : 0.0);
  if (kind == 0 && uFocusOn > 0.5) { if (ring > 0.9) node = max(node, 4.2 * uDpr); else if (F.r > 0.85) node = max(node, 3.0 * uDpr); }
#ifdef MADE
  if (ring > 0.9) ring = 0.0;   // hosted.js draws it, in an ink that can be seen
#endif
  float Rq = kind == 0 ? max(bird * 0.62, node + (ring > 0.0 || shape == 1 ? 7.5 * uDpr : 1.5)) + 1.0 : (kind == 2 ? bird * (shape == 4 ? 2.15 : 1.25) : bird * 0.62) + 1.0;
  if (glow > 0.001) Rq = max(Rq, (node * 0.75 + 0.8 * uDpr) * 3.2);
#ifdef MADE
  if (kind != 1 && madeLight > 0.05) Rq = max(Rq, mix(bird, node * 1.6, land) * 1.7 + 2.0);
#endif
  vec2 px = (p - uCenter) * uZoom;
  vec2 hv = uViewport * 0.5 + Rq;
  if (a < 0.003 || abs(px.x) > hv.x || abs(px.y) > hv.y) return;
  float rate = 6.5 + 3.5 * hh(seed * 3.3);
  float glide = smoothstep(-0.3, 0.6, sin(uTime * 0.45 + seed * 31.0));
  float flap = uDeco > 0.5 ? mix(0.8, 0.5 + 0.5 * sin(uTime * rate + seed * 40.0), glide) : 0.8;
  wAt = vec4(px, length(v) > 2.0 ? normalize(v) : vec2(0.0, 1.0));
  wSize = vec4(Rq, bird, node, float(shape * 2) + land); wInk = vec4(ink, a); wLook = vec4(flap, ring, glow, gild);
#ifdef MADE
  wLook.z = madeLight;
#endif
}`;

export const BIRD_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D wAt, wSize, wInk, wLook;   // FLIGHT_FS
uniform int uTexW;
uniform vec2 uViewport;
out vec2 vQ; out float vLand, vBird, vNode, vFlap, vA, vRing, vGlow, vGild; out vec3 vInk; flat out int vShape;
#ifdef MADE
out float vLight;
#endif
void main(){
  int i = gl_VertexID >> 2;
  ivec2 me = ivec2(i % uTexW, i / uTexW);
  vec4 S = texelFetch(wSize, me, 0);
  if (S.x <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec4 A = texelFetch(wAt, me, 0), K = texelFetch(wInk, me, 0), L = texelFetch(wLook, me, 0);
  vec2 local = (vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2.0 - 1.0) * S.x;
  vec2 px = A.xy + A.zw * local.x + vec2(-A.w, A.z) * local.y;
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
  vShape = int(S.w * 0.5); vLand = S.w - float(vShape * 2);
  vQ = local; vBird = S.y; vNode = S.z; vInk = K.rgb; vA = K.a; vFlap = L.x; vRing = L.y; vGlow = L.z; vGild = L.w;
#ifdef MADE
  vLight = L.z; vGlow = 0.0;
#endif
}`;

export const BIRD_FS = `#version 300 es
precision highp float;
in vec2 vQ; in float vLand, vBird, vNode, vFlap, vA, vRing, vGlow, vGild; in vec3 vInk; flat in int vShape;
uniform float uDpr;
#ifdef MADE
in float vLight;
#endif
out vec4 o;
float sdSeg(vec2 p, vec2 a, vec2 b, out float h){ vec2 pa = p - a, ba = b - a; h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
// a starling from below: short body, pointed triangular wings swept back, square tail
float birdSD(vec2 q, float flap){
  float h;
  float body = sdSeg(q, vec2(-0.42, 0.0), vec2(0.34, 0.0), h) - mix(0.06, 0.12, sin(h * 3.14159));
  float span = 1.0 * (0.42 + 0.58 * flap);
  vec2 w = vec2(q.x, abs(q.y));
  float wing = sdSeg(w, vec2(0.08, 0.0), vec2(-0.20 - 0.16 * (1.0 - flap), span), h) - mix(0.17, 0.02, h);
  float tail = sdSeg(w, vec2(-0.36, 0.0), vec2(-0.56, 0.07), h) - 0.045;
  return min(min(body, wing), tail);
}
void main(){
  float R = vBird * 0.5;
  float cb;
  if (vShape == 3) {
    // a crossing bird, drawn with a subtle motion wisp so streams read as gossamer threads rather than heavy dashes
    float h; float sd = sdSeg(vQ, vec2(-1.45 * R, 0.0), vec2(0.55 * R, 0.0), h) - mix(0.08, 0.28, h) * R - 0.28;
    cb = clamp(0.5 - sd, 0.0, 1.0) * mix(0.28, 1.0, h);
  } else if (vShape == 4) {
    // an agent-sent luminous crossing bird under aurora: pointed bird silhouette with a delicate starlight wake
    float bsd = birdSD(vQ / max(R * 0.95, 0.1), vFlap) * (R * 0.95);
    float bCov = clamp(0.5 - bsd, 0.0, 1.0);
    float h; float wsd = sdSeg(vQ, vec2(-2.0 * R, 0.0), vec2(0.45 * R, 0.0), h) - mix(0.05, 0.18, h) * R - 0.16;
    float wCov = clamp(0.5 - wsd, 0.0, 1.0) * mix(0.24, 0.88, h);
    cb = max(bCov, wCov);
  } else {
    // below ~4 px a silhouette is meaningless: same ink as a soft gaussian blob
    float area = 0.33 * vBird * vBird;
    float s2 = max(area / (6.2832 * 0.8), 0.18);
    vec2 qb = vQ * vec2(1.35, 0.85);
    float blob = 0.8 * exp(-dot(qb, qb) / (2.0 * s2));
    cb = blob;
    if (vBird > 3.5) { float sd = birdSD(vQ / max(R, 0.1), vFlap) * R; cb = mix(blob, clamp(0.5 - sd, 0.0, 1.0), smoothstep(3.5, 6.0, vBird)); }
  }
  float d = length(vQ);
  float disc = clamp(vNode - d + 0.5, 0.0, 1.0);
  float cn = disc;
  if (vShape == 2) { float rw = max(1.0, vNode * 0.3); cn = clamp(rw * 0.5 + 0.5 - abs(d - (vNode - rw * 0.5)), 0.0, 1.0); }
  else if (vShape == 1) cn = max(disc, 0.6 * clamp(1.0 - abs(d - (vNode + 2.6 * uDpr)) / uDpr, 0.0, 1.0));
  float cov = mix(cb, cn, vLand);
  if (vRing > 0.0) { float rr = vNode + 5.5 * uDpr; cov = max(cov, vRing * vLand * clamp(1.0 - abs(d - rr) / (0.75 * uDpr), 0.0, 1.0)); }
#ifdef MADE
  float lamp = mix(vBird, vNode * 1.6, vLand) * 0.62, halo = vLight * exp(-d * d / (lamp * lamp)) * smoothstep(1.7, 1.2, d / max(mix(vBird, vNode * 1.6, vLand), 1.0));
  if (cov * vA < 0.002 && halo * vA < 0.002) discard;
  o = vec4(vInk * vA * (cov * (1.0 + vLight) + halo * 0.4), cov * vA * (1.0 - 0.8 * clamp(vLight, 0.0, 1.0)));
  return;
#endif
  // a real record, landed, after dark: a faint window of light (alpha carries emission)
  float glow = vGlow * exp(-d * d / (2.0 * pow(vNode * 0.75 + 0.8 * uDpr, 2.0)));
  // gilded: warm catchlight on the sunward leading edge of individual turning birds
  float edgeLit = mix(0.45, 1.45, smoothstep(-0.35, 0.45, (vQ.x + vQ.y * 0.45) / max(R, 1.0)));
  float gildE = vGild * cb * edgeLit * 0.68;
  if (cov * vA < 0.002 && glow < 0.002 && gildE * vA < 0.002) discard;
  o = vec4(vInk * cov * vA, glow + gildE * vA);
}`;

// ---------------------------------------------------------------------------------------------
// Single relations. level: 0 inside one roost, 1 between roosts of a flock, 2 between flocks.
// Inside a roost they are drawn once landed; across roosts and flocks only when both ends are in
// view (otherwise the bundle carries them), or when they belong to the hovered / selected bird.
export const EDGE_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aTS;
layout(location=1) in uvec2 aEnds;
layout(location=2) in vec4 aStyle;     // kind, provenance, confidence, level
layout(location=3) in float aSpoke;    // 1 for ordinary edges, finer for the spokes of a big hub
layout(location=4) in float aSel;      // 1: one of the (at most ~40) relations drawn for the focused bird
layout(location=5) in float aCame;     // when it came
uniform sampler2D uState, uHome, uMeta, uMeta2, uFocus;
uniform int uTexW, uNTexW;
uniform vec2 uCenter, uViewport;
uniform float uZoom, uDpr, uRoostG, uNearG, uBridgeG, uFocusOn;
out float vAcross, vHw, vT, vLen, vConf, vA; out vec3 vInk; flat out int vKind;
#ifdef MADE
flat out vec4 vTie;
${TIES}
#endif
${COMMON}
${INKS}
float landed(int i, out vec2 p){
  ivec2 tc = ivec2(i % uTexW, i / uTexW);
  vec4 S = texelFetch(uState, tc, 0), H = texelFetch(uHome, tc, 0), M = texelFetch(uMeta, tc, 0), M2 = texelFetch(uMeta2, tc, 0);
  vec4 F = texelFetch(uFocus, ivec2(i % uNTexW, i / uNTexW), 0);
  p = S.xy;
  float s = max(settleOf(clu(int(M.x + 0.5), 7).x, M2.x), F.g);
  // a relation is drawn only between birds that have landed on their true positions
  return step(0.999, s) * (1.0 - smoothstep(0.5, 2.0, length(S.xy - H.xy) * uZoom));
}
void main(){
  int ia = int(aEnds.x), ib = int(aEnds.y);
  vec2 PA, PB;
  float la = landed(ia, PA), lb = landed(ib, PB);
  int kind = int(aStyle.x + 0.5), prov = int(aStyle.y + 0.5), level = int(aStyle.w + 0.5);
  vec2 A = (PA - uCenter) * uZoom, B = (PB - uCenter) * uZoom;
  vec2 hv0 = uViewport * 0.5;
  float inView = step(abs(A.x), hv0.x) * step(abs(A.y), hv0.y) * step(abs(B.x), hv0.x) * step(abs(B.y), hv0.y);
  float g = level == 0 ? uRoostG * aSpoke : uNearG * inView * mix(aSpoke, 1.0, 0.5);
  if (kind == 8) g = uBridgeG * inView;
  float w = (kind == 8 ? 1.6 : kind == 1 ? 1.25 : 0.9) * uDpr;
  if (uFocusOn > 0.5) {
    bool inc = aSel > 0.5;
    g = inc ? 1.0 : g * 0.08;
    if (inc) w *= aSel > 1.5 ? 2.0 : 1.4;
    if (aSel > 1.5) w = max(w, 1.8 * uDpr);
  }
  float a = la * lb * g, has = uBack > 1e8 ? 1.0 : hasCome(aCame, uBack);
  if (a < 0.003 || has <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 lo = min(A, B), hi = max(A, B), hv = hv0 + 60.0;
  if (hi.x < -hv.x || lo.x > hv.x || hi.y < -hv.y || lo.y > hv.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 AB = B - A; float len = length(AB);
  vec2 perp = len > 1e-4 ? vec2(-AB.y, AB.x) / len : vec2(0.0, 1.0);
  vec2 C = 0.5 * (A + B) + perp * len * (kind == 8 ? 0.2 : level == 2 ? 0.08 : 0.0);
  float t = aTS.x * has, it = 1.0 - t;
  vec2 p = it * it * A + 2.0 * it * t * C + t * t * B;
  vec2 tg = 2.0 * it * (C - A) + 2.0 * t * (B - C); float tl = length(tg);
  vec2 n = tl > 1e-5 ? vec2(-tg.y, tg.x) / tl : perp;
  float fade = min(1.0, w); w = max(w, 1.0);
  float hw = 0.5 * w;
  // room across the line for its texture: a double rule, ticks, beads
  float room = (kind == 0 || kind == 4 || kind == 2) ? 2.6 * uDpr : 1.0;
  p += n * aTS.y * (hw + room);
  vAcross = aTS.y * (hw + room); vHw = hw; vT = t; vLen = len * (kind == 8 ? 1.1 : 1.0); vConf = aStyle.z; vKind = kind;
  float diag = length(uViewport);
  // across roosts and flocks a single relation is drawn only while it is short on screen: it joins
  // neighbours; longer ties are carried by the bands (and always by the selected bird's own lines)
  if (uFocusOn > 0.5 && aSel > 1.5) ;
  else if (level >= 1 && !(uFocusOn > 0.5 && aSel > 0.5)) a *= 1.0 - smoothstep(0.16 * diag, 0.3 * diag, len);
  else a *= 1.0 - smoothstep(0.75 * diag, 1.6 * diag, len);
  vA = a * fade;
  vInk = kind == 8 ? INK_BRIDGE : provInk(prov) * (aSel > 1.5 ? 1.0 : 0.8);
#ifdef MADE
  vTie = tieOf(0.3, prov > 1);
#endif
  gl_Position = vec4(p * 2.0 / uViewport, 0.0, 1.0);
}`;

// kind as line texture: contains = double rule, wrote = heavier rule, annotates = beaded,
// echoes = plain hairline, cites = ticked, recalls = long dashes, drafts = dash-dot,
// inferred = dotted (the less sure the agent, the sparser), bridges = vermilion arc
export const EDGE_FS = `#version 300 es
precision highp float;
in float vAcross, vHw, vT, vLen, vConf, vA; in vec3 vInk; flat in int vKind;
uniform float uDpr;
out vec4 o;
#ifdef MADE
flat in vec4 vTie;
#endif
float line(float x, float hw){ return clamp(hw + 0.5 - abs(x), 0.0, 1.0); }
void main(){
  float s = vT * vLen / uDpr, x = vAcross / uDpr, hw = vHw / uDpr;
  float a = line(x, hw);
  if (vKind == 0) {                                               // contains: a double rule
    a = max(line(x - 1.1, 0.32), line(x + 1.1, 0.32));
  } else if (vKind == 2) {                                        // annotates: beaded
    float m = abs(fract(s / 7.0) - 0.5) * 7.0;
    a = max(a * 0.8, clamp(1.6 - length(vec2(m, x)), 0.0, 1.0));
  } else if (vKind == 4) {                                        // cites: ticked
    float m = abs(fract(s / 8.0) - 0.5) * 8.0;
    a = max(a, clamp(0.9 - m, 0.0, 1.0) * step(abs(x), 2.4));
  } else if (vKind == 5) {                                        // recalls: long dashes
    a *= step(fract(s / 13.0), 0.7);
  } else if (vKind == 6) {                                        // drafts: dash-dot
    float f = fract(s / 14.0);
    a *= step(f, 0.5) + step(0.68, f) * step(f, 0.78);
  } else if (vKind == 7 || (vKind == 8 && vConf < 0.999)) {       // an agent's inference: dotted
    float period = mix(10.0, 3.4, clamp(vConf, 0.0, 1.0));
    float dd = abs(fract(s / period) - 0.5) * period;
    a *= 1.0 - smoothstep(0.7, 1.3, dd);
    a *= mix(0.55, 1.0, vConf);
  }
  if (a * vA < 0.002) discard;
#ifdef MADE
  o = vec4(vTie.rgb, 1.0) * a * vA * vTie.a; return;
#endif
  o = vec4(vInk * a * vA, 0.0);
}`;

// ---------------------------------------------------------------------------------------------
// Bundles: all the relations between two roosts (level 0) or two flocks (level 1), as one tapered
// band whose width grows with their number. Drawn only when both ends have landed.
export const BUNDLE_VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aTS;
layout(location=1) in vec4 aAB;        // home centroids of the two groups
layout(location=2) in vec4 aInfo;      // count, radius a, radius b, level
layout(location=3) in vec4 aClu;       // their flocks, how strong it is, and whether most of it is an agent's
uniform vec2 uCenter, uViewport;
uniform float uZoom, uDpr, uG0, uG1, uFocusOn, uWScale;
out float vAcross, vHw, vA;
#ifdef MADE
flat out vec4 vTie;
${TIES}
#endif
${COMMON}
void main(){
  int ca = int(aClu.x + 0.5), cb = int(aClu.y + 0.5);
  float la = step(0.999, clu(ca, 7).x), lb = step(0.999, clu(cb, 7).x);
  float g = aInfo.w < 0.5 ? uG0 : uG1;
  float a = min(aInfo.x, 1.0) * la * lb * g * (uFocusOn > 0.5 ? 0.3 : 1.0);
  vec2 PA = aAB.xy, PB = aAB.zw, D = PB - PA; float Lw = length(D);
  if (a < 0.003 || Lw < 1e-3) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 dw = D / Lw;
  float ra = min(aInfo.y * 0.92, Lw * 0.35), rb = min(aInfo.z * 0.92, Lw * 0.35);
  vec2 A = (PA + dw * ra - uCenter) * uZoom, B = (PB - dw * rb - uCenter) * uZoom;
  vec2 lo = min(A, B), hi = max(A, B), hv = uViewport * 0.5 + 80.0;
  if (hi.x < -hv.x || lo.x > hv.x || hi.y < -hv.y || lo.y > hv.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 AB = B - A; float len = length(AB);
  vec2 perp = len > 1e-4 ? vec2(-AB.y, AB.x) / len : vec2(0.0, 1.0);
  vec2 C = 0.5 * (A + B) + perp * len * 0.10;
  // a band is drawn only where at least one of its ends is on screen, and long bands fade:
  // no lines that merely cross the view from somewhere to somewhere else
  vec2 h0 = uViewport * 0.5;
  float inA = step(abs(A.x), h0.x) * step(abs(A.y), h0.y), inB = step(abs(B.x), h0.x) * step(abs(B.y), h0.y);
  a *= max(inA, inB) * (1.0 - smoothstep(0.8, 1.5, len / length(uViewport)));
  if (aInfo.w < 0.5) a *= step(2.5, aInfo.x);
  if (a < 0.003) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t = aTS.x, it = 1.0 - t;
  vec2 p = it * it * A + 2.0 * it * t * C + t * t * B;
  vec2 tg = 2.0 * it * (C - A) + 2.0 * t * (B - C); float tl = length(tg);
  vec2 n = tl > 1e-5 ? vec2(-tg.y, tg.x) / tl : perp;
  float wpx = clamp(0.55 + aInfo.x * uWScale, 0.7, 16.0) * uDpr;
  float hw = 0.5 * wpx * (0.45 + 0.55 * sin(3.14159 * t));
  p += n * aTS.y * (hw + 1.0);
  vAcross = aTS.y * (hw + 1.0); vHw = hw; vA = a;
#ifdef MADE
  vTie = tieOf(aClu.z, aClu.w > 0.5);
#endif
  gl_Position = vec4(p * 2.0 / uViewport, 0.0, 1.0);
}`;

export const BUNDLE_FS = `#version 300 es
precision highp float;
in float vAcross, vHw, vA;
#ifdef MADE
flat in vec4 vTie;
#endif
out vec4 o;
void main(){
  float a = clamp(vHw + 0.5 - abs(vAcross), 0.0, 1.0);
  // a band of fine parallel strokes, not a solid bar: many relations, drawn together
  float k = 1.0 - 0.35 * step(1.6, vHw) * smoothstep(0.25, 0.5, abs(fract(vAcross / 1.7) - 0.5));
  if (a * vA < 0.002) discard;
#ifdef MADE
  o = vec4(vTie.rgb, 1.0) * a * k * vA * vTie.a; return;
#endif
  o = vec4(vec3(1.55, 1.58, 1.52) * a * k * vA, 0.0);
}`;

// ---------------------------------------------------------------------------------------------
// Physical twilight: single-scattering Rayleigh + Mie with ozone absorption and Earth's shadow.
// Rendered at low resolution in linear radiance.
export const SKY_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform vec3 uSun, uFwd, uRight, uUp;
uniform float uTanH, uAspect, uExposure;
const float RE = 6360.0, RA = 6420.0;                                     // km
const vec3 BR = vec3(5.802e-3, 13.558e-3, 33.1e-3);                     // per km
const vec3 BM = vec3(3.996e-3), BME = vec3(4.44e-3);
const vec3 BO = vec3(0.650e-3, 1.881e-3, 0.085e-3);
const float HR = 8.0, HM = 1.2;
vec2 rs(vec3 ro, vec3 rd, float r){ float b = dot(ro, rd), c = dot(ro, ro) - r * r, d = b * b - c; if (d < 0.0) return vec2(1e9, -1e9); d = sqrt(d); return vec2(-b - d, -b + d); }
vec3 dens(float h){ return vec3(exp(-h / HR), exp(-h / HM), max(0.0, 1.0 - abs(h - 25.0) / 15.0)); }
float hs(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main(){
  vec2 s = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uFwd + uRight * s.x * uTanH * uAspect + uUp * s.y * uTanH);
  vec3 rd0 = rd;
  rd.y = max(rd.y, 0.004); rd = normalize(rd);                           // below the horizon: the land (in the composite)
  vec3 ro = vec3(0.0, RE + 0.04, 0.0);
  float tmax = rs(ro, rd, RA).y;
  const int NS = 18;
  float ds = tmax / float(NS);
  vec3 od = vec3(0.0), sumR = vec3(0.0), sumM = vec3(0.0);
  for (int i = 0; i < NS; i++) {
    vec3 p = ro + rd * (float(i) + 0.5) * ds;
    float h = max(length(p) - RE, 0.0);
    vec3 d = dens(h) * ds;
    od += d;
    vec2 eh = rs(p, uSun, RE);
    if (eh.x > 0.0 && eh.x < 1e8) continue;                              // in the Earth's shadow
    float tl = rs(p, uSun, RA).y;
    const int NL = 6;
    float dl = tl / float(NL);
    vec3 odl = vec3(0.0);
    for (int j = 0; j < NL; j++) { vec3 q = p + uSun * (float(j) + 0.5) * dl; odl += dens(max(length(q) - RE, 0.0)) * dl; }
    vec3 tau = BR * (od.x + odl.x) + BME * (od.y + odl.y) + BO * (od.z + odl.z);
    vec3 att = exp(-tau);
    sumR += att * d.x; sumM += att * d.y;
  }
  float mu = dot(rd, uSun);
  float pr = 3.0 / (16.0 * 3.14159) * (1.0 + mu * mu);
  float g = 0.76;
  float pm = 3.0 / (8.0 * 3.14159) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 L = 20.0 * (sumR * BR * pr + sumM * BM * pm);
  // crude multiple scattering: a little of the zenith colour everywhere, so deep twilight is not black
  L += vec3(0.0022, 0.0034, 0.0062) * 20.0 * 0.06;
  o = vec4(L * uExposure, 1.0);
}`;

export const COMPOSITE_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSky, uAbs;
uniform highp int uOne;   // always 1 (../../programs.js)
uniform float uTime, uGrain, uFlat, uNight, uCloud, uHaze, uWind, uWater, uGlint, uLights, uMist, uAurora, uEmber;
uniform vec2 uRes;
uniform vec3 uWB, uSun, uSkyTop, uSkyLow, uCloudWarm, uWaterDeep, uGlintCol;
uniform vec3 uFwd, uRight, uUp;
uniform float uTanH, uAspect;
#ifdef MADE
MADE_TOOLS
uniform sampler2D uClu; uniform int uFlocks; uniform vec4 uCam;   // the camera: where it is, half as high as the picture is, and how wide against that
#endif
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float gh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hn(float x){ return fract(sin(x * 127.1) * 43758.5453); }
float vn1(float x){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hn(i), hn(i + 1.0), f); }
float fbm1(float x){ return 0.5 * vn1(x) + 0.27 * vn1(x * 2.13 + 5.0) + 0.14 * vn1(x * 4.7 + 11.0) + 0.06 * vn1(x * 9.9 + 3.0) + 0.03 * vn1(x * 21.0); }
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float fbm2(vec2 p){ float s = 0.0, a = 0.5; for (int k = 0; k < 5 * uOne; k++) { s += a * vn2(p); p = p * 2.03 + vec2(17.1, 5.3); a *= 0.5; } return s; }
vec2 uvOf(vec3 rd){ float f = dot(rd, uFwd); return vec2(dot(rd, uRight) / (f * uTanH * uAspect), dot(rd, uUp) / (f * uTanH)) * 0.5 + 0.5; }
// the sky above the water for any ray at or above the horizon: twilight scattering, crepuscular fan, aurora curtains, layered clouds, sea-haar & three distant hill ridges
vec3 skyLand(vec3 rd, float pxEl, out float landM){
  vec3 sky = texture(uSky, clamp(uvOf(rd), vec2(0.0), vec2(1.0))).rgb * uWB;
  float el = asin(clamp(rd.y, -1.0, 1.0)), az = atan(rd.x, -rd.z);
  // atmospheric grading by elevation & solar azimuth: molten low horizon grading into deep twilight zenith
  float hBand = smoothstep(0.0, 0.38, rd.y);
  sky *= mix(uSkyLow, uSkyTop, hBand);
  float toSun = 0.5 + 0.5 * dot(normalize(rd.xz), normalize(uSun.xz));
  float sunVis = clamp(1.0 + uSun.y * 6.5, 0.0, 1.0);
  float sunFan = pow(toSun, 4.2) * exp(-max(rd.y, 0.0) * 6.0) * sunVis;
  sky += uCloudWarm * sunFan * (0.34 + 0.18 * uGlint) * (1.0 - uMist * 0.55);
  // the last of the day: an ember line along the hills, and slate blue standing over it, as light as the sky was there
  if (uEmber > 0.0) {
    float up = smoothstep(0.0, 0.075, rd.y);
    vec3 slate = mix(vec3(0.64, 0.95, 1.58), vec3(0.48, 0.92, 1.86), smoothstep(0.06, 0.42, rd.y));
    sky = mix(sky, dot(sky, vec3(0.28, 0.52, 0.20)) * slate * (1.0 + 0.05 * up), up * 0.9 * uEmber);
    sky += uCloudWarm * exp(-max(rd.y, 0.0) * 60.0) * (0.35 + 0.65 * toSun * toSun) * 0.45 * uEmber;
  }
  // subtle physical crepuscular dusk rays fanning upward from behind the western hills
  if (sunVis > 0.08 && uCloud > 0.12 && uMist < 0.7 && rd.y > 0.0) {
    vec2 sunTan = vec2(-uSun.z, uSun.x);
    float rAng = atan(rd.y + 0.032, dot(rd.xz, normalize(sunTan)) + 0.001);
    float rayPat = 0.5 + 0.5 * sin(rAng * 13.0 + fbm1(rAng * 2.8 + 1.3) * 3.6);
    float rays = pow(rayPat, 2.0) * pow(toSun, 2.8) * exp(-rd.y * 4.4) * smoothstep(0.0, 0.04, rd.y);
    sky += uCloudWarm * rays * sunVis * uCloud * (1.0 - uMist) * 0.24 * (1.0 - smoothstep(0.1, 0.4, uNight));   // the sun is too low for them
  }
  // crisp starfield in deep twilight / night / aurora high overhead
  if (uNight > 0.22 && rd.y > 0.05) {
    vec2 sp = vec2(az * 200.0, el * 200.0);
    vec2 si = floor(sp), sf = fract(sp) - 0.5;
    float sv = h2(si);
    float star = step(0.991, sv) * exp(-dot(sf, sf) * 28.0) * smoothstep(0.05, 0.28, rd.y);
    float tw = 0.78 + 0.22 * sin(uTime * (1.8 + 3.0 * hn(sv * 91.0)) + sv * 100.0);
    vec3 sCol = mix(vec3(0.84, 0.90, 1.0), vec3(1.0, 0.92, 0.80), step(0.9965, sv));
    sky += sCol * star * tw * (uNight - 0.22) * (0.90 + 0.65 * uAurora) * (1.0 - uCloud * 0.65);
  }
  // northern lights (aurora borealis): sculpted emerald-jade & violet curtains sitting cleanly behind dense dark flocks
  if (uAurora > 0.01 && rd.y > 0.015) {
    float tA = uTime * 0.055;
    vec2 ap = vec2(az * 1.75, rd.y);
    float fold1 = fbm2(vec2(ap.x * 1.55 + tA, 0.4 + tA * 0.3));
    float fold2 = fbm2(vec2(ap.x * 2.45 - tA * 0.85 + 4.2, 1.7 - tA * 0.25));
    // two sinuous atmospheric curtains arcing across the northern sky
    float arch1 = 0.14 + 0.12 * sin(az * 1.85 + 0.65) + (fold1 - 0.5) * 0.15;
    float arch2 = 0.27 + 0.10 * cos(az * 2.25 - 0.90) + (fold2 - 0.5) * 0.14;
    float d1 = rd.y - arch1;
    float d2 = rd.y - arch2;
    float rays1 = 0.34 + 0.66 * pow(vn1(az * 34.0 + fold1 * 7.5 + tA * 2.8), 1.35);
    float rays2 = 0.32 + 0.68 * pow(vn1(az * 44.0 - fold2 * 8.0 - tA * 2.2 + 9.0), 1.35);
    // crisp glowing lower curtain edge tapering into gossamer vertical light shafts (restrained so ink-black flocks dominate)
    float c1 = smoothstep(-0.018, 0.022, d1) * exp(-max(d1, 0.0) * 8.4) * rays1;
    float c2 = smoothstep(-0.022, 0.026, d2) * exp(-max(d2, 0.0) * 7.4) * rays2 * 0.68;
    vec3 col1 = mix(vec3(0.08, 0.92, 0.54), vec3(0.12, 0.64, 0.86), smoothstep(0.0, 0.12, d1));
    col1 = mix(col1, vec3(0.56, 0.24, 0.84), smoothstep(0.10, 0.26, d1));
    vec3 col2 = mix(vec3(0.14, 0.82, 0.66), vec3(0.62, 0.28, 0.88), smoothstep(0.02, 0.20, d2));
    float horizMask = smoothstep(0.015, 0.075, rd.y) * (1.0 - 0.30 * smoothstep(0.45, 0.85, rd.y));
    float cloudOccl = 1.0 - 0.45 * uCloud;
    // luminous northern twilight airglow floor across the sky so near-black flocks silhouette clearly everywhere, even outside the curtains
    vec3 airBase = mix(vec3(0.075, 0.165, 0.215), vec3(0.055, 0.082, 0.175), smoothstep(0.02, 0.45, rd.y));
    sky += airBase * smoothstep(0.0, 0.03, rd.y) * uAurora;
    sky += (col1 * c1 * 0.46 + col2 * c2 * 0.34) * uAurora * horizMask * cloudOccl;
  }
  // two-layer twilight clouds: windswept cirrus + 3-D directionally backlit stratocumulus banks
  if (uCloud > 0.001 && rd.y > 0.0) {
    vec2 cp = rd.xz / max(rd.y + 0.042, 0.060) * 0.95;
    vec2 w = vec2(uTime * 0.0042 * (0.25 + uWind), 0.0);
    // layer 1: high delicate cirrus streaks catching sunset / frost light
    float cWarp = fbm2(cp * vec2(0.30, 1.05) + w * 0.6);
    float cN = fbm2(cp * vec2(0.44, 2.35) + vec2(cWarp * 0.95, -cWarp * 0.45) + w * 0.85);
    float cirTh = 0.62 - uCloud * 0.24;
    float cir = smoothstep(cirTh, cirTh + 0.24, cN) * smoothstep(0.04, 0.20, rd.y) * (1.0 - 0.40 * smoothstep(0.42, 0.85, rd.y));
    float litHi = clamp(1.0 + uSun.y * 7.0, 0.06, 1.0) * mix(0.30, 1.0, pow(toSun, 2.0));
    vec3 cirCol = mix(sky * vec3(0.80, 0.84, 1.08), uCloudWarm * max(max(sky.r, sky.g), 0.04) * 1.56, litHi * 0.82);
    sky = mix(sky, cirCol, cir * (0.38 + 0.28 * uCloud) * (1.0 - uMist * 0.55));
    // layer 2: sculpted stratocumulus & altocumulus banks with richer slate shadow bellies & molten sun-edge rims
    vec2 scP = cp * vec2(0.46, 1.28) + w;
    float n = fbm2(scP) * 0.70 + 0.30 * fbm2(cp * vec2(1.45, 3.1) - w * 1.7 + vec2(cWarp * 0.50, 0.0));
    vec2 sunStep = normalize(uSun.xz) * 0.16;
    float nSun = fbm2(scP + sunStep * vec2(0.46, 1.28)) * 0.70 + 0.30 * fbm2((cp + sunStep) * vec2(1.45, 3.1) - w * 1.7);
    float th = 0.65 - uCloud * 0.42;
    float cov = smoothstep(th, th + 0.20, n) * smoothstep(0.025, 0.13, rd.y) * (1.0 - 0.52 * smoothstep(0.32, 0.76, rd.y));
    float rimEdge = smoothstep(th, th + 0.09, n) * (1.0 - smoothstep(th + 0.08, th + 0.22, n));
    float sunSlope = clamp((n - nSun) * 4.4 + 0.30, 0.0, 1.0);
    float lit = clamp(1.0 + uSun.y * 8.0, 0.0, 1.0) * mix(0.20, 1.0, pow(toSun, 2.2)) * (1.0 - smoothstep(0.07, 0.46, rd.y) * 0.52);
    vec3 under = vec3(dot(sky, vec3(0.24, 0.44, 0.32))) * vec3(0.30, 0.32, 0.52) * (1.0 - 0.22 * uCloud);
    vec3 glowc = uCloudWarm * max(max(sky.r, sky.g), 0.030) * (1.85 + 1.25 * rimEdge);
    float litMix = clamp(lit * (0.38 + 0.80 * sunSlope) + rimEdge * lit * 0.78, 0.0, 1.0);
    sky = mix(sky, mix(under, glowc, litMix), cov * 0.90 * (1.0 - uMist * 0.55));
  }
  // sea-haar: luminous pearl-silver coastal fog rolling across the lower sky
  vec3 mistCol = mix(vec3(0.76, 0.79, 0.81), uSkyLow * 0.82, 0.45) * max(0.35, dot(sky, vec3(0.30, 0.50, 0.20)) * 1.15);
  if (uMist > 0.01) {
    float mBank = fbm2(vec2(az * 2.6 + uTime * 0.012, el * 22.0 + 3.1));
    float mVeil = exp(-max(rd.y, 0.0) * mix(16.0, 4.0, uMist)) * (0.68 + 0.32 * mBank) * uMist;
    sky = mix(sky, mistCol, clamp(mVeil * 0.78, 0.0, 0.82));
  }
  float pxE = pxEl;
  // three receding hill ridges: distant misty ridge, middle slate hills, dark near pine-shore
  float hLomond = radians(0.45 + 2.75 * pow(fbm1(az * 3.1 + 1.4), 2.2));
  float hFar = radians(0.22 + 1.78 * pow(fbm1(az * 4.6 + 5.2), 2.3));
  float hNear = radians(0.05 + 0.54 * pow(fbm1(az * 11.5 + 9.0), 1.8));
  float mLom = smoothstep(-pxE, pxE, hLomond - el);
  float mFar = smoothstep(-pxE, pxE, hFar - el);
  float mNear = smoothstep(-pxE, pxE, hNear - el);
  vec3 haze = vec3(dot(sky, vec3(0.32, 0.50, 0.18))) * vec3(0.82, 0.80, 0.96);
  vec3 lomCol = mix(sky, haze, 0.58 - 0.18 * uHaze) * (0.44 - 0.08 * uHaze);
  vec3 farCol = mix(sky, haze, 0.44 - 0.18 * uHaze) * (0.24 - 0.06 * uHaze);
  vec3 nearCol = haze * 0.055 + vec3(0.0016, 0.0020, 0.0038);
  // in sea-haar, distant ridges dissolve softly like sumi-e ink washes
  if (uMist > 0.01) {
    lomCol = mix(lomCol, mistCol * 0.88, uMist * 0.78);
    farCol = mix(farCol, mistCol * 0.68, uMist * 0.64);
    nearCol = mix(nearCol, mistCol * 0.34, uMist * 0.48);
  }
  vec3 land = lomCol;
  land = mix(land, farCol, mFar);
  land = mix(land, nearCol, mNear);
  // subtle coastal mist hugging the valley between the near shore and far hills
  float bayMist = smoothstep(0.020, 0.0, abs(el - hNear)) * (1.0 - mNear) * (0.16 + 0.24 * uHaze + 0.38 * uMist) * (1.0 - uNight * 0.60);
  sky = mix(sky, mix(haze, mix(uCloudWarm * 0.65, mistCol, uMist), 0.38), clamp(bayMist, 0.0, 0.85));
  // twinkling distant harbour & shore lights + quiet headland lighthouse pulse as dusk deepens
  float lightGate = max(uNight, uLights);
  if (lightGate > 0.01) {
    float cell = floor(az * 860.0);
    float tw = 0.72 + 0.28 * sin(uTime * (1.4 + 2.0 * hn(cell * 3.1)) + cell * 19.0);
    float lights = step(0.9955, hn(cell)) * mNear * smoothstep(0.0, 1.5 * pxE, hNear - el) * (1.0 - smoothstep(3.5 * pxE, 8.0 * pxE, hNear - el));
    land += vec3(1.0, 0.75, 0.42) * lights * lightGate * tw * 0.88 * (1.0 - uMist * 0.55);
    // distant headland beacon: one tiny warm periodic gleam on the eastern ridge
    float bAz = az - 0.145;
    float bEl = el - hNear * 0.78;
    float bPulse = pow(max(0.0, sin(uTime * 0.95)), 12.0);
    float beacon = exp(-(bAz * bAz * 520000.0 + bEl * bEl * 520000.0)) * mNear * (0.25 + 0.75 * bPulse);
    land += vec3(1.0, 0.86, 0.58) * beacon * lightGate * 1.15 * (1.0 - uMist * 0.5);
  }
  landM = max(mLom, max(mFar, mNear));
  return mix(sky, land, landM);
}
void main(){
  vec2 s = vUv * 2.0 - 1.0;
  vec3 rd = normalize(uFwd + uRight * s.x * uTanH * uAspect + uUp * s.y * uTanH);
  float pxEl = 1.6 * uTanH / uRes.y;
  float lm;
  vec3 scene;
  vec4 Ab = texture(uAbs, vUv);
  vec3 T = exp(-Ab.rgb);
  float emis = Ab.a;
  // the water is a deep, luminous rippled mirror of the twilight sky, aurora, clouds, shore, sun-path and flocks: both
  // look at the sky along one ray, in one place, so that it is compiled once
  bool water = rd.y < 0.0 && uWater >= 0.5;
  vec3 ray = rd; if (uWater < 0.5) ray.y = max(ray.y, 0.0);
  float hUv = 0.5, wFrac = 0.0, fineRipple = 0.0; vec2 g = vec2(0.0);
  if (water) {
    hUv = clamp(uvOf(normalize(vec3(rd.x, 0.0, rd.z))).y, 0.02, 0.95);
    wFrac = clamp((hUv - vUv.y) / max(hUv, 0.01), 0.0, 1.0);
    float dn = 1.0 / max(-rd.y, 0.004);
    vec2 wp = rd.xz * dn;
    float t = uTime * (0.20 + 0.64 * uWind);
    // anisotropic horizontal wavelets + swell
    g = vec2(fbm2(wp * vec2(0.65, 3.4) + vec2(t * 0.22, t)) - 0.5,
                  fbm2(wp * vec2(1.10, 4.8) - vec2(0.0, t * 0.74) + 9.0) - 0.5);
    fineRipple = vn2(wp * vec2(2.8, 15.0) + vec2(t * 0.42, -t * 1.15)) - 0.5;
    float rough = 0.007 + 0.023 * uWind;
    // sweep reflected elevation higher across the water band so clouds, aurora & dusk zenith mirror cleanly
    float reflY = mix(-rd.y, -rd.y * 2.55 + 0.028 * wFrac, smoothstep(0.0, 0.62, wFrac));
    ray = normalize(vec3(rd.x + g.x * rough * 2.1, reflY + (abs(g.y) + abs(fineRipple) * 0.35) * rough * 1.4, rd.z));
  }
#ifdef MADE
  // an agent's composition (../../composed.js): its own sky, and the water mirrors it
  float line0 = uvOf(normalize(vec3(rd.x, 0.0, rd.z))).y * 2.0 - 1.0; if (uWater < 0.5) line0 = -2.0;
  vec2 here = vec2(s.x * uAspect, s.y); float madeWater = water ? 1.0 : 0.0, below = line0 - here.y;
  vec2 seen = here;
  if (water) here = vec2(here.x + (g.x * 0.10 + fineRipple * 0.02) * (0.4 + wFrac), line0 + below * 1.15 + abs(g.y) * 0.10 * (0.3 + wFrac));
  float madeHigh = clamp((here.y - line0) / (1.0 - line0), 0.0, 1.0), madeHills = 0.0;
#ifdef USES_HILLS
  { vec3 r2 = normalize(uFwd + uRight * (here.x / uAspect) * uTanH * uAspect + uUp * here.y * uTanH); float el = asin(clamp(r2.y, -1.0, 1.0)), az = atan(r2.x, -r2.z), pe = pxEl * (water ? 2.4 : 1.0);
    float h1 = radians(0.45 + 2.75 * pow(fbm1(az * 3.1 + 1.4), 2.2)), h2_ = radians(0.22 + 1.78 * pow(fbm1(az * 4.6 + 5.2), 2.3)), h3_ = radians(0.05 + 0.54 * pow(fbm1(az * 11.5 + 9.0), 1.8));
    madeHills = max(0.3333 * smoothstep(-pe, pe, h1 - el), max(0.6667 * smoothstep(-pe, pe, h2_ - el), smoothstep(-pe, pe, h3_ - el))); }
#endif
  vec2 madeNear = vec2(0.0);
#if defined(USES_NEAR) || defined(USES_GROUP)
  { vec2 w = uCam.xy + vec2(here.x, water ? here.y : here.y) * uCam.z; float best = 1e9;
    for (int c = 0; c < uFlocks; c++) { vec4 k0 = texelFetch(uClu, ivec2(0, c), 0); vec2 d = (w - k0.xy) / max(k0.z * 1.5, 1.0); float q = dot(d, d); if (texelFetch(uClu, ivec2(7, c), 0).w < 0.5) continue; madeNear.x += exp(-q); if (q < best) { best = q; madeNear.y = float(c); } }
#ifdef USES_GROUP
    madeNear.y = groupNumber(int(madeNear.y));
#endif
    madeNear.x = min(madeNear.x, 1.0); }
#endif
  vec3 madeColour = vec3(0.2, 0.0, 0.0);
  MADE_SKY
  scene = f_light(madeColour);
  vec4 Mb = Ab;
  if (water) {
    float fres = 0.12 + 0.88 * pow(1.0 - clamp(-rd.y * 1.38 + abs(g.y) * 0.025, 0.0, 1.0), 3.1);
    float crest = (g.y * 0.80 + fineRipple * 0.55) * (0.40 + 0.60 * wFrac) * (0.45 + 0.85 * uWind);
    scene *= mix(0.42, 0.92, fres) * (0.94 + 0.35 * crest);
    vec2 m = vec2(vUv.x + (g.x * 0.014 + fineRipple * 0.005) * (0.55 + 1.1 * wFrac), mix(hUv, 0.92, pow(wFrac, 0.84)) + g.y * (0.013 + 0.026 * wFrac));
    if (m.y < 0.99 && m.y > hUv) {
      float sx = 0.0035 + 0.009 * wFrac, sy = 0.007 + 0.016 * wFrac; vec4 q = vec4(0.0);
      for (int k = 0; k < 6 * uOne; k++) q += texture(uAbs, clamp(m + vec2(sx, sy) * (vec2(hn(float(k) * 3.7), float(k) / 5.0) - 0.5) * 2.0, vec2(0.002), vec2(0.998))) / 6.0;
      Mb = Mb + q * fres * 0.75 * smoothstep(0.0, 0.048, wFrac) * smoothstep(0.99, 0.86, m.y) * (1.0 - Mb.a);
    }
  }
  vec3 mc = scene * (1.0 - min(Mb.a, 1.0)) + Mb.rgb;
  mc = f_screen(f_knee(mc, 0.3, 0.35, 1.0));
  mc += (gh(gl_FragCoord.xy) + gh(gl_FragCoord.xy * 1.7 + 3.1) - 1.0) * uGrain * 0.008 + (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(mc, 1.0); return;
#else
  scene = skyLand(ray, water ? pxEl * 2.4 : pxEl, lm);
#endif
  if (water) {
    float fres = 0.12 + 0.88 * pow(1.0 - clamp(-rd.y * 1.38 + abs(g.y) * 0.025, 0.0, 1.0), 3.1);
    vec3 deep = uWaterDeep + scene * mix(0.14, 0.34, uMist);
    scene = mix(deep, scene * 0.94, clamp(fres * mix(1.02, 1.12, uMist), 0.0, 0.94));
    // crisp horizontal wave-crest & trough shading so water reads as living liquid, not a flat smudge
    float crest = (g.y * 0.80 + fineRipple * 0.55) * (0.40 + 0.60 * wFrac) * (0.45 + 0.85 * uWind);
    scene *= 0.90 + 0.20 * crest;
    // shimmering golden sun-path across the rippled water below the western sun
    float sunAzAlign = max(0.0, dot(normalize(rd.xz), normalize(uSun.xz)));
    float glitterMask = pow(sunAzAlign, 12.0 + 16.0 * (1.0 - uWind));
    float facet = smoothstep(0.06, 0.34, fineRipple * 0.90 + g.y * 0.58);
    float sunVis = clamp(1.0 + uSun.y * 5.2, 0.0, 1.0);
    scene += uCloudWarm * glitterMask * (0.20 + 0.85 * facet) * sunVis * smoothstep(0.0, 0.06, wFrac) * (1.0 - 0.35 * wFrac) * (0.68 + 0.45 * uGlint) * (1.0 - uMist * 0.65);
    // in aurora mode, catch subtle emerald-cyan glint facets across the rippled water without washing out flock reflections
    if (uAurora > 0.01) {
      float auFacet = smoothstep(0.12, 0.40, fineRipple * 0.85 + g.y * 0.55);
      scene += vec3(0.10, 0.76, 0.56) * auFacet * uAurora * smoothstep(0.0, 0.08, wFrac) * (0.14 + 0.22 * uWind);
    }
    // the flocks in the water: longer, clearer undulating reflections broken gently by horizontal wave ripples
    float skyY = mix(hUv, 0.92, pow(wFrac, 0.84));
    vec2 mBase = vec2(vUv.x + (g.x * 0.014 + fineRipple * 0.005) * (0.55 + 1.1 * wFrac) * (0.35 + 0.90 * uWind),
                      skyY + g.y * (0.013 + 0.026 * wFrac) * (0.45 + 0.85 * uWind));
    if (mBase.y < 0.99 && mBase.y > hUv) {
      float sx = (0.0035 + 0.009 * wFrac) * (0.55 + 0.95 * uWind);
      float sy = (0.007 + 0.016 * wFrac);
      vec4 Am = texture(uAbs, clamp(mBase, vec2(0.002), vec2(0.998))) * 0.36
              + texture(uAbs, clamp(mBase + vec2( sx,  sy * 0.5), vec2(0.002), vec2(0.998))) * 0.16
              + texture(uAbs, clamp(mBase + vec2(-sx, -sy * 0.5), vec2(0.002), vec2(0.998))) * 0.16
              + texture(uAbs, clamp(mBase + vec2( sx * 1.8, -sy), vec2(0.002), vec2(0.998))) * 0.16
              + texture(uAbs, clamp(mBase + vec2(-sx * 1.8,  sy), vec2(0.002), vec2(0.998))) * 0.16;
      vec3 rAbs = Am.rgb / (1.0 + Am.rgb * 0.62);
      float edgeFade = smoothstep(0.0, 0.048, wFrac) * smoothstep(0.99, 0.86, mBase.y);
      float k = fres * edgeFade * mix(0.68, 0.45, uWind);
      T *= exp(-rAbs * k);
      emis += (Am.a / (1.0 + Am.a * 0.70)) * k * 0.90;
    }
    float shore = smoothstep(0.0, 5.5 * pxEl, -asin(rd.y));
    scene = mix(uWaterDeep * 0.85 + scene * 0.34, scene, shore);                   // crisp waterline under the near shore
  }
  vec3 behind = aces(scene), lit = behind * T;                                                // ink on the print
  vec3 emisCol = mix(mix(uGlintCol, uCloudWarm, 0.28), uGlintCol, uAurora);
  lit += emisCol * (1.0 - exp(-emis * (1.18 + 0.65 * uAurora))) * (0.68 + 0.32 * uAurora);
  lit += vec3(0.52, 0.58, 0.78) * (1.0 - T) * smoothstep(0.4, 0.9, uNight) * 0.10 * (1.0 - uAurora);   // birds are darker than the sky for as long as it has light
  // An hour after sunset the birds are the last to have the sun. It comes from below, warmer the lower they fly, and those
  // beneath keep it from those above: so a flock has a bright belly and dark folds.
  // Before the glow over the hills they are as dark as by day.
  if (uEmber > 0.0) {
    float px = 1.0 / 900.0, under = 0.0;
    for (int k = 1; k <= 3; k++) under += texture(uAbs, vUv - vec2(0.0, float(k * k) * 3.5 * px)).g;
    vec3 last = mix(vec3(0.74, 0.46, 0.42), vec3(1.0, 0.46, 0.20), smoothstep(0.95, 0.35, vUv.y));
    lit += last * (1.0 - T) * uEmber * (0.13 + 0.55 * exp(-under * 0.75)) * smoothstep(0.30, 0.13, dot(behind, vec3(0.2126, 0.7152, 0.0722)));
  }
  vec2 r = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
  lit *= 1.0 - 0.14 * smoothstep(0.32, 1.24, length(r));                     // subtle lens fall-off of the photograph
  vec3 paper = vec3(0.80, 0.775, 0.735) * exp(-Ab.rgb);                      // decoration off: flat printed paper
  vec3 c = mix(lit, paper, uFlat);
  c = pow(c, vec3(1.0 / 2.2));
  float n = gh(gl_FragCoord.xy + floor(uTime * 24.0) * vec2(37.0, 17.0)) + gh(gl_FragCoord.xy * 1.7 + 3.1) - 1.0;
  c += n * uGrain * 0.024 * (0.35 + 0.65 * (1.0 - c));                       // film grain, stronger in the darks
  c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;
