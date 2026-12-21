// render.js — WebGL2 passes for the Neural plate.
//   1 density splat (data: where the cells are)      → low-res RGBA16F, additive
//   2 paper + nucleus wash + stippled tissue tone      → scene target
//   3 fibres (every real edge, one strip each)         → scene, absorbance (dst *= 1 - src)
//   4 terminals: boutons on targets / growth cones     → scene, absorbance
//   5 somata (cell type by node type)                  → scene, absorbance
//   6 composite (light ground or dark-field negative)  → screen
// Ink is modelled as absorbance and multiplied into the paper, which is commutative (no sorting)
// and stacks like real ink: a hundred fibres sharing a trunk go black, one fibre stays a hairline.

const PW = 2048;          // path texture width (samples)
const EPR = 1024;         // edges per row in the edge texture (3 texels each)
const NPR = 1024;         // nodes per row in the node texture (2 texels each)

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uDpr, uDecor, uGrowOn, uFocusOn, uGolgi, uGolgiFaint, uFlash, uPulseE, uPulseS, uPulseDir, uPulseOn;
uniform float uStart[32]; uniform float uRedraw[32];
float h11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
`;
const QUAD = `vec2 corner(){ return vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0; }`;

// ------------------------------------------------------------------------------------ 1 density
const SPLAT_VS = COMMON + QUAD + `
uniform sampler2D uNode;
out vec2 vQ;
void main(){
  int id = gl_InstanceID;
  vec4 a = texelFetch(uNode, ivec2((id % ${NPR}) * 2, id / ${NPR}), 0);
  vec2 c = corner(); float R = 46.0;
  vQ = c * R;
  vec2 px = (a.xy - uCenter) * uZoom + c * R * uZoom;
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
}`;
const SPLAT_FS = `#version 300 es
precision highp float; in vec2 vQ; out vec4 o;
void main(){ float d2 = dot(vQ, vQ); o = vec4(exp(-d2 / 98.0), exp(-d2 / 450.0), 0.0, 0.0); }`;

// ------------------------------------------------------------------------------------ fullscreen
const FS_VS = `#version 300 es
out vec2 vUv;
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// ------------------------------------------------------------------------------------ 2 paper
const PAPER_FS = COMMON + `
in vec2 vUv; out vec4 o;
uniform sampler2D uDens; uniform vec3 uPaper; uniform float uTissue;
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vn(p); p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.03 + 11.0; a *= 0.5; } return s; }
// stipple octave: one jittered dot per world cell, present with probability p
float stipOct(vec2 wp, float cell, float p){
  vec2 c = floor(wp / cell);
  vec2 j = vec2(h21(c + 0.37), h21(c + 5.11));
  vec2 ctr = (c + 0.18 + 0.64 * j) * cell;
  float r = (0.55 + 0.45 * h21(c + 9.7)) * uDpr * 0.95;
  float d = length(wp - ctr) * uZoom;
  float dotA = clamp(r + 0.5 - d, 0.0, 1.0);
  return dotA * (h21(c + 2.3) < p ? 1.0 : 0.0);
}
float stipple(vec2 wp, float tone){
  float target = 3.4 * uDpr;                       // dot pitch in device px
  float L = log2(target / uZoom), fl = floor(L), t = L - fl;
  float c0 = exp2(fl), c1 = exp2(fl + 1.0);
  float k0 = c0 * uZoom / target, k1 = c1 * uZoom / target;   // 0.5..1 and 1..2
  float a = stipOct(wp, c0, tone * k0 * k0);
  float b = stipOct(wp + 17.0, c1, tone * k1 * k1);
  return mix(a, b, smoothstep(0.0, 1.0, t));
}
void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 wp = uCenter + (fc - 0.5 * uViewport) / uZoom;
  vec4 D = texture(uDens, vUv);
  float local = D.r / 3.08;        // cells per S² (S = 10 world units)
  float broad = D.g / 14.1;
  vec3 col = uPaper;
  if (uDecor > 0.5) {
    // the sheet: laid stock (chain and laid lines from the mould, after the paper study), fixed to the
    // plate, plus mottling of the pulp anchored in the drawing; all of it decoration
    vec2 pc = fc / uDpr;
    float wob = (vn(vec2(pc.x / 320.0, pc.y / 45.0)) - 0.5) * 2.6;
    float laid = cos(6.2831 * (pc.y + wob) / 4.2) * (0.6 + 0.4 * vn(pc / 70.0));
    float cxp = pc.x + (vn(vec2(pc.y / 420.0, 9.0)) - 0.5) * 4.4;
    float cd = abs(fract(cxp / 92.0 + 0.5) - 0.5) * 92.0;
    float chain = exp(-cd * cd / 2.6) - 0.45 * exp(-pow(cd - 2.6, 2.0) / 3.0);
    float m = 0.045 * (fbm(wp * 0.0035 + 3.0) - 0.5) + 0.02 * (fbm(wp * 0.03) - 0.5) + 0.018 * (h21(fc) - 0.5) + (laid * 0.011 + chain * 0.024) * 0.7;
    vec3 tintA = mix(vec3(1.0), vec3(0.35, 1.25, 1.2), uFlash);   // leaving: the grain shows in carmine
    col *= 1.0 - m * (1.0 + 5.0 * uFlash) * tintA;
  }
  // nucleus wash (data: smoothed cell density) with a dried tide-line at its edge
  float wash = smoothstep(0.05, 0.75, broad);
  float rim = exp(-pow((broad - 0.07) / 0.016, 2.0)) * smoothstep(0.0, 0.05, broad);
  float gran = uDecor > 0.5 ? (0.75 + 0.5 * fbm(wp * 0.045 + 7.0)) : 1.0;
  vec3 washA = vec3(0.07, 0.17, 0.33);              // absorbance of a pale ochre wash
  float zN = uZoom / uDpr;
  float rimK = 1.0 - smoothstep(1.6, 4.0, zN), washK = 1.0 - 0.6 * smoothstep(2.0, 6.0, zN);
  col *= 1.0 - washA * (0.55 * wash * gran * washK + 0.55 * rim * rimK) * uTissue;
  // stippled tissue tone (data: local cell density)
  float tone = clamp(local * 0.30, 0.0, 0.9) * uTissue;
  float st = stipple(wp, tone);
  col *= 1.0 - st * vec3(0.62, 0.66, 0.68);
  o = vec4(col, 1.0);
}`;

// ------------------------------------------------------------------------------------ 3 fibres
const FIBRE_VS = COMMON + `
uniform sampler2D uPath, uEdge, uFocus, uEF; uniform int uSampleCount;
out float vAcross, vHw, vS, vFront, vFade, vDim, vBundle, vEmph, vRedraw, vPulse;
flat out int vKind, vProv; flat out float vConf, vSeed;
vec4 Sm(int k){ return texelFetch(uPath, ivec2(k & ${PW - 1}, k >> 11), 0); }
vec4 Ed(int e, int j){ return texelFetch(uEdge, ivec2((e & ${EPR - 1}) * 3 + j, e >> 10), 0); }
float Fo(int i){ return texelFetch(uFocus, ivec2(i & 1023, i >> 10), 0).r; }
float EF(int e){ return texelFetch(uEF, ivec2(e & 2047, e >> 11), 0).r; }
float khw(int k){ return k == 0 ? 0.46 : k == 1 ? 0.55 : k == 2 ? 0.30 : k == 3 ? 0.34 : k == 4 ? 0.30 : k == 5 ? 0.34 : k == 6 ? 0.34 : k == 7 ? 0.32 : 0.40; }
void main(){
  int seg = gl_VertexID / 6, c = gl_VertexID - seg * 6;
  int endI = (c == 2 || c == 4 || c == 5) ? 1 : 0;
  float side = (c == 1 || c == 3 || c == 4) ? 1.0 : -1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (seg + 1 >= uSampleCount) return;
  vec4 a = Sm(seg), b = Sm(seg + 1);
  if (abs(a.w - b.w) > 0.5) return;
  int e = int(a.w + 0.5);
  vec4 e0 = Ed(e, 0), e1 = Ed(e, 1), e2 = Ed(e, 2);
  int off = int(e0.x + 0.5), cnt = int(e0.y + 0.5);
  int k = seg + endI;
  vec4 me = endI == 0 ? a : b;
  vec2 pa = (a.xy - uCenter) * uZoom, pb = (b.xy - uCenter) * uZoom;
  vec2 lim = 0.5 * uViewport + 40.0;
  if ((pa.x < -lim.x && pb.x < -lim.x) || (pa.x > lim.x && pb.x > lim.x) || (pa.y < -lim.y && pb.y < -lim.y) || (pa.y > lim.y && pb.y > lim.y)) return;
  vec2 pPrev = k > off ? Sm(k - 1).xy : me.xy;
  vec2 pNext = k < off + cnt - 1 ? Sm(k + 1).xy : me.xy;
  vec2 tg = pNext - pPrev; float tl = length(tg); tg = tl > 1e-6 ? tg / tl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-tg.y, tg.x);
  int kraw = int(floor(e0.w)), kind = kraw & 15;
  float rank = fract(e0.w) / 0.98;
  bool tract = (kraw & 16) != 0, giantE = (kraw & 32) != 0, lobeE = (kraw & 64) != 0;
  float ef = EF(e);
  float emph = ef > 0.97 ? 1.0 : 0.0;
  float quiet = ef > 0.4 && ef < 0.6 ? 1.0 : 0.0;
  float dim = emph > 0.5 ? 1.0 : mix(1.0, quiet > 0.5 ? 0.4 : 0.13, uFocusOn);
  float u = float(k - off) * e0.z / max(e2.w, 1e-3);
  float zf = pow(uZoom / uDpr, 0.3) * uDpr * 1.05;
  float hw = khw(kind) * (1.12 - 0.32 * u) * zf * (emph > 0.5 ? 1.4 : 1.0);
  float minHw = 0.55 * uDpr;
  float fade = pow(clamp(hw / minHw, 0.0, 1.0), 2.4);
  hw = max(hw, minHw);
  float spPx = me.z * uZoom;
  float depth = clamp(2.0 * hw / max(spPx, 1e-3), 1.0, 800.0);
  // a great cell is black where its dendrites run together and only a fine line where one twig goes alone
  float T = giantE ? mix(0.5, 0.94, smoothstep(1.5, 8.0, depth)) : (tract || lobeE) ? 0.62 : 0.86;
  float aB = 1.0 - pow(1.0 - T, 1.0 / depth);
  vBundle = emph > 0.5 ? 1.0 : mix(1.0, aB, smoothstep(1.0, 2.5, depth));
  // Golgi impregnation: at middle magnification only a declared fraction of arbours takes the stain
  float stain = smoothstep(rank, rank + 0.025, uGolgi + 0.001);
  fade *= emph > 0.5 ? 1.0 : mix(uGolgiFaint, 1.0, stain);
  float pulse = (uPulseOn > 0.5 && abs(float(e) - uPulseE) < 0.5) ? 1.0 : 0.0;
  float ext = pulse > 0.5 ? max(hw * 4.5, 8.0 * uDpr) + 1.0 : hw * ((kind == 3 || kind == 5 || kind == 6) ? 1.8 : 1.0) + 1.0;
  vec2 px = (me.xy - uCenter) * uZoom + nrm * side * ext;
  int clu = int(e1.w + 0.5);
  float tl0 = uTime - uStart[clu] - e1.z;
  vFront = uGrowOn > 0.5 ? tl0 / max(e2.z, 1e-3) * e2.w : 1e9;
  vAcross = side * ext; vHw = hw; vS = float(k - off) * e0.z; vFade = fade; vDim = dim; vEmph = emph; vRedraw = uRedraw[clu]; vPulse = pulse;
  vKind = kind; vProv = int(e1.x + 0.5); vConf = e1.y; vSeed = float(e);
  gl_Position = vec4(px * 2.0 / uViewport, 0.0, 1.0);
}`;
const INK = `
uniform vec3 uPaper;
vec3 inkOf(int prov, int kind){
  if (kind == 8) return vec3(0.66, 0.42, 0.12);                 // golden-brown commissure (bridges)
  if (kind == 7) {                                              // graphite, faintly tinted by the agent
    if (prov == 2) return vec3(0.47, 0.42, 0.53);
    if (prov == 3) return vec3(0.38, 0.45, 0.54);
    if (prov == 4) return vec3(0.56, 0.42, 0.43);
    return vec3(0.46);
  }
  if (prov == 1) return vec3(0.33, 0.17, 0.09);                 // her hand: iron-gall sepia
  if (prov == 2) return vec3(0.40, 0.25, 0.52);                 // claude: cresyl violet
  if (prov == 3) return vec3(0.18, 0.32, 0.56);                 // codex: methylene blue
  if (prov == 4) return vec3(0.70, 0.26, 0.33);                 // antigravity: eosin
  return vec3(0.085, 0.07, 0.065);                              // book: the black reaction
}
const vec3 CARMINE = vec3(0.72, 0.09, 0.11);
vec4 absorb(vec3 ink, float a){ return vec4(clamp((1.0 - ink / uPaper) * a, 0.0, 1.0), 1.0); }
`;
const FIBRE_FS = COMMON + INK + `
in float vAcross, vHw, vS, vFront, vFade, vDim, vBundle, vEmph, vRedraw, vPulse;
flat in int vKind, vProv; flat in float vConf, vSeed;
out vec4 o;
uniform float uPulseOnly;
void main(){
  if (uPulseOnly > 0.5 && vPulse < 0.5) discard;
  float hw = vHw;
  float spx = vS * uZoom;
  if (vKind == 3 || vKind == 5 || vKind == 6) {                  // varicose (beaded) fibres: resonance
    float ph = fract(spx / (17.0 * uDpr) + h11(vSeed));
    float bump = exp(-pow((ph - 0.5) * 5.0, 2.0));
    hw *= 1.0 + 0.75 * bump * smoothstep(0.7 * uDpr, 1.2 * uDpr, hw);
  }
  // the impulse: a carmine swelling travelling the fibre, with the path behind it lit
  float pd = 0.0, trail = 0.0;
  if (vPulse > 0.5) {
    pd = (vS - uPulseS) * uPulseDir * uZoom;                     // px ahead (+) or behind (-) the head
    hw = max(hw, 1.1 * uDpr) * (1.0 + 3.2 * exp(-pow(pd / (8.0 * uDpr), 2.0)));
    trail = pd < 0.0 ? exp(pd / (520.0 * uDpr)) : 0.0;
  }
  float cov = clamp(hw + 0.5 - abs(vAcross), 0.0, 1.0);
  if (cov <= 0.0) discard;
  float a = 0.9;
  vec3 ink = inkOf(vProv, vKind);
  if (vKind == 7) {                                             // inferred: broken pencil, by confidence
    float duty = mix(0.16, 0.97, vConf);
    float ph = fract(spx / (7.5 * uDpr) + h11(vSeed * 1.37));
    cov *= 1.0 - smoothstep(duty - 0.05, duty + 0.05, ph);
    a = 0.5 + 0.32 * vConf;
    a *= 0.72 + 0.28 * h21(floor(gl_FragCoord.xy * 0.75));     // graphite tooth
  }
  if (vKind == 8) a = 0.82;
  if (vS > vFront) {
    if (vRedraw > 0.5) {                                        // pencil under-drawing awaiting ink
      ink = vec3(0.42, 0.41, 0.40); a = 0.5;
      cov *= 0.5 + 0.5 * h21(floor(gl_FragCoord.xy * 0.75));
    } else discard;
  } else if (uDecor > 0.5 && vFront < 1e8) {
    float wet = (vFront - vS) * uZoom;                            // fresh ink is darker, then dries
    a = min(1.0, a * (1.0 + 0.6 * exp(-wet / (70.0 * uDpr))));
  }
  if (vEmph > 0.5) { ink = CARMINE; a = 0.95; }
  float f = min(a * vFade, vBundle) * vDim;
  if (vPulse > 0.5) {
    float head = exp(-pow(pd / (9.0 * uDpr), 2.0));
    float lit = max(head, 0.85 * trail);
    ink = mix(ink, CARMINE, lit); f = max(f, lit * 0.95);
    // drawn again over everything, so the impulse shows even inside a black bundle
    if (uPulseOnly > 0.5) { if (vS > vFront) discard; o = vec4(CARMINE, cov * lit * 0.95); return; }
  }
  o = absorb(ink, cov * f);
}`;

// ------------------------------------------------------------------------------------ 4 terminals
const TERM_VS = COMMON + QUAD + `
uniform sampler2D uPath, uEdge, uFocus, uEF;
out vec2 vQ; out float vR, vMode, vFade, vEmph; flat out int vKind, vProv; flat out float vConf, vSeed;
vec4 Sm(int k){ return texelFetch(uPath, ivec2(k & ${PW - 1}, k >> 11), 0); }
vec4 Ed(int e, int j){ return texelFetch(uEdge, ivec2((e & ${EPR - 1}) * 3 + j, e >> 10), 0); }
float Fo(int i){ return texelFetch(uFocus, ivec2(i & 1023, i >> 10), 0).r; }
float khw(int k){ return k == 0 ? 0.46 : k == 1 ? 0.55 : k == 2 ? 0.30 : k == 3 ? 0.34 : k == 4 ? 0.30 : k == 5 ? 0.34 : k == 6 ? 0.34 : k == 7 ? 0.32 : 0.40; }
void main(){
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  int e = gl_InstanceID;
  vec4 e0 = Ed(e, 0), e1 = Ed(e, 1), e2 = Ed(e, 2);
  int off = int(e0.x + 0.5), cnt = int(e0.y + 0.5), kind = int(floor(e0.w)) & 15; float rank = fract(e0.w) / 0.98;
  float zf = pow(uZoom / uDpr, 0.3) * uDpr * 1.05;
  int clu = int(e1.w + 0.5);
  float front = uGrowOn > 0.5 ? (uTime - uStart[clu] - e1.z) / max(e2.z, 1e-3) * e2.w : 1e9;
  if (front <= 0.0) return;
  float len = e2.w;
  vec2 pos, dir; float R, mode, hw;
  if (front < len) {
    if (uDecor < 0.5) return;
    float fi = front / e0.z; int k0 = int(floor(fi)); float u = fi - float(k0);
    k0 = min(k0, cnt - 2);
    vec4 A = Sm(off + k0), B = Sm(off + k0 + 1);
    pos = mix(A.xy, B.xy, u); dir = normalize(B.xy - A.xy + 1e-6); hw = khw(kind) * zf;
    R = max(1.6 * uDpr, hw * 3.2) * mix(0.8, 1.0, smoothstep(1.0, 3.0, uZoom / uDpr)); mode = 1.0;
    if (kind == 7) R *= 0.7;
  } else {
    vec4 A = Sm(off + cnt - 2), B = Sm(off + cnt - 1);
    pos = B.xy; dir = normalize(B.xy - A.xy + 1e-6); hw = khw(kind) * 0.8 * zf;
    R = hw * 2.2; mode = 0.0;
    if (uZoom / uDpr < 1.0) return;                              // boutons only once single cells can be seen
  }
  vec2 cpx = (pos - uCenter) * uZoom;
  if (abs(cpx.x) > 0.5 * uViewport.x + 60.0 || abs(cpx.y) > 0.5 * uViewport.y + 60.0) return;
  float ef = texelFetch(uEF, ivec2(e & 2047, e >> 11), 0).r;
  vEmph = ef > 0.97 ? 1.0 : 0.0;
  vFade = vEmph > 0.5 ? 1.0 : mix(1.0, ef > 0.4 ? 0.4 : 0.13, uFocusOn);
  if (vEmph < 0.5) vFade *= mix(uGolgiFaint * uGolgiFaint, 1.0, smoothstep(rank, rank + 0.025, uGolgi + 0.001));
  vFade *= mode > 0.5 ? 1.0 : smoothstep(1.0, 1.8, uZoom / uDpr);
  vec2 c = corner();
  float ext = mode > 0.5 ? R * 2.2 : R + 1.5;
  vec2 n = vec2(-dir.y, dir.x);
  vec2 off2 = (dir * c.x + n * c.y) * ext;
  vQ = c * ext; vR = R; vMode = mode; vKind = kind; vProv = int(e1.x + 0.5); vConf = e1.y; vSeed = float(e);
  gl_Position = vec4((cpx + off2) * 2.0 / uViewport, 0.0, 1.0);
}`;
const TERM_FS = COMMON + INK + `
in vec2 vQ; in float vR, vMode, vFade, vEmph; flat in int vKind, vProv; flat in float vConf, vSeed;
out vec4 o;
float segD(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
void main(){
  vec3 ink = inkOf(vProv, vKind);
  float cov;
  if (vMode < 0.5) {                                            // bouton: a small swelling on the target
    vec2 q = vQ / vec2(1.2, 1.0);
    cov = clamp(vR + 0.5 - length(q - vec2(-0.2 * vR, 0.0)), 0.0, 1.0);
  } else {                                                      // growth cone: lamellipodium + filopodia
    vec2 q = vQ;
    float body = length(q / vec2(1.0, 1.35)) - vR * 0.55;
    float ang = atan(q.y, q.x), r = length(q);
    float fan = (abs(ang) < 1.05 && r < vR * 1.05) ? (r - vR * (0.75 + 0.25 * cos(ang * 4.0 + uTime * 1.7 + vSeed))) : 1e3;
    float d = min(body, fan);
    for (int i = 0; i < 4; i++) {
      float th = -0.95 + 0.63 * float(i) + 0.18 * sin(uTime * 1.3 + vSeed * 3.1 + float(i) * 2.0);
      float L = vR * (1.5 + 0.6 * h11(vSeed + float(i)));
      d = min(d, segD(q, vec2(0.0), vec2(cos(th), sin(th)) * L) - 0.45 * uDpr);
    }
    cov = clamp(0.5 - d, 0.0, 1.0);
  }
  if (cov <= 0.0) discard;
  float a = (vKind == 7 ? 0.6 : 0.92) * (vMode > 0.5 ? mix(0.55, 1.0, smoothstep(1.0, 3.0, uZoom / uDpr)) : 1.0);
  if (vEmph > 0.5 || (vMode > 0.5 && uFlash > 0.0)) ink = CARMINE;
  o = absorb(ink, a * cov * vFade);
}`;

// ------------------------------------------------------------------------------------ 5 somata
const SOMA_VS = COMMON + QUAD + `
uniform sampler2D uNode, uFocus;
out vec2 vQ; out float vRpx, vFade, vF, vGrow; flat out int vType, vProv, vId; flat out float vFlags;
void main(){
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  int id = gl_InstanceID;
  vec4 a = texelFetch(uNode, ivec2((id % ${NPR}) * 2, id / ${NPR}), 0);
  vec4 b = texelFetch(uNode, ivec2((id % ${NPR}) * 2 + 1, id / ${NPR}), 0);
  int clu = int(b.z + 0.5);
  float tl = uTime - uStart[clu] - b.y;
  float grow = uGrowOn > 0.5 && uRedraw[clu] < 0.5 ? smoothstep(0.0, 0.45, tl) : 1.0;
  if (grow <= 0.0) return;
  // past the figure scale a soma stops swelling with the drawing: a cell stays a cell, not a blot
  float zc = uZoom / uDpr, Z0 = 2.6;
  float rpx = a.z * uDpr * (zc <= Z0 ? zc : Z0 * pow(zc / Z0, 0.42));
  float minR = 0.8 * uDpr;
  float fade = clamp(rpx / minR, 0.0, 1.0);
  rpx = max(rpx, minR) * mix(0.35, 1.0, grow);
  vec2 cpx = (a.xy - uCenter) * uZoom;
  float ext = rpx * 2.4 + 2.0;
  if (abs(cpx.x) > 0.5 * uViewport.x + ext || abs(cpx.y) > 0.5 * uViewport.y + ext) return;
  float f = texelFetch(uFocus, ivec2(id & 1023, id >> 10), 0).r;
  vF = f;
  vFade = fade * (f < 0.6 ? mix(1.0, 0.2, uFocusOn) : 1.0);
  vec2 c = corner();
  float th = b.w; vec2 dir = vec2(cos(th), sin(th)), n = vec2(-dir.y, dir.x);
  vQ = c * ext / rpx;
  vRpx = rpx; vGrow = grow;
  int tc = int(a.w + 0.5);
  vType = tc & 15; vFlags = float(tc >> 4); vProv = int(b.x + 0.5); vId = id;
  gl_Position = vec4((cpx + (dir * c.x + n * c.y) * ext) * 2.0 / uViewport, 0.0, 1.0);
}`;
const SOMA_FS = COMMON + INK + `
in vec2 vQ; in float vRpx, vFade, vF, vGrow; flat in int vType, vProv, vId; flat in float vFlags;
out vec4 o;
float segD(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float taper(vec2 p, vec2 a, vec2 b, float ra, float rb){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - mix(ra, rb, h); }
void main(){
  vec2 q = vQ; float r = length(q), th = atan(q.y, q.x);
  float sd = h11(float(vId) * 0.731);
  float wob = 0.05 * sin(th * 3.0 + sd * 20.0) + 0.03 * sin(th * 7.0 + sd * 9.0);
  int fl = int(vFlags + 0.5);
  bool purk = (fl & 1) != 0, real = (fl & 4) != 0, giant = (fl & 8) != 0;
  float d; bool outline = false;
  vec2 nucAt = vec2(0.0); float nucR = 0.36;                    // where a real record's nucleus shows
  if (giant) {                                                  // the great cell: a heavy flask, its neck the trunk
    d = min(r - 0.95 - wob * 1.4, taper(q, vec2(0.3, 0.0), vec2(2.1, 0.0), 0.72, 0.13));
    d = min(d, taper(q, vec2(-0.6, 0.0), vec2(-1.9, 0.12), 0.18, 0.05));   // the axon hillock, below
    nucAt = vec2(-0.12, 0.0); nucR = 0.42;
  } else if (purk) {                                            // Purkinje-like flask for the great hubs
    d = min(r - 0.92 - wob, taper(q, vec2(0.4, 0.0), vec2(1.85, 0.0), 0.62, 0.2));
    d = min(d, taper(q, vec2(1.6, 0.0), vec2(2.15, 0.35), 0.22, 0.08));
    d = min(d, taper(q, vec2(1.6, 0.0), vec2(2.15, -0.38), 0.22, 0.08));
    nucAt = vec2(-0.1, 0.0); nucR = 0.38;
  } else if (vType == 0) {                                      // work: pyramidal
    vec2 p = q; p.y = abs(p.y);
    float tri = max(dot(p - vec2(1.05, 0.0), normalize(vec2(0.62, 1.0))), -p.x - 0.62);
    d = min(tri - 0.06 + wob * 0.5, taper(q, vec2(0.7, 0.0), vec2(1.75, 0.0), 0.2, 0.06));
    nucAt = vec2(-0.05, 0.0); nucR = 0.27;
  } else if (vType == 1) {                                      // author: multipolar
    d = r - (0.8 + 0.22 * pow(abs(cos(2.5 * th + sd * 6.0)), 3.0)) - wob; nucR = 0.33;
  } else if (vType == 2) {                                      // passage: granule
    d = r - 0.95 - wob * 0.5; nucR = 0.42;
  } else if (vType == 3) {                                      // note: stellate
    d = r - (0.55 + 0.5 * pow(abs(cos(2.0 * th + sd * 5.0)), 4.0)) - wob * 0.5; nucR = 0.3;
  } else if (vType == 4) {                                      // memory: bipolar spindle
    d = (length(q / vec2(1.7, 0.62)) - 1.0) * 0.62 - wob * 0.3;
    d = min(d, taper(q, vec2(1.2, 0.0), vec2(2.0, 0.0), 0.16, 0.04));
    d = min(d, taper(q, vec2(-1.2, 0.0), vec2(-2.0, 0.0), 0.16, 0.04)); nucR = 0.3;
  } else if (vType == 5) {                                      // scene: unipolar, pear-shaped
    d = min(r - 0.8 - wob, taper(q, vec2(-0.2, 0.0), vec2(-1.6, 0.0), 0.55, 0.08)); nucR = 0.32;
  } else if (vType == 6) {                                      // character: small ring cell
    d = abs(r - 0.72) - 0.28 - wob * 0.3; nucR = 0.0;
    if (real) d = min(d, r - 0.2);                              // a record: the ring holds a nucleolus
  } else if (vType == 7) {                                      // motif: large round
    d = r - 1.0 - wob; nucR = 0.46;
  } else if (vType == 8) {                                      // hypothesis: an unstained ghost, outline only
    d = abs(r - 0.82 - wob) - 0.13; outline = true; nucR = 0.0;
    d = min(d, length(q - vec2(0.1, 0.0)) - 0.22);
  } else {                                                      // discovery: radiate
    d = r - (0.62 + 0.38 * pow(abs(cos(3.0 * th)), 6.0)) - wob * 0.5;
    d = min(d, abs(r - 1.25) - 0.07); nucR = 0.3;
  }
  float cov = clamp(0.5 - d * vRpx, 0.0, 1.0);
  vec3 ink = inkOf(vProv, 0);
  // a real record is nucleated (pale nucleus, dark nucleolus); a generated cell is solid and paler
  float a = real ? 0.95 : 0.74;
  bool agent = vProv >= 2;
  if (agent && !outline) a *= 0.82 * (0.72 + 0.28 * h21(floor(q * max(vRpx, 1.0) * 0.55) + float(vId)));
  if (outline) a = 0.7;
  if (real && nucR > 0.0 && vRpx > 2.4 * uDpr) {
    float dn = length(q - nucAt);
    float nuc = (1.0 - smoothstep(nucR - 0.05, nucR + 0.02, dn)) * smoothstep(nucR * 0.28, nucR * 0.28 + 0.06, length(q - nucAt - vec2(0.06, 0.04)));
    a *= 1.0 - 0.66 * nuc * smoothstep(2.4 * uDpr, 4.0 * uDpr, vRpx);
  }
  // decoration: unterminated fine spines on larger somata (lighter ink; removed by D, shown leaving in carmine)
  float spine = 0.0;
  if (uDecor > 0.5 && vRpx > 5.0 * uDpr && !outline) {
    float thick = 1.0 + 1.6 * uFlash;
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      float ang = 6.2831 * h11(float(vId) * 1.7 + fi * 3.3);
      float L = 0.35 + 0.55 * h11(float(vId) * 2.9 + fi);
      vec2 dir = vec2(cos(ang), sin(ang));
      float sdist = taper(q, dir * 0.85, dir * (1.0 + L), 0.05 * thick, 0.012 * thick) * vRpx;
      spine = max(spine, clamp(0.5 - sdist, 0.0, 1.0));
    }
    spine *= mix(0.45, 1.0, uFlash) * vGrow;
  }
  float ring = 0.0;
  if (vF > 0.97) ring = clamp(1.2 - abs((r - 1.65) * vRpx), 0.0, 1.0);
  vec4 res = absorb(ink, cov * a * vFade);
  if (spine > 0.0) res = max(res, absorb(uFlash > 0.0 ? CARMINE : ink, spine * vFade));
  if (ring > 0.0) res = max(res, absorb(CARMINE, ring * 0.9));
  if (res.r + res.g + res.b <= 0.0) discard;
  o = res;
}`;


// ------------------------------------------------------------------------------------ 6 composite
const COMP_FS = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uScene; uniform vec3 uPaper; uniform float uDark, uDecor; uniform vec2 uViewport;
float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  vec3 c = texture(uScene, vUv).rgb;
  vec2 v = (vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0);
  float vig = smoothstep(0.35, 1.15, length(v));
  if (uDark > 0.5) {
    vec3 A = clamp(1.0 - c / uPaper, 0.0, 1.0);                 // absorbance of the stain
    float l = dot(A, vec3(0.3333));
    vec3 tint = c / max(max(c.r, max(c.g, c.b)), 1e-3);
    float chroma = clamp((max(A.r, max(A.g, A.b)) - min(A.r, min(A.g, A.b))) * 2.2, 0.0, 1.0);
    vec3 glow = mix(vec3(1.0, 0.86, 0.6), tint * vec3(1.05, 1.0, 1.1), chroma);
    vec3 bg = vec3(0.05, 0.043, 0.036);
    c = bg + glow * pow(l, 0.85) * 1.02;
    c *= 1.0 - 0.35 * vig;
  } else {
    c *= 1.0 - 0.08 * vig * vec3(0.8, 1.0, 1.25);
  }
  c += (h21(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

// ====================================================================================
export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const cbf = gl.getExtension('EXT_color_buffer_float');
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);

  function compile(type, src) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); console.error(log, src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n')); throw new Error('shader: ' + log); }
    return s;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }
  const P = {
    splat: program(SPLAT_VS, SPLAT_FS),
    paper: program(FS_VS, PAPER_FS),
    fibre: program(FIBRE_VS, FIBRE_FS),
    term: program(TERM_VS, TERM_FS),
    soma: program(SOMA_VS, SOMA_FS),
    comp: program(FS_VS, COMP_FS),
  };

  function floatTex(w, h, data, internal = gl.RGBA32F, format = gl.RGBA, type = gl.FLOAT) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    return t;
  }
  function target(w, h, internal, format, type, linear) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { t, fb, w, h };
  }

  const R = {
    gl, timer, P, world: null, W: 1, H: 1, dpr: 1,
    paper: [0.945, 0.912, 0.838],
    start: new Float32Array(32), redraw: new Float32Array(32),
    focusData: null, focusShown: null, focusTarget: null, focusTex: null,
    gpuMs: 0, queries: [],
  };

  R.upload = function (w) {
    R.world = w;
    const { N, E } = w;
    // path samples
    const ph = Math.ceil(w.S_COUNT / PW), pd = new Float32Array(PW * ph * 4); pd.set(w.samples);
    R.pathTex = floatTex(PW, ph, pd);
    // edges: 3 texels
    const eh = Math.ceil(E / EPR), ed = new Float32Array(EPR * 3 * eh * 4);
    for (let e = 0; e < E; e++) {
      const b = ((e >> 10) * EPR * 3 + (e & (EPR - 1)) * 3) * 4;
      ed[b] = w.eOff[e]; ed[b + 1] = w.eCnt[e]; ed[b + 2] = w.eStep[e]; ed[b + 3] = w.ek[e] + (w.isTract[e] ? 16 : 0) + (w.eGiant[e] ? 32 : 0) + (w.eLobe[e] ? 64 : 0) + 0.98 * w.eRank[e];
      ed[b + 4] = w.t.edgeProvenance[e]; ed[b + 5] = w.t.edgeConfidence[e]; ed[b + 6] = w.eDelay[e]; ed[b + 7] = w.cl[w.src[e]];
      ed[b + 8] = w.src[e]; ed[b + 9] = w.dst[e]; ed[b + 10] = w.eDur[e]; ed[b + 11] = w.eLen[e];
    }
    R.edgeTex = floatTex(EPR * 3, eh, ed);
    // nodes: 2 texels
    const nh = Math.ceil(N / NPR), nd = new Float32Array(NPR * 2 * nh * 4);
    for (let i = 0; i < N; i++) {
      const b = ((i >> 10) * NPR * 2 + (i & (NPR - 1)) * 2) * 4;
      nd[b] = w.x[i]; nd[b + 1] = w.y[i]; nd[b + 2] = w.rad[i]; nd[b + 3] = w.type[i] + (w.purk[i] ? 16 : 0) + (w.isHub[i] ? 32 : 0) + (w.isReal[i] ? 64 : 0) + (w.giant[i] ? 128 : 0);
      nd[b + 4] = w.prov[i]; nd[b + 5] = w.nodeT[i]; nd[b + 6] = w.cl[i]; nd[b + 7] = w.orient[i];
    }
    R.nodeTex = floatTex(NPR * 2, nh, nd);
    // focus (one byte per node)
    const fh = Math.ceil(N / 1024);
    R.focusData = new Uint8Array(1024 * fh).fill(128);
    R.focusShown = new Float32Array(N).fill(128); R.focusTarget = new Uint8Array(N).fill(128);
    R.focusTex = floatTex(1024, fh, R.focusData, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
    R.focusH = fh;
    // edge emphasis (one byte per edge): 255 drawn in carmine, 120 listed but quiet, 0 neutral
    const eh2 = Math.ceil(E / 2048);
    R.efData = new Uint8Array(2048 * eh2); R.efH = eh2;
    R.efTex = floatTex(2048, eh2, R.efData, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
  };

  R.resize = function (cssW, cssH, dpr) {
    R.dpr = dpr; R.W = Math.max(1, Math.round(cssW * dpr)); R.H = Math.max(1, Math.round(cssH * dpr));
    canvas.width = R.W; canvas.height = R.H;
    if (R.scene) { gl.deleteTexture(R.scene.t); gl.deleteFramebuffer(R.scene.fb); gl.deleteTexture(R.dens.t); gl.deleteFramebuffer(R.dens.fb); }
    R.scene = target(R.W, R.H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, true);
    const dw = Math.ceil(R.W / 4), dh = Math.ceil(R.H / 4);
    R.dens = cbf ? target(dw, dh, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, true) : target(dw, dh, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, true);
  };

  R.setEdgeFocus = function (fn) {
    R.efData.fill(0); fn(R.efData);
    gl.bindTexture(gl.TEXTURE_2D, R.efTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2048, R.efH, gl.RED, gl.UNSIGNED_BYTE, R.efData);
  };
  R.setFocus = function (fn) { // fn(targetArray) fills 0..255 per node; 128 neutral
    fn(R.focusTarget);
  };
  R.updateFocus = function (dt) {
    const N = R.world.N, k = 1 - Math.exp(-dt / 0.1);
    let changed = false;
    for (let i = 0; i < N; i++) {
      const d = R.focusTarget[i] - R.focusShown[i];
      if (d !== 0) { R.focusShown[i] = Math.abs(d) < 1 ? R.focusTarget[i] : R.focusShown[i] + d * k; changed = true; }
      R.focusData[i] = R.focusShown[i];
    }
    if (changed) {
      gl.bindTexture(gl.TEXTURE_2D, R.focusTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, R.focusH, gl.RED, gl.UNSIGNED_BYTE, R.focusData);
    }
  };

  function common(p, s) {
    const u = p.u;
    gl.uniform2f(u.uCenter, s.cx, s.cy); gl.uniform2f(u.uViewport, R.W, R.H);
    gl.uniform1f(u.uZoom, s.zoom * R.dpr); gl.uniform1f(u.uTime, s.time); gl.uniform1f(u.uDpr, R.dpr);
    gl.uniform1f(u.uDecor, s.decor ? 1 : 0); gl.uniform1f(u.uGrowOn, s.grow ? 1 : 0); gl.uniform1f(u.uFocusOn, s.focusOn);
    if (u.uStart) gl.uniform1fv(u.uStart, R.start);
    if (u.uRedraw) gl.uniform1fv(u.uRedraw, R.redraw);
    if (u.uPaper) gl.uniform3fv(u.uPaper, R.paper);
    if (u.uGolgi) gl.uniform1f(u.uGolgi, s.golgi ?? 1); if (u.uGolgiFaint) gl.uniform1f(u.uGolgiFaint, s.golgiFaint ?? 1);
    if (u.uFlash) gl.uniform1f(u.uFlash, s.flash || 0);
    if (u.uPulseE) { gl.uniform1f(u.uPulseE, s.pulseE ?? -1); gl.uniform1f(u.uPulseS, s.pulseS || 0); gl.uniform1f(u.uPulseDir, s.pulseDir || 1); gl.uniform1f(u.uPulseOn, s.pulseOn || 0); }
  }
  function tex(u, unit, t) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u, unit); }

  R.draw = function (s) {
    const w = R.world;
    let q = null;
    if (timer) {
      // collect finished queries
      while (R.queries.length) {
        const q0 = R.queries[0];
        if (!gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE)) break;
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) R.gpuMs = R.gpuMs * 0.9 + gl.getQueryParameter(q0, gl.QUERY_RESULT) / 1e6 * 0.1;
        gl.deleteQuery(q0); R.queries.shift();
      }
      if (R.queries.length < 4) { q = gl.createQuery(); gl.beginQuery(timer.TIME_ELAPSED_EXT, q); }
    }
    // 1 density
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.dens.fb); gl.viewport(0, 0, R.dens.w, R.dens.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.splat.p); common(P.splat, s); tex(P.splat.u.uNode, 0, R.nodeTex);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, w.N);
    // 2 paper
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.scene.fb); gl.viewport(0, 0, R.W, R.H);
    gl.disable(gl.BLEND);
    gl.useProgram(P.paper.p); common(P.paper, s); tex(P.paper.u.uDens, 0, R.dens.t);
    gl.uniform1f(P.paper.u.uTissue, s.tissue);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 3–5 ink
    gl.enable(gl.BLEND); gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
    gl.useProgram(P.fibre.p); common(P.fibre, s);
    tex(P.fibre.u.uPath, 0, R.pathTex); tex(P.fibre.u.uEdge, 1, R.edgeTex); tex(P.fibre.u.uFocus, 2, R.focusTex); tex(P.fibre.u.uEF, 3, R.efTex);
    gl.uniform1i(P.fibre.u.uSampleCount, w.S_COUNT);
    gl.drawArrays(gl.TRIANGLES, 0, 6 * (w.S_COUNT - 1));
    gl.useProgram(P.term.p); common(P.term, s);
    tex(P.term.u.uPath, 0, R.pathTex); tex(P.term.u.uEdge, 1, R.edgeTex); tex(P.term.u.uFocus, 2, R.focusTex); tex(P.term.u.uEF, 3, R.efTex);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, w.E);
    gl.useProgram(P.soma.p); common(P.soma, s);
    tex(P.soma.u.uNode, 0, R.nodeTex); tex(P.soma.u.uFocus, 1, R.focusTex);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, w.N);
    // the ambient impulse, laid over the ink with ordinary alpha
    if (s.pulseOn && s.pulseE >= 0 && P.fibre.u.uPulseOnly) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(P.fibre.p); common(P.fibre, s);
      tex(P.fibre.u.uPath, 0, R.pathTex); tex(P.fibre.u.uEdge, 1, R.edgeTex); tex(P.fibre.u.uFocus, 2, R.focusTex); tex(P.fibre.u.uEF, 3, R.efTex);
      gl.uniform1f(P.fibre.u.uPulseOnly, 1);
      const pe = s.pulseE | 0;
      gl.drawArrays(gl.TRIANGLES, 6 * w.eOff[pe], 6 * Math.max(0, w.eCnt[pe] - 1));
      gl.uniform1f(P.fibre.u.uPulseOnly, 0);
    }
    // 6 composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, R.W, R.H);
    gl.disable(gl.BLEND);
    gl.useProgram(P.comp.p);
    tex(P.comp.u.uScene, 0, R.scene.t);
    gl.uniform3fv(P.comp.u.uPaper, R.paper); gl.uniform1f(P.comp.u.uDark, s.dark ? 1 : 0); gl.uniform1f(P.comp.u.uDecor, s.decor ? 1 : 0);
    gl.uniform2f(P.comp.u.uViewport, R.W, R.H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (q) { gl.endQuery(timer.TIME_ELAPSED_EXT); R.queries.push(q); }
  };
  return R;
}
