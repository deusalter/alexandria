// Filaments — WebGL2 helpers and shaders.
// Everything is drawn additively into one RGBA16F "plate" target. What is accumulated depends on the
// light condition: on paper it is optical density (absorbance, Beer–Lambert), at night it is light.
// The composite turns density into reflectance with exp(-A) — a tonemapper that cannot white out —
// and light into exposure with 1 - exp(-E).

export function createProgram(gl, vs, fs, name) {
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      const lines = src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
      throw new Error(`[${name}] shader compile failed: ${log}\n${lines}`);
    }
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`[${name}] link failed: ${gl.getProgramInfoLog(p)}`);
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    const key = info.name.replace(/\[0\]$/, '');
    u[key] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

export function makeTarget(gl, w, h, { internal = gl.RGBA16F, format = gl.RGBA, type = gl.HALF_FLOAT, filter = gl.LINEAR } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (ok !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete ' + ok);
  return { tex, fbo, w, h };
}
export function freeTarget(gl, t) { if (!t) return; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }

export function dataTexture(gl, w, h, internal, format, type, data, filter = gl.NEAREST) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

// ---------------------------------------------------------------------------------------------
const COMMON = /* glsl */`
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform float uProjY;              // proj[1][1]
uniform vec3 uEye;
uniform vec3 uFwd;
uniform sampler2D uPosA, uPosB, uFocus, uLab;
uniform int uTexW;
uniform float uGrow;
uniform float uFocusZone;
uniform float uFocusDist, uAperture, uMaxCoc, uFogStart, uFogLen, uFogTint;
uniform vec3 uFogCol;

float easeS(float m){ m = clamp(m, 0.0, 1.0); return m * m * m * (m * (m * 6.0 - 15.0) + 10.0); }
float growOf(int i){
  vec4 b = texelFetch(uPosB, ivec2(i % uTexW, i / uTexW), 0);
  return easeS(uGrow * 1.8 - 0.8 * b.w);
}
vec3 nodePos(int i){
  ivec2 c = ivec2(i % uTexW, i / uTexW);
  vec4 b = texelFetch(uPosB, c, 0);
  if (uGrow >= 1.0) return b.xyz;                 // settled: one fetch
  vec4 a = texelFetch(uPosA, c, 0);
  return mix(a.xyz, b.xyz, easeS(uGrow * 1.8 - 0.8 * b.w));
}
float focusOf(int i){ return texelFetch(uFocus, ivec2(i % uTexW, i / uTexW), 0).r * 2.0; }
float labOf(int i){ return texelFetch(uLab, ivec2(i % uTexW, i / uTexW), 0).r; }      // 1 = its name is on the plate
// a depth-of-field with a real in-focus zone: what sits near the focal plane stays sharp
float cocOf(float depth){ return min(uAperture * max(abs(depth - uFocusDist) - uFocusZone * uFocusDist, 0.0) / depth, uMaxCoc); }
float fogOf(float depth){ return exp(-max(depth - uFogStart, 0.0) / uFogLen); }
// aerial perspective: far marks lose saturation and drift toward the fog ink
vec3 aerial(vec3 c, float fog){
  float l = dot(c, vec3(0.3333));
  return mix(uFogCol * l * uFogTint + c * (1.0 - uFogTint), c, fog) * fog;
}
`;

// Individual relations. Which ones are drawn is decided per zoom (semantic zoom of edges):
//   class 0  the hub tree (each object's one relation to its own hub) — always: it is the knot's anatomy
//   class 1  other relations inside a subject   — near only, and only when both ends are in view
//   class 2  relations between subjects          — near only, both ends in view (aggregated as filaments before)
//   class 3  bridges                             — always: the rare arcs thrown across a void
// The relations of the hovered or held object are always drawn, capped at about forty for a hub.
export const EDGE_VS = /* glsl */`#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aTS;
layout(location=1) in uvec2 aEnds;
layout(location=4) in vec4 aStyle;    // kind, colour slot, confidence, seed
layout(location=5) in vec4 aMeta;     // weight, class, dashed, directed
layout(location=6) in float aCap;     // drawn when its end is the focus (the ≤40 chosen for a hub)
${COMMON}
uniform float uLineW, uGain, uTime, uPulseSpeed, uRevealOn, uDim, uLongPx, uLongFade, uPulseAll;
uniform float uTree, uDetail, uBridge, uFocusOn, uKindTex, uNearRule, uMinor;
uniform vec3 uCol[6];
uniform float uKindW[9], uKindI[9];
uniform int uKindPat[9];
out float vAcross, vHalf, vT, vBlur, vScreenLen, vDash, vPx;
flat out float vHead, vWLen, vPat, vPatOn;
out float vReveal;
out vec3 vColor;
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
bool inView(vec4 c){ return c.w > 0.0 && abs(c.x) < c.w * 1.04 && abs(c.y) < c.w * 1.04; }
void main(){
  int ia = int(aEnds.x), ib = int(aEnds.y);
  vec3 A = nodePos(ia), B = nodePos(ib);
  float fa = focusOf(ia), fb = focusOf(ib), fm = min(fa, fb);
  int kind = int(aStyle.x + 0.5);
  int cls = int(aMeta.y + 0.5);
  float seed = aStyle.w;
  bool touches = max(fa, fb) > 1.9;
  // near the plate draws the threads between objects whose names it is showing (both ends in view)
  float lab = min(labOf(ia), labOf(ib));
  float vis = cls == 0 ? mix(uTree, lab, uNearRule) : cls == 3 ? uBridge : cls == 4 ? max(uMinor, uDetail * lab) : uDetail * lab;
  if (cls != 3 && vis > 0.0 && uNearRule > 0.01) {
    vec4 ca = uViewProj * vec4(A, 1.0), cb = uViewProj * vec4(B, 1.0);
    if (!(inView(ca) && inView(cb))) vis *= 1.0 - uNearRule;
  }
  if (uFocusOn > 0.5 && touches) vis = aCap;
  if (vis < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  float wlen = length(B - A);
  float t = aTS.x;
  vec3 p = mix(A, B, t), tg = B - A;
  if (cls == 3) {                      // a bridge is thrown across: a bowed arc, away from the centre
    vec3 mid = 0.5 * (A + B);
    vec3 bow = normalize(mid + vec3(1e-3)) * wlen * 0.07;
    p += bow * 4.0 * t * (1.0 - t); tg += bow * 4.0 * (1.0 - 2.0 * t);
  }
  vec4 c0 = uViewProj * vec4(p, 1.0);
  vec4 c1 = uViewProj * vec4(p + tg * 0.01, 1.0);
  float depth = max(c0.w, 0.5);
  vec2 s0 = c0.xy / max(c0.w, 0.05) * uViewport * 0.5;
  vec2 s1 = c1.xy / max(c1.w, 0.05) * uViewport * 0.5;
  vec2 d = s1 - s0; float dl = length(d);
  vec2 n = dl > 1e-5 ? vec2(-d.y, d.x) / dl : vec2(0.0, 1.0);
  vec4 ca = uViewProj * vec4(A, 1.0), cb = uViewProj * vec4(B, 1.0);
  vScreenLen = length(ca.xy / max(ca.w, 0.05) - cb.xy / max(cb.w, 0.05)) * 0.5 * length(uViewport) * 0.7071 * (cls == 3 ? 1.15 : 1.0);

  float ppu = uProjY * 0.5 * uViewport.y / depth;
  float w = uLineW * uKindW[kind] * (0.75 + 0.5 * aMeta.x) * clamp(pow(ppu * 2.2, 0.5), 0.5, 3.0);
  if (cls == 3) w *= 0.9;
  // kind as line texture (near): double hairline, ticks and dots need room across the line
  int pat = uKindPat[kind];
  vPat = float(pat); vPatOn = uKindTex;
  if (pat == 1 || pat == 2) w = mix(w, max(w * 2.4, 3.2), uKindTex);
  // relational pulse: one bead per edge, source -> target, constant speed in plate pixels
  float travel = clamp(vScreenLen / uPulseSpeed, 1.2, 9.0);
  float cycle = travel + 3.0 + 12.0 * hash11(seed * 311.0);
  float ph = mod(uTime + seed * 977.0, cycle);
  vHead = aMeta.w > 0.5 ? ph / travel : -1.0;
  if (uPulseAll > 0.5) vHead = fract(uTime * 0.2 + seed) * 1.3;
  vWLen = vScreenLen;
  float bead = vHead >= 0.0 && vHead < 1.3 ? exp(-pow((t - vHead) * vScreenLen / 5.0, 2.0)) : 0.0;
  w += bead * 1.6 * min(ppu * 3.0, 1.0);

  float energy = min(1.0, w); w = max(w, 1.0);
  float coc = cocOf(depth);
  float W2 = w + 2.0 * coc;
  energy *= w / W2;
  energy *= mix(1.0, clamp(uLongPx / max(vScreenLen, 1.0), 0.3, 1.0), uLongFade);
  vBlur = coc / (coc + 0.5 * w + 1e-3);
  float halfW = 0.5 * W2;
  float fringe = 1.0 + coc * 0.6;
  vAcross = aTS.y * (halfW + fringe); vHalf = halfW; vT = t; vPx = w;
  vDash = aMeta.z > 0.5 ? (0.25 + 0.7 * aStyle.z) : 0.0;

  float fog = fogOf(depth);
  float focus = fm < 0.95 ? mix(uDim, 1.0, smoothstep(0.2, 0.95, fm)) : min(fm, 1.6);
  if (uFocusOn > 0.5 && touches) focus = max(focus, 1.5);
  float conf = aMeta.z > 0.5 ? (0.35 + 0.65 * aStyle.z) : 1.0;
  vec3 col = uCol[int(aStyle.y + 0.5)] * uKindI[kind] * conf;
  vColor = aerial(col, fog) * energy * uGain * focus * (cls == 3 ? 0.75 : 1.0) * vis;
  float g = min(growOf(ia), growOf(ib));
  vReveal = uRevealOn > 0.5 ? clamp((g - 0.55) / 0.4, 0.0, 1.0) : 1.0;
  if (vReveal <= 0.0) vColor = vec3(0.0);
  vec4 clip = c0;
  clip.xy += n * vAcross * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`;

export const EDGE_FS = /* glsl */`#version 300 es
precision highp float;
in float vAcross, vHalf, vT, vBlur, vScreenLen, vDash, vPx;
flat in float vHead, vWLen, vPat, vPatOn;
in float vReveal;
in vec3 vColor;
uniform float uPulseGain, uTail;
out vec4 o;
float line(float x, float hw){ return clamp(hw + 0.5 - abs(x), 0.0, 1.0); }
void main(){
  if (vT > vReveal) discard;
  float sharp = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
  float x = vAcross / max(vHalf, 0.5);
  float soft = exp(-x * x * 2.2) * 1.05;
  float a = mix(sharp, soft, smoothstep(0.1, 0.6, vBlur));
  float u = vT * vScreenLen;                     // plate pixels along the relation
  int pat = int(vPat + 0.5);
  if (vPatOn > 0.01 && vBlur < 0.5) {
    float pa = a;
    if (pat == 1) pa = max(line(vAcross - vHalf * 0.62, 0.45), line(vAcross + vHalf * 0.62, 0.45)) * 1.25;    // cites: double hairline
    else if (pat == 2) pa = max(line(vAcross, 0.5), line(vAcross, vHalf) * step(fract(u / 9.0), 0.16)) * 1.15; // annotates: ticked
    else if (pat == 3) { float dd = (fract(u / 6.0) - 0.5) * 6.0; pa = clamp(1.6 - length(vec2(dd, vAcross)), 0.0, 1.0) * 1.3; }  // recalls: dotted
    else if (pat == 4) pa = a * step(fract(u / 16.0), 0.68);                                                    // drafts: long dash
    else if (pat == 6) pa = line(vAcross, 0.32) * 0.9;                                                         // echoes: the finest line
    a = mix(a, pa, vPatOn);
  }
  if (vDash > 0.0) {
    float q = fract(u / 6.0);
    a *= 1.0 - smoothstep(vDash - 0.06, vDash + 0.06, q);
  }
  float p = 0.0;
  if (vHead >= 0.0) {
    float back = (vHead - vT) * vWLen;
    p = (back >= 0.0 ? 0.45 * exp(-back / uTail) : 0.0) + 2.2 * exp(-back * back / 14.0);
    p *= 1.0 - smoothstep(1.0, 1.3, vHead);
  }
  o = vec4(vColor * a * (1.0 + uPulseGain * p), 1.0);
}`;

// Filaments: one ribbon per pair of subjects that relate, routed along the backbone. Its width is
// exactly its count of relations: it is drawn as that many parallel fibres (a tone once they are
// closer than a pixel), each fibre inked in the hand that made that relation.
export const RIBBON_VS = /* glsl */`#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aTS;
layout(location=1) in uvec4 aEnds;    // knot a, knot b (texel ids), number of path knots, ribbon id
layout(location=2) in uvec4 aK0;
layout(location=3) in uvec4 aK1;
layout(location=4) in vec4 aCnt;      // relations by hand: book, Ines, Claude, Codex
layout(location=5) in vec4 aInfo;     // total relations, Antigravity, bridges, seed
${COMMON}
uniform float uBeta, uGap, uGain, uShow, uJitter, uDim, uHoverRibbon, uFocusA, uFocusB, uRevealOn, uMine;
uniform vec3 uCol[6];
out float vAcross, vHalf, vBlur, vSp, vT;
flat out vec4 vCum; flat out vec2 vCum2; flat out float vCount;
out vec3 vColor;
vec3 hash31(float p){ vec3 q = fract(vec3(p) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xxy + q.yzz) * q.zyx) * 2.0 - 1.0; }
uint knotAt(int k){ return k < 4 ? aK0[k] : aK1[k - 4]; }
void main(){
  if (uShow < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  int ia = int(aEnds.x), ib = int(aEnds.y), nk = int(aEnds.z);
  float seed = aInfo.w, count = aInfo.x;
  vec3 A = nodePos(ia), B = nodePos(ib);
  // control points: A, the knots of the backbone path (pulled toward the chord by 1 - beta), B.
  // A centripetal-free Catmull-Rom passes through every knot, so the ribbon rides the filaments.
  vec3 Q[10];
  int np = nk + 2;
  Q[0] = A;
  for (int k = 0; k < 8; k++) {
    if (k >= nk) break;
    vec3 K = nodePos(int(knotAt(k))) + hash31(seed * 131.0 + float(k) * 7.31) * uJitter;
    float s = float(k + 1) / float(np - 1);
    Q[k + 1] = mix(mix(A, B, s), K, uBeta);
  }
  Q[nk + 1] = B;
  float t = aTS.x;
  float f = t * float(np - 1);
  int sg = min(int(floor(f)), np - 2);
  float u = f - float(sg);
  vec3 p1 = Q[sg], p2 = Q[sg + 1];
  vec3 p0 = sg > 0 ? Q[sg - 1] : 2.0 * p1 - p2;
  vec3 p3 = sg + 2 < np ? Q[sg + 2] : 2.0 * p2 - p1;
  vec3 m1 = 0.5 * (p2 - p0), m2 = 0.5 * (p3 - p1);
  // a little tension so the curve does not overshoot at sharp knots
  m1 *= 0.7; m2 *= 0.7;
  float u2 = u * u, u3 = u2 * u;
  vec3 p = (2.0*u3 - 3.0*u2 + 1.0) * p1 + (u3 - 2.0*u2 + u) * m1 + (-2.0*u3 + 3.0*u2) * p2 + (u3 - u2) * m2;
  vec3 tg = (6.0*u2 - 6.0*u) * p1 + (3.0*u2 - 4.0*u + 1.0) * m1 + (-6.0*u2 + 6.0*u) * p2 + (3.0*u2 - 2.0*u) * m2;
  if (dot(tg, tg) < 1e-8) tg = B - A;
  vec4 c0 = uViewProj * vec4(p, 1.0), c1 = uViewProj * vec4(p + tg * 0.01, 1.0);
  float depth = max(c0.w, 0.5);
  vec2 s0 = c0.xy / max(c0.w, 0.05) * uViewport * 0.5, s1 = c1.xy / max(c1.w, 0.05) * uViewport * 0.5;
  vec2 d = s1 - s0; float dl = length(d);
  vec2 n = dl > 1e-5 ? vec2(-d.y, d.x) / dl : vec2(0.0, 1.0);
  float ppu = uProjY * 0.5 * uViewport.y / depth;
  // the ribbon tapers into its knots, so filaments meet in a point of light (or ink)
  float taper = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.9, 1.0, t)) * 0.7 + 0.3;
  // fibres never spread wider than ~2.2 px apart, so a filament passing by the lens stays a thread-bundle, not a sheet
  float w = count * min(uGap * ppu, 1.5) * taper;
  float energy = min(1.0, w); w = max(w, 1.0);
  float coc = cocOf(depth);
  float W2 = w + 2.0 * coc; energy *= w / W2;
  vBlur = coc / (coc + 0.5 * w + 1e-3);
  vHalf = 0.5 * W2; vAcross = aTS.y * (vHalf + 1.0 + coc * 0.6); vT = t;
  vSp = w / max(count, 1.0);
  vCount = count;
  vCum = vec4(aCnt.x, aCnt.x + aCnt.y, aCnt.x + aCnt.y + aCnt.z, aCnt.x + aCnt.y + aCnt.z + aCnt.w);
  vCum2 = vec2(vCum.w + aInfo.y, vCum.w + aInfo.y + aInfo.z);
  float fog = fogOf(depth);
  float focus = 1.0;
  float rid = float(aEnds.w);
  bool mine = (uFocusA >= 0.0 && (float(ia) == uFocusA || float(ib) == uFocusA)) || rid == uHoverRibbon;
  if (uFocusA >= 0.0 || uHoverRibbon >= 0.0) focus = mine ? (rid == uHoverRibbon ? 1.5 : uMine) : uDim;
  // what passes between the lens and the subject in focus thins away, like a thread out of the plane of the plate
  float lens = smoothstep(0.2, 0.75, depth / max(uFocusDist, 1.0));
  vColor = vec3(energy * uGain * uShow * focus * fog * lens);
  vec4 clip = c0;
  clip.xy += n * vAcross * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`;

export const RIBBON_FS = /* glsl */`#version 300 es
precision highp float;
in float vAcross, vHalf, vBlur, vSp, vT;
flat in vec4 vCum; flat in vec2 vCum2; flat in float vCount;
in vec3 vColor;
uniform vec3 uCol[6];
uniform float uFogTint;
uniform vec3 uFogCol;
out vec4 o;
void main(){
  float x = vAcross / max(vHalf, 0.5);
  float inside = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
  float soft = exp(-x * x * 2.0);
  float body = mix(inside, soft, smoothstep(0.1, 0.6, vBlur));
  // which fibre, and whose hand made it
  float fpos = clamp((x * 0.5 + 0.5) * vCount, 0.0, vCount - 0.001);
  float fi = floor(fpos);
  int slot = fi < vCum.x ? 0 : fi < vCum.y ? 1 : fi < vCum.z ? 2 : fi < vCum.w ? 3 : fi < vCum2.x ? 4 : 5;
  float dpx = abs(fract(fpos) - 0.5) * vSp;               // px to the fibre's centre line
  float fibre = clamp(0.95 - dpx, 0.0, 1.0);
  float tone = min(1.0, 0.9 / max(vSp, 0.9));
  float a = mix(tone, fibre, smoothstep(1.8, 3.6, vSp) * (1.0 - smoothstep(0.2, 0.6, vBlur)));
  o = vec4(uCol[slot] * vColor * a * body, 1.0);
}`;

export const NODE_VS = /* glsl */`#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aNode;   // weight, type, colour slot, real
${COMMON}
uniform float uNodeScale, uGain, uGlyph, uDim, uRealBoost, uPxScale;
uniform vec3 uCol[6];
out vec2 vUv; out vec3 vColor; out float vBlur, vR, vQuadR, vType, vGlyph, vReal;
void main(){
  int id = gl_InstanceID;
  vec3 P = nodePos(id);
  vec4 clip = uViewProj * vec4(P, 1.0);
  float depth = max(clip.w, 0.5);
  float ppu = uProjY * 0.5 * uViewport.y / depth;
  float rw = uNodeScale * (0.16 + 0.95 * pow(aNode.x, 1.7));
  float r = rw * ppu;
  r = min(r, (4.5 + 11.0 * aNode.x) * uPxScale);            // near: knots stop growing; the threads carry the depth
  float energy = min(1.0, r * r / 0.36); r = max(r, 0.6);
  float coc = cocOf(depth);
  float R = r + coc;
  energy *= (r * r) / (R * R);
  vBlur = coc / R;
  float fog = fogOf(depth);
  float f = focusOf(id);
  float focus = f < 0.95 ? mix(uDim, 1.0, smoothstep(0.2, 0.95, f)) : min(f, 1.7);
  vec3 col = uCol[int(aNode.z + 0.5)] * (1.0 + uRealBoost * aNode.w);
  vColor = aerial(col, fog) * energy * uGain * focus;
  vR = r; vQuadR = R * 1.9 + 1.5; vType = aNode.y; vReal = aNode.w;
  vGlyph = uGlyph * smoothstep(3.0, 7.0, r) * (1.0 - smoothstep(0.1, 0.4, vBlur));
  vUv = aCorner;
  if (growOf(id) <= 0.0 && uGrow < 1.0) vColor *= 0.5;
  clip.xy += aCorner * vQuadR * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`;

export const NODE_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv; in vec3 vColor; in float vBlur, vR, vQuadR, vType, vGlyph, vReal;
out vec4 o;
float ring(float d, float r, float w){ return clamp(w * 0.5 + 0.5 - abs(d - r), 0.0, 1.0); }
void main(){
  float q = length(vUv); if (q > 1.0) discard;
  float d = q * vQuadR;                                    // px from centre
  float R = vR;
  // in-focus mark: a knot of ink with a tight skirt
  float core = clamp(R - d + 0.5, 0.0, 1.0);
  float x = d / (R * 1.6);
  float skirt = 0.16 * exp(-x * x) * (1.0 - smoothstep(0.75, 1.0, q));
  float sharp = core + skirt;
  // real records are pressed marks with a seal ring; generated ones are open rings, lighter
  if (vReal > 0.5) sharp = max(sharp, ring(d, R * 1.6 + 1.2, 0.8) * 0.55 * smoothstep(1.6, 3.0, R));
  else sharp = mix(sharp * 0.7, ring(d, max(R * 0.85, 1.0), 1.0) * 0.8 + skirt * 0.4, smoothstep(1.4, 2.6, R));
  // glyph by type (near zoom only): the kind of thing, drawn as a specimen mark
  if (vGlyph > 0.01) {
    int t = int(vType + 0.5);
    vec2 p = vUv * vQuadR;
    float g = core;
    float lw = 1.2;
    if (t == 0) g = max(clamp(R * 0.55 - d + 0.5, 0.0, 1.0), ring(d, R, lw));                 // work: dot in ring
    else if (t == 1) g = clamp(R * 0.85 - max(abs(p.x), abs(p.y)) + 0.5, 0.0, 1.0);           // author: square
    else if (t == 2) g = core;                                                                  // passage: disc
    else if (t == 3) g = ring(d, R * 0.8, lw * 1.2);                                            // note: ring
    else if (t == 4) g = max(ring(d, R, lw), clamp(R * 0.3 - d + 0.5, 0.0, 1.0));              // memory: ring + seed
    else if (t == 5) g = clamp(R * 0.95 - (abs(p.x) + abs(p.y)) + 0.5, 0.0, 1.0);             // scene: lozenge
    else if (t == 6) { float b = min(abs(p.x), abs(p.y)); g = clamp(lw - b, 0.0, 1.0) * step(d, R); }  // character: cross
    else if (t == 7) { float a = atan(p.y, p.x); float s = abs(cos(a * 3.0)); g = max(clamp(R * (0.35 + 0.65 * pow(s, 6.0)) - d + 0.5, 0.0, 1.0), ring(d, R * 1.25, 0.8) * 0.6); } // motif: star
    else if (t == 8) { float a = atan(p.y, p.x); g = ring(d, R * 0.9, lw) * step(0.0, sin(a * 6.0)); }   // hypothesis: broken ring
    else if (t == 9) g = max(ring(d, R, lw), ring(d, R * 0.55, lw));                           // discovery: double ring
    if (vReal < 0.5) g *= 0.55 + 0.45 * step(0.5, fract((atan(p.y, p.x) / 6.2831853) * 10.0));   // generated: a broken stroke
    else g = max(g, ring(d, R * 1.55 + 1.5, 0.8) * 0.6);
    sharp = mix(sharp, g * 1.15 + skirt * 0.5, vGlyph);
  }
  // out of focus: a flat disc with a brighter rim (the bokeh of a lens, or of a blot)
  float qb = d / max((vQuadR - 1.5) / 1.9, 0.5);
  float bokeh = (1.0 - smoothstep(0.9, 1.0, qb)) * (0.7 + 0.45 * smoothstep(0.55, 0.95, qb));
  float m = mix(sharp, bokeh * 0.6, smoothstep(0.15, 0.6, vBlur));
  o = vec4(vColor * m, 1.0);
}`;

export const MOTE_VS = /* glsl */`#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aMote;   // base position, seed
${COMMON}
uniform float uTime, uMoteGain, uMoteSize;
uniform vec3 uMoteCol;
out vec2 vUv; out vec3 vColor; out float vBlur;
void main(){
  float s = aMote.w;
  vec3 P = aMote.xyz + vec3(sin(uTime * (0.021 + 0.03 * s) + s * 40.0), sin(uTime * (0.017 + 0.02 * fract(s * 7.0)) + s * 13.0), cos(uTime * (0.019 + 0.025 * fract(s * 3.0)) + s * 29.0)) * 14.0;
  vec4 clip = uViewProj * vec4(P, 1.0);
  float depth = max(clip.w, 0.5);
  float ppu = uProjY * 0.5 * uViewport.y / depth;
  float r = max(uMoteSize * (0.4 + fract(s * 17.0)) * ppu, 0.8);
  float coc = min(uAperture * 1.6 * abs(depth - uFocusDist) / depth + 2.0, uMaxCoc * 1.3);
  float R = r + coc;
  float energy = (r * r) / (R * R) * min(1.0, r);
  vBlur = coc / R;
  float tw = 0.6 + 0.4 * sin(uTime * (0.05 + 0.08 * fract(s * 5.0)) + s * 60.0);
  vColor = uMoteCol * energy * fogOf(depth) * uMoteGain * tw;
  if (depth < 2.0) vColor = vec3(0.0);
  vUv = aCorner;
  clip.xy += aCorner * (R + 1.0) * 2.0 / uViewport * clip.w;
  gl_Position = clip;
}`;
export const MOTE_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv; in vec3 vColor; in float vBlur; out vec4 o;
void main(){
  float q = length(vUv); if (q > 1.0) discard;
  float disc = (1.0 - smoothstep(0.82, 1.0, q)) * (0.65 + 0.5 * smoothstep(0.5, 0.92, q));
  float soft = exp(-q * q * 5.0) * 1.6;
  o = vec4(vColor * mix(soft, disc, smoothstep(0.2, 0.7, vBlur)), 1.0);
}`;

export const FS_VS = /* glsl */`#version 300 es
out vec2 vUv;
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const DOWN_FS = /* glsl */`#version 300 es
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

export const UP_FS = /* glsl */`#version 300 es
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

export const COMPOSITE_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom, uSheet;
uniform float uSheetAmt;
uniform vec2 uViewport;
uniform float uMode;            // 0 = paper (density), 1 = night (light)
uniform float uExposure, uBloomAmt, uGrain, uVignette, uBreath, uTime;
uniform vec3 uPaper, uPaperDeep, uGround, uGroundDeep;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec3 acc = texture(uScene, vUv).rgb;
  vec3 bl = texture(uBloom, vUv).rgb;
  vec2 px = gl_FragCoord.xy;
  vec2 asp = (vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0);
  float vig = smoothstep(0.35, 1.15, length(asp * vec2(0.9, 1.1)));
  float tooth = hash21(floor(px)) - 0.5;
  vec3 col;
  float ex = uExposure * (1.0 + uBreath);
  if (uMode < 0.5) {
    // the sheet: stone-grain stock from the shared paper study, rendered once per size
    vec3 sh = texture(uSheet, vUv).rgb;
    sh = mix(sh / 12.92, pow((sh + 0.055) / 1.055, vec3(2.4)), step(0.04045, sh));
    vec3 paper = mix(uPaper, sh, uSheetAmt);
    paper = mix(paper, paper * (uPaperDeep / uPaper), vig * uVignette);
    paper *= 1.0 + uGrain * tooth * 0.012;
    vec3 A = acc * ex + bl * uBloomAmt;
    col = paper * exp(-A);
  } else {
    vec3 sh = texture(uSheet, vUv).rgb;
    sh = mix(sh / 12.92, pow((sh + 0.055) / 1.055, vec3(2.4)), step(0.04045, sh));
    vec3 ground = mix(uGround, sh, uSheetAmt);
    ground = mix(ground, uGroundDeep, vig * uVignette);
    ground *= 1.0 + uGrain * tooth * 0.08;
    vec3 E = acc * ex + bl * uBloomAmt;
    // filmic shoulder on light, keeps hue: 1 - exp(-E)
    vec3 lit = 1.0 - exp(-E);
    col = ground + lit * (1.0 - ground);
  }
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col += (ign(px) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;
