// gl.js — WebGL2 renderer for the planet: splat the records onto the six faces of a cube (no seam, no pole) →
// the globe (a cube-sphere stood up by its elevation, with a fine patch under the eye when it leans) laid in strata of
// years, lit by Imhof's sun with a real terminator → the air and the dark beyond it → tracks → survey marks.
import { beginPrograms, withConstants } from '../../programs.js';
import { MARGIN, FACES } from './sphere.js';
import { LAST_YEAR } from '../../years.js';
import { wardrobe, dress } from '../../composed.js';
import { ALWAYS, CAME, EVER } from '../../came.js';

const VS_FULL = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const FACE_GLSL = `
const float MARG = ${MARGIN.toFixed(4)};
void faceBasis(int f, out vec3 n, out vec3 s, out vec3 t){
  ${FACES.map((F, f) => `${f ? 'else ' : ''}if (f == ${f}) { n = vec3(${F[0].join(',')}); s = vec3(${F[1].join(',')}); t = vec3(${F[2].join(',')}); }`).join('\n  ')}
}
int faceOf(vec3 d){ vec3 a = abs(d); if (a.x >= a.y && a.x >= a.z) return d.x > 0.0 ? 0 : 1; if (a.y >= a.z) return d.y > 0.0 ? 2 : 3; return d.z > 0.0 ? 4 : 5; }
vec2 faceUV(vec3 d, int f){ vec3 n, s, t; faceBasis(f, n, s, t); return vec2(dot(d, s), dot(d, t)) / dot(d, n); }
vec2 faceTC(vec2 uv){ return (uv / (1.0 + MARG) + 1.0) * 0.5; }
`;

// ---- 1. splat: every record raises a gaussian of ground on whichever faces it reaches, fading in by its year
const VS_SPLAT = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec3 aDir;
layout(location=2) in float aW;
layout(location=3) in float aYear;
layout(location=4) in float aCame;
uniform vec3 uN, uS, uT; uniform float uSigma, uYear, uRecent, uAt;
out vec2 vUV; flat out vec3 vDir; flat out float vW, vRec;
${CAME}
void main(){
  float f = clamp(uYear - aYear + 1.0, 0.0, 1.0);
  vW = aW * f * f * (3.0 - 2.0 * f) * hasCome(aCame, uAt);
  vRec = uAt < 1e8 ? 2.0 * isNew(aCame, uAt) : aYear >= uRecent ? 1.0 : 0.0;
  float dn = dot(aDir, uN);
  vec2 uv = vec2(dot(aDir, uS), dot(aDir, uT)) / max(dn, 1e-3);
  float h = uSigma * 3.0 * (1.0 + dot(uv, uv)) * 1.15 / max(dn, 0.3);
  vec2 p = uv + aCorner * h;
  vUV = p; vDir = aDir;
  gl_Position = vec4(p / (1.0 + ${MARGIN.toFixed(4)}), 0.0, 1.0);
  if (vW <= 0.0 || dn < 0.25 || abs(uv.x) > 1.6 || abs(uv.y) > 1.6) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FS_SPLAT = `#version 300 es
precision highp float; in vec2 vUV; flat in vec3 vDir; flat in float vW, vRec; out vec4 o;
uniform vec3 uN, uS, uT; uniform float uSigma;
void main(){
  vec3 d = normalize(uN + vUV.x * uS + vUV.y * uT);
  vec3 q = d - vDir; float c2 = dot(q, q) / (uSigma * uSigma);
  if (c2 > 9.0) discard;
  float w = vW * exp(-0.5 * c2);
  o = vec4(w, w * vRec, 0.0, 0.0);
}`;
// league and furlong added into the chain layer (in place), after the chain has been read back
const FS_ADD = `#version 300 es
precision highp float; out vec4 o;
uniform highp sampler2DArray uL, uF; uniform float uLayer; uniform vec2 uRes;
void main(){ vec2 tc = gl_FragCoord.xy / uRes; o = vec4(texture(uL, vec3(tc, uLayer)).r + texture(uF, vec3(tc, uLayer)).r, 0.0, 0.0, 0.0); }`;
// the read-back for the CPU: league + furlong, and the chain scale, on a coarse grid
const FS_READ = `#version 300 es
precision highp float; out vec4 o;
uniform highp sampler2DArray uL, uF, uC; uniform float uLayer; uniform vec2 uRes;
void main(){ vec2 tc = gl_FragCoord.xy / uRes; o = vec4(texture(uL, vec3(tc, uLayer)).r + texture(uF, vec3(tc, uLayer)).r, texture(uC, vec3(tc, uLayer)).r, 0.0, 1.0); }`;

// cubic B-spline of one layer of a texture array, with derivatives (by texelFetch: no float filtering needed)
// No arrays, here and in the land: a small graphics card keeps those outside its registers when a loop reads them.
const BSPLINE = `
uniform int uOne;   // always 1 (../../programs.js)
vec4 only(int k){ return vec4(equal(ivec4(0, 1, 2, 3), ivec4(k))); }
vec3 bspline(highp sampler2DArray T, vec2 tc, int layer){
  ivec2 sz = textureSize(T, 0).xy;
  vec2 st = tc * vec2(sz) - 0.5; vec2 i = floor(st); vec2 t = st - i;
  vec2 t2 = t * t, t3 = t2 * t, s = 1.0 - t;
  vec2 w0 = s * s * s / 6.0, w1 = (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0, w2 = (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0, w3 = t3 / 6.0;
  vec2 d0 = -s * s * 0.5, d1 = (3.0 * t2 - 4.0 * t) * 0.5, d2 = (-3.0 * t2 + 2.0 * t + 1.0) * 0.5, d3 = t2 * 0.5;
  vec4 W = vec4(w0.x, w1.x, w2.x, w3.x), D = vec4(d0.x, d1.x, d2.x, d3.x), WY = vec4(w0.y, w1.y, w2.y, w3.y), DY = vec4(d0.y, d1.y, d2.y, d3.y);
  ivec4 xx = clamp(int(i.x) + ivec4(-1, 0, 1, 2), 0, sz.x - 1);
  vec3 r = vec3(0.0);
  for (int y = 0; y < 4 * uOne; y++) {
    int yy = clamp(int(i.y) - 1 + y, 0, sz.y - 1);
    vec4 f = vec4(texelFetch(T, ivec3(xx.x, yy, layer), 0).r, texelFetch(T, ivec3(xx.y, yy, layer), 0).r, texelFetch(T, ivec3(xx.z, yy, layer), 0).r, texelFetch(T, ivec3(xx.w, yy, layer), 0).r);
    float rv = dot(W, f), wy = dot(WY, only(y));
    r += vec3(wy * rv, wy * dot(D, f), dot(DY, only(y)) * rv);
  }
  return vec3(r.x, r.y * float(sz.x), r.z * float(sz.y)); // value, d/dtc
}`;

// the place a direction is drawn at: on the globe, or unrolled into a sheet (Lambert's equal-area projection, tangent at the target)
const PLACE = `
uniform vec3 uT, uE1; uniform float uMorph;
vec3 placeP(vec3 d, float r){
  vec3 g = d * r;
  if (uMorph <= 0.0) return g;
  float cd = clamp(dot(d, uT), -1.0, 1.0);
  vec3 v = d - uT * cd; float lv = length(v); v = lv > 1e-6 ? v / lv : uE1;
  float rho = 2.0 * sin(acos(cd) * 0.5);
  return mix(g, uT * r + v * rho, uMorph);
}`;

// ---- 2. the land
const VS_LAND = `#version 300 es
layout(location=0) in vec3 aP;
uniform int uMode;                 // 0: the whole globe (aP is a direction), 1: the fine patch under the eye (aP.xy in -1..1)
uniform vec3 uE2; uniform float uPR;
uniform mat4 uVP; uniform vec3 uO;
uniform float uZS, uSea, uHref;
uniform highp sampler2DArray uH;
${FACE_GLSL}
${PLACE}
out vec3 vD; out float vZc;
void main(){
  // the patch is denser under the eye and coarser toward its rim (radius r → r(0.22 + 0.78r))
  vec2 pq = aP.xy * (0.22 + 0.78 * length(aP.xy) / 1.4142);
  vec3 d = uMode == 0 ? normalize(aP) : normalize(uT + uPR * (pq.x * uE1 + pq.y * uE2));
  int f = faceOf(d); vec2 tc = faceTC(faceUV(d, f));
  float e = sqrt(max(textureLod(uH, vec3(tc, float(f)), 0.0).r, 0.0) / uHref);
  // a soft floor at the sea, so a coast never stands as a saw-edge of triangles
  float kk = 0.035; float hh = clamp(0.5 + 0.5 * (e - uSea) / kk, 0.0, 1.0); float es = mix(uSea, e, hh) + kk * hh * (1.0 - hh);
  float r = 1.0 + es * uZS;
  vec3 P = placeP(d, r) - uO;
  vD = d; gl_Position = uVP * vec4(P, 1.0); vZc = gl_Position.w;
  if (uMorph > 0.0 && dot(d, uT) < -0.92) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FS_LAND = `#version 300 es
precision highp float; out vec4 o;
in vec3 vD; in float vZc;
uniform highp sampler2DArray uH, uF;
uniform highp sampler2D uSyT;
uniform vec4 uMC[48]; uniform vec4 uMF[12]; uniform vec4 uMR[12]; uniform int uNC;   // uMR: how near a place has to be to a massif to have any of its ground (reachOf in sphere.js)
uniform vec3 uStrata[16];
uniform vec3 uE2;
uniform vec2 uRes; uniform float uDpr, uSea, uHref, uZS, uShadeZ, uTime, uDecor, uI0, uDim, uHach, uLift, uSigF, uDist, uGrat, uNight, uPaper;
uniform vec3 uSun, uSunCol, uSkyCol, uEye;
uniform vec4 uLevelW, uMood, uMood2, uVp;
#ifdef MADE
MADE_TOOLS
uniform float uTop;
#endif
${FACE_GLSL}
${BSPLINE}
${PLACE}
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float h3(vec3 p){ p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y), mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
// the last of four heights that lies under this one, counted from 1 and on from how many come before; 0: none does
int lastUnder(vec4 T, float e, int before){ return T.w < e ? before + 4 : T.z < e ? before + 3 : T.y < e ? before + 2 : T.x < e ? before + 1 : 0; }
float cline(float v, float fw, float w){ float d = abs(fract(v + 0.5) - 0.5) / max(fw, 1e-6); return 1.0 - smoothstep(w - 0.6, w + 0.6, d); }
void main(){
  vec3 d = normalize(vD);
  float ecl = uMood2.x, prt = uMood2.y, cop = uMood2.z;
  float rhoSheet = 0.0;
  if (uMorph > 0.01) {
    float cd0 = clamp(dot(d, uT), -1.0, 1.0);
    rhoSheet = 2.0 * sin(acos(cd0) * 0.5);
    if (prt > 0.05 && uMorph > 0.5 && rhoSheet > 1.90) discard;
  }
  int f = faceOf(d); vec3 fn, fs, ft; faceBasis(f, fn, fs, ft);
  vec2 uv = faceUV(d, f); vec2 tc = faceTC(uv);
  vec3 b = bspline(uH, tc, f);
  float H = max(b.x, 1e-9);
  // the gradient of H on the sphere (per radian), from its derivatives in the face's uv
  vec3 pr = fn + uv.x * fs + uv.y * ft; float L = length(pr);
  vec3 du = (fs - d * dot(d, fs)) / L, dv = (ft - d * dot(d, ft)) / L;
  vec2 Hd = b.yz * 0.5 / (1.0 + MARG);                       // dH/du, dH/dv
  float aa = dot(du, du), ab = dot(du, dv), bb = dot(dv, dv), det = aa * bb - ab * ab;
  vec3 gH = ((bb * Hd.x - ab * Hd.y) * du + (aa * Hd.y - ab * Hd.x) * dv) / det;
  float e = sqrt(H / uHref);
  vec3 ge = gH / (2.0 * sqrt(H * uHref));                     // d(e) per radian, tangent
  float fwE = length(vec2(dFdx(e), dFdy(e))) * uDpr + 1e-7;
  bool wet = e < uSea;

  // Imhof's light: warm where the sun falls, violet in the shade, no green anywhere
  float alp = uMood.x, noc = uMood.y, vel = uMood.z, frs = uMood.w;
  float isPlate = clamp(vel + prt + cop, 0.0, 1.0);
  vec3 n = normalize(d - ge * uShadeZ);
  float lam = dot(n, uSun);
  float lit = smoothstep(-0.15, 0.95, lam);
  vec3 shade = mix(uSkyCol, uSunCol, lit);
  float day = smoothstep(-0.10, 0.16, dot(d, uSun));          // the terminator: the sphere's own day and night
  day = mix(day, 0.88 + 0.12 * day, vel);                     // Swiss atlas plate: full daylight across the hemisphere
  day = mix(day, 0.90 + 0.10 * day, prt);                     // Florentine portolan sheet: even parchment daylight
  day = mix(day, 0.24 + 0.76 * smoothstep(-0.22, 0.30, dot(d, uSun)), cop); // Copperplate mezzotint: sculpted chiaroscuro across the globe
  day = mix(day, day * 0.36, noc);                            // nocturne: deep twilight over the whole world
  day = mix(day, smoothstep(-0.04, 0.24, dot(d, uSun)) * 0.92, ecl);

  // the strata: each massif's year heights, blended by its share of the ground
  vec4 Ta = vec4(0.0), Tb = Ta, Tc = Ta, Td = Ta;   // sixteen of them
  float tw = 0.0, fold = 0.0;
  for (int c = 0; c < 48; c++) {
    if (c >= uNC) break;
    float cd = dot(d, uMC[c].xyz); if (cd < uMR[c / 4][c % 4]) continue;   // most are far away, and to say how far takes long
    float th = acos(clamp(cd, -1.0, 1.0)) / uMC[c].w;
    float w = exp(-2.0 * th * th); w *= w; if (w < 1e-6) continue;
    tw += w; fold += w * uMF[c / 4][c % 4];
    Ta += w * texelFetch(uSyT, ivec2(0, c), 0); Tb += w * texelFetch(uSyT, ivec2(1, c), 0); Tc += w * texelFetch(uSyT, ivec2(2, c), 0); Td += w * texelFetch(uSyT, ivec2(3, c), 0);
  }
  float itw = 1.0 / max(tw, 1e-12); fold *= itw;
  Ta *= itw; Tb *= itw; Tc *= itw; Td *= itw;
  int k = lastUnder(Td, e, 12); if (k == 0) k = lastUnder(Tc, e, 8); if (k == 0) k = lastUnder(Tb, e, 4); if (k == 0) k = lastUnder(Ta, e, 0);
  k = min(k, 15);
  vec4 near4 = min(min(abs(e - Ta), abs(e - Tb)), min(abs(e - Tc), abs(e - Td))); float dmin = min(min(near4.x, near4.y), min(near4.z, near4.w));
  #define YEAR(j) dot((j) < 4 ? Ta : (j) < 8 ? Tb : (j) < 12 ? Tc : Td, only((j) & 3))
  float below = k > 0 ? YEAR(k - 1) : uSea, above = max(YEAR(k), below + 1e-4);
  float fr = clamp((e - below) / (above - below), 0.0, 1.0);

#ifdef MADE
  // an agent's composition (../../composed.js): its colours on this ground, modelled by the same sun
  {
    vec2 here = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y; vec3 vdir = normalize(uEye - d);
    float madeHeight = clamp((e - uSea) / max(uTop - uSea, 1e-3), 0.0, 1.0), madeDepth = clamp((uSea - e) / uSea, 0.0, 1.0), madeSteep = clamp(length(ge) * uSigF * 1.6, 0.0, 1.0);
    float madeCoast = 1.0 - smoothstep(0.4, 2.2, abs(e - uSea) / fwE), madeRim = 1.0 - max(dot(d, vdir), 0.0), madeBorder = 0.0, dens = 0.0;
    int who = 0;
#if defined(USES_GROUP) || defined(USES_BORDER) || defined(USES_AGE) || defined(USES_TIES) || defined(USES_READ) || defined(USES_CROWD) || defined(USES_YOURS) || defined(USES_BOOK) || defined(USES_AGENT) || defined(USES_ONE)
    { float a1 = 1e9, a2 = 1e9; int next = 0;
      for (int c = 0; c < 48; c++) { if (c >= uNC) break; float th = acos(clamp(dot(d, uMC[c].xyz), -1.0, 1.0)) / uMC[c].w; if (th < a1) { a2 = a1; next = who; a1 = th; who = c; } else if (th < a2) { a2 = th; next = c; } }
      // two groups grow into each other: no ruled line between them, and no stairs along it
      float wander = 0.5 * (f_noise(d * 6.0) - 0.5) + 0.3 * (f_noise(d * 15.0 + 5.0) - 0.5) + 0.16 * (f_noise(d * 41.0 + 9.0) - 0.5), pix = max(length(vec2(dFdx(vD.x), dFdy(vD.y))) * 6.0 * uDpr, 1e-5);
      int lo = min(who, next), hi = max(who, next); float gap = (who == lo ? a1 - a2 : a2 - a1) + wander;
      who = gap + (hash(gl_FragCoord.xy + 1.7) - 0.5) * pix < 0.0 ? lo : hi; madeBorder = 1.0 - smoothstep(0.4, 2.0, abs(gap) / pix); }
#endif
#ifdef USES_LATELY
    dens = 1.0 - exp(-texture(uF, vec3(tc, float(f))).g * 0.35);
#endif
    vec3 madeColour = vec3(0.4, 0.0, 0.0); float madeShade = 0.8, madeLight = 0.0;
    if (wet) MADE_SEA else MADE_LAND
    vec3 own = f_light(madeColour), sc = own * mix(1.0, (wet ? 0.55 + 0.5 * smoothstep(-0.3, 0.9, dot(d, uSun)) : 0.2 + 0.95 * lit) * mix(0.14, 1.0, day), madeShade) + own * madeLight;
    sc = mix(sc, vec3(dot(sc, vec3(0.3, 0.55, 0.15))) * 0.8, fold * 0.7);
    if (wet) { vec3 hs = normalize(uSun + vdir); sc += (own * 0.6 + 0.04) * pow(max(dot(d, hs), 0.0), 26.0) * 0.55 * madeShade * day * uDecor; }
    sc = mix(sc, sc * 0.4, uDim);
    o = vec4(f_screen(f_knee(sc, 0.3, 0.35, 1.0)) + (hash(gl_FragCoord.xy) - 0.5) / 160.0, 1.0); return;
  }
#endif
  // form lines: equal steps of e, finer as you come closer
  float lines = 0.0, I = uI0;
  for (int Lv = 0; Lv < 4 * uOne; Lv++, I *= 0.5) {
    float wL = uLevelW[Lv] * smoothstep(3.0, 7.0, I / fwE);
    if (wL <= 0.001) continue;
    float v = e / I; float wid = Lv == 0 ? (mod(floor(v + 0.5), 4.0) < 0.5 ? 1.1 : 0.6) : 0.5;
    lines = max(lines, cline(v, fwE / I, wid) * wL * (Lv == 0 ? 1.0 : 0.75));
  }
  vec3 inkC = mix(vec3(0.16, 0.08, 0.07), vec3(0.22, 0.15, 0.10), prt);
  inkC = mix(inkC, vec3(0.08, 0.07, 0.08), cop);
  vec3 col;
  // local plane coordinates about the target (for the rock strokes and the grain)
  vec2 wp = vec2(dot(d, uE1), dot(d, uE2)) / max(dot(d, uT), 0.05);
  vec2 g2 = vec2(dot(ge, uE1), dot(ge, uE2));
  if (!wet) {
    vec3 Psurf = placeP(d, 1.0 + max(e, uSea) * uZS);
    vec3 vSurf = normalize(uEye - Psurf);
    float graze = smoothstep(0.08, 0.45, max(dot(n, vSurf), 0.0));
    float distFade = 1.0 - smoothstep(1.25, 3.0, vZc / max(uDist, 1e-5));
    float detailKeep = mix(1.0, distFade * graze, uLift);
    float bandAA = smoothstep(2.2, 7.5, (above - below) / fwE);
    float lineKeep = detailKeep * bandAA;
    vec3 sc = uStrata[k];
    if (lineKeep < 0.99) {
      vec3 sLo = uStrata[max(k - 1, 0)], sHi = uStrata[min(k + 1, 15)];
      vec3 sSmooth = mix(mix(sLo, sc, smoothstep(0.0, 0.5, fr) * 0.5 + 0.5), sHi, smoothstep(0.5, 1.0, fr) * 0.5);
      sc = mix(sSmooth, sc, lineKeep);
    }
    vec3 base = sc * mix(0.98, 0.92 + 0.12 * fr, lineKeep);
    float up = (e - below) / fwE;
    vec2 sun2 = normalize(vec2(dot(uSun, uE1), dot(uSun, uE2)) + 1e-5);
    float facing = dot(-normalize(g2 + 1e-9), sun2);
    float riser = (1.0 - smoothstep(0.6, 3.0, up)) * step(0.02, length(g2) * uSigF);
    col = base * shade;
    col *= 1.0 + riser * 0.45 * facing * lineKeep;
    float sl = (1.0 - smoothstep(0.35, 1.05, dmin / fwE)) * lineKeep;
    col = mix(col, col * 0.62, lines * 0.5 * detailKeep);
    col = mix(col, inkC, sl * 0.5);
    if (alp > 0.001) {
      float alpRim = pow(1.0 - max(dot(n, vSurf), 0.0), 2.2) * smoothstep(-0.12, 0.65, lam);
      col += vec3(0.34, 0.15, 0.06) * alpRim * alp;
    }
    if (frs > 0.001) {
      float frsRim = pow(1.0 - max(dot(n, vSurf), 0.0), 2.4) * smoothstep(0.05, 0.8, lam);
      col += vec3(0.18, 0.28, 0.38) * frsRim * frs;
    }
    if (vel > 0.001) {
      col = mix(col, col * 1.05 + vec3(0.025, 0.022, 0.016), vel * 0.55);
    }
    if (prt > 0.001) {
      col = mix(col, col * vec3(1.04, 1.01, 0.94) + vec3(0.022, 0.015, 0.004), prt * 0.55);
    }
    if (cop > 0.001) {
      float copRim = pow(1.0 - max(dot(n, vSurf), 0.0), 2.3) * smoothstep(-0.05, 0.78, lam);
      col = mix(col, col * vec3(1.04, 0.97, 0.89), cop * 0.42);
      col += vec3(0.18, 0.15, 0.11) * copRim * cop;
    }
    // rock drawing: Lehmann's strokes down the fall line on steep ground, one per cell (nothing can swim)
    if (uHach > 0.01) {
      float pxw = max(sqrt(length(dFdx(wp)) * length(dFdy(wp))) * uDpr, 1e-9);
      float steep = smoothstep(0.10, 0.32, length(g2) * uSigF);
      vec2 dir = normalize(-g2 + 1e-12), nor = vec2(-dir.y, dir.x);
      float lv = log2(6.0 * pxw), fl = floor(lv), frc = lv - fl; float hs = 0.0;
      for (int lvl = 0; lvl < 2 * uOne; lvl++) {
        float sp = exp2(fl + float(lvl)), wgt = lvl == 0 ? 1.0 - frc : frc;
        vec2 cp = wp / sp, ci = floor(cp); float best = 0.0;
        for (int j = -1; j <= uOne; j++) for (int i = -1; i <= uOne; i++) {
          vec2 c = ci + vec2(float(i), float(j));
          vec2 q = cp - (c + 0.5 + (vec2(hash(mod(c, 4096.0)), hash(mod(c, 4096.0) + 7.3)) - 0.5) * 0.45);
          float along = max(abs(dot(q, dir)) - 0.42, 0.0), across = dot(q, nor);
          float dpx = length(vec2(along, across)) * sp / pxw; float wpx = mix(0.35, 0.9, steep);
          best = max(best, 1.0 - smoothstep(wpx, wpx + 0.9, dpx));
        }
        hs += best * wgt;
      }
      col = mix(col, inkC * 0.9 + col * 0.25, hs * steep * uHach * 0.5 * (0.45 + 0.55 * (1.0 - lit)));
    }
    float dz = (e - uSea) / fwE;
    vec3 coastC = vec3(0.95, 0.92, 0.84);
    coastC = mix(coastC, vec3(0.20, 0.28, 0.40), vel);
    coastC = mix(coastC, vec3(0.24, 0.17, 0.11), prt);
    coastC = mix(coastC, vec3(0.92, 0.86, 0.72), cop);
    coastC = mix(coastC, vec3(0.98, 0.84, 0.54), noc * 0.85);
    col = mix(col, coastC, (1.0 - smoothstep(0.5, 2.0, dz)) * 0.82);
  } else {
    // Tharp's floor: ink-blue water, lined by depth
    float depth = uSea - e;
    col = mix(vec3(0.24, 0.30, 0.43), vec3(0.10, 0.13, 0.23), smoothstep(0.0, uSea * 0.8, depth));
    if (alp > 0.001) {
      vec3 alpSea = mix(vec3(0.28, 0.23, 0.36), vec3(0.10, 0.08, 0.18), smoothstep(0.0, uSea * 0.8, depth));
      col = mix(col, alpSea, alp * 0.88);
    }
    if (noc > 0.001) {
      vec3 nocSea = mix(vec3(0.13, 0.17, 0.30), vec3(0.038, 0.052, 0.115), smoothstep(0.0, uSea * 0.8, depth));
      col = mix(col, nocSea, noc);
    }
    if (vel > 0.001) {
      vec3 velSea = mix(vec3(0.76, 0.86, 0.92), vec3(0.42, 0.58, 0.74), smoothstep(0.0, uSea * 0.85, depth));
      col = mix(col, velSea, vel);
    }
    if (frs > 0.001) {
      vec3 frsSea = mix(vec3(0.28, 0.48, 0.62), vec3(0.07, 0.15, 0.28), smoothstep(0.0, uSea * 0.8, depth));
      col = mix(col, frsSea, frs);
    }
    if (prt > 0.001) {
      vec3 prtSea = mix(vec3(0.66, 0.78, 0.72), vec3(0.24, 0.40, 0.38), smoothstep(0.0, uSea * 0.85, depth));
      col = mix(col, prtSea, prt);
    }
    if (cop > 0.001) {
      vec3 copSea = mix(vec3(0.24, 0.245, 0.265), vec3(0.088, 0.092, 0.108), smoothstep(0.0, uSea * 0.85, depth));
      float latH = asin(clamp(d.z, -1.0, 1.0)) * 78.0;
      float burin = cline(latH, fwidth(latH), 0.40) * step(abs(d.z), 0.965);
      copSea = mix(copSea, copSea * 0.65 + vec3(0.155, 0.142, 0.120), burin * 0.48 * uDecor);
      col = mix(col, copSea, cop);
    }
    float wl = 0.0;
    for (int kk = 1; kk < 4 * uOne; kk++) { float fk = float(kk); float st = uSea * 0.05 * fk * fk; float v = depth / st; wl = max(wl, cline(v, fwE / st, 0.5) * (1.0 - smoothstep(0.0, st * 2.5, depth)) * step(st * 0.4, depth)); }
    vec3 bathC = vec3(0.70, 0.77, 0.88);
    bathC = mix(bathC, vec3(0.19, 0.34, 0.50), vel);
    bathC = mix(bathC, vec3(0.18, 0.27, 0.24), prt);
    bathC = mix(bathC, vec3(0.78, 0.71, 0.56), cop);
    bathC = mix(bathC, vec3(0.76, 0.92, 1.00), frs);
    bathC = mix(bathC, vec3(0.86, 0.72, 0.52), alp * 0.6);
    col = mix(col, bathC, wl * (0.35 + 0.16 * vel + 0.20 * frs + 0.24 * prt + 0.18 * cop));
    float shore = 1.0 - smoothstep(0.5, 2.0, depth / fwE);
    vec3 shoreC = mix(vec3(0.93, 0.90, 0.82), vec3(0.18, 0.26, 0.38), vel);
    shoreC = mix(shoreC, vec3(0.24, 0.17, 0.11), prt);
    shoreC = mix(shoreC, vec3(0.92, 0.86, 0.72), cop);
    shoreC = mix(shoreC, vec3(0.96, 0.82, 0.52), noc * 0.75);
    col = mix(col, shoreC, shore * (0.60 + 0.18 * vel + 0.22 * prt + 0.18 * cop));
    col *= 0.88 + 0.14 * lit;
    if (alp > 0.001) {
      vec3 Psea = placeP(d, 1.0 + uSea * uZS);
      vec3 vSea = normalize(uEye - Psea);
      float rip = (n3(d * 42.0 + vec3(uTime * 0.05, 0.0, 0.0)) - 0.5) * 0.09;
      vec3 nw = normalize(d + uE1 * rip + uE2 * (rip * 0.7));
      vec3 Hsun = normalize(uSun + vSea);
      float spec = pow(max(dot(nw, Hsun), 0.0), 12.0) * 0.52 + pow(max(dot(nw, Hsun), 0.0), 64.0) * 0.68;
      float sheen = smoothstep(-0.18, 0.65, dot(d, uSun));
      col += vec3(1.0, 0.72, 0.34) * spec * sheen * alp * 0.95;
      col += vec3(0.36, 0.16, 0.10) * pow(1.0 - max(dot(d, vSea), 0.0), 2.4) * sheen * alp * 0.50;
    }
  }
  // an agent's survey: massifs it set aside are drawn as unsurveyed ground (pale, flat) — moved nowhere, hidden nothing
  vec3 foldLand = mix(vec3(0.80, 0.77, 0.70), vec3(0.76, 0.65, 0.57), alp);
  foldLand = mix(foldLand, vec3(0.88, 0.85, 0.79), vel);
  foldLand = mix(foldLand, vec3(0.86, 0.80, 0.69), prt);
  foldLand = mix(foldLand, vec3(0.28, 0.27, 0.27), cop);
  vec3 foldSea = mix(vec3(0.42, 0.45, 0.52), vec3(0.36, 0.31, 0.41), alp);
  foldSea = mix(foldSea, vec3(0.68, 0.77, 0.85), vel);
  foldSea = mix(foldSea, vec3(0.58, 0.67, 0.63), prt);
  foldSea = mix(foldSea, vec3(0.18, 0.19, 0.21), cop);
  col = mix(col, mix(foldLand, foldSea, wet ? 1.0 : 0.0) * (0.75 + 0.25 * lit), fold * 0.78);
  // Florentine portolan 16-wind rhumb rose & distance rings (geometric reference bearings, switched off with decoration)
  if (prt > 0.001 && uDecor > 0.01) {
    vec2 shXY = vec2(dot(d, uE1), dot(d, uE2));
    float rXY = length(shXY);
    float ang1 = atan(shXY.y, shXY.x) * 8.0 / 3.14159265;
    float ang2 = atan(shXY.y, -shXY.x) * 8.0 / 3.14159265;
    float fwA = min(fwidth(ang1), fwidth(ang2));
    float spoke = cline(ang1, fwA, 0.44) * smoothstep(0.04, 0.11, rXY);
    float ring = max(cline(rhoSheet / 0.58, max(fwidth(rhoSheet / 0.58), 1e-4), 0.40),
                     cline(rhoSheet / 1.16, max(fwidth(rhoSheet / 1.16), 1e-4), 0.36)) * step(0.05, uMorph);
    float rose = max(spoke, ring * 0.78);
    float isCard = step(0.92, abs(cos(atan(shXY.y, shXY.x) * 4.0)));
    vec3 rhumbC = mix(vec3(0.82, 0.74, 0.56), vec3(0.76, 0.34, 0.22), isCard * 0.85);
    col = mix(col, rhumbC, rose * (wet ? 0.36 : 0.11) * prt * uDecor);
  }
  // the graticule: every 15 degrees, engraved
  if (uGrat > 0.0) {
    float lat = asin(clamp(d.z, -1.0, 1.0)) * 57.29578 / 15.0;
    float lon1 = atan(d.y, d.x) * 57.29578 / 15.0, lon2 = atan(d.y, -d.x) * 57.29578 / 15.0;
    float fwl = min(fwidth(lon1), fwidth(lon2));
    float gl = max(cline(lat, fwidth(lat), 0.45), cline(lon1, fwl, 0.45) * step(abs(d.z), 0.966));
    vec3 gCol = col * 0.55 + vec3(0.08, 0.06, 0.05) * 0.3;
    gCol = mix(gCol, vec3(0.18, 0.29, 0.45), vel);
    gCol = mix(gCol, vec3(0.25, 0.20, 0.14), prt);
    gCol = mix(gCol, vec3(0.82, 0.70, 0.45), cop);
    gCol = mix(gCol, vec3(0.70, 0.86, 0.98), frs);
    col = mix(col, gCol, gl * (0.45 + 0.14 * vel + 0.10 * frs + 0.18 * cop) * uGrat);
  }
  // decoration: the grain of the cut surface
  float gr = vnoise(wp / (uDist * 0.02 + 1e-6)) * 0.6 + hash(floor(gl_FragCoord.xy)) * 0.4;
  col *= 1.0 + uDecor * (gr - 0.5) * 0.07;
  // decoration: cloud, engraved — a veil of fine lines drifting in bands, thinning to nothing as the eye comes down
  float cloudK = uDecor * smoothstep(mix(0.9, 0.70, alp), mix(1.9, 1.45, alp), uDist) * (1.0 - uMorph) * (1.0 - isPlate);
  if (cloudK > 0.0) {
    float a0 = uTime * 0.004; vec3 q = vec3(d.x * cos(a0) - d.y * sin(a0), d.x * sin(a0) + d.y * cos(a0), d.z);
    float fb = n3(q * 3.1) * 0.55 + n3(q * 7.3 + 3.7) * 0.3 + n3(q * 17.0 + 9.1) * 0.15;
    float band = 0.55 + 0.45 * sin(asin(clamp(d.z, -1.0, 1.0)) * 5.0 + 1.3);
    float cl = smoothstep(0.47, 0.72, fb * (0.8 + 0.35 * band));
    float hatch = 0.55 + 0.45 * cline(d.z * 260.0 + fb * 6.0, fwidth(d.z * 260.0), 0.7);
    vec3 cc = vec3(0.96, 0.94, 0.90) * (0.55 + 0.45 * smoothstep(-0.2, 0.6, dot(d, uSun)));
    cc = mix(cc, vec3(1.0, 0.76, 0.52) * (0.45 + 0.55 * smoothstep(-0.25, 0.6, dot(d, uSun))), alp);
    cc = mix(cc, vec3(0.84, 0.93, 1.0) * (0.55 + 0.45 * smoothstep(-0.2, 0.6, dot(d, uSun))), frs);
    col = mix(col, cc, cl * hatch * (0.42 + 0.10 * alp) * cloudK);
  }
  // night: the land under moonlit earthshine, and (decoration) the year's own writing as faint lights on the dark side
  vec3 vdir = normalize(uEye - d);
  vec3 nightTint = mix(vec3(0.036, 0.044, 0.080), vec3(0.034, 0.024, 0.068), ecl);
  nightTint = mix(nightTint, vec3(0.026, 0.030, 0.064), noc);
  float moonRelief = wet ? 1.0 : (0.86 + 0.28 * max(dot(n, vdir), 0.0));
  float nightGain = wet ? mix(0.38, 0.28, noc) : mix(0.48, 0.34, noc);
  vec3 night = col * nightGain * moonRelief + nightTint;
  float rec = texture(uF, vec3(tc, float(f))).g;
  // each light is a point, as many as the writing of this year and the last there: a stipple, not a wash
  float dens = 1.0 - exp(-rec * (0.35 + 0.08 * noc + 0.14 * ecl));
  vec2 cell = floor(gl_FragCoord.xy / (1.6 * uDpr));
  float lightDist = smoothstep(mix(0.65, 0.25, max(noc, ecl)), mix(1.35, 0.72, max(noc, ecl)), uDist);
  float lights = step(1.0 - dens * (0.32 + 0.04 * noc + 0.07 * ecl), hash(cell + 0.37)) * (0.5 + 0.5 * hash(cell * 1.31 + 5.1)) * uDecor * uNight * (1.0 - isPlate) * (wet ? 0.0 : 1.0) * lightDist;
  float lBoost = 1.0 + 0.22 * noc + 0.28 * ecl;
  night += vec3(1.0, 0.75, 0.40) * lights * 0.9 * lBoost + vec3(0.92, 0.62, 0.32) * dens * (0.05 + 0.03 * noc + 0.03 * ecl) * uDecor * uNight * (1.0 - isPlate);
  col = mix(night, col, day);
  // the air: at the limb and toward the horizon, Leonardo's haze (decoration; globe only, never washes the flat sheet)
  float rim = pow(1.0 - max(dot(d, vdir), 0.0), 3.0);
  vec3 airC = mix(vec3(0.62, 0.66, 0.80), vec3(0.95, 0.80, 0.62), pow(max(dot(vdir, uSun), 0.0), 4.0) * 0.4) * max(day, 0.24);
  airC = mix(airC, mix(vec3(0.96, 0.52, 0.42), vec3(1.0, 0.76, 0.44), smoothstep(-0.2, 0.7, dot(d, uSun))) * max(day, 0.22), alp);
  airC = mix(airC, vec3(0.64, 0.54, 0.84) * 0.65 + vec3(0.95, 0.74, 0.42) * max(day, 0.05) * 0.5, noc);
  airC = mix(airC, vec3(0.68, 0.88, 1.0) * max(day, 0.18), frs);
  airC = mix(airC, vec3(0.72, 0.50, 0.94) * max(day, 0.22), ecl);
  airC = mix(airC, vec3(0.84, 0.88, 0.91), vel);
  float rimK = mix(0.55 + 0.28 * alp + 0.22 * frs + 0.20 * ecl, 0.20, vel) * (1.0 - prt) * (1.0 - cop);
  col = mix(col, airC, rim * rimK * uDecor * (1.0 - uLift) * (1.0 - uMorph));
  float haze = 1.0 - exp(-max(0.0, vZc - uDist * 2.0) / (uDist * 6.0));
  vec3 hazeC = mix(vec3(0.78, 0.79, 0.86), vec3(0.96, 0.74, 0.56), alp);
  hazeC = mix(hazeC, vec3(0.86, 0.89, 0.93), vel);
  hazeC = mix(hazeC, vec3(0.70, 0.84, 0.96), frs);
  col = mix(col, hazeC * max(day, 0.15), haze * uLift * 0.55 * uDecor);
  col = mix(col, col * 0.66 + vec3(0.05, 0.045, 0.06), uDim);
  // Florentine portolan sheet: engraved rectangular parchment & bronze degree-scale frame hugging the chart perimeter
  if (prt > 0.001 && uMorph > 0.5) {
    // if zoomed way out to the circular antipodal bound (rho = 1.90), draw crisp inner bronze rule on top of terrain
    float fwR = max(fwidth(rhoSheet), 1e-4);
    float rimInk = (1.0 - smoothstep(0.0, fwR * 1.8, 1.90 - rhoSheet)) * step(rhoSheet, 1.90);
    col = mix(col, vec3(0.28, 0.19, 0.12), rimInk * 0.88 * prt);
    vec2 cssPx = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
    float bx = min(cssPx.x - uVp.x, uVp.z - cssPx.x);
    float by = min(cssPx.y - uVp.y, uVp.w - cssPx.y);
    float dEdge = min(bx, by);
    float bw = 12.0;
    if (dEdge < bw + 1.5 && dEdge >= -0.5) {
      float inB = 1.0 - smoothstep(bw - 0.6, bw + 0.4, dEdge);
      float along = bx < by ? (cssPx.y - uVp.y) : (cssPx.x - uVp.x);
      float span = bx < by ? (uVp.w - uVp.y) : (uVp.z - uVp.x);
      float seg = mod(floor(along / 52.0), 2.0);
      float inBar = step(2.2, dEdge) * step(dEdge, 6.2) * step(bw, along) * step(along, span - bw);
      float rOut = 1.0 - smoothstep(0.0, 1.1, abs(dEdge - 0.8));
      float rMid = 1.0 - smoothstep(0.0, 0.9, abs(dEdge - 6.4));
      float rIn = 1.0 - smoothstep(0.0, 1.2, abs(dEdge - bw));
      float dMid = abs(along - span * 0.5);
      float card = (1.0 - smoothstep(0.6, 1.4, dMid)) * step(1.0, dEdge) * step(dEdge, bw);
      vec3 parch = vec3(0.905, 0.854, 0.742);
      vec3 bronze = vec3(0.28, 0.19, 0.12);
      vec3 barDark = vec3(0.42, 0.31, 0.21);
      vec3 verm = vec3(0.62, 0.20, 0.14);
      vec3 bCol = mix(parch, barDark, inBar * seg * 0.78);
      bCol = mix(bCol, bronze, max(rOut * 0.85, max(rMid * 0.52, rIn * 0.90)));
      bCol = mix(bCol, verm, card * 0.92);
      col = mix(col, bCol, max(inB, rIn * 0.90) * prt);
    }
  }
  o = vec4(col, 1.0);
}`;

// ---- 3. the dark beyond the world, and its air (a pass under the land)
const FS_SPACE = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 uRes; uniform float uDpr, uFpx, uDecor, uZS, uSea, uMorph; uniform vec2 uVc;
uniform vec3 uF, uU, uR, uEyeW, uSun, uT;
uniform vec4 uMood, uMood2;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
#ifdef MADE
MADE_TOOLS
#endif
void main(){
  float alp = uMood.x, noc = uMood.y, vel = uMood.z, frs = uMood.w;
  float ecl = uMood2.x, prt = uMood2.y, cop = uMood2.z;
  float isPlate = clamp(vel + prt + cop, 0.0, 1.0);
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float a = (px.x - uVc.x) / uFpx, b = -(px.y - uVc.y) / uFpx;
  vec3 rd = normalize(uF + uR * a + uU * b);
  float tca = -dot(uEyeW, rd); vec3 cp = uEyeW + rd * max(tca, 0.0);
  float h = length(cp) - (1.0 + uSea * uZS);                 // how far the ray passes above the sea
  vec3 space = vec3(0.065, 0.07, 0.10);
  space = mix(space, vec3(0.095, 0.055, 0.095), alp);        // Claude alpenglow: warm twilight plum
  space = mix(space, vec3(0.028, 0.038, 0.078), noc);        // Claude nocturne: velvety midnight indigo
  space = mix(space, vec3(0.045, 0.088, 0.155), frs);        // Codex frost: deep arctic Prussian blue
  space = mix(space, vec3(0.052, 0.036, 0.092), ecl);        // Antigravity eclipse: cosmic amethyst
  vec3 paper = vec3(0.942, 0.916, 0.854) * (1.0 + uDecor * (hash(floor(px * uDpr)) - 0.5) * 0.022);
  vec3 col = mix(space, paper, vel);
  // Antigravity portolan plate: warm Florentine laid rag parchment with deckle vignette
  if (prt > 0.001) {
    vec2 vNorm = (px - uVc) / max(min(uRes.x, uRes.y) / uDpr * 0.5, 1.0);
    float vig = clamp(dot(vNorm, vNorm) * 0.085, 0.0, 0.14);
    float laid = sin(px.y * 1.65) * 0.006 + (hash(floor(px * uDpr)) - 0.5) * 0.024;
    vec3 portPaper = vec3(0.905, 0.854, 0.742) * (1.0 + uDecor * laid) - vec3(0.055, 0.048, 0.036) * vig;
    col = mix(col, portPaper, prt);
  }
  // Antigravity copperplate mezzotint: matte smoked-obsidian plate with drypoint grain and warm central halo
  if (cop > 0.001) {
    float mezzGrain = (hash(floor(px * uDpr)) - 0.5) * 0.028;
    vec3 copPlate = vec3(0.066, 0.064, 0.072) + vec3(0.040, 0.033, 0.026) * exp(-max(h, 0.0) * 1.9) + uDecor * mezzGrain * 0.05;
    col = mix(col, copPlate, cop);
  }
  // a printer's stipple of stars (decoration; absent on engraved plates)
  vec2 sp = floor(px * uDpr / 2.0); float s = hash(sp + floor(rd.xy * 40.0));
  col += uDecor * (1.0 - isPlate) * step(0.9965 - 0.0008 * noc, s) * vec3(0.55, 0.52, 0.48) * (1.0 + 0.35 * noc) * hash(sp * 1.7);
  // the air: a glow along the limb, warm toward the sun, gone on the night side
  float thick = 0.06 + 0.035 * alp + 0.02 * frs + 0.025 * ecl;
  float glow = exp(-max(h, 0.0) / (thick * 0.35));
  vec3 n = normalize(cp);
  float dayK = smoothstep(-0.25, 0.35, dot(n, uSun));
#ifdef MADE
  { vec2 here = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y; float madeAir = exp(-max(h, 0.0) / 0.09), madeStar = 0.0;
    vec2 cell = gl_FragCoord.xy / uDpr / 5.0, at = floor(cell), in5 = fract(cell) - 0.5; float sv = hash(at + 3.7);
    madeStar = step(0.994, sv) * exp(-dot(in5, in5) * mix(60.0, 18.0, fract(sv * 977.0))) * (0.35 + 0.65 * fract(sv * 3571.0));
    vec3 madeColour = vec3(0.15, 0.0, 0.0);
    MADE_SKY
    o = vec4(f_screen(min(f_light(madeColour), 1.0)) + (hash(gl_FragCoord.xy) - 0.5) / 160.0, 1.0); return; }
#endif
  vec3 airC = mix(vec3(0.60, 0.66, 0.84), vec3(0.98, 0.84, 0.64), pow(max(dot(rd, uSun), 0.0), 6.0));
  airC = mix(airC, mix(vec3(0.94, 0.44, 0.42), vec3(1.0, 0.74, 0.38), smoothstep(-0.2, 0.7, dot(n, uSun))), alp);
  airC = mix(airC, mix(vec3(0.46, 0.40, 0.76), vec3(0.98, 0.74, 0.42), dayK), noc);
  airC = mix(airC, vec3(0.64, 0.86, 0.99), frs);
  airC = mix(airC, vec3(0.74, 0.50, 0.96), ecl);
  float glowK = mix(max(dayK, 0.22), max(dayK, 0.38), max(alp, max(noc, ecl)));
  col = mix(col, airC, glow * glowK * (0.85 + 0.10 * alp) * uDecor * (1.0 - isPlate) * (1.0 - uMorph));
  // Codex Swiss vellum atlas plate: engraved double neatline and 15-degree compass degree ticks around the globe
  if (vel > 0.001 && uMorph < 0.99) {
    float eyeDist = length(uEyeW);
    float pxWorld = eyeDist / max(uFpx, 1.0);
    float ring1 = 1.0 - smoothstep(0.0, pxWorld * 1.5, abs(h));
    float ring2 = 1.0 - smoothstep(0.0, pxWorld * 1.2, abs(h - pxWorld * 11.0));
    float ang1 = atan(dot(cp, uU), dot(cp, uR));
    float ang2 = atan(dot(cp, uU), -dot(cp, uR));
    float a15 = ang1 * 57.29578 / 15.0;
    float fw15 = min(fwidth(a15), fwidth(ang2 * 57.29578 / 15.0));
    float dTick = abs(fract(a15 + 0.5) - 0.5) / max(fw15, 1e-4);
    float tick = (1.0 - smoothstep(0.4, 1.2, dTick)) * step(0.0, h) * step(h, pxWorld * 11.0);
    float bevel = exp(-max(h, 0.0) / max(pxWorld * 16.0, 1e-4)) * step(0.0, h);
    vec3 ink = vec3(0.19, 0.25, 0.34);
    float plateK = vel * (1.0 - uMorph) * step(0.0, tca);
    col = mix(col, col * 0.91, bevel * 0.55 * plateK);
    col = mix(col, ink, max(ring1 * 0.82, max(ring2 * 0.48, tick * 0.55)) * plateK);
  }
  // Antigravity Florentine portolan plate: engraved double bronze compass bezel with 32-wind ticks (on Lambert disc or globe)
  if (prt > 0.001) {
    float eyeDist = length(uEyeW);
    float pxWorld = eyeDist / max(uFpx, 1.0);
    float dh = h, ang1 = atan(dot(cp, uU), dot(cp, uR)), ang2 = atan(dot(cp, uU), -dot(cp, uR)), validK = step(0.0, tca);
    if (uMorph > 0.5) {
      vec3 P0 = uT * (1.0 + uSea * uZS);
      float den = dot(rd, uT);
      float tp = abs(den) > 1e-5 ? dot(P0 - uEyeW, uT) / den : -1.0;
      vec3 Pp = uEyeW + rd * max(tp, 0.0);
      vec3 vp = Pp - P0;
      dh = length(vp) - 1.90;
      ang1 = atan(dot(vp, uU), dot(vp, uR));
      ang2 = atan(dot(vp, uU), -dot(vp, uR));
      pxWorld = max(tp, 0.1) / max(uFpx, 1.0);
      validK = step(0.0, tp);
    }
    float bandW = pxWorld * 12.5;
    float ringIn = 1.0 - smoothstep(0.0, pxWorld * 1.6, abs(dh));
    float ringMid = 1.0 - smoothstep(0.0, pxWorld * 1.1, abs(dh - pxWorld * 9.5));
    float ringOut = 1.0 - smoothstep(0.0, pxWorld * 1.4, abs(dh - bandW));
    float inBand = step(0.0, dh) * step(dh, bandW);
    float a32 = ang1 * 16.0 / 3.14159265;
    float fw32 = min(fwidth(a32), fwidth(ang2 * 16.0 / 3.14159265));
    float a8 = ang1 * 4.0 / 3.14159265;
    float fw8 = min(fwidth(a8), fwidth(ang2 * 4.0 / 3.14159265));
    float t32 = (1.0 - smoothstep(0.35, 1.1, abs(fract(a32 + 0.5) - 0.5) / max(fw32, 1e-4))) * step(0.0, dh) * step(dh, pxWorld * 6.5);
    float t8 = (1.0 - smoothstep(0.45, 1.25, abs(fract(a8 + 0.5) - 0.5) / max(fw8, 1e-4))) * inBand;
    float bevel = exp(-max(dh, 0.0) / max(pxWorld * 18.0, 1e-4)) * step(0.0, dh);
    vec3 bronze = vec3(0.30, 0.21, 0.14);
    vec3 verm = vec3(0.58, 0.21, 0.14);
    float pk = prt * validK;
    col = mix(col, col * 0.90, bevel * 0.52 * pk);
    col = mix(col, vec3(0.855, 0.785, 0.650), inBand * 0.58 * pk);
    col = mix(col, bronze, max(ringIn * 0.88, max(ringOut * 0.76, max(ringMid * 0.42, t32 * 0.55))) * pk);
    col = mix(col, verm, t8 * 0.80 * pk);
  }
  // Antigravity smoked copperplate mezzotint: antique-brass astrolabe vernier bezel (5°/15°/90° ticks)
  if (cop > 0.001 && uMorph < 0.99) {
    float eyeDist = length(uEyeW);
    float pxWorld = eyeDist / max(uFpx, 1.0);
    float r1 = 1.0 - smoothstep(0.0, pxWorld * 1.4, abs(h));
    float r2 = 1.0 - smoothstep(0.0, pxWorld * 1.2, abs(h - pxWorld * 11.0));
    float r3 = 1.0 - smoothstep(0.0, pxWorld * 1.1, abs(h - pxWorld * 15.0));
    float ang1 = atan(dot(cp, uU), dot(cp, uR));
    float ang2 = atan(dot(cp, uU), -dot(cp, uR));
    float a5 = ang1 * 36.0 / 3.14159265;
    float fw5 = min(fwidth(a5), fwidth(ang2 * 36.0 / 3.14159265));
    float t5 = (1.0 - smoothstep(0.35, 1.05, abs(fract(a5 + 0.5) - 0.5) / max(fw5, 1e-4))) * step(0.0, h) * step(h, pxWorld * 6.0);
    float a15 = ang1 * 12.0 / 3.14159265;
    float fw15 = min(fwidth(a15), fwidth(ang2 * 12.0 / 3.14159265));
    float t15 = (1.0 - smoothstep(0.4, 1.15, abs(fract(a15 + 0.5) - 0.5) / max(fw15, 1e-4))) * step(0.0, h) * step(h, pxWorld * 11.0);
    float a90 = ang1 * 2.0 / 3.14159265;
    float fw90 = min(fwidth(a90), fwidth(ang2 * 2.0 / 3.14159265));
    float t90 = (1.0 - smoothstep(0.45, 1.25, abs(fract(a90 + 0.5) - 0.5) / max(fw90, 1e-4))) * step(0.0, h) * step(h, pxWorld * 19.0);
    float inRing = step(0.0, h) * step(h, pxWorld * 15.0);
    vec3 brass = vec3(0.78, 0.65, 0.42);
    vec3 gilt = vec3(0.92, 0.80, 0.54);
    float ck = cop * (1.0 - uMorph) * step(0.0, tca);
    col = mix(col, vec3(0.11, 0.10, 0.095), inRing * 0.65 * ck);
    col = mix(col, brass, max(r1 * 0.86, max(r2 * 0.62, max(r3 * 0.44, max(t5 * 0.42, t15 * 0.72)))) * ck);
    col = mix(col, gilt, t90 * 0.90 * ck);
  }
  // without decoration the air is a single engraved line at the limb
  col = mix(col, vec3(0.55, 0.53, 0.50), (1.0 - uDecor) * (1.0 - isPlate) * (1.0 - smoothstep(0.0, 0.0035 * length(uEyeW), abs(h))) * step(0.0, tca));
  o = vec4(col, 1.0);
}`;

// ---- 4. tracks: instanced capsules in screen space (projected on the CPU), depth-tested against the land
const VS_LINE = `#version 300 es
layout(location=0) in vec2 aCorner;   // x: 0..1 along, y: -1..1 across
layout(location=1) in vec4 aAB;       // a.xy, b.xy (css px)
layout(location=2) in vec4 aP;        // d0 (css px along the polyline), width px, style, param
layout(location=3) in vec4 aCol;
layout(location=4) in vec2 aZ;        // ndc depth at a and b
uniform vec2 uRes; uniform float uDpr;
uniform vec4 uMask[48]; uniform highp int uNMask;   // where the names stand (css px)
out vec2 vLocal, vCss; out float vLen, vHW, vS0, vStyle, vParam; out vec4 vCol; flat out int vNamed;
void main(){
  vec2 res = uRes / uDpr;
  vec2 a = aAB.xy, b = aAB.zw;
  vec2 d = b - a; float L = length(d); vec2 t = L > 1e-4 ? d / L : vec2(1.0, 0.0); vec2 nn = vec2(-t.y, t.x);
  float hw = aP.y * 0.5; float ext = hw + 1.5;
  float s = aCorner.x * (L + 2.0 * ext) - ext;
  float across = (aP.z > 7.5 && aP.z < 8.5) || (aP.z > 11.5 && aP.z < 12.5) ? hw * 2.6 + 1.5 : ext;
  vec2 p = a + t * s + nn * aCorner.y * across;
  vLocal = vec2(s, aCorner.y * across); vCss = p; vLen = L; vHW = hw;
  vS0 = aP.x; vStyle = aP.z; vParam = aP.w; vCol = aCol;
  // whether a name may break this piece: only then every point of it is asked how far the names are
  vNamed = 0; float reach = ext + across + 3.5; vec2 lo = min(a, b) - reach, hi = max(a, b) + reach;
  for (int i = 0; i < 48; i++) { if (i >= uNMask) break; if (all(lessThan(lo, uMask[i].zw)) && all(greaterThan(hi, uMask[i].xy))) { vNamed = 1; break; } }
  float z = mix(aZ.x, aZ.y, clamp(s / max(L, 1e-4), 0.0, 1.0));
  gl_Position = vec4(p / res * 2.0 - 1.0, z, 1.0); gl_Position.y = -gl_Position.y;
}`;
const FS_LINE = `#version 300 es
precision highp float;
in vec2 vLocal, vCss; in float vLen, vHW, vS0, vStyle, vParam; in vec4 vCol; flat in int vNamed; out vec4 o;
uniform float uTime;
uniform vec4 uMask[48];
uniform highp int uNMask;
uniform vec4 uVp;
uniform float uPortBorder;
float band(float x, float on, float period){ float m = mod(x, period); return 1.0 - smoothstep(on - 0.6, on + 0.6, m) ; }
void main(){
  if (uPortBorder > 0.5) {
    float bx = min(vCss.x - uVp.x, uVp.z - vCss.x);
    float by = min(vCss.y - uVp.y, uVp.w - vCss.y);
    if (min(bx, by) < 12.2) discard;
  }
  float s = vLocal.x, v = vLocal.y;
  float sc = clamp(s, 0.0, vLen);
  float dCap = length(vec2(s - sc, v));                 // distance to the axis (round caps)
  float hw = vHW, st = vStyle;
  int S = int(st + 0.5);
  float hollow = 0.0; if (st > 19.5) { hollow = 1.0; S -= 20; }
  float pos = vS0 + s;                                  // along, in css px, continuous along a polyline
  float a = 1.0 - smoothstep(hw - 0.5, hw + 0.5, dCap);
  float u = hw * 2.0;                                   // the pattern's unit grows with the stroke
  if (S == 1) {        // wrote: double line
    float off = abs(abs(v) - hw * 0.62); a = (1.0 - smoothstep(hw * 0.3 - 0.4, hw * 0.3 + 0.5, off)) * step(dCap - abs(v), 0.01 + hw);
  } else if (S == 2) { // annotates: short dashes
    a *= band(pos, 2.2 * u, 3.6 * u);
  } else if (S == 3) { // echoes: round dots
    float per = 2.4 * u; float c = (floor(pos / per) + 0.5) * per; float dd = length(vec2(pos - c, v)); a = 1.0 - smoothstep(hw * 1.05 - 0.5, hw * 1.05 + 0.5, dd);
  } else if (S == 4) { // cites: dash-dot
    float per = 6.0 * u; float m = mod(pos, per); a *= (m < 3.0 * u ? 1.0 : 0.0) + ((m > 4.0 * u && m < 4.8 * u) ? 1.0 : 0.0);
  } else if (S == 5) { // recalls: long dashes
    a *= band(pos, 5.5 * u, 7.5 * u);
  } else if (S == 6) { // drafts: dash-dot-dot
    float per = 8.0 * u; float m = mod(pos, per); a *= (m < 3.0 * u ? 1.0 : 0.0) + ((m > 4.0 * u && m < 4.7 * u) ? 1.0 : 0.0) + ((m > 5.7 * u && m < 6.4 * u) ? 1.0 : 0.0);
  } else if (S == 7) { // inferred: rings spaced by doubt (confidence in param)
    float per = u * (2.6 + 9.0 * (1.0 - vParam)); float c = (floor(pos / per) + 0.5) * per; float dd = length(vec2(pos - c, v));
    float r = hw * 1.25; a = 1.0 - smoothstep(0.55, 1.2, abs(dd - r)); hollow = 0.0;
  } else if (S == 8) { // bridges: a ticked line (a discovered way)
    float core = 1.0 - smoothstep(hw - 0.5, hw + 0.5, dCap);
    float tick = (1.0 - smoothstep(0.6, 1.3, abs(mod(pos, 16.0) - 8.0))) * (1.0 - smoothstep(hw * 1.9 - 0.5, hw * 1.9 + 0.5, abs(v))) * step(0.0, s) * step(s, vLen);
    a = max(core, tick);
  } else if (S == 9) { // a route under way: travelling marks (decoration flag is set by the caller)
    a *= 1.0;
  } else if (S == 12) { // an agent's expedition: a crisp survey line threaded with open lozenges. Nothing on the record is drawn this way
    float per = 6.2 * u; float c = (floor(pos / per) + 0.5) * per; vec2 q = vec2(pos - c, v);
    float dz = (abs(q.x) / (u * 1.55) + abs(q.y) / (hw * 2.0)) - 1.0; float rim = 1.0 - smoothstep(0.0, 0.44, abs(dz));
    float hair = (1.0 - smoothstep(0.6, 1.3, abs(v))) * step(0.0, dz);
    a = max(rim, hair) * step(-hw * 2.0, s) * step(s, vLen + hw * 2.0); hollow = 0.0;
  }
  if (hollow > 0.5) { float rim = smoothstep(hw - 1.6, hw - 0.9, dCap); a *= max(rim, 0.0); }
  // engraved map knockout: break roads, expeditions, and relation threads cleanly around label letters so the ground beneath shows through
  if (a <= 0.003) discard;
  if (vNamed > 0) {
    float kMin = 1.0;
    for (int i = 0; i < 48; i++) {
      if (i >= uNMask) break;
      vec4 m = uMask[i];
      vec2 c = 0.5 * (m.xy + m.zw);
      vec2 b = 0.5 * (m.zw - m.xy);
      vec2 q = abs(vCss - c) - b;
      float dm = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
      kMin = min(kMin, smoothstep(0.0, 3.5, dm));
      if (kMin <= 0.002) discard;
    }
    a *= kMin;
  }
  if (a <= 0.003) discard;
  o = vec4(vCol.rgb * vCol.a * a, vCol.a * a);
}`;

// ---- 5. survey marks: one glyph per record type; solid on real records, open on generated ones
const VS_MARK = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aM;   // x, y (css px), size px, shape
layout(location=2) in vec4 aCol; // rgb, alpha
layout(location=3) in vec2 aF;   // fill (1 real, 0 generated), ring emphasis
layout(location=4) in float aZ;  // ndc depth
uniform vec2 uRes; uniform float uDpr;
out vec2 vUv; out float vShape, vSize, vFill, vRing; out vec4 vCol;
void main(){
  vec2 res = uRes / uDpr;
  vec2 c = aM.xy;
  float sz = aM.z + 3.0;
  vec2 p = c + aCorner * sz;
  vUv = aCorner * sz; vSize = aM.z; vShape = aM.w; vCol = aCol; vFill = aF.x; vRing = aF.y;
  gl_Position = vec4(p / res * 2.0 - 1.0, aZ, 1.0); gl_Position.y = -gl_Position.y;
  if (aCol.a <= 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FS_MARK = `#version 300 es
precision highp float;
in vec2 vUv; in float vShape, vSize, vFill, vRing; in vec4 vCol; out vec4 o;
float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float sdTri(vec2 p, float r){ const float k = 1.7320508; p.x = abs(p.x) - r; p.y = p.y + r / k; if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0; p.x -= clamp(p.x, -2.0 * r, 0.0); return -length(p) * sign(p.y); }
float sdStar(vec2 p, float r){ float a = atan(p.y, p.x); float k = cos(floor(0.5 + a / 1.2566) * 1.2566 - a) * length(p); float st = 0.5 + 0.5 * cos(a * 5.0); return length(p) - r * (0.55 + 0.45 * st); }
void main(){
  vec2 p = vUv; float r = vSize * 0.5; int S = int(vShape + 0.5);
  float d;
  if (S == 0) d = sdBox(p, vec2(r * 0.82)) ;                         // work: square
  else if (S == 1) d = min(sdBox(p, vec2(r, r * 0.22)), sdBox(p, vec2(r * 0.22, r)));   // author: cross
  else if (S == 2) d = length(p) - r * 0.8;                          // passage: circle
  else if (S == 3) d = (abs(p.x) + abs(p.y)) * 0.7071 - r * 0.72;    // note: diamond
  else if (S == 4) d = sdTri(vec2(p.x, p.y), r * 0.95);              // memory: triangle pointing down (y down screen)
  else if (S == 5) d = sdTri(vec2(p.x, -p.y), r * 0.95);             // scene: triangle up
  else if (S == 6) { vec2 q = abs(vec2(p.x + p.y, p.x - p.y)) * 0.7071; d = min(sdBox(q, vec2(r * 0.9, r * 0.2)), sdBox(q, vec2(r * 0.2, r * 0.9))); } // character: x
  else if (S == 7) d = sdStar(p, r * 1.05);                          // motif: star
  else if (S == 8) { vec2 q = abs(p); d = max(q.x * 0.866 + q.y * 0.5, q.y) - r * 0.78; }   // hypothesis: hexagon
  else if (S == 9) { float a = atan(p.y, p.x); d = length(p) - r * (0.62 + 0.38 * pow(abs(cos(a * 4.0)), 3.0)); } // discovery: burst
  else if (S == 10) d = sdTri(vec2(p.x, -p.y), r);                   // summit triangle
  else d = length(p) - r;                                            // dust
  float aa = 0.75;
  float fillA = 1.0 - smoothstep(-aa, aa, d);
  float outline = 1.0 - smoothstep(0.55, 1.25, abs(d + 0.4));
  float halo = 1.0 - smoothstep(0.0, 1.8, d - 0.6);
  vec3 bone = vec3(0.96, 0.93, 0.84);
  vec3 c; float a;
  if (S == 11) { c = vCol.rgb; a = fillA; }
  else if (vFill > 0.5) { // real record: solid bone with an ink rim and a centre dot of its hand
    float dot_ = 1.0 - smoothstep(r * 0.26 - 0.5, r * 0.26 + 0.5, length(p));
    c = mix(bone, vCol.rgb, max(outline, dot_ * step(1.5, r)));
    a = max(fillA, outline);
    c = mix(vec3(0.1, 0.12, 0.1), c, a / max(a, 1e-3));
  } else {                // generated: an open mark
    c = vCol.rgb; a = outline;
  }
  // a faint bone halo under every mark keeps it legible on dark ground
  float A = max(a, halo * 0.45 * (1.0 - a));
  vec3 C = mix(bone, c, a / max(A, 1e-3));
  if (vRing > 0.0) { float ring = 1.0 - smoothstep(0.6, 1.4, abs(length(p) - r - 4.0)); C = mix(C, vec3(0.78, 0.22, 0.1), ring); A = max(A, ring * vRing); }
  A *= vCol.a;
  if (A <= 0.003) discard;
  o = vec4(C * A, A);
}`;

// The programs are begun as soon as the canvas is there, while the archive is still on its way (index.html).
// An agent's mood, and the strokes on steep ground that only show close by, wait for the whole program.
const NO_MOOD = { uMood: 'vec4(0.0)', uMood2: 'vec4(0.0)', uHach: '0.0' };
const early = (() => {
  const canvas = typeof document !== 'undefined' && document.getElementById('gl');
  const gl = canvas && canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;
  return { canvas, gl, programs: beginPrograms(gl, {
    splat: [VS_SPLAT, FS_SPLAT], add: [VS_FULL, FS_ADD], read: [VS_FULL, FS_READ],
    land: [VS_LAND, FS_LAND, NO_MOOD], space: [VS_FULL, FS_SPACE], line: [VS_LINE, FS_LINE], mark: [VS_MARK, FS_MARK],
  }) };
})();

export const RES = { L: 128, F: 384, C: 1536, READ: 192 };

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen|lavapipe/i;

export function rendererBudget(rendererName) {
  const isSoftware = SOFTWARE_RE.test(String(rendererName || ''));
  return {
    isSoftware,
    globeM: isSoftware ? 48 : 160,
    patchM: isSoftware ? 80 : 300,
    resF: isSoftware ? 256 : RES.F,
    resC: isSoftware ? 512 : RES.C,
    dprCap: isSoftware ? 1 : 2,
  };
}

function detectRendererName(gl) {
  const names = [String(gl.getParameter(gl.RENDERER) || '')];
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) names.push(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || ''));
  return names.join(' ');
}

export async function createRenderer() {
  if (!early) return null;
  const { gl, programs } = early;
  const budget = rendererBudget(detectRendererName(gl));
  const { isSoftware } = budget;
  const floatBlend = !!gl.getExtension('EXT_float_blend');
  const floatLinear = !!gl.getExtension('OES_texture_float_linear');
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const P = await programs.ready();
  const emptyVAO = gl.createVertexArray();
  const R = { gl, P, isSoftware, floatBlend, floatLinear, timerExt, gpuMs: 0, queries: [] };
  // storage: with float blending, one or two 32-bit channels; without it, half floats in four
  const fmt1 = floatBlend ? [gl.R32F, gl.RED, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
  const fmt2 = floatBlend ? [gl.RG32F, gl.RG, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
  const filt = floatBlend && !floatLinear ? gl.NEAREST : gl.LINEAR;

  function arr(size, f) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, f[0], size, size, 6);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, filt); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbs = []; for (let l = 0; l < 6; l++) { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, l); fbs.push(fb); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { t, fbs, size };
  }
  function tex2(w, h, ifmt, fmt, type, filter, data = null) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function fbo(t) { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return f; }
  function quadVAO(corners, setup) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const cb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, cb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ib); setup(ib);
    gl.bindVertexArray(null); return { vao, ib };
  }
  const SQ = [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1];
  const LQ = [0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1];
  const attr = (loc, n, stride, off) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(loc, 1); };
  function gridMesh(n, fill) {
    const vtx = [], idx = [];
    fill(vtx, idx);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vtx), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const eb = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null); return { vao, n: idx.length };
  }

  R.upload = function (world) {
    R.world = world;
    const { N, dirs, nw, year } = world;
    const inst = new Float32Array(Math.max(1, N) * 5);
    for (let i = 0; i < N; i++) { inst[5 * i] = dirs[3 * i]; inst[5 * i + 1] = dirs[3 * i + 1]; inst[5 * i + 2] = dirs[3 * i + 2]; inst[5 * i + 3] = nw[i]; inst[5 * i + 4] = year[i]; }
    R.splatQ = quadVAO(SQ, () => { gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW); attr(1, 3, 20, 0); attr(2, 1, 20, 12); attr(3, 1, 20, 16); });
    R.came = gl.createBuffer(); gl.bindVertexArray(R.splatQ.vao); R.comes(new Float32Array(Math.max(1, N)).fill(ALWAYS)); attr(4, 1, 0, 0); gl.bindVertexArray(null);
    R.L = arr(RES.L, fmt2); R.F = arr(budget.resF, fmt2); R.C = arr(budget.resC, fmt1);
    R.readT = tex2(RES.READ, RES.READ, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST); R.readF = fbo(R.readT);
    // the strata table: sixteen year heights per massif, four texels to a massif
    const syH = Math.max(1, world.C);
    const sy = new Float32Array(4 * syH * 4);
    if (world.Sy && world.Sy.length) sy.set(world.Sy.subarray(0, sy.length));
    R.syT = tex2(4, syH, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST, sy);
    // the globe: a cube-sphere (full 160 cells/face on hardware GPUs; lighter 48 cells/face on software WebGL)
    const globe = (M) => gridMesh(M, (vtx, idx) => {
      for (let f = 0; f < 6; f++) {
        const [n, s, t] = FACES[f]; const base = vtx.length / 3;
        for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) { const u = i / M * 2 - 1, v = j / M * 2 - 1; vtx.push(n[0] + s[0] * u + t[0] * v, n[1] + s[1] * u + t[1] * v, n[2] + s[2] * u + t[2] * v); }
        for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const a = base + i + (M + 1) * j, b = a + 1, c = a + M + 1, dd = c + 1; idx.push(a, b, c, b, dd, c); }
      }
    });
    R.globe = globe(budget.globeM);
    // the patch under the eye (full 300x300 on hardware GPUs; 80x80 on software WebGL)
    const patch = (PM) => gridMesh(PM, (vtx, idx) => {
      for (let j = 0; j <= PM; j++) for (let i = 0; i <= PM; i++) vtx.push(i / PM * 2 - 1, j / PM * 2 - 1, 0);
      for (let j = 0; j < PM; j++) for (let i = 0; i < PM; i++) { const a = i + (PM + 1) * j, b = a + 1, c = a + PM + 1, dd = c + 1; idx.push(a, b, c, b, dd, c); }
    });
    R.patch = patch(budget.patchM);
    // and both with a fifth of the cells, for a computer that needs it while the globe turns (../../pace.js)
    let few = null; R.light = false; R.meshes = () => (R.light && !isSoftware ? (few ||= { globe: globe(72), patch: patch(130) }) : R);
    R.lines = quadVAO(LQ, () => { gl.bufferData(gl.ARRAY_BUFFER, 56 * 1024, gl.DYNAMIC_DRAW); attr(1, 4, 56, 0); attr(2, 4, 56, 16); attr(3, 4, 56, 32); attr(4, 2, 56, 48); });
    R.lines.cap = 1024; R.lines.n = 0;
    R.marks = quadVAO(SQ, () => { gl.bufferData(gl.ARRAY_BUFFER, 44 * 1024, gl.DYNAMIC_DRAW); attr(1, 4, 44, 0); attr(2, 4, 44, 16); attr(3, 2, 44, 32); attr(4, 1, 44, 40); });
    R.marks.cap = 1024; R.marks.n = 0;
  };
  R.setStrata = function (world) {
    const syH = Math.max(1, world.C);
    const sy = new Float32Array(4 * syH * 4);
    if (world.Sy && world.Sy.length) sy.set(world.Sy.subarray(0, sy.length));
    gl.bindTexture(gl.TEXTURE_2D, R.syT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, syH, 0, gl.RGBA, gl.FLOAT, sy);
  };

  // splat the three scales onto the six faces, read back if asked, then add league and furlong into the chain layer
  R.comes = (came) => { gl.bindBuffer(gl.ARRAY_BUFFER, R.came); gl.bufferData(gl.ARRAY_BUFFER, came, gl.STATIC_DRAW); };   // the day of each record (../../came.js)
  R.at = EVER;
  R.splat = function (year, readBack) {
    const w = R.world;
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(P.splat.p); gl.bindVertexArray(R.splatQ.vao);
    gl.uniform1f(P.splat.u.uYear, year); gl.uniform1f(P.splat.u.uRecent, LAST_YEAR - 1); gl.uniform1f(P.splat.u.uAt, R.at);
    [R.L, R.F, R.C].forEach((K, k) => {
      gl.uniform1f(P.splat.u.uSigma, w.sig[k]);
      for (let f = 0; f < 6; f++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, K.fbs[f]); gl.viewport(0, 0, K.size, K.size);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        const [n, s, t] = FACES[f]; gl.uniform3fv(P.splat.u.uN, n); gl.uniform3fv(P.splat.u.uS, s); gl.uniform3fv(P.splat.u.uT, t);
        if (w.N > 0) gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, w.N);
      }
    });
    gl.bindVertexArray(emptyVAO);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.L.t);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.F.t);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.C.t);
    let out = null;
    if (readBack) {
      gl.disable(gl.BLEND);
      gl.useProgram(P.read.p); gl.uniform1i(P.read.u.uL, 0); gl.uniform1i(P.read.u.uF, 1); gl.uniform1i(P.read.u.uC, 2); gl.uniform2f(P.read.u.uRes, RES.READ, RES.READ);
      const G = RES.READ; out = new Float32Array(6 * G * G * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, R.readF); gl.viewport(0, 0, G, G);
      for (let f = 0; f < 6; f++) { gl.uniform1f(P.read.u.uLayer, f); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(0, 0, G, G, gl.RGBA, gl.FLOAT, out.subarray(f * G * G * 4, (f + 1) * G * G * 4)); }
      gl.enable(gl.BLEND);
    }
    gl.useProgram(P.add.p); gl.uniform1i(P.add.u.uL, 0); gl.uniform1i(P.add.u.uF, 1); gl.uniform2f(P.add.u.uRes, R.C.size, R.C.size);
    for (let f = 0; f < 6; f++) { gl.bindFramebuffer(gl.FRAMEBUFFER, R.C.fbs[f]); gl.viewport(0, 0, R.C.size, R.C.size); gl.uniform1f(P.add.u.uLayer, f); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  };

  function ensure(buf, n, stride) { if (n <= buf.cap) return; buf.cap = Math.max(n, buf.cap * 2); gl.bindBuffer(gl.ARRAY_BUFFER, buf.ib); gl.bufferData(gl.ARRAY_BUFFER, buf.cap * stride, gl.DYNAMIC_DRAW); }
  R.labelMask = new Float32Array(48 * 4); R.labelMaskN = 0;
  R.setLabelMasks = function (arr2, n) { R.labelMaskN = Math.min(48, n | 0); if (R.labelMaskN > 0) R.labelMask.set(arr2.subarray(0, R.labelMaskN * 4)); };
  R.setLines = function (arr2, n) { R.lines.n = n; if (!n) return; ensure(R.lines, n, 56); gl.bindBuffer(gl.ARRAY_BUFFER, R.lines.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr2, 0, n * 14); };
  R.setMarks = function (arr2, n) { R.marks.n = n; if (!n) return; ensure(R.marks, n, 44); gl.bindBuffer(gl.ARRAY_BUFFER, R.marks.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr2, 0, n * 11); };

  /* What an agent composed (../../composed.js), worn instead of the atlas; null: as it was. */
  R.made = null;
  const change = wardrobe(gl, programs, { land: [VS_LAND, withConstants(FS_LAND, NO_MOOD)], space: [VS_FULL, FS_SPACE] });
  R.wear = async (composed, truths) => { const next = await change(composed, truths?.groups); if (next === undefined) return false; R.made = next; return true; };
  R.weigh = (nw) => {   // how much ground each record raises
    const { N, dirs, year } = R.world, inst = new Float32Array(Math.max(1, N) * 5);
    for (let i = 0; i < N; i++) inst.set([dirs[3 * i], dirs[3 * i + 1], dirs[3 * i + 2], nw[i], year[i]], 5 * i);
    gl.bindBuffer(gl.ARRAY_BUFFER, R.splatQ.ib); gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW);
  };
  const madeUniforms = (Q, S) => { dress(gl, R.made, Q, S.decoTime, S.reduced); gl.uniform1f(Q.u.uTop ?? null, R.world.top || 1); };
  // the space, the air and the land, into whatever target is bound (the screen, or the small probe for label ink)
  function drawWorld(S, C, w, h, dpr) {
    const W0 = R.world;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND); gl.depthMask(true);
    gl.clearColor(0.065, 0.07, 0.1, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    const T = R.made ? R.made.land : programs.pick('land', !S.mood.some(Boolean) && !S.mood2.some(Boolean) && !S.hach); gl.useProgram(T.p); if (R.made) madeUniforms(T, S);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.C.t); gl.uniform1i(T.u.uH, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.F.t); gl.uniform1i(T.u.uF, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, R.syT); gl.uniform1i(T.u.uSyT, 2);
    gl.uniform4fv(T.u.uMC, S.mc); gl.uniform4fv(T.u.uMR, S.mr); gl.uniform4fv(T.u.uMF, S.mf); gl.uniform1i(T.u.uNC, W0.C);
    gl.uniform3fv(T.u.uStrata, S.strataCols);
    gl.uniformMatrix4fv(T.u.uVP, false, C.VP); gl.uniform3fv(T.u.uO, C.O);
    gl.uniform3fv(T.u.uT, C.T); gl.uniform3fv(T.u.uE1, C.E1); gl.uniform3fv(T.u.uE2, C.E2); gl.uniform1f(T.u.uMorph, S.morph);
    gl.uniform2f(T.u.uRes, w, h); gl.uniform1f(T.u.uDpr, dpr);
    gl.uniform1f(T.u.uZS, C.ZS); gl.uniform1f(T.u.uShadeZ, S.shadeZ); gl.uniform1f(T.u.uSea, W0.seaLevel); gl.uniform1f(T.u.uHref, W0.Href);
    gl.uniform1f(T.u.uTime, S.decoTime ?? S.time); gl.uniform1f(T.u.uDecor, S.decor ? 1 : 0); gl.uniform1f(T.u.uI0, S.I0); gl.uniform1f(T.u.uDim, S.dim);
    gl.uniform1f(T.u.uHach, S.hach); gl.uniform1f(T.u.uLift, C.lift); gl.uniform1f(T.u.uSigF, W0.sig[1]); gl.uniform1f(T.u.uDist, C.dist);
    gl.uniform1f(T.u.uGrat, S.grat); gl.uniform1f(T.u.uNight, S.nightLights);
    gl.uniform3fv(T.u.uSun, S.sun); gl.uniform3fv(T.u.uSunCol, S.sunCol); gl.uniform3fv(T.u.uSkyCol, S.skyCol); gl.uniform3fv(T.u.uEye, C.Ew);
    gl.uniform4fv(T.u.uLevelW, S.levelW); gl.uniform4fv(T.u.uMood, S.mood); gl.uniform4fv(T.u.uMood2, S.mood2);
    gl.uniform4f(T.u.uVp, S.vl, S.vt, S.vr, S.vb);
    // the fine patch under the eye first; the globe after it, pushed back in depth, so the patch wins where both are
    let sub = false;
    if (C.patchR > 0) {
      gl.uniform1i(T.u.uMode, 1); gl.uniform1f(T.u.uPR, C.patchR);
      const { patch } = R.meshes(); gl.bindVertexArray(patch.vao); gl.drawElements(gl.TRIANGLES, patch.n, gl.UNSIGNED_INT, 0); sub = true;
    }
    if (sub) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 16); }
    const { globe } = R.meshes(); gl.uniform1i(T.u.uMode, 0); gl.bindVertexArray(globe.vao); gl.drawElements(gl.TRIANGLES, globe.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.CULL_FACE);
    // the space and the air last, as far away as there is: they are worked out only where no land stands before them
    const K = R.made ? R.made.space : P.space; gl.useProgram(K.p); gl.bindVertexArray(emptyVAO); if (R.made) madeUniforms(K, S);
    gl.uniform2f(K.u.uRes, w, h); gl.uniform1f(K.u.uDpr, dpr); gl.uniform1f(K.u.uFpx, C.fpx); gl.uniform2f(K.u.uVc, S.vcx, S.vcy);
    gl.uniform3fv(K.u.uF, C.F); gl.uniform3fv(K.u.uU, C.U); gl.uniform3fv(K.u.uR, C.R); gl.uniform3fv(K.u.uEyeW, C.Ew); gl.uniform3fv(K.u.uSun, S.sun); gl.uniform3fv(K.u.uT, C.T);
    gl.uniform1f(K.u.uDecor, S.decor ? 1 : 0); gl.uniform1f(K.u.uZS, C.ZS); gl.uniform1f(K.u.uSea, W0.seaLevel);
    gl.uniform1f(K.u.uMorph, S.morph); gl.uniform4fv(K.u.uMood, S.mood); gl.uniform4fv(K.u.uMood2, S.mood2);
    gl.depthMask(false); gl.depthRange(1, 1); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthRange(0, 1);
  }

  R.draw = function (S, C) {
    let q = null;
    if (timerExt && S.hud) { q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); }
    const w = Math.round(S.W * S.dpr), h = Math.round(S.H * S.dpr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    drawWorld(S, C, w, h, S.dpr);
    gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (R.lines.n) {
      const L = P.line; gl.useProgram(L.p); gl.uniform2f(L.u.uRes, w, h); gl.uniform1f(L.u.uDpr, S.dpr); gl.uniform1f(L.u.uTime, S.decoTime ?? S.time);
      gl.uniform1i(L.u.uNMask, R.labelMaskN);
      gl.uniform4f(L.u.uVp, S.vl, S.vt, S.vr, S.vb);
      gl.uniform1f(L.u.uPortBorder, S.portolanBorder ? 1 : 0);
      if (R.labelMaskN > 0) gl.uniform4fv(L.u.uMask, R.labelMask);
      gl.bindVertexArray(R.lines.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, R.lines.n);
    }
    if (R.marks.n) {
      const M = P.mark; gl.useProgram(M.p); gl.uniform2f(M.u.uRes, w, h); gl.uniform1f(M.u.uDpr, S.dpr);
      gl.bindVertexArray(R.marks.vao); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, R.marks.n);
    }
    gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    if (q) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); R.queries.push(q); }
    while (R.queries.length) {
      const q0 = R.queries[0];
      if (!gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) R.gpuMs = R.gpuMs * 0.9 + gl.getQueryParameter(q0, gl.QUERY_RESULT) / 1e6 * 0.1;
      gl.deleteQuery(q0); R.queries.shift();
    }
  };

  // the ground under the lettering, read back at a quarter size WITHOUT stalling: the pixels go into a PBO, a fence
  // is set, and the next call collects them only once the GPU says they are ready (STREAM_COPY avoids Chromium's
  // spurious READ-usage shadow-copy warning while keeping async non-stalling readback)
  // The page stands still until the card hands them over, longer the slower the card is. While the camera travels (travels: the
  // time of the picture) it asks the less often for that, and the names keep to the ground they had last.
  R.probe = function (S, C, travels = 0) {
    const k = 0.25, w = Math.max(16, Math.round(S.W * k)), h = Math.max(16, Math.round(S.H * k));
    if (!R.pr || R.pr.w !== w || R.pr.h !== h) {
      if (R.pr) { if (R.pr.fence) gl.deleteSync(R.pr.fence); gl.deleteFramebuffer(R.pr.f); gl.deleteTexture(R.pr.t); gl.deleteRenderbuffer(R.pr.d); gl.deleteBuffer(R.pr.pbo); }
      const t = tex2(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST); const f = fbo(t);
      const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      const pbo = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, w * h * 4, gl.STREAM_COPY); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      R.pr = { w, h, t, f, d, pbo, px: new Uint8Array(w * h * 4), k, fence: null, next: 0, ready: false, key: '', pendKey: '' };
    }
    const pr = R.pr;
    if (pr.fence) {
      if (gl.getSyncParameter(pr.fence, gl.SYNC_STATUS) !== gl.SIGNALED) return pr.ready ? pr : null;
      const asked = performance.now();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pr.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pr.px); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      if (travels) pr.next = travels + Math.min(1000, (performance.now() - asked) * 16);
      gl.deleteSync(pr.fence); pr.fence = null; pr.ready = true; pr.key = pr.pendKey;
      return pr;
    }
    if (travels && travels < pr.next) return pr;
    let foldSum = 0; for (let i = 0; i < 48; i++) foldSum += S.mf[i];
    const key = `${R.made ? R.made.n + ':' + Math.floor((S.decoTime || 0) / 2) : 0}|${C.T[0].toFixed(3)},${C.T[1].toFixed(3)},${C.T[2].toFixed(3)}|${C.N[0].toFixed(2)},${C.N[1].toFixed(2)}|${C.D.toFixed(4)}|${S.morph.toFixed(2)}|${S.exag.toFixed(2)}|${S.yearShown.toFixed(2)},${R.at.toFixed(3)}|${S.sun[0].toFixed(2)},${S.sun[1].toFixed(2)},${S.sun[2].toFixed(2)}|${S.decor ? 1 : 0}|${S.dim.toFixed(2)}|${foldSum.toFixed(1)}|${S.mood[0].toFixed(2)},${S.mood[1].toFixed(2)},${S.mood[2].toFixed(2)},${S.mood[3].toFixed(2)}|${S.mood2[0].toFixed(2)},${S.mood2[1].toFixed(2)},${S.mood2[2].toFixed(2)}`;
    if (pr.ready && pr.key === key) return pr;
    pr.pendKey = key;
    gl.bindFramebuffer(gl.FRAMEBUFFER, pr.f);
    drawWorld(S, C, w, h, k);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pr.pbo); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    pr.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return pr.ready ? pr : null;
  };
  return R;
}
