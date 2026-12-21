// shaders.js — GLSL ES 3.00 for the plate.
// World is y-up. uCenter = camera centre (world), uZoom = device px per world unit, uViewport = backing store px.
export const S = 12; // must equal SEG_S in data.js

export const FS_TRI = `#version 300 es
out vec2 vUv;
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const COMMON = `
precision highp float; precision highp sampler2D; precision highp int;
#define S ${S}
uniform sampler2D uRoute, uSeg; uniform int uRouteW, uSegW;
vec4 routeAt(int s, int q){ int i = s * S + q; return texelFetch(uRoute, ivec2(i % uRouteW, i / uRouteW), 0); }
vec4 segA(int s){ int i = s * 3; return texelFetch(uSeg, ivec2(i % uSegW, i / uSegW), 0); }      // len, start, dur, dir
vec4 segB(int s){ int i = s * 3 + 1; return texelFetch(uSeg, ivec2(i % uSegW, i / uSegW), 0); }  // est, inf, br, conf
vec4 segC(int s){ int i = s * 3 + 2; return texelFetch(uSeg, ivec2(i % uSegW, i / uSegW), 0); }  // retraction start, duration
// how much of a segment the organism occupies at time t: retraction (re-foraging) then growth
float growOf(int s, vec4 A, float t){
  if (t >= A.y) return clamp((t - A.y) / A.z, 0.0, 1.0);
  vec4 R = segC(s); return 1.0 - clamp((t - R.x) / R.y, 0.0, 1.0);
}
void evalSeg(int s, float u, out vec2 p, out vec2 n, out float hw){
  float f = clamp(u, 0.0, 1.0) * float(S - 1); int q = min(int(f), S - 2); float t = f - float(q);
  vec4 a = routeAt(s, q), b = routeAt(s, q + 1);
  p = mix(a.xy, b.xy, t); vec2 d = b.xy - a.xy; float l = length(d); n = l > 1e-5 ? vec2(-d.y, d.x) / l : vec2(0.0, 1.0); hw = mix(a.z, b.z, t);
}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
`;

// ---------------------------------------------------------------- vein agents (segment-bound)
// state: x = u along the segment (0..1), y = offset across the corridor (-1..1), z = heading relative to the tangent,
// w = segment*4 + channel (0 established, 2 agent-inferred, 3 bridge); w < 0 = unused texel.
export const AGENT_FS = `#version 300 es
${COMMON}
uniform sampler2D uAg, uTrail;
uniform vec4 uField;           // x, y, size, 1/size
uniform float uTime, uTick, uSA, uRA, uSSc, uSOc;
in vec2 vUv; out vec4 o;
vec4 chanW(int ch){ return ch == 0 ? vec4(1.0, 0.0, 0.35, 0.15) : ch == 2 ? vec4(0.45, 0.0, 1.0, 0.0) : vec4(0.25, 0.0, 0.0, 1.0); }
float growLo, growHi;
float senseAt(int s, float u, float l, vec4 cw){
  if (u < growLo || u > growHi || abs(l) > 1.0) return -1.0;
  vec2 p, n; float hw; evalSeg(s, u, p, n, hw);
  vec2 wp = p + n * l * hw;
  return dot(texture(uTrail, (wp - uField.xy) * uField.w), cw);
}
void main(){
  vec4 a = texelFetch(uAg, ivec2(gl_FragCoord.xy), 0);
  if (a.w < 0.0) { o = a; return; }
  int id = int(a.w + 0.5), s = id / 4, ch = id - s * 4;
  vec4 A = segA(s);
  float len = max(A.x, 1.0);
  float g = growOf(s, A, uTime);
  if (A.w < 0.5) { growLo = 0.0; growHi = g; } else { growLo = 1.0 - g; growHi = 1.0; }
  if (g <= 0.0) { o = vec4(A.w < 0.5 ? 0.0 : 1.0, a.y, a.z, a.w); return; }
  vec2 p0, n0; float hw; evalSeg(s, a.x, p0, n0, hw);
  // advancing front: the corridor opens into a fan near the tip while the segment is still growing
  float fromStart = A.w < 0.5 ? a.x : 1.0 - a.x;
  float fan = (1.0 - step(1.0, g)) * smoothstep(g - 0.22, g, fromStart);
  hw *= 1.0 + 1.6 * fan;
  float ag = hash12(gl_FragCoord.xy * 0.7311);                     // per-agent constant
  float SO = clamp(hw * 1.1, 1.3, 7.0) * uSOc, SS = clamp(hw * 0.22, 0.35, 1.2) * uSSc * (0.45 + 1.1 * ag);
  vec4 cw = chanW(ch);
  float h = a.z;
  // local isotropic metric: du = cos * d / len, dl = sin * d / hw
  float F = senseAt(s, a.x + cos(h) * SO / len, a.y + sin(h) * SO / hw, cw);
  float L = senseAt(s, a.x + cos(h + uSA) * SO / len, a.y + sin(h + uSA) * SO / hw, cw);
  float R = senseAt(s, a.x + cos(h - uSA) * SO / len, a.y + sin(h - uSA) * SO / hw, cw);
  float r = hash12(gl_FragCoord.xy * 1.37 + vec2(uTick * 0.618, uTick * 0.317));
  if (F > L && F > R) {}
  else if (F < L && F < R) h += (r < 0.5 ? uRA : -uRA);
  else if (L > R) h += uRA; else if (R > L) h -= uRA;
  else h += (r - 0.5) * uRA;
  // streaming: headings stay within a cone about the vein axis (forward or back), so agents run the
  // whole corridor instead of condensing into beads; sensing only steers them across it
  float dev = 0.62;
  if (cos(h) >= 0.0) h = clamp(h, -dev, dev);
  else { float hb = mod(h, 6.2831853) - 3.14159265; h = 3.14159265 + clamp(hb, -dev, dev); }
  float c = cos(h), sn = sin(h);
  float u = a.x + c * SS / len, l = a.y + sn * SS / hw;
  if (abs(l) > 1.0) { l = sign(l) * (2.0 - abs(l)); h = -h; }
  if (u > growHi) { u = growHi - (u - growHi); h = 3.14159265 - h; }
  if (u < growLo) { u = growLo + (growLo - u); h = 3.14159265 - h; }
  u = clamp(u, growLo, growHi);
  // cytoplasm is mixed: now and then an agent reappears elsewhere in its own occupied corridor
  float r3 = hash12(gl_FragCoord.yx * 0.917 + vec2(uTick * 0.123, uTick * 0.771));
  if (r3 < 0.004) { u = mix(growLo, growHi, hash12(gl_FragCoord.xy + uTick * 0.37)); l = hash12(gl_FragCoord.yx + uTick * 0.11) * 2.0 - 1.0; }
  o = vec4(u, clamp(l, -1.0, 1.0), mod(h + 3.14159265, 6.2831853) - 3.14159265, a.w);
}`;

export const DEPOSIT_VS = `#version 300 es
${COMMON}
uniform sampler2D uAg; uniform int uAW;
uniform vec4 uField; uniform float uTime, uDep, uLive, uPulse;
out vec4 vC;
void main(){
  vec4 a = texelFetch(uAg, ivec2(gl_VertexID % uAW, gl_VertexID / uAW), 0);
  gl_PointSize = 1.0;
  if (a.w < 0.0) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); vC = vec4(0.0); return; }
  int id = int(a.w + 0.5), s = id / 4, ch = id - s * 4;
  vec4 A = segA(s), B = segB(s);
  float g = growOf(s, A, uTime);
  vec2 p, n; float hw; evalSeg(s, a.x, p, n, hw);
  float fromStart = A.w < 0.5 ? a.x : 1.0 - a.x;
  float fan = (1.0 - step(1.0, g)) * smoothstep(g - 0.22, g, fromStart);
  hw *= 1.0 + 1.6 * fan;
  vec2 wp = p + n * a.y * hw;
  vec2 uv = (wp - uField.xy) * uField.w;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  float d = uDep * step(0.0001, g) * (1.0 + 1.2 * fan);
  // peristalsis: a standing wave (no direction) — the organism breathing. decoration: uPulse = 0 freezes it
  float along = a.x * A.x;
  d *= 1.0 + uPulse * 0.45 * sin(along * 0.045 + float(s) * 1.7) * sin(uTime * 1.25 + float(s) * 0.37);
  if (ch == 2) {
    // agent-inferred: reinforced intermittently; the duty cycle is the agent's confidence
    float ph = uTime * 0.16 + hash11(float(s) * 0.731) * 7.0;
    float on = step(hash11(floor(ph) * 3.17 + float(s) * 0.11), B.w * 0.85 + 0.1);
    d *= mix(0.06, 1.0, on) * 0.85;
    vC = vec4(0.0, 0.0, d, 0.0);
  } else if (ch == 3) vC = vec4(0.0, 0.0, 0.0, d * 0.6);
  else vC = vec4(d, 0.0, 0.0, 0.0);
}`;
export const DEPOSIT_FS = `#version 300 es
precision highp float; in vec4 vC; out vec4 o; void main(){ o = vC; }`;

// ---------------------------------------------------------------- fringe: tethered exploratory hyphae (decoration)
// state: x, y world, z heading, w remaining reach (world units). spawn: x, y home, z outward heading, w max reach
export const FRINGE_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uFr, uSpawn, uTrail, uMask;
uniform vec4 uField; uniform float uTick, uOn;
in vec2 vUv; out vec4 o;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sense(vec2 p, float a){ vec2 q = p + vec2(cos(a), sin(a)) * 2.6; vec4 t = texture(uTrail, (q - uField.xy) * uField.w); return -t.g - 0.8 * t.r; }
void main(){
  vec2 fc = gl_FragCoord.xy;
  vec4 a = texelFetch(uFr, ivec2(fc), 0), sp = texelFetch(uSpawn, ivec2(fc), 0);
  if (sp.w <= 0.0) { o = vec4(0.0); return; }
  float r = hash12(fc * 1.13 + vec2(uTick * 0.71, uTick * 0.37));
  float r2 = hash12(fc.yx * 0.91 + vec2(uTick * 0.29, uTick * 0.53));
  float SA = 0.5, RA = 0.16;
  float h = a.z;
  float F = sense(a.xy, h), L = sense(a.xy, h + SA), R = sense(a.xy, h - SA);
  if (F > L && F > R) {} else if (F < L && F < R) h += (r < 0.5 ? RA : -RA); else if (L > R) h += RA; else if (R > L) h -= RA;
  // keep facing out: never turn back toward the colony
  float dh = mod(h - sp.z + 3.14159265, 6.2831853) - 3.14159265;
  h = sp.z + clamp(dh, -1.25, 1.25) + (r2 - 0.5) * 0.18;
  vec2 p = a.xy + vec2(cos(h), sin(h)) * 0.55;
  float life = a.w - 0.55;
  float fromHome = distance(p, sp.xy);
  float body = texture(uMask, (p - uField.xy) * uField.w).r;
  // tether: a hypha dies before it can reach anything; touching any other body kills it
  if (life <= 0.0 || fromHome > sp.w || (body > 0.5 && fromHome > 7.0) || uOn < 0.5) {
    o = vec4(sp.xy, sp.z + (r2 - 0.5) * 2.1, sp.w * (0.35 + 0.65 * r));
  } else o = vec4(p, h, life);
}`;
export const FRINGE_DEP_VS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uFr, uSpawn; uniform int uFW; uniform vec4 uField; uniform float uDep, uTime, uGrowEnd, uFrOn;
out vec4 vC;
void main(){
  ivec2 c = ivec2(gl_VertexID % uFW, gl_VertexID / uFW);
  vec4 a = texelFetch(uFr, c, 0), sp = texelFetch(uSpawn, c, 0);
  gl_PointSize = 1.0;
  vec2 uv = (a.xy - uField.xy) * uField.w;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  float age = 1.0 - a.w / max(sp.w, 1.0);
  float on = smoothstep(uGrowEnd * 0.5, uGrowEnd * 0.9 + 1.0, uTime);
  vC = vec4(0.0, uDep * on * uFrOn * (0.4 + 0.6 * age) * step(0.0, sp.w - 0.01), 0.0, 0.0);
}`;

export const DIFFUSE_FS = `#version 300 es
precision highp float;
uniform sampler2D uTrail; uniform vec4 uDecay; in vec2 vUv; out vec4 o;
void main(){
  vec2 t = 1.0 / vec2(textureSize(uTrail, 0));
  vec4 c = texture(uTrail, vUv);
  vec4 s = c * 4.0;
  s += (texture(uTrail, vUv + vec2(t.x, 0.0)) + texture(uTrail, vUv - vec2(t.x, 0.0)) + texture(uTrail, vUv + vec2(0.0, t.y)) + texture(uTrail, vUv - vec2(0.0, t.y))) * 2.0;
  s += texture(uTrail, vUv + t) + texture(uTrail, vUv - t) + texture(uTrail, vUv + vec2(t.x, -t.y)) + texture(uTrail, vUv + vec2(-t.x, t.y));
  o = min(s / 16.0 * uDecay, vec4(12.0));
}`;

// mask of food bodies (for the fringe tether)
export const MASK_VS = `#version 300 es
layout(location=0) in vec2 aCorner; layout(location=1) in vec4 aNode; // x, y, r, _
uniform vec4 uField;
out vec2 vUv;
void main(){ vUv = aCorner; vec2 w = aNode.xy + aCorner * (aNode.z + 3.5); gl_Position = vec4(((w - uField.xy) * uField.w) * 2.0 - 1.0, 0.0, 1.0); }`;
export const MASK_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; void main(){ if (dot(vUv, vUv) > 1.0) discard; o = vec4(1.0); }`;

// ---------------------------------------------------------------- the plate: agar, glass, and the living film
export const FIELD_FS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uTrail;
uniform vec4 uField; uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uLive, uFilm, uFringe, uDim, uExpo, uNear;
uniform vec3 uPlate; // x, y, r
in vec2 vUv; out vec4 o;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; mat2 R = mat2(0.8, -0.6, 0.6, 0.8); for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = R * p * 2.03 + 17.0; a *= 0.5; } return s; }
vec4 trailAt(vec2 w){ return texture(uTrail, (w - uField.xy) * uField.w); }
float thick(vec4 t){ return 1.0 - exp(-0.55 * (t.r + 0.55 * t.b + 1.1 * t.a)); }
const vec3 LDIR = normalize(vec3(-0.66, 0.52, 0.42));
void main(){
  vec2 px = gl_FragCoord.xy - uViewport * 0.5;
  vec2 w = uCenter + px / uZoom;
  float texel = uField.z / float(textureSize(uTrail, 0).x);
  float e = max(texel * 0.85, 0.8 / uZoom);
  vec4 t0 = trailAt(w);
  float h  = thick(t0);
  float hx = thick(trailAt(w + vec2(e, 0.0))) - thick(trailAt(w - vec2(e, 0.0)));
  float hy = thick(trailAt(w + vec2(0.0, e))) - thick(trailAt(w - vec2(0.0, e)));
  // height in world units ~ a vein is a few units tall
  float bump = 2.6;
  vec3 N = normalize(vec3(-hx * bump / (2.0 * e), -hy * bump / (2.0 * e), 1.0));
  vec3 V = vec3(0.0, 0.0, 1.0), H = normalize(LDIR + V);

  // ---- agar: near-black, faintly olive, a broad soft reflection of the lamp across the wet surface
  vec2 pr = (w - uPlate.xy) / uPlate.z;          // plate coords, radius 1 at the rim
  float rr = length(pr);
  float grain = fbm(w * 0.012) * 0.6 + fbm(w * 0.06) * 0.4;
  vec3 agar = vec3(0.0052, 0.0062, 0.0054) * (0.7 + 0.6 * grain);
  // lamp reflection: an elongated soft lobe on the far side of the plate from the lamp
  vec2 q = pr - vec2(0.34, -0.30); q = mat2(0.75, -0.66, 0.66, 0.75) * q;
  float lobe = exp(-dot(q * vec2(1.0, 2.6), q * vec2(1.0, 2.6)) * 2.4);
  agar += vec3(0.0075, 0.0095, 0.0095) * lobe * (0.8 + 0.4 * grain);
  agar *= 0.8 + 0.35 * smoothstep(1.1, -0.6, dot(pr, normalize(vec2(0.66, -0.52))));   // raking falloff across the plate
  // shadows the veins cast on the agar (raking light, low elevation)
  float hs = thick(trailAt(w + LDIR.xy * 2.2)) ;
  float shadow = clamp(1.0 - (hs - h) * 1.6, 0.35, 1.0);
  agar *= mix(1.0, shadow, uLive);

  // ---- the plasmodium
  float tR = 1.0 - exp(-0.55 * t0.r), tB = 1.0 - exp(-0.9 * t0.b), tA = 1.0 - exp(-0.8 * t0.a), tG = 1.0 - exp(-1.6 * t0.g);
  float ndl = dot(N, LDIR);
  float wrap = clamp((ndl + 0.55) / 1.55, 0.0, 1.0);
  float nh = max(dot(N, H), 0.0);
  float spec = pow(nh, 90.0) * 1.5 + pow(nh, 22.0) * 0.05;
  // Beer–Lambert-ish colour through thickness: thin = pale lemon, thick = deep ochre-orange
  vec3 thin = vec3(1.00, 0.86, 0.26), mid = vec3(1.00, 0.64, 0.04), deep = vec3(0.76, 0.27, 0.015);
  float tk = clamp(h * 1.45 - 0.1, 0.0, 1.0);
  vec3 alb = tk < 0.5 ? mix(thin, mid, tk * 2.0) : mix(mid, deep, tk * 2.0 - 1.0);
  // young / inferred plasmodium is paler and cooler
  float infShare = tB / max(tR + tB + tA, 1e-3);
  alb = mix(alb, vec3(0.86, 0.88, 0.74), infShare * 0.75);
  // rhizomorph cords: dark, melanised, with a translucent amber margin
  float brShare = tA / max(tR + tB + tA, 1e-3);
  vec3 rhizo = mix(vec3(0.42, 0.15, 0.03), vec3(0.07, 0.03, 0.012), smoothstep(0.08, 0.5, tA));
  alb = mix(alb, rhizo, smoothstep(0.2, 0.7, brShare));
  float cover = smoothstep(0.015, 0.30, h);
  // occlusion in the crevices between strands
  float ao = clamp(0.55 + 0.45 * smoothstep(0.0, 0.6, h), 0.0, 1.0);
  vec3 film = alb * (0.06 + 0.82 * wrap) * ao + vec3(1.0, 0.95, 0.82) * spec * (0.25 + 0.75 * tk) * cover;
  // translucency: thin film lets the dark agar through and glows a little with transmitted lamp light
  film += alb * vec3(1.0, 0.8, 0.35) * 0.12 * (1.0 - tk) * cover;
  vec3 col = mix(agar, film * 1.05, cover * uFilm);

  // ---- fringe: pale, fine, unterminated hyphae (decoration)
  vec3 fr = vec3(0.70, 0.71, 0.62) * (0.45 + 0.55 * wrap);
  col = mix(col, fr, smoothstep(0.02, 0.9, tG) * 0.42 * uFringe * (1.0 - cover));

  // ---- the glass: rim of a petri dish (base + lid), meniscus highlight on the lit side
  float rimW = 0.006;
  float lit = 0.5 + 0.5 * dot(normalize(pr + 1e-5), normalize(-LDIR.xy));
  float ring1 = exp(-pow((rr - 1.0) / rimW, 2.0)), ring2 = exp(-pow((rr - 1.022) / (rimW * 0.8), 2.0));
  float mening = exp(-pow((rr - 0.985) / 0.018, 2.0));
  vec3 table = vec3(0.0035, 0.0032, 0.003) * (0.6 + 0.4 * fbm(w * 0.004));
  // soft cast shadow of the dish on the table, away from the lamp
  float sh = smoothstep(1.02, 1.16, length(pr + LDIR.xy * 0.05));
  table *= mix(0.45, 1.0, sh);
  col = rr < 1.0 ? col : table;
  col += vec3(0.55, 0.57, 0.52) * (ring1 * (0.10 + 0.9 * pow(lit, 6.0)) + ring2 * (0.04 + 0.5 * pow(lit, 8.0))) * 0.55;
  col += vec3(0.03, 0.035, 0.032) * mening * (0.3 + lit);

  // hover/selection: everything that is not in focus steps back
  col *= uDim;
  o = vec4(col * uExpo, 1.0);
}`;

// ---------------------------------------------------------------- veins as geometry: the corridor skeleton (+ near-zoom tubes)
export const TUBE_VS = `#version 300 es
${COMMON}
layout(location=0) in vec2 aTS;          // q (sample index), side
layout(location=1) in float aSeg;        // per instance
uniform sampler2D uSegFocus; uniform int uFocW;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uGrowT, uSkel, uPad, uThin;
out float vAcross, vHW, vAlong, vT, vCls, vLen, vFocus, vGrow, vScreenLen, vEndsIn, vN; out vec4 vB; flat out int vSeg;
void main(){
  int s = int(aSeg + 0.5); vSeg = s;
  int q = int(aTS.x + 0.5);
  vec4 P = routeAt(s, q);
  vec4 Pa = routeAt(s, max(q - 1, 0)), Pb = routeAt(s, min(q + 1, S - 1));
  vec2 d = Pb.xy - Pa.xy; vec2 n = normalize(vec2(-d.y, d.x) + 1e-6);
  vec4 A = segA(s), B = segB(s), Cc = segC(s);
  float f = texelFetch(uSegFocus, ivec2(s % uFocW, s / uFocW), 0).r;
  vFocus = f; vN = Cc.z;
  float hwpx = P.z * uZoom;
  if (B.x <= 0.0 && B.z <= 0.0) hwpx = min(hwpx, f > 0.05 ? 1.8 : 0.9);   // agent-inferred: a hairline (a little more when it is the relation you asked about)
  // a body is open: every route not its own thins to a thread, so the lit route is the only thick thing
  if (f < 0.05) hwpx = mix(hwpx, min(hwpx, 0.6 + hwpx * 0.12), uThin);
  else hwpx = min(hwpx, 1.0 + 0.6 * log2(1.0 + B.x + B.z));   // a lit route is a legible strand, as thick as its count, never a ribbon
  float wpx = max(hwpx, 0.6) + 1.0 + uPad;
  vec2 sp = (P.xy - uCenter) * uZoom + n * aTS.y * wpx;
  gl_Position = vec4(sp * 2.0 / uViewport, 0.0, 1.0);
  vAcross = aTS.y * wpx; vHW = hwpx; vAlong = P.w; vT = float(q) / float(S - 1); vLen = A.x; vCls = A.w; vB = B;
  vec4 P0 = routeAt(s, 0), P1 = routeAt(s, S - 1);
  vScreenLen = length(P1.xy - P0.xy) * uZoom / length(uViewport);
  // both ends of the relation on screen? (a single long relation is drawn only then, or when asked about)
  vec2 e0 = abs((P0.xy - uCenter) * uZoom) / (uViewport * 0.5), e1 = abs((P1.xy - uCenter) * uZoom) / (uViewport * 0.5);
  vEndsIn = (1.0 - smoothstep(1.0, 1.15, max(e0.x, e0.y))) * (1.0 - smoothstep(1.0, 1.15, max(e1.x, e1.y)));
  float t = float(q) / float(S - 1);
  float g = growOf(s, A, uGrowT);
  vGrow = (A.w < 0.5 ? step(t, g + 0.001) : step(1.0 - g - 0.001, t));
  vGrow = mix(vGrow, 1.0, uSkel);
}`;
export const TUBE_FS = `#version 300 es
precision highp float; precision highp sampler2D;
in float vAcross, vHW, vAlong, vT, vCls, vLen, vFocus, vGrow, vScreenLen, vEndsIn, vN; in vec4 vB; flat in int vSeg;
uniform float uTime, uAlpha, uAlphaLine, uNear, uLive, uHover, uSkel, uZoom, uSheath, uErase, uZr;
uniform vec3 uStain0, uStain1, uStain2;
uniform sampler2D uSegInfo; uniform int uInfoW; // r = class, g = dominant inferred provenance (0..2), b = pulse dir
out vec4 o;
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float vnoise1(float x){ float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash11(i), hash11(i + 1.0), f); }
const vec3 LDIR = normalize(vec3(-0.66, 0.52, 0.42));
void main(){
  if (uErase > 0.5) { if (vGrow > 0.5) discard; o = vec4(0.78); return; }   // re-foraging: withdrawn corridors are wiped from the field
  if (vGrow < 0.5) discard;
  vec4 info = texelFetch(uSegInfo, ivec2(vSeg % uInfoW, vSeg / uInfoW), 0);
  int cls = int(info.r * 255.0 + 0.5);   // 1 vein 2 artery 3 direct (inferred) 4 bridge
  float est = vB.x, inf = vB.y, br = vB.z, conf = vB.w;
  bool onlyInf = est <= 0.0 && br <= 0.0;
  bool line = onlyInf || cls == 4;       // drawn the same way in both modes: never grown
  float sw = 1.0 + (0.16 * (vnoise1(vAlong * 0.09 + float(vSeg)) - 0.5) + 0.10 * (vnoise1(vAlong * 0.31 + 7.0) - 0.5)) * uLive * (line ? 0.0 : 1.0);
  float hw = max(vHW * sw, 0.6);
  float v = vAcross / max(hw, 0.6);
  float edge = clamp((hw + 0.5 - abs(vAcross)) , 0.0, 1.0);
  if (edge <= 0.0) discard;
  float energy = min(1.0, vHW / 0.6);
  float vv = clamp(abs(v), 0.0, 1.0);
  float nz = sqrt(max(1.0 - vv * vv, 0.0));
  vec3 N = normalize(vec3(v * 0.9, 0.0, nz + 0.05));
  float ndl = clamp((dot(N, LDIR) + 0.5) / 1.5, 0.0, 1.0);
  float spec = pow(max(dot(N, normalize(LDIR + vec3(0, 0, 1))), 0.0), 50.0);
  float thickness = nz * clamp(vHW / 6.0, 0.25, 1.0);
  vec3 thin = vec3(1.00, 0.88, 0.40), mid = vec3(1.0, 0.70, 0.12), deep = vec3(0.80, 0.36, 0.04);
  float tk = clamp(thickness * 1.1 + 0.05, 0.0, 1.0);
  vec3 alb = tk < 0.5 ? mix(thin, mid, tk * 2.0) : mix(mid, deep, tk * 2.0 - 1.0);
  float a = 0.92;
  int pv = int(info.g * 255.0 + 0.5);
  vec3 st = pv == 0 ? uStain0 : pv == 1 ? uStain1 : uStain2;
  vec3 flat_;
  if (cls == 4) { // rhizomorph: a dark melanised cord twisted from strands, with a lit amber margin
    float tw = fract(vAlong * 0.22 + v * 1.6);
    alb = mix(vec3(0.62, 0.30, 0.07), vec3(0.30, 0.12, 0.03), smoothstep(0.35, 0.5, tw) * smoothstep(0.95, 0.6, tw));
    alb += vec3(1.0, 0.62, 0.22) * 0.55 * smoothstep(0.55, 0.95, vv);
    spec *= 1.6; a = 0.95;
    flat_ = vec3(0.66, 0.34, 0.10) * (0.8 + 0.2 * nz) + vec3(1.0, 0.62, 0.22) * 0.3 * smoothstep(0.55, 0.95, vv);
  } else if (onlyInf) { // agent-inferred: stained by the agent that proposed it; beaded by confidence
    alb = mix(vec3(0.85, 0.86, 0.76), st, 0.6);
    float bead = step(fract(vAlong / 5.0), clamp(conf, 0.08, 1.0));
    a = mix(0.12, 0.7, bead) * mix(0.45, 1.0, conf);
    // living: it is reinforced intermittently, as often as the agent is confident (decoration of a real datum)
    float ph = uTime * 0.16 + hash11(float(vSeg) * 0.731) * 7.0;
    float on = step(hash11(floor(ph) * 3.17 + float(vSeg) * 0.11), conf * 0.85 + 0.1);
    a *= mix(1.0, mix(0.45, 1.0, on), uLive);
    flat_ = mix(vec3(0.85), st, 0.65);
    // a single proposal inside a colony is an individual edge: faint from afar, legible as you approach (both modes alike)
    if (cls == 3) a *= mix(0.14, 1.0, smoothstep(2.2, 4.0, uZr));
  } else {
    if (inf > 0.0) alb = mix(alb, vec3(0.9, 0.88, 0.7), 0.25 * inf / (est + inf));
    flat_ = alb * (0.72 + 0.28 * nz) * mix(0.55, 1.0, smoothstep(1.0, 6.0, est));
    a *= mix(1.0, mix(0.38, 1.0, smoothstep(1.0, 6.0, est)), uSkel);   // the skeleton keeps the living hierarchy: thin veins recede
  }
  float gr = 0.0;
  if (uNear > 0.01 && !line) {
    float sx = vAlong * 0.9 + sin(uTime * 0.45 + float(vSeg) * 0.7) * 4.0 * uLive;
    float cell = floor(sx), fx = fract(sx) - 0.5;
    float hy = hash11(cell * 1.7 + float(vSeg) * 0.13) * 1.6 - 0.8;
    float d2 = fx * fx * 4.0 + (v - hy) * (v - hy) * 6.0;
    gr = exp(-d2 * 18.0) * step(0.45, hash11(cell + float(vSeg))) * uNear * uLive;
  }
  vec3 col = alb * (0.12 + 1.0 * ndl) + vec3(1.0, 0.95, 0.85) * spec * 0.9 * uLive;
  if (uNear > 0.01 && !line) {
    float fib = vnoise1(v * 7.0 + float(vSeg) * 3.1 + vnoise1(vAlong * 0.05) * 2.0) * vnoise1(vAlong * 0.12 + v * 3.0 + float(vSeg));
    col *= mix(1.0, 0.72 + 0.55 * fib, uNear * uLive);
    float wall = smoothstep(0.80, 0.92, vv) * (1.0 - smoothstep(0.96, 1.0, vv));
    col = mix(col, alb * 0.35, wall * 0.55 * uNear);
    col += vec3(1.0, 0.86, 0.5) * smoothstep(0.93, 1.0, vv) * 0.45 * uNear;
  }
  col = mix(col, vec3(1.0, 0.95, 0.75), gr * 0.6);
  // in the skeleton (D): flat, the same widths and the same hierarchy of tone; nothing added
  col = mix(col, flat_, uSkel);
  float foc = vFocus;
  float pulse = 0.0;
  if (foc > 0.05) {
    float dir = info.b > 0.5 ? -1.0 : 1.0;
    float L = max(vLen, 30.0);
    float pos = dir > 0.0 ? vAlong / L : 1.0 - vAlong / L;
    float k = fract(pos - uTime * 70.0 / L);
    pulse = exp(-k * 9.0) * 1.4;
    if (onlyInf) { col = mix(vec3(0.9), st, 0.7) * 1.1 + st * pulse * 0.8; a = max(a, 0.5 + 0.4 * conf); }
    else if (cls == 4) col = col * 1.3 + vec3(1.0, 0.7, 0.3) * pulse;
    else col = mix(col, vec3(1.0, 0.86, 0.45), 0.2) * 0.95 + vec3(1.0, 0.85, 0.45) * pulse * 0.6;
  }
  float sheath = line ? 1.0 : mix(1.0, mix(0.16 + 0.7 * pow(vv, 3.0), 0.42 + 0.58 * pow(vv, 2.5), uNear), uSheath * (1.0 - uSkel));
  // what a single relation is shown: only when both its ends are in view (or when asked about); bundles always
  float single = step(vN, 2.5);
  float lod = mix(1.0, max(vEndsIn, smoothstep(0.35, 0.18, vScreenLen)), single);
  // from afar the plate shows aggregates: single long relations (bridges, proposals, lone threads) step back to a whisper
  lod *= mix(1.0, mix(cls == 4 ? 0.3 : 0.12, 1.0, smoothstep(0.9, 2.3, uZr)), (line || single > 0.5) ? smoothstep(0.08, 0.2, vScreenLen) : 0.0);
  // strokes that pass right through the view are not relations you can follow here
  float through = mix(1.0, smoothstep(2.2, 0.9, vScreenLen), step(0.5, uNear + uSheath) * (line ? 0.0 : 1.0));
  float vis = mix(lod * through, 1.0, step(0.05, foc));
  float al = a * edge * energy * (line ? uAlphaLine : uAlpha) * sheath * vis;
  al *= mix(1.0, mix(0.22, 1.0, step(0.05, foc)), uHover);
  al = max(al, step(0.05, foc) * uHover * (onlyInf ? a : 1.0) * edge * energy);   // lit: opaque, so joints do not stack
  o = vec4(col * al, al);
}`;


// ---------------------------------------------------------------- bodies: the food and the fruiting
export const NODE_VS = `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aNode;   // x, y, r, seed
layout(location=2) in vec4 aKind;   // type, prov, weight, arrive time
uniform sampler2D uFocus; uniform int uFocW;
uniform vec2 uCenter, uViewport; uniform float uZoom, uTime, uHover, uSkel, uGate;
out vec2 vUv; out float vR, vType, vProv, vSeed, vFocus, vW, vFed, vReal, vGate;
void main(){
  int id = gl_InstanceID;
  float f = texelFetch(uFocus, ivec2(id % uFocW, id / uFocW), 0).r;
  vFocus = f;
  float r = aNode.z * uZoom;
  float boost = 1.0 + 0.6 * step(0.9, f) * uHover;
  r *= boost;
  vR = r;
  float qr = max(r * 1.6, 1.6) + 2.0;
  vec2 sp = (aNode.xy - uCenter) * uZoom + aCorner * qr;
  gl_Position = vec4(sp * 2.0 / uViewport, 0.0, 1.0);
  vUv = aCorner * qr / max(r, 0.8);
  vType = aKind.x; vProv = aKind.y; vW = aKind.z; vSeed = fract(aNode.w); vReal = step(1.0, aNode.w);
  vFed = mix(smoothstep(aKind.w, aKind.w + 1.2, uTime), 1.0, uSkel);
  vGate = mix(1.0, smoothstep(aKind.w - 0.5, aKind.w + 0.4, uTime), uGate);   // replay by year: a body exists from the year it entered the archive
}`;
export const NODE_FS = `#version 300 es
precision highp float;
in vec2 vUv; in float vR, vType, vProv, vSeed, vFocus, vW, vFed, vReal, vGate;
uniform float uTime, uHover, uLive, uNear, uMid;
uniform vec3 uStain0, uStain1, uStain2;
out vec4 o;
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
const vec3 LDIR = normalize(vec3(-0.66, 0.52, 0.42));
vec3 stain(float p){ return p < 2.5 ? uStain0 : p < 3.5 ? uStain1 : uStain2; }
void main(){
  int t = int(vType + 0.5);
  vec2 p = vUv;                       // 1.0 = body radius
  float ang = atan(p.y, p.x), rr = length(p);
  float px = 1.0 / max(vR, 0.8);       // one screen pixel in body units
  // irregular outline per type
  float wob = 0.0, shape = 1.0;
  vec3 col = vec3(0.0); float alpha = 0.0; float h = 0.0;
  vec3 N;
  float sd;
  if (t == 0 || t == 2) {            // work: oat flake / passage: crumb — pale, flat, fibrous
    float ir = 1.0 + 0.16 * (vnoise(vec2(ang * 1.6 + vSeed * 40.0, vSeed * 9.0)) - 0.5) * 2.0 + 0.05 * sin(ang * 5.0 + vSeed * 20.0);
    vec2 e = p * vec2(1.0, 1.22 + 0.25 * vSeed);
    sd = length(e) - ir * (t == 0 ? 1.0 : 0.9);
    float fib = vnoise(vec2(p.x * 7.0 + p.y * 2.0, p.y * 1.5) + vSeed * 30.0);
    col = mix(vec3(0.70, 0.62, 0.45), vec3(0.93, 0.87, 0.70), fib * 0.7 + 0.3) * (t == 0 ? 1.0 : 0.85);
    h = 0.35;
    // the organism engulfing its food: a yellow rim once fed
    col = mix(col, vec3(1.0, 0.78, 0.18), smoothstep(-0.35, 0.0, sd) * 0.65 * vFed * uLive);
  } else if (t == 1) {               // author: a husked grain, brown and glossy with a crease
    vec2 e = p * vec2(1.0, 1.7);
    sd = length(e) - 1.0;
    col = mix(vec3(0.36, 0.22, 0.10), vec3(0.62, 0.42, 0.18), 0.5 + 0.5 * p.x);
    col *= 1.0 - 0.5 * exp(-p.y * p.y * 30.0);
    h = 0.6;
  } else if (t == 3) {               // note: a droplet — clear, refractive; stained if an agent wrote it
    sd = rr - 1.0;
    vec3 tint = vProv < 1.5 ? vec3(0.95, 0.82, 0.45) : stain(vProv);
    col = tint * (0.25 + 0.5 * smoothstep(1.0, 0.2, rr));
    h = 1.0;
  } else if (t == 4) {               // memory: sclerotium — the hardened, dormant form; crusted amber
    float ir = 1.0 + 0.22 * (vnoise(vec2(ang * 2.2 + vSeed * 13.0, vSeed)) - 0.5) * 2.0;
    sd = rr - ir;
    float cr = vnoise(p * 6.0 + vSeed * 50.0);
    col = mix(vec3(0.45, 0.16, 0.03), vec3(0.85, 0.42, 0.06), cr);
    h = 0.8;
  } else if (t == 5 || t == 6) {     // scene / character: sporangium seen from above — grey-black head, lime flecks
    sd = rr - 1.0;
    float fl = step(0.82, vnoise(p * 9.0 + vSeed * 20.0));
    col = mix(vec3(0.20, 0.20, 0.22), vec3(0.75, 0.78, 0.55), fl * 0.8);
    if (t == 6) col *= 1.3;
    h = 1.0;
  } else if (t == 7) {               // motif: the colony's namesake — a glossy plasmodial knot, lobed where its veins leave,
                                     // carrying a few dark sporangia
    vec2 dir = vec2(cos(ang), sin(ang));
    float lobes = 0.74 + 0.30 * (vnoise(dir * 1.6 + vSeed * 13.0) - 0.5) * 2.0 + 0.10 * (vnoise(dir * 4.0 + vSeed * 5.0) - 0.5) * 2.0;
    sd = rr - lobes;
    // radial streaming channels converge on the knot; a deeper ochre at the rim where the veins leave it
    float streak = vnoise(vec2(ang * 9.0 + vSeed * 30.0, rr * 1.5));
    col = mix(vec3(0.95, 0.52, 0.04), vec3(1.0, 0.84, 0.30), smoothstep(0.85, 0.1, rr / lobes));
    col *= 0.82 + 0.3 * streak;
    h = 0.7;
  } else if (t == 8) {               // hypothesis: a thin-walled bubble, stained — tentative
    sd = rr - 1.0;
    float wall = smoothstep(0.78, 0.98, rr);
    col = mix(vec3(0.02), stain(vProv), 0.8) * (0.15 + wall * 1.3);
    h = 1.0;
  } else {                           // discovery: a lime crystal, faceted, stained edge
    float k = 6.0; float a2 = mod(ang + vSeed * 6.28, 6.2831853 / k) - 3.14159265 / k;
    sd = rr * cos(a2) / cos(3.14159265 / k) - 1.0;
    float fac = 0.5 + 0.5 * cos(a2 * 6.0);
    col = mix(vec3(0.92, 0.95, 0.88), stain(vProv), 0.35) * (0.5 + 0.6 * fac);
    h = 0.9;
  }
  float aa = clamp(0.5 - sd / px, 0.0, 1.0);
  if (aa <= 0.0 && vFocus < 0.9) discard;
  // shading: a dome of height h
  float z = sqrt(max(1.0 - min(rr * rr, 1.0), 0.0)) * h;
  N = normalize(vec3(p * h * 0.9, max(z, 0.08) + 0.15));
  float ndl = clamp((dot(N, LDIR) + 0.35) / 1.35, 0.0, 1.0);
  float spec = pow(max(dot(N, normalize(LDIR + vec3(0.0, 0.0, 1.0))), 0.0), t == 3 ? 120.0 : 40.0) * (t == 3 || t == 8 ? 2.4 : t == 1 || t == 4 ? 0.8 : 0.3);
  vec3 c = col * (0.18 + 0.95 * ndl) + vec3(1.0, 0.97, 0.9) * spec;
  if (t == 3) c += col * 0.5 * smoothstep(0.55, 0.95, rr) * smoothstep(0.0, 0.5, -dot(normalize(p + 1e-4), LDIR.xy));   // caustic on the far side
  // tiny bodies: fall back to a soft speck, keep the light rather than the shape
  float small = smoothstep(3.5, 1.2, vR);
  c = mix(c, col * 0.9 + 0.05, small * 0.6);
  float a = aa;
  // real records are whole, wet food; synthetic ones (grown to fill the plate) are empty casts: a hollow, greyed shell
  if (vReal < 0.5) {
    float lum = dot(c, vec3(0.3, 0.55, 0.15));
    c = mix(c, vec3(lum) * vec3(0.95, 0.93, 0.88), 0.75) * 0.62;
    float shell = smoothstep(-0.38, -0.12, sd);           // only the outer wall is solid
    a *= mix(mix(0.22, 1.0, shell), 0.55, small);
  } else {
    c += vec3(1.0, 0.96, 0.85) * 0.25 * smoothstep(0.2, 0.0, length(p - vec2(-0.32, 0.36))) * (1.0 - small);   // a wet glint
  }
  // selection ring (data: the selected / hovered body)
  float ring = smoothstep(1.5 * px, 0.0, abs(rr - 1.45 - 3.0 * px)) * step(0.9, vFocus) * uHover;
  float dim = mix(1.0, mix(0.25, 1.0, step(0.3, vFocus)), uHover);
  float energy = min(1.0, vR * vR / 0.7);
  c *= dim; a *= mix(1.0, mix(0.35, 1.0, step(0.3, vFocus)), uHover);
  a *= vGate;
  vec3 outc = c * a * energy + vec3(1.0, 0.93, 0.7) * ring;
  float outa = max(a * energy, ring);
  o = vec4(outc, outa);
}`;

// ---------------------------------------------------------------- bloom (tested recipe, dossier §3.4) and composite
export const DOWN_FS = `#version 300 es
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
  if (uThreshold > 0.0) { float br = max(s.r, max(s.g, s.b)); float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee); soft = soft * soft / (4.0 * uKnee + 1e-4);
    s *= max(soft, br - uThreshold) / max(br, 1e-4); }
  o = vec4(max(s, 0.0), 1.0);
}`;
export const UP_FS = `#version 300 es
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
export const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene, uBloom; uniform float uBloomAmt, uGrain, uTime, uNear; uniform vec2 uViewport;
in vec2 vUv; out vec4 o;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec3 tonemap(vec3 x){ // filmic shoulder on luminance, keeps the yellows saturated
  float L = dot(x, vec3(0.2126, 0.7152, 0.0722));
  float Lt = L * (1.0 + L / 9.0) / (1.0 + L);
  vec3 c = x * (Lt / max(L, 1e-5));
  // desaturate only what is really blown
  return mix(c, vec3(Lt), smoothstep(0.9, 1.6, Lt) * 0.35);
}
void main(){
  vec3 c = texture(uScene, vUv).rgb + texture(uBloom, vUv).rgb * uBloomAmt;
  c = tonemap(c);
  vec2 q = (vUv - 0.5) * vec2(uViewport.x / uViewport.y, 1.0);
  float vig = smoothstep(1.15, 0.35, length(q));
  c *= mix(0.55, 1.0, vig);
  // microscope: a field stop closes in at the nearest zoom
  float fs = smoothstep(0.62, 0.5, length(q * vec2(0.82, 1.0)));
  c *= mix(1.0, mix(0.25, 1.0, fs), uNear * 0.55);
  c = pow(max(c, 0.0), vec3(1.0 / 2.2));
  float gn = hash21(gl_FragCoord.xy + fract(uTime * 7.13) * 311.0) - 0.5;
  c += gn * uGrain;
  c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

export const BLIT_FS = `#version 300 es
precision highp float; uniform sampler2D uSrc; in vec2 vUv; out vec4 o; void main(){ o = texture(uSrc, vUv); }`;

// ---------------------------------------------------------------- true chords: for the body you are asking about,
// each lit relation is also drawn straight from one named body to the other, so its two ends are explicit
export const CHORD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aTS;            // t (0..1 along), side
layout(location=1) in vec4 aEnds;          // x0, y0, x1, y1 (source → target)
layout(location=2) in vec4 aInfo;          // colour index, confidence, bow, _
uniform vec2 uCenter, uViewport; uniform float uZoom;
out float vT, vAcross; out vec4 vInfo;
void main(){
  float t = aTS.x; vec2 a = aEnds.xy, b = aEnds.zw; vec2 d = b - a; float L = length(d) + 1e-4; vec2 n = vec2(-d.y, d.x) / L;
  vec2 m = (a + b) * 0.5 + n * L * aInfo.z;
  vec2 p = mix(mix(a, m, t), mix(m, b, t), t);
  vec2 tg = normalize(mix(m - a, b - m, t) + 1e-5); vec2 nn = vec2(-tg.y, tg.x);
  float w = 1.6;
  vec2 sp = (p - uCenter) * uZoom + nn * aTS.y * w;
  gl_Position = vec4(sp * 2.0 / uViewport, 0.0, 1.0);
  vT = t; vAcross = aTS.y * w; vInfo = aInfo;
}`;
export const CHORD_FS = `#version 300 es
precision highp float;
in float vT, vAcross; in vec4 vInfo; uniform float uTime, uHover; uniform vec3 uStain0, uStain1, uStain2;
out vec4 o;
void main(){
  int ci = int(vInfo.x + 0.5);
  vec3 c = ci == 0 ? vec3(1.0, 0.88, 0.52) : ci == 1 ? uStain0 : ci == 2 ? uStain1 : ci == 3 ? uStain2 : vec3(0.95, 0.55, 0.2);
  float e = clamp(1.6 - abs(vAcross) * 1.4, 0.0, 1.0);
  float dash = ci >= 1 && ci <= 3 ? step(fract(vT * 40.0), max(vInfo.y, 0.15)) : 1.0;   // inferred: broken as much as it is unsure
  float head = exp(-fract(vT - uTime * 0.35) * 14.0);                                     // a bead runs source → target
  float a = e * (0.55 * dash + 0.9 * head) * uHover;
  o = vec4((c * (1.0 + head)) * a, a);
}`;
