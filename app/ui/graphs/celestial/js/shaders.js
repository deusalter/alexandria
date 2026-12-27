// shaders.js — GLSL ES 3.00 for the atlas.
// Every pass accumulates into one RGBA16F target with additive blending. In the night condition the
// accumulated value is emitted light; in the chart condition it is optical density of ink, and the
// composite computes paper · exp(−density) (Beer–Lambert), so both conditions are order-independent.

export const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
`;

// shared projection: world unit vector → device px relative to the viewport centre (y up)
export const PROJ = `
uniform mat3 uView; uniform float uScale, uK, uStereo, uMirror, uThetaMax; uniform vec2 uVP, uOff;
vec3 projP(vec3 w){
  vec3 v = uView * w;
  float th = acos(clamp(v.z, -1.0, 1.0));
  float s = length(v.xy);
  vec2 d = s > 1e-7 ? v.xy / s : vec2(0.0);
  float rSt = 2.0 * tan(min(th, 2.5) * 0.5) * 0.61873276;
  float rFlat = mix(th, rSt, uStereo);
  float r = mix(rFlat, tan(min(th, 1.42)), uK);
  return vec3(vec2(d.x * uMirror, d.y) * r * uScale + uOff, th);
}
vec4 toClip(vec2 px){ return vec4(px * 2.0 / uVP, 0.0, 1.0); }
float visTheta(float th){ return 1.0 - smoothstep(uThetaMax - 0.05, uThetaMax, th); }
float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
`;

// ------------------------------------------------------------------ stars
export const STAR_VS = HEAD + PROJ + `
layout(location=0) in vec2 aCorner;
uniform sampler2D uPos, uAttr, uFocus; uniform int uTexW;
uniform float uTime, uDeco, uEpoch, uZoomF, uGain, uTheme, uGlyph, uDpr, uFocusOn, uCrowd[48];
uniform float uBack;   // above 0: somebody looks back (../../came.js), and this many of uEpoch make a day
uniform vec3 uProv[5]; uniform float uCG[48];
out vec2 vUv; out vec3 vCol; out float vR, vQ, vType, vSpike, vLight, vSeed, vReal;
#ifdef MADE
MADE_TOOLS
out vec2 vMade;   // how much of it is there, and how much light it gives
flat out float vWhose;   // 0 a book's, 1 yours, more an agent's
#endif
void main(){
  int id = gl_InstanceID;
  ivec2 tc = ivec2(id % uTexW, id / uTexW);
  vec4 P = texelFetch(uPos, tc, 0);
  vec4 At = texelFetch(uAttr, tc, 0);
  float focus = texelFetch(uFocus, tc, 0).r;              // 0.5 neutral, 1 = self, ~0.8 = neighbour, 0.1 = receded
  vec3 pr = projP(P.xyz);
  float mag = At.x;
  float r = 3.5 * pow(0.68, mag - 1.0) * uZoomF * uDpr;
#ifdef MADE
  // an agent's composition (../../composed.js): the star is painted in its colour, or gives that light
  int who = id; vec2 here = pr.xy / (0.5 * uVP.y); vec3 madeFar = P.xyz, madeColour = vec3(0.9, 0.0, 0.0);
  float madeBright = clamp((6.0 - mag) / 5.0, 0.0, 1.0), madeSize = 1.0, madeLight = 0.0, madeSeen = 1.0, madeRays = mag < 2.5 ? 0.8 : (mag < 3.5 ? 0.35 : 0.0);
  MADE_STAR
  if (uFocusOn > 0.5 && focus > 0.97){ madeSeen = 1.0; madeSize = max(madeSize, 1.0); }   // what you have chosen is there, whatever the agent thinks of it
  r *= madeSize;
#endif
  float lit = smoothstep(0.55, 0.8, focus);
  r *= mix(1.0, 1.45, lit);
  // a star that comes is a nova for part of a day, and what came last shines a little longer
  float nova = 0.0, old = uEpoch - P.w;
  if (uBack > 0.0){ nova = smoothstep(0.0, 0.5, old) * (1.0 - smoothstep(0.6, uBack, old)); r *= 1.0 + 1.5 * nova + 0.18 * (1.0 - smoothstep(uBack, 1.7 * uBack, old)); }
  // in a crowded constellation the faint stars step back, and its figure is seen
  float faintThin = mix(1.0, mix(uCrowd[int((At.y + 0.25) / 8.0)], 1.0, lit), smoothstep(1.8, 4.2, mag));
  r *= mix(0.7, 1.0, faintThin);
  float energy = min(1.0, r * r / (0.85 * uDpr * uDpr));
  r = max(r, 0.85 * uDpr);
  float vis = visTheta(pr.z) * clamp(uEpoch - P.w + 0.05, 0.0, 1.0);
  float dim = mix(1.0, mix(0.06, 1.0, smoothstep(0.1, 0.5, focus)), uFocusOn);
  // decoration: scintillation (slow, aperiodic, phase-hashed, inside the star's own footprint)
  float s = At.w;
  float tw = 1.0 + uDeco * 0.28 * sin(uTime * (0.5 + 1.7 * hash11(s * 91.7)) + 6.2831853 * s) * sin(uTime * (0.23 + 0.4 * hash11(s * 17.3)) + 2.0 * s);
  float spike = uDeco * (mag < 2.5 ? 1.0 : (mag < 3.5 ? 0.45 : 0.0)) * (1.0 - uTheme * 0.0);
  vSpike = spike;
  float Q = r * (spike > 0.0 ? (uTheme > 0.5 ? 3.4 : 7.5) : 2.8) + 1.5 * uDpr;
  vR = r; vQ = Q; vUv = aCorner; vType = mod(At.z, 16.0); vReal = At.z > 15.5 ? 1.0 : 0.0; vSeed = s;
  vLight = uTheme;
  float inten = uTheme > 0.5 ? 1.0 : (0.55 + 0.75 * pow((6.0 - mag) / 5.0, 2.0));
  float provI = mod(At.y + 0.25, 8.0); int clI = int((At.y + 0.25) / 8.0);
  vCol = uProv[int(provI)] * uCG[clI] * inten * faintThin * energy * vis * dim * (uTheme > 0.5 ? 1.0 : tw) * (1.0 + 0.8 * lit + (uTheme > 0.5 ? 0.0 : 1.1 * nova)) * uGain;
#ifdef MADE
  vSpike = uDeco * madeRays; vLight = 0.0;
  vWhose = floor(provI);
  vQ = Q = r * max(vSpike > 0.02 ? 7.5 : (uGlyph > 0.0 || r > 2.0 * uDpr ? 2.8 : 1.6), madeLight > 0.02 ? 3.0 + 1.6 * madeLight : 1.6) + 1.5 * uDpr;
  vCol = f_light(madeColour) * (1.0 + 0.35 * lit);
  vMade = vec2(min(1.0, energy * 1.25) * faintThin * uCG[clI] * vis * dim * madeSeen, madeLight * tw);
#endif
  if (vis <= 0.001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = toClip(pr.xy + aCorner * Q);
}`;

export const STAR_FS = HEAD + `
in vec2 vUv; in vec3 vCol; in float vR, vQ, vType, vSpike, vLight, vSeed, vReal;
uniform float uGlyph, uDpr;
out vec4 o;
#ifdef MADE
in vec2 vMade; flat in float vWhose;
#endif
float ring(float d, float rad, float w){ return clamp(w * 0.5 - abs(d - rad) + 0.5, 0.0, 1.0); }
void main(){
  vec2 p = vUv * vQ;                     // device px from the star's centre
  float d = length(p);
  float R = vR;
  float disc = clamp(R - d + 0.5, 0.0, 1.0);
  // type glyphs, cross-faded in at the opera-glass and telescope powers (data: node type)
  float g = uGlyph * smoothstep(2.2 * uDpr, 3.6 * uDpr, R);
  int t = int(vType + 0.5);
  float lw = max(0.9 * uDpr, R * 0.16);
  float mark = disc;
  if (g > 0.0) {
    float m = disc;
    if (t == 0) m = max(clamp(R * 0.78 - d + 0.5, 0.0, 1.0), ring(d, R * 1.55, lw));                         // work: disc in a ring
    else if (t == 1) { vec2 q = abs(p); m = clamp(R * 1.05 - (q.x + q.y) + 0.5, 0.0, 1.0); }                  // author: lozenge
    else if (t == 3) m = max(clamp(R * 0.8 - d + 0.5, 0.0, 1.0), clamp(lw * 0.6 - abs(p.y) + 0.5, 0.0, 1.0) * step(abs(p.x), R * 1.9)); // note: the double-star dash
    else if (t == 4) m = max(ring(d, R * 0.95, lw), clamp(R * 0.34 - d + 0.5, 0.0, 1.0));                   // memory: ring with a centre
    else if (t == 5) { vec2 q = abs(p); m = clamp(R * 0.82 - max(q.x, q.y) + 0.5, 0.0, 1.0); }               // scene: square
    else if (t == 6) { vec2 q = vec2(abs(p.x), p.y); float tri = max(q.x * 0.866 + q.y * 0.5, -q.y) - R * 0.62; m = clamp(-tri + 0.5, 0.0, 1.0); } // character: triangle
    else if (t == 7) m = max(clamp(R * 0.72 - d + 0.5, 0.0, 1.0), max(ring(d, R * 1.35, lw), ring(d, R * 1.85, lw * 0.7)));     // motif: double ring
    else if (t == 8) { float a = atan(p.y, p.x); float dots = step(0.5, fract(a * 12.0 / 6.2831853)); m = ring(d, R * 1.0, lw * 1.2) * dots; } // hypothesis: dotted ring (doubtful)
    else if (t == 9) { float rr = ring(d, R * 1.0, lw); vec2 q = abs(p); float tick = clamp(lw * 0.6 - min(q.x, q.y) + 0.5, 0.0, 1.0) * step(R * 1.2, max(q.x, q.y)) * step(max(q.x, q.y), R * 1.8); m = max(rr, tick); } // discovery: nova
    mark = mix(disc, m, g);
  }
  // a generated star is engraved in stipple, a real record cut solid (data: whether a record stands behind the star)
  if (vReal < 0.5) {
    float gs = smoothstep(2.0 * uDpr, 3.4 * uDpr, R);
    vec2 cell = fract(gl_FragCoord.xy / (2.1 * uDpr)) - 0.5;
    float dotp = 1.0 - smoothstep(0.26, 0.36, length(cell));
    mark *= mix(1.0, 0.25 + 0.75 * dotp, gs);
  }
#ifdef MADE
  // An agent may give all of them one colour. Whose it is can be seen without: its own are open, and yours are circled with a pen.
  float wide = smoothstep(2.0 * uDpr, 3.2 * uDpr, R);
  if (vWhose > 1.5) mark *= 1.0 - wide * clamp(R * 0.56 - d + 0.5, 0.0, 1.0);
  else if (vWhose > 0.5) {
    float t = fract(atan(p.y, p.x) / 6.2831853 + 0.38);
    mark = max(mark, wide * ring(d, R * (1.75 + 0.3 * t), lw * 1.1 * smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.7, 1.0, t))));
  }
  {
    float x = d / (R * 1.5), end = 1.0 - smoothstep(0.7, 1.0, d / vQ), rays = 0.0, lamp = vMade.y;
    float halo = (0.30 * exp(-x * x) + 0.16 * R * R / (R * R + d * d)) * end;
    if (vSpike > 0.02) {
      vec2 q = abs(p); float L = R * mix(3.5, 7.0, vSpike);
      float s1 = max(0.0, 1.0 - q.x / L) * exp(-q.y / (0.55 * uDpr)), s2 = max(0.0, 1.0 - q.y / L) * exp(-q.x / (0.55 * uDpr));
      rays = 0.75 * min(1.0, vSpike * 1.4) * (s1 * s1 + s2 * s2) * end;
    }
    float there = max(mark, rays * (1.0 - min(lamp, 1.0))) * vMade.x;
    vec3 c = vCol * (there * (1.0 + 1.4 * lamp) + (halo * lamp + rays * min(lamp, 1.0)) * vMade.x);
    if (there < 1e-3 && max(c.r, max(c.g, c.b)) < 1e-4) discard;
    o = vec4(c, there); return;
  }
#endif
  vec3 c;
  if (vLight < 0.5) {
    float x = d / (R * 1.7);
    float halo = 0.07 * exp(-x * x) * (1.0 - smoothstep(0.65, 1.0, d / vQ));
    float sp = 0.0;
    if (vSpike > 0.0) {
      float L = R * 7.0;
      vec2 q = abs(p);
      float s1 = max(0.0, 1.0 - q.x / L) * exp(-q.y / (0.55 * uDpr));
      float s2 = max(0.0, 1.0 - q.y / L) * exp(-q.x / (0.55 * uDpr));
      sp = vSpike * 0.5 * (s1 * s1 + s2 * s2) * (1.0 - smoothstep(0.85, 1.0, d / vQ));
    }
    c = vCol * (mark + halo + sp);
  } else {
    // ink: a sharp engraved mark, slight bleed; bright stars get engraved rays (decoration)
    float bleed = 0.18 * exp(-pow(max(d - R, 0.0) / (0.9 * uDpr), 2.0));
    float rays = 0.0;
    if (vSpike > 0.0) {
      float a = atan(p.y, p.x);
      float k = abs(cos(a * 4.0 + vSeed * 2.0));
      float len = R * (1.9 + 1.0 * step(0.5, fract(a * 4.0 / 6.2831853 + 0.25)));
      rays = vSpike * smoothstep(0.86, 0.99, k) * step(R * 0.9, d) * (1.0 - smoothstep(len * 0.7, len, d));
    }
    c = vCol * (mark * 1.35 + bleed + rays * 0.9);
  }
  if (max(c.r, max(c.g, c.b)) < 1e-4) discard;
  o = vec4(c, 1.0);
}`;

// ------------------------------------------------------------------ edges (great-circle arcs)
export const EDGE_VS = HEAD + PROJ + `
layout(location=0) in vec2 aTS;          // t along the edge, side −1|+1
layout(location=1) in uvec2 aEnds;
layout(location=2) in vec4 aInfo;        // kind, provenance, confidence, flags (1 constellation, 2 bridge, 4 between constellations)
layout(location=3) in float aCame;       // while somebody looks back, when it came itself
uniform sampler2D uPos, uAttr, uFocus; uniform int uTexW;
uniform float uZoomF, uDpr, uEpoch, uTheme, uFocusOn, uCon, uAster, uInfer, uBridge, uTime, uDeco, uZoomL, uSeg, uHotGain, uKindOn, uMetT, uThin, uWeb;
uniform ivec2 uMet; uniform float uCG[48]; uniform float uKG[12];
uniform vec3 uProvE[5]; uniform vec3 uConCol, uBridgeCol;
out float vAcross, vHalf, vT, vLen, vStyle, vConf, vGlint, vTh, vMet; out vec3 vColor; flat out int vKind;
#ifdef MADE
uniform vec4 uTie[6]; flat out vec4 vTie;   // what an agent composed for them: those that draw a figure, those between two, the others; then the same for what an agent supposed
#endif
vec3 slerpP(vec3 a, vec3 b, float om, float t){
  if (om < 1e-4) return normalize(mix(a, b, t));
  return (sin((1.0 - t) * om) * a + sin(t * om) * b) / sin(om);
}
float starR(float mag){ return 3.5 * pow(0.68, mag - 1.0) * uZoomF * uDpr; }
bool onScreen(vec3 p){ vec2 m = 0.5 * uVP + 30.0 * uDpr; return abs(p.x) < m.x && abs(p.y) < m.y && p.z < uThetaMax; }
void main(){
  int ia = int(aEnds.x), ib = int(aEnds.y);
  ivec2 ta = ivec2(ia % uTexW, ia / uTexW), tb = ivec2(ib % uTexW, ib / uTexW);
  vec4 PA = texelFetch(uPos, ta, 0), PB = texelFetch(uPos, tb, 0);
  float fa = texelFetch(uFocus, ta, 0).r, fb = texelFetch(uFocus, tb, 0).r;
  vec4 AtA = texelFetch(uAttr, ta, 0), AtB = texelFetch(uAttr, tb, 0);
  float ma = AtA.x, mb = AtB.x;
  float cg = min(uCG[int((AtA.y + 0.25) / 8.0)], uCG[int((AtB.y + 0.25) / 8.0)]);
  float flags = aInfo.w;
  bool con = mod(flags, 2.0) > 0.5, bridge = mod(flags, 4.0) > 1.5, across = flags > 3.5;
  int kind = int(aInfo.x + 0.5);
  bool dotted = kind == 7;
  bool met = (ia == uMet.x && ib == uMet.y) || (ia == uMet.y && ib == uMet.x);
  float om = acos(clamp(dot(PA.xyz, PB.xyz), -1.0, 1.0));
  vec3 a2 = projP(PA.xyz), b2 = projP(PB.xyz);
  float chord = length(b2.xy - a2.xy);
  // stop short of the star discs (the atlas convention)
  float ga = (starR(ma) + 2.5 * uDpr), gb = (starR(mb) + 2.5 * uDpr);
  float focusBoth = min(fa, fb);
  float hot = uFocusOn * smoothstep(0.62, 0.78, focusBoth) * uHotGain;
  float cls = con ? uCon : (bridge ? uBridge : (dotted ? uInfer : uAster));
  // a single relation is drawn only when both of its stars are in view (or it belongs to the held star);
  // between constellations the bundles of the overlay stand for it
  bool both = onScreen(a2) && onScreen(b2);
  if (!con && !both) cls = 0.0;
  if (across && !bridge) cls *= 0.22 * smoothstep(3.4, 4.4, uZoomL);
  else if (!con && !bridge) cls *= 1.0 - smoothstep(0.35, 0.9, chord / uVP.y);
  // in a crowded constellation the relations between two faint stars wait for the telescope: no haze at the opera glass
  if (!con && !bridge) cls *= uThin * mix(1.0, smoothstep(2.8, 4.0, uZoomL), step(3.5, min(ma, mb)));
  if (bridge) cls *= clamp((uWeb - float(gl_InstanceID)) / (0.25 * uWeb), 0.0, 1.0);   // the strongest come first in the list
  float recede = mix(1.0, mix(0.03, 1.0, smoothstep(0.12, 0.5, focusBoth)), uFocusOn);
  float alpha = max(cls * recede, hot * 1.35);
  alpha *= mix(cg * (con ? 1.0 : uKG[kind]), 1.0, step(0.05, hot));
  if (met) alpha = max(alpha, 1.0);
  // what cannot be seen is left out before its curve is worked out
  if (alpha <= 0.002 || chord < ga + gb) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t0 = clamp(ga / max(chord, 1e-3), 0.0, 0.45), t1 = 1.0 - clamp(gb / max(chord, 1e-3), 0.0, 0.45);
  float t = mix(t0, t1, aTS.x);
  float dt = 0.002;
  vec3 p = projP(slerpP(PA.xyz, PB.xyz, om, t));
  vec3 q = projP(slerpP(PA.xyz, PB.xyz, om, min(t + dt, 1.0)));
  vec3 q0 = projP(slerpP(PA.xyz, PB.xyz, om, max(t - dt, 0.0)));
  vec2 tan2 = q.xy - q0.xy; float tl = length(tan2);
  vec2 n = tl > 1e-6 ? vec2(-tan2.y, tan2.x) / tl : vec2(0.0, 1.0);
  float stp = (t1 - t0) / uSeg;
  float thN = max(projP(slerpP(PA.xyz, PB.xyz, om, min(t + stp, 1.0))).z, projP(slerpP(PA.xyz, PB.xyz, om, max(t - stp, 0.0))).z);
  float w = (con ? 1.25 : (bridge ? 1.5 : (dotted ? 1.15 : 0.85))) * uDpr;
  w *= mix(1.0, 2.0, hot);
  if (bridge) w *= mix(0.35, 1.6, t);
  alpha *= visTheta(p.z) * clamp(uEpoch - max(aCame, max(PA.w, PB.w)) + 0.05, 0.0, 1.0);
  vec3 col = con ? uConCol : (bridge ? uBridgeCol : uProvE[int(aInfo.y + 0.5)]);
  if (!con && !bridge && !dotted) col *= 0.75;
#ifdef MADE
  col = vec3(1.0); vTie = uTie[(con ? 0 : (bridge ? 1 : 2)) + (aInfo.y > 1.5 || aInfo.z < 0.999 ? 3 : 0)];
#endif
  float fade = min(1.0, w / uDpr);
  w = max(w, uDpr);
  float halfW = 0.5 * w;
  float styled = (bridge || dotted) ? 0.0 : max(uKindOn, smoothstep(0.3, 0.8, hot / max(uHotGain, 1e-3)));
  float quadHalf = max(halfW, styled * 3.6 * uDpr) + uDpr;
  vec2 pp = p.xy + n * aTS.y * quadHalf;
  vAcross = aTS.y * quadHalf; vHalf = halfW; vT = t; vLen = chord; vConf = aInfo.z; vTh = thN > uThetaMax ? max(p.z, thN) : p.z;
  vStyle = con ? 1.0 : (bridge ? 2.0 : (dotted ? 3.0 : 0.0));
  vGlint = bridge ? 1.0 : 0.0;
  vMet = met ? 1.0 : 0.0;
  vKind = int(mix(-1.0, float(kind), step(0.02, styled)));
  vColor = col * alpha * fade * (vKind >= 0 && con ? mix(1.0, 1.2, styled) : 1.0);
  if (alpha <= 0.002) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = toClip(pp);
}`;

export const EDGE_FS = HEAD + `
in float vAcross, vHalf, vT, vLen, vStyle, vConf, vGlint, vTh, vMet; in vec3 vColor; flat in int vKind;
uniform float uDpr, uTime, uDeco, uTheme, uThetaMax, uScale, uK, uKindOn, uMetT; uniform vec2 uVP, uOff;
out vec4 o;
#ifdef MADE
flat in vec4 vTie;
#endif
float ln(float d, float w){ return clamp(w * 0.5 - abs(d) + 0.5, 0.0, 1.0); }
// each relation kind has its own engraved line (data); widths in device px, s in css px along the arc
float kindLine(int k, float acr, float s){
  float D = uDpr;
  if (k == 0) return ln(acr, 2.1 * D);                                                       // contains: a heavy rule
  if (k == 1) {                                                                              // wrote: a beaded rule
    float u = (fract(s / 9.0) - 0.5) * 9.0 * D;
    return max(ln(acr, 1.3 * D), clamp(1.9 * D - length(vec2(u, acr)) + 0.5, 0.0, 1.0));
  }
  if (k == 2) {                                                                              // annotates: a fine rule ticked on one side, like a ruled margin
    float f = fract(s / 6.0);
    float tick = step(f, 0.22) * step(0.0, acr) * step(acr, 3.2 * D);
    return max(ln(acr, 0.85 * D), tick * 0.85);
  }
  if (k == 3) return max(ln(acr - 1.45 * D, 0.8 * D), ln(acr + 1.45 * D, 0.8 * D));          // echoes: a double hairline
  if (k == 4) {                                                                              // cites: a fine rule with chevrons pointing to what is cited
    float u = (fract(s / 24.0) - 0.5) * 24.0;                                                // css px, chevron tip at u = 0
    float arm = (u <= 0.0 && u > -4.5) ? ln(abs(acr) / D - (-u) * 0.75, 1.1) : 0.0;
    return max(ln(acr, 0.9 * D), arm);
  }
  if (k == 5) return ln(acr, 1.05 * D) * step(fract(s / 15.0), 0.66);                       // recalls: long dashes
  if (k == 6) { float f = fract(s / 15.0); return ln(acr, 1.05 * D) * max(step(f, 0.46), step(0.66, f) * step(f, 0.76)); }  // drafts: dash and dot
  return ln(acr, 2.0 * vHalf);
}
void main(){
  float rr = length(gl_FragCoord.xy - 0.5 * uVP - uOff) / uScale;
  float rMax = mix(uThetaMax, tan(min(uThetaMax, 1.42)), uK);
  float cut = (1.0 - smoothstep(uThetaMax - 0.03, uThetaMax, vTh)) * (1.0 - smoothstep(rMax * 0.985, rMax, rr));
  float s = vT * vLen / uDpr;                                                                 // css px along the arc
  float plain = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0);
  float a = plain;
  if (vKind >= 0) {
    a = kindLine(vKind, vAcross, s);
    // an agent's assertion (confidence < 1) is broken in proportion to its doubt
    if (vConf < 0.999) a *= step(fract(s / 26.0), 1.0 - 0.6 * (1.0 - vConf));
  }
  if (vStyle > 1.5 && vStyle < 2.5) a *= 0.14 + 0.86 * smoothstep(0.45, 1.0, vT);            // meteor: the trail fades back from the head
  if (vStyle > 2.5 || (vStyle > 1.5 && vConf < 0.999)) {
    // agent-inferred: dotted; the more doubtful, the smaller and sparser the dots
    float period = mix(9.0, 4.5, vConf);
    float duty = mix(0.16, 0.62, vConf * vConf);
    float f = fract(s / period);
    a *= smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(duty, duty + 0.08, f));
  }
  a *= cut;
  vec3 c = vColor * a;
  if (vGlint > 0.5 && uDeco > 0.5 && vMet < 0.5) {
    float cyc = max(vLen / uDpr, 80.0) + 900.0;
    float head = fract(uTime * 38.0 / cyc + fract(vLen * 0.013)) * cyc;
    float back = head - s;
    c += vColor * a * (back > 0.0 ? exp(-back / 40.0) : 0.0) * 2.5;
  }
  if (vMet > 0.5) {
    // the named meteor of the ambient sky: a real discovery falling from its source to its target
    float head = uMetT * vLen / uDpr, back = head - s;
    float trail = back > 0.0 ? exp(-back / 140.0) : 0.0;
    float core = clamp(1.6 * uDpr - abs(vAcross) + 0.5, 0.0, 1.0) * cut;
    c = vColor * (core * trail * 3.5 + a * 0.35 * step(s, head));
  }
  if (max(c.r, max(c.g, c.b)) < 1e-5) discard;
#ifdef MADE
  float there = min(c.r, 1.0) * vTie.a; o = vec4(vTie.rgb * there, there); return;
#endif
  o = vec4(c, 1.0);
}`;


// ------------------------------------------------------------------ graticule & ecliptic: short arcs given by two unit vectors
export const LINE_VS = HEAD + PROJ + `
layout(location=0) in vec2 aTS;
layout(location=1) in vec3 aA;
layout(location=2) in vec3 aB;
layout(location=3) in vec4 aStyle;      // width css px, alpha, colour slot, dash period (0 = solid)
uniform float uDpr; uniform vec3 uLineCol[4]; uniform float uLineAlpha[4];
out float vAcross, vHalf, vDash, vS, vTh; out vec3 vColor;
void main(){
  vec3 a = projP(aA), b = projP(aB);
  vec2 d = b.xy - a.xy; float L = length(d);
  vec2 n = L > 1e-6 ? vec2(-d.y, d.x) / L : vec2(0.0, 1.0);
  vec2 p = mix(a.xy, b.xy, aTS.x);
  float th = mix(a.z, b.z, aTS.x);
  int slot = int(aStyle.z + 0.5);
  float w = aStyle.x * uDpr;
  float fade = min(1.0, w / uDpr); w = max(w, uDpr);
  float vis = visTheta(th) * aStyle.y * uLineAlpha[slot];
  vAcross = aTS.y * (0.5 * w + uDpr); vHalf = 0.5 * w; vDash = aStyle.w; vS = 0.0; vTh = th;
  vColor = uLineCol[slot] * vis * fade;
  if (vis <= 0.001 || L > uVP.x) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = toClip(p + n * vAcross);
}`;
export const LINE_FS = HEAD + `
in float vAcross, vHalf, vDash, vS, vTh; in vec3 vColor; out vec4 o;
uniform float uThetaMax, uScale, uK; uniform vec2 uVP, uOff;
#ifdef MADE
uniform vec4 uChart;
#endif
void main(){
  float rr = length(gl_FragCoord.xy - 0.5 * uVP - uOff) / uScale;
  float rMax = mix(uThetaMax, tan(min(uThetaMax, 1.42)), uK);
  float a = clamp(vHalf + 0.5 - abs(vAcross), 0.0, 1.0) * (1.0 - smoothstep(uThetaMax - 0.03, uThetaMax, vTh)) * (1.0 - smoothstep(rMax * 0.985, rMax, rr));
#ifdef MADE
  a *= min(vColor.r, 1.0) * uChart.a; o = vec4(uChart.rgb * a, a); return;
#endif
  o = vec4(vColor * a, 1.0);
}`;

// ------------------------------------------------------------------ engraved figures
export const FIG_VS = HEAD + PROJ + `
layout(location=0) in vec2 aUV;          // −1..1 grid
layout(location=1) in vec3 aC;
layout(location=2) in vec3 aE1;          // tangent basis scaled by the tile's angular half-extent
layout(location=3) in vec3 aE2;
layout(location=4) in vec4 aTile;        // atlas offset (uv), atlas scale (uv), cluster index
layout(location=5) in float aIdx;
out vec2 vTex; out vec2 vLocal; out float vVis; flat out int vC;
#ifdef MADE
out vec3 vFar;
#endif
void main(){
  vec3 t = aUV.x * aE1 + aUV.y * aE2;
  float a = length(t);
  vec3 w = a > 1e-7 ? aC * cos(a) + t / a * sin(a) : aC;
  vec3 pr = projP(w);
  vTex = aTile.xy + (aUV * 0.5 + 0.5) * aTile.zw;
  vLocal = aUV;
  vVis = visTheta(pr.z);
#ifdef MADE
  vFar = w;
#endif
  vC = int(aIdx + 0.5);
  gl_Position = toClip(pr.xy);
}`;
export const FIG_FS = HEAD + `
in vec2 vTex; in vec2 vLocal; in float vVis; flat in int vC;
uniform sampler2D uField; uniform vec2 uFieldTexel;
uniform float uFig, uTheme, uZoomL, uDpr, uFocusC, uFocusOn, uOwnC, uEpochF; uniform vec4 uCl[48]; uniform int uMode; uniform vec3 uAgentInk[3];
uniform vec3 uInk, uWash[8];
out vec4 o;
#ifdef MADE
uniform vec2 uVP; in vec3 vFar;
MADE_TOOLS
#endif
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
// line of constant screen width at the iso-level k of a scalar v
float iso(float v, float k, float w){ float fw = max(fwidth(v), 1e-5); return 1.0 - smoothstep(w * 0.5, w * 0.5 + 1.0, abs(v - k) / fw); }
float hatch(float coord, float w){ float fw = max(fwidth(coord), 1e-5); float d = abs(fract(coord) - 0.5) / fw; return 1.0 - smoothstep(w * 0.5, w * 0.5 + 1.0, d); }
void main(){
  if (uFig <= 0.0 || vVis <= 0.0) discard;
  float F = texture(uField, vTex).r;
  if (F < 0.18) discard;
  float fx = texture(uField, vTex + vec2(uFieldTexel.x, 0.0)).r - texture(uField, vTex - vec2(uFieldTexel.x, 0.0)).r;
  float fy = texture(uField, vTex + vec2(0.0, uFieldTexel.y)).r - texture(uField, vTex - vec2(0.0, uFieldTexel.y)).r;
  vec3 nrm = normalize(vec3(-fx * 5.0, -fy * 5.0, 1.0));
  float light = dot(nrm, normalize(vec3(-0.55, 0.6, 0.6)));           // engraver's light from the upper left
  float shade = clamp(1.0 - light, 0.0, 1.0);
  float wl = 1.0 * uDpr;
  // the outline swells on the shadow side, like a graver's line
  float outline = iso(F, 0.5, wl * mix(0.7, 1.9, shade) * mix(0.8, 1.0, smoothstep(0.4, 1.9, uZoomL)));
  if (uMode == 1) {
    // the agent's burin: a stippled outer line and a fine inner line (two lines, never one), so an arranged figure
    // can never be mistaken for the record's engraving, even in a still
    float st = step(0.45, fract((gl_FragCoord.x * 0.7071 + gl_FragCoord.y * 0.7071) / (4.5 * uDpr)));
    outline = outline * st * 1.25 + iso(F, 0.62, wl * 0.75) * 0.9;
  }
  // form lines: nested iso-contours, sparser on the lit side
  float form = 0.0;
  form += iso(F, 0.66, wl * 0.8) * smoothstep(0.15, 0.45, shade);
  form += iso(F, 0.82, wl * 0.7) * smoothstep(0.30, 0.6, shade);
  form += iso(F, 1.0, wl * 0.6) * smoothstep(0.45, 0.75, shade);
  form += iso(F, 1.2, wl * 0.6) * smoothstep(0.55, 0.85, shade);
  // hatching in the shadow, cross-hatching in the deepest shadow, at a constant spacing on screen
  float inside = smoothstep(0.48, 0.56, F);
  vec2 L = vLocal;
  float fwL = max(length(fwidth(L)), 1e-6);
  float lv = log2(1.0 / (fwL * 6.5));
  float f0 = exp2(floor(lv)), bl = smoothstep(0.2, 0.9, fract(lv));
  vec2 d1 = vec2(0.7071, 0.7071), d2 = vec2(-0.8, 0.6);
  float h1 = max(hatch(dot(L, d1) * f0, wl * 0.6), hatch(dot(L, d1) * f0 * 2.0, wl * 0.6) * bl) * smoothstep(0.40, 0.62, shade);
  float h2 = max(hatch(dot(L, d2) * f0, wl * 0.5), hatch(dot(L, d2) * f0 * 2.0, wl * 0.5) * bl) * smoothstep(0.62, 0.84, shade);
  float hat = (h1 + h2 * 0.8) * inside * smoothstep(0.62, 0.52, F + 0.0) ;
  hat = (h1 + h2 * 0.8) * inside;
  float detail = smoothstep(0.5, 2.0, uZoomL);
  float ink = clamp(outline * 1.0 + (form * 0.5 + hat * 0.38) * mix(0.25, 1.0, detail), 0.0, 1.3);
  float focusK = uFocusOn > 0.25 ? (vC == int(uFocusC + 0.5) ? 1.28 : mix(1.0, 0.16, clamp(uFocusOn, 0.0, 1.0))) : 1.0;
  bool isOwn = uOwnC >= -0.5 && vC == int(uOwnC + 0.5);
  vec4 cl = uCl[vC];   // since, agent figure alpha, agent index, arrangement gain
#ifdef MADE
  {
    // an agent's composition (../../composed.js): its ink on the engraver's lines, and its wash under them
    int who = (textureSize(uFacts, 0).y - 1) * 512 + vC; vec2 here = (gl_FragCoord.xy - 0.5 * uVP) / (0.5 * uVP.y); vec3 madeFar = normalize(vFar);
    vec3 madeColour = vec3(0.7, 0.0, 0.0), madeWash = vec3(-1.0, 0.0, 0.0); float madeSeen = 0.5, madeFill = 0.3, madeHeart = smoothstep(0.5, 1.7, F);
    MADE_FIGURE
    if (madeWash.x < 0.0) madeWash = madeColour;
    float there = min(1.0, sqrt(uFig) * vVis * focusK * cl.w * (uMode == 1 ? cl.y : 1.0 - cl.y) * smoothstep(-0.1, 0.7, uEpochF - cl.x) * 1.05);
    float body = smoothstep(0.42, 0.62, F) * min(1.0, 0.80 + 0.35 * vn(vLocal * 22.0) - 0.15 * vn(vLocal * 70.0)) * madeFill * mix(1.0, 0.4, detail) * there;
    float lines = min(ink, 1.0) * madeSeen * mix(1.0, 0.7, detail) * there;
    if (body + lines < 2e-3) discard;
    o = vec4(f_light(madeWash) * body * (1.0 - lines) + f_light(madeColour) * lines, body * (1.0 - lines) + lines); return;
  }
#endif
  vec3 c;
  if (uMode == 1) {
    vec3 ai = uAgentInk[int(cl.z + 0.5)];
    if (uTheme < 0.5) c = ai * (ink * mix(0.62, 0.42, smoothstep(0.5, 2.0, uZoomL)) + inside * 0.035 * (0.6 + 0.8 * vn(vLocal * 7.0)));
    else c = ai * (ink * 0.95 + smoothstep(0.42, 0.62, F) * 0.16);
  } else if (uTheme < 0.5) {
    vec3 fInk = isOwn ? vec3(1.0, 0.85, 0.45) : uInk;
    vec3 fWash = isOwn ? vec3(0.95, 0.74, 0.26) : uWash[vC % 8];
    c = fInk * ink * mix(isOwn ? 0.64 : 0.46, isOwn ? 0.42 : 0.30, smoothstep(0.5, 2.0, uZoomL));
    // nebular tint of the figure: visibly distinct pale washes at far power (decoration, lifted by D), faint once inside
    float neb = mix(isOwn ? 0.26 : 0.16, 0.02, detail) * (0.58 + 0.84 * vn(vLocal * 5.0)) * (inside * (0.55 + 0.45 * smoothstep(0.55, 1.5, F)) + smoothstep(0.18, 0.5, F) * (1.0 - inside) * 0.45);
    c += fWash * neb;
  } else {
    // hand colouring: a watercolour wash with a tide line and granulation, then the engraved ink
    float wash = smoothstep(0.42, 0.62, F) * (0.78 + 0.35 * vn(vLocal * 22.0) - 0.15 * vn(vLocal * 70.0));
    float tide = iso(F, 0.47, 3.0 * uDpr) * 0.5;
    vec3 fWash = isOwn ? vec3(0.14, 0.30, 0.72) : uWash[vC % 8]; // warm gold-ochre absorption on vellum
    vec3 fInk = isOwn ? vec3(0.32, 0.52, 0.92) : uInk;
    c = fWash * (wash * 0.65 + tide * 0.7) + fInk * ink * 0.98;
  }
  c *= uFig * vVis * focusK * cl.w * (uMode == 1 ? cl.y : 1.0 - cl.y) * smoothstep(-0.1, 0.7, uEpochF - cl.x);   // a figure exists only once its motif has entered your notes
  if (max(c.r, max(c.g, c.b)) < 1e-5) discard;
  o = vec4(c, 1.0);
}`;

// ------------------------------------------------------------------ engraved comet veil (Antigravity's comet figure)
// Drawn behind stars and relation lines as translucent additive light (night) or delicate optical density (chart).
// Coma at the alpha star (0, 0), straight narrow Type-I ion beam along +x, gently curved Type-II dust plume along uCurve * x^1.75.
export const COMET_VS = HEAD + PROJ + `
layout(location=0) in vec2 aUV;          // -1..1 grid
uniform vec3 uH, uT, uN;                 // alpha star unit vector, tangent toward target, perpendicular tangent
uniform float uLen, uCurve;              // angular tail length (rad), signed lateral bend factor
out vec2 vPos; out float vVis;
void main(){
  // cover sunward coma margin (-0.24*L) past the fading tail tip (+1.08*L), wide enough that the curved plume never clips
  float sx = mix(-0.24, 1.08, aUV.x * 0.5 + 0.5);
  float syCenter = uCurve * 0.48;
  float sy = syCenter + aUV.y * 0.66;
  vec3 t = (sx * uT + sy * uN) * uLen;
  float a = length(t);
  vec3 w = a > 1e-7 ? uH * cos(a) + (t / a) * sin(a) : uH;
  vec3 pr = projP(w);
  vPos = vec2(sx, sy);
  vVis = visTheta(pr.z);
  gl_Position = toClip(pr.xy);
}`;
export const COMET_FS = HEAD + `
in vec2 vPos; in float vVis;
uniform float uAlpha, uTheme, uCurve, uSeed;
uniform vec3 uInk;
out vec4 o;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
void main(){
  if (uAlpha <= 0.001 || vVis <= 0.001) discard;
  float x = vPos.x, y = vPos.y;
  float r = length(vPos);
  // 1. Coma: small bright translucent head at the alpha star + soft parabolic hood sheen
  float comaCore = exp(-pow(r / 0.026, 1.55));
  float comaHalo = exp(-pow(r / 0.082, 1.65)) * 0.34;
  // subtle leading parabolic envelope (sunward fountain hood)
  float hoodX = -0.032 + 3.2 * y * y;
  float hood = exp(-pow((x - hoodX) / 0.016, 2.0)) * exp(-pow(y / 0.115, 2.0)) * smoothstep(0.18, -0.01, x) * 0.26;

  // 2. Type II dust tail: narrow at head, gently widening and curving, fading seamlessly to nothing
  float s = max(0.0, x);
  float curveSgn = uCurve >= 0.0 ? 1.0 : -1.0;
  float yDust = uCurve * pow(s, 1.48);
  float dDust = y - yDust;
  // syndyne asymmetry: slightly crisper on the convex/leading flank, softer on the concave trailing flank
  float asym = (dDust * curveSgn < 0.0) ? 0.80 : 1.22;
  float wDust = (0.020 + 0.130 * pow(s, 0.90)) * asym;
  float acrossDust = exp(-0.5 * pow(dDust / max(wDust, 0.006), 2.0));
  float startDust = smoothstep(-0.026, 0.042, x);
  float fadeDust = pow(clamp(1.0 - s / 0.98, 0.0, 1.0), 1.18);
  // faint silky longitudinal striations + soft engraving grain inside the veil
  float fanCoord = dDust / max(wDust, 0.01);
  float striae = 0.80 + 0.20 * sin(fanCoord * 8.5 + uSeed * 6.283 + s * 1.1) * (1.0 - 0.40 * s);
  float grain = 0.88 + 0.24 * vn(vec2(fanCoord * 4.5 + uSeed * 17.0, s * 22.0));
  float dust = acrossDust * startDust * fadeDust * striae * grain;

  // 3. Type I ion tail: straight, slender beam along +x toward the related constellation
  float wIon = 0.0072 + 0.018 * pow(s, 0.85);
  float acrossIon = exp(-0.5 * pow(y / max(wIon, 0.004), 2.0));
  float startIon = smoothstep(-0.012, 0.030, x);
  float fadeIon = pow(clamp(1.0 - s / 1.00, 0.0, 1.0), 1.32);
  float ion = acrossIon * startIon * fadeIon;

  vec3 c;
  if (uTheme < 0.5) {
    // deep night: crisp pearl-rose coma & hood, translucent sweeping rose dust veil, slender cool-rose Type-I ion ray
    vec3 coreCol = mix(uInk, vec3(1.0, 0.88, 0.93), 0.58);
    vec3 ionCol = mix(uInk, vec3(0.80, 0.86, 1.0), 0.45);
    c = coreCol * (comaCore * 0.56 + hood * 0.46)
      + uInk * (comaHalo * 0.40 + dust * 0.27)
      + ionCol * (ion * 0.28);
  } else {
    // engraved chart: translucent carmine watercolour density (paper * exp(-D))
    c = uInk * (comaCore * 0.48 + comaHalo * 0.30 + hood * 0.28 + dust * 0.27 + ion * 0.25);
  }
  c *= uAlpha * vVis;
  if (max(c.r, max(c.g, c.b)) < 1e-4) discard;
  o = vec4(c, 1.0);
}`;

// ------------------------------------------------------------------ density splat (the band of the catalogue)
export const SPLAT_VS = HEAD + PROJ + `
layout(location=0) in vec2 aCorner;
uniform sampler2D uPos; uniform int uTexW; uniform float uRad, uEpoch, uRes;
out vec2 vUv; out float vW;
void main(){
  int id = gl_InstanceID;
  vec4 P = texelFetch(uPos, ivec2(id % uTexW, id / uTexW), 0);
  vec3 pr = projP(P.xyz);
  float vis = visTheta(pr.z) * clamp(uEpoch - P.w + 0.05, 0.0, 1.0);
  float r = uRad * uScale;
  vUv = aCorner; vW = vis;
  if (vis <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  gl_Position = toClip(pr.xy + aCorner * r);
}`;
export const SPLAT_FS = HEAD + `
in vec2 vUv; in float vW; out vec4 o;
void main(){ float q = dot(vUv, vUv); if (q > 1.0) discard; float w = exp(-q * 4.0) * vW; o = vec4(w, w, w, w); }`;

// ------------------------------------------------------------------ full-screen
export const FS_VS = HEAD + `
out vec2 vUv;
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

export const DOWN_FS = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uThreshold, uKnee;
void main(){
  vec2 t = uTexel;
  vec3 a = texture(uSrc, vUv + t * vec2(-2.0, 2.0)).rgb, b = texture(uSrc, vUv + t * vec2(0.0, 2.0)).rgb, c = texture(uSrc, vUv + t * vec2(2.0, 2.0)).rgb;
  vec3 d = texture(uSrc, vUv + t * vec2(-2.0, 0.0)).rgb, e = texture(uSrc, vUv).rgb, f = texture(uSrc, vUv + t * vec2(2.0, 0.0)).rgb;
  vec3 g = texture(uSrc, vUv + t * vec2(-2.0, -2.0)).rgb, h = texture(uSrc, vUv + t * vec2(0.0, -2.0)).rgb, i = texture(uSrc, vUv + t * vec2(2.0, -2.0)).rgb;
  vec3 j = texture(uSrc, vUv + t * vec2(-1.0, 1.0)).rgb, k = texture(uSrc, vUv + t * vec2(1.0, 1.0)).rgb;
  vec3 l = texture(uSrc, vUv + t * vec2(-1.0, -1.0)).rgb, m = texture(uSrc, vUv + t * vec2(1.0, -1.0)).rgb;
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (uThreshold > 0.0) {
    float br = max(s.r, max(s.g, s.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee); soft = soft * soft / (4.0 * uKnee + 1e-4);
    s *= max(soft, br - uThreshold) / max(br, 1e-4);
  }
  o = vec4(max(s, 0.0), 1.0);
}`;
export const UP_FS = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uSrc; uniform vec2 uTexel; uniform float uRadius;
void main(){
  vec2 t = uTexel * uRadius;
  vec3 s = texture(uSrc, vUv).rgb * 4.0;
  s += (texture(uSrc, vUv + vec2(t.x, 0.0)).rgb + texture(uSrc, vUv - vec2(t.x, 0.0)).rgb + texture(uSrc, vUv + vec2(0.0, t.y)).rgb + texture(uSrc, vUv - vec2(0.0, t.y)).rgb) * 2.0;
  s += texture(uSrc, vUv + t).rgb + texture(uSrc, vUv - t).rgb + texture(uSrc, vUv + vec2(t.x, -t.y)).rgb + texture(uSrc, vUv + vec2(-t.x, t.y)).rgb;
  o = vec4(s / 16.0, 1.0);
}`;

export const COMP_FS = HEAD + `
in vec2 vUv; out vec4 o;
uniform sampler2D uScene, uBloom, uDens;
uniform vec2 uVP, uOff; uniform float uTheme, uDeco, uBloomAmt, uExposure, uTime, uPlateR, uPlate, uRimRot, uMirror, uDensGain, uMilky, uScopeR, uScope, uDpr, uRimTicks;
uniform float uFolio, uAstrolabe, uAurora, uDepth;
uniform int uOne;   // always 1 (../../programs.js)
uniform vec3 uPaper, uRimInk, uRimCol, uPlateTint, uSkyA, uSkyB, uMilkCol;
uniform mat3 uViewT; uniform float uScaleD, uK, uDome; uniform vec3 uZen, uHN, uHE;
#ifdef MADE
uniform float uStereo; uniform vec4 uChart;
MADE_TOOLS
#endif
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; mat2 R = mat2(0.8, -0.6, 0.6, 0.8); for (int i = 0; i < 5 * uOne; i++){ s += a * vn(p); p = R * p * 2.03 + 17.0; a *= 0.5; } return s; }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float lineAt(float d, float r, float w){ return 1.0 - smoothstep(w * 0.5, w * 0.5 + 1.0, abs(d - r)); }
void main(){
  vec2 px = vUv * uVP - uVP * 0.5;                  // device px from viewport centre, y up
  vec2 q = px - uOff;
  float d = length(q);
  float ang = atan(q.y, q.x * uMirror);
  vec3 scene = texture(uScene, vUv).rgb;
  float dens = texture(uDens, vUv).a * uDensGain;
  // plate: inside / outside the chart's southern limit
  float inPlate = mix(1.0, 1.0 - smoothstep(uPlateR - 1.0, uPlateR + 1.0, d), uPlate);
  // rim engraving: double neat line, degree scale, hour divisions
  float rim = 0.0;
  if (uPlate > 0.0) {
    float w = uDpr;
    rim += lineAt(d, uPlateR, 2.2 * w) + lineAt(d, uPlateR + 5.0 * w, 0.9 * w) + lineAt(d, uPlateR + 19.0 * w, 0.9 * w) + lineAt(d, uPlateR + 23.0 * w, 2.6 * w);
    float a = (ang - uRimRot) / 6.2831853 * 360.0;  // degrees
    float fw = max(fwidth(a), 1e-4);
    float t1 = 1.0 - smoothstep(0.35, 0.35 + 1.0, abs(fract(a + 0.5) - 0.5) / fw / 1.0);
    float t5 = 1.0 - smoothstep(0.5, 1.5, abs(fract(a / 5.0 + 0.5) - 0.5) * 5.0 / fw);
    float t15 = 1.0 - smoothstep(0.7, 1.7, abs(fract(a / 15.0 + 0.5) - 0.5) * 15.0 / fw);
    float band1 = step(uPlateR + 5.0 * w, d) * step(d, uPlateR + 9.0 * w);
    float band5 = step(uPlateR + 5.0 * w, d) * step(d, uPlateR + 12.5 * w);
    float band15 = step(uPlateR + 5.0 * w, d) * step(d, uPlateR + 19.0 * w);
    rim += uRimTicks * max(t1 * band1 * 0.8, max(t5 * band5, t15 * band15));
    // alternating hour blocks between the outer lines (an engraver's chequer)
    float blk = step(0.5, fract(a / 30.0)) * step(uPlateR + 19.0 * w, d) * step(d, uPlateR + 23.0 * w);
    rim += blk * 0.85 * uRimTicks;
    rim *= uPlate;
  }
  // the dome: a northern horizon (55° 59′ N) with a low skyline; below it the stars are still there, dimmed
  float ground = 0.0, horizon = 0.0, alt = 1.0;
  if (uDome > 0.001) {
    vec2 qq = vec2(q.x * uMirror, q.y) / uScaleD;
    float rr = length(qq);
    float th = mix(rr, atan(rr), uK);
    vec3 v = rr > 1e-6 ? vec3(qq / rr * sin(th), cos(th)) : vec3(0.0, 0.0, 1.0);
    vec3 w = uViewT * v;
    alt = dot(w, uZen);
    float az = atan(dot(w, uHE), -dot(w, uHN));                 // 0 = due south, positive towards the east
    float hills = uDeco * (0.010 + 0.014 * fbm(vec2(az * 2.6 + 9.0, 3.1)) + 0.045 * exp(-pow((az - 0.19) / 0.10, 2.0)) + 0.02 * exp(-pow((az + 0.06) / 0.22, 2.0)));
    float a2 = alt - hills;
    float fwa = max(fwidth(a2), 1e-5);
    ground = (1.0 - smoothstep(-fwa, fwa, a2)) * uDome;
    horizon = (1.0 - smoothstep(0.6, 1.6, abs(alt) / max(fwidth(alt), 1e-5))) * uDome;
  }
#ifdef MADE
  {
    // an agent's composition (../../composed.js): its sky, with what is painted laid over it and what shines added to it
    vec2 here = px / (0.5 * uVP.y); float madeEdge = min(d / max(uPlateR, 1.0), 4.0), madeOutside = 1.0 - inPlate;
    float madeStarry = (1.0 - exp(-dens * 1.8)) * min(1.0, uMilky * 1.2) * inPlate;
    vec2 qq = vec2(q.x * uMirror, q.y) / uScaleD; float rr = length(qq), th = mix(mix(rr, 2.0 * atan(rr / 1.23746552), uStereo), atan(rr), uK);
    vec3 madeFar = uViewT * (rr > 1e-6 ? vec3(qq / rr * sin(th), cos(th)) : vec3(0.0, 0.0, 1.0)), madeColour = vec3(0.2, 0.0, 0.0);
    MADE_SKY
    vec4 over = texture(uScene, vUv);
    vec3 c = f_light(madeColour) * (1.0 - min(over.a, 1.0)) + over.rgb + texture(uBloom, vUv).rgb * uBloomAmt;
    c = f_screen(f_knee(c, 0.3, 0.35, 1.0));
    c = mix(c, f_screen(uChart.rgb), min(rim, 1.0) * 0.85 * uChart.a);
    if (uScope > 0.0) { float e = smoothstep(uScopeR, uScopeR + 40.0 * uDpr, length(px - uOff)); c *= mix(1.0, 0.12, e * uScope); c = mix(c, f_screen(uChart.rgb), lineAt(length(px - uOff), uScopeR, 1.2 * uDpr) * 0.55 * uScope); }
    if (uDome > 0.001) { c *= 1.0 - 0.8 * ground; c = mix(c, f_screen(uChart.rgb), horizon * 0.55); }
    o = vec4(c + (ign(gl_FragCoord.xy) - 0.5) / 255.0, 1.0); return;
  }
#endif
  vec3 col;
  if (uTheme < 0.5) {
    // deep night
    float vig = smoothstep(1.35, 0.15, length(px / uVP.y));
    vec3 sky = mix(uSkyA, uSkyB, smoothstep(uPlateR * 1.1, 0.0, d) * uPlate + (1.0 - uPlate) * 0.6) * mix(0.55, 1.0, vig);
    vec3 outside = uSkyA * 0.55 * mix(0.6, 1.0, vig);
    vec3 bg = mix(outside, sky, inPlate);
    if (uAstrolabe > 0.001 && uPlate > 0.001) {
      float rn = d / max(uPlateR, 1.0);
      // luminous nautical-twilight horizon airglow inside the planisphere rim
      float airglow = smoothstep(0.54, 0.99, rn) * inPlate * uPlate * uAstrolabe * (0.45 + 0.55 * uDepth);
      bg += vec3(0.012, 0.068, 0.076) * airglow;
      bg *= mix(1.0, 0.72, (1.0 - inPlate) * uAstrolabe * 0.6);
    }
    if (uAurora > 0.001 && uDeco > 0.001) {
      // delicate boreal twilight sky veil & aurora curtains behind the stars (lifted by D)
      vec2 ap = q / max(uVP.y, 1.0);
      float sw = fbm(ap * vec2(2.4, 3.6) + vec2(uTime * 0.008, -uTime * 0.005));
      float band1 = exp(-pow((ap.y - 0.16 - 0.13 * sin(ap.x * 3.1 + sw * 2.2)) / 0.16, 2.0));
      float band2 = exp(-pow((ap.y + 0.14 - 0.11 * cos(ap.x * 2.6 - sw * 1.8)) / 0.20, 2.0));
      float rays = 0.55 + 0.45 * vn(vec2(ap.x * 9.0 + sw * 2.8, ap.y * 2.2 - uTime * 0.006));
      float mask = inPlate * (0.35 + 0.65 * smoothstep(0.05, 0.85, d / max(uPlateR, 1.0)));
      bg += (vec3(0.016, 0.105, 0.090) * band1 + vec3(0.012, 0.052, 0.095) * band2) * rays * mask * uAurora * uDeco;
    }
    // the band of the catalogue: star density (data), dust lanes (decoration)
    float m = 1.0 - exp(-dens * 1.4);
    vec2 wp = q / uVP.y * 3.0;
    float dust = mix(1.0, 0.45 + 0.9 * fbm(wp * 2.2 + vec2(uTime * 0.004, 0.0) + fbm(wp * 1.3) * 1.5), uDeco);
    vec3 milk = uMilkCol * m * dust * uMilky * inPlate;
    vec3 c = bg + milk + scene + texture(uBloom, vUv).rgb * uBloomAmt;
    c = aces(c * uExposure);
    c = pow(c, vec3(1.0 / 2.2));
    c = mix(c, uRimCol, rim * 0.68);
    // telescope: the eyepiece
    if (uScope > 0.0) {
      float e = smoothstep(uScopeR, uScopeR + 40.0 * uDpr, length(px - uOff));
      c *= mix(1.0, 0.07, e * uScope);
      c = mix(c, uRimCol, lineAt(length(px - uOff), uScopeR, 1.2 * uDpr) * 0.55 * uScope);
    }
    if (uDome > 0.001) {
      c += vec3(0.05, 0.04, 0.035) * exp(-max(alt, 0.0) * 9.0) * uDome * uDeco * (1.0 - ground);   // glow of the town on the haze
      vec3 g = vec3(0.010, 0.009, 0.010) + vec3(0.02, 0.016, 0.012) * fbm(gl_FragCoord.xy / uDpr * 0.01) * uDeco;
      c = mix(c, g + c * 0.12, ground * 0.94);
      c = mix(c, vec3(0.78, 0.70, 0.52), horizon * 0.55);
    }
    c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
    col = c;
  } else {
    // engraved, hand-coloured chart: ink on laid paper
    vec2 fp = gl_FragCoord.xy / uDpr;
    float fibre = vn(fp * vec2(0.9, 0.06)) * 0.5 + vn(fp * 0.35) * 0.5;
    float laid = 0.5 + 0.5 * sin(fp.y * 0.55);
    vec3 paper = uPaper * (0.975 + 0.03 * fibre - 0.008 * laid * uDeco);
    float foxing = uDeco * smoothstep(0.62, 0.9, fbm(fp * 0.008 + 3.0)) * 0.05;
    paper *= 1.0 - foxing * vec3(0.2, 0.5, 0.9);
    float vig = smoothstep(1.4, 0.4, length(px / uVP.y));
    paper *= mix(0.9, 1.0, vig);
    // the sky inside the plate gets a pale wash; outside is bare paper
    vec3 skyWash = mix(paper, paper * uPlateTint, 0.9 * uPlate * inPlate);
    if (uFolio > 0.001 && uPlate > 0.001) {
      float rn = d / max(uPlateR, 1.0);
      // warm wiped copperplate plate-tone patina inside the plate
      float tone = smoothstep(0.32, 0.99, rn) * inPlate * uPlate * uFolio * (0.4 + 0.6 * uDepth);
      skyWash *= mix(vec3(1.0), vec3(0.955, 0.910, 0.825), tone * 0.78);
      // embossed intaglio plate-mark bevel outside the Roman numerals
      float pmR = uPlateR + 43.0 * uDpr;
      float pmDir = dot(normalize(q + vec2(1e-4)), normalize(vec2(-0.65, 0.75)));
      float pmBevel = exp(-pow((d - pmR) / (2.0 * uDpr), 2.0)) * uPlate * uFolio;
      skyWash *= 1.0 + pmBevel * pmDir * 0.085 - exp(-pow((d - pmR) / (0.85 * uDpr), 2.0)) * 0.018 * uPlate * uFolio;
      // warm deckled-edge folio vignette
      skyWash *= mix(vec3(1.0), vec3(0.945, 0.900, 0.825), smoothstep(0.55, 1.25, length(px / uVP.y)) * uFolio * 0.55);
    }
    // density as a faint stipple of graphite (data), mottled (decoration)
    float m = 1.0 - exp(-dens * 1.2);
    float mott = mix(1.0, 0.6 + 0.8 * vn(fp * 0.05), uDeco);
    float ink = 0.0;
    vec3 dD = vec3(0.10, 0.12, 0.16) * m * uMilky * mott * inPlate;
    vec3 D = scene + dD + uRimInk * rim * 1.6;
    if (uScope > 0.0) {
      float e = smoothstep(uScopeR, uScopeR + 40.0 * uDpr, length(px - uOff));
      D = mix(D, uRimInk * rim * 1.6 + vec3(0.06, 0.07, 0.08), e * uScope * 0.9);
      D += uRimInk * lineAt(length(px - uOff), uScopeR, 1.2 * uDpr) * 1.2 * uScope;
    }
    if (uDome > 0.001) {
      float hat = 1.0 - smoothstep(0.4, 1.2, abs(fract(fp.y / 3.2) - 0.5) * 3.2);
      D += vec3(0.25, 0.28, 0.32) * ground * (0.55 + 0.6 * hat);
      D += uRimInk * horizon * 1.2;
    }
    vec3 c = skyWash * exp(-D);
    c += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
    col = c;
  }
  o = vec4(col, 1.0);
}`;
