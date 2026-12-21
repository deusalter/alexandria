// gl.js — WebGL2 renderer for the relief: splat → land (a mesh the eye can lean over, laid in strata of years) → tracks → survey marks.
import { SCALES } from './layout.js';

const VS_FULL = `#version 300 es
void main(){ vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// ---- 1. splat: every record raises a gaussian of ground, fading in by the year it entered the archive
const VS_SPLAT = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec2 aPos;
layout(location=2) in float aW;
layout(location=3) in float aYear;
uniform vec4 uSheet; uniform float uSigma, uYear;
out vec2 vD; out float vW;
void main(){
  float f = clamp(uYear - aYear + 1.0, 0.0, 1.0);
  vW = aW * f * f * (3.0 - 2.0 * f);
  vec2 p = aPos + aCorner * uSigma * 3.0;
  vD = aCorner * 3.0;
  vec2 uv = (p - uSheet.xy) / uSheet.zw;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, vW > 0.0 ? 1.0 : 0.0);
  if (vW <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const FS_SPLAT = `#version 300 es
precision highp float; in vec2 vD; in float vW; out vec4 o;
void main(){ float r2 = dot(vD, vD); if (r2 > 9.0) discard; o = vec4(vW * exp(-0.5 * r2), 0.0, 0.0, 1.0); }`;

// cubic B-spline of a single-channel texture with derivatives, by texelFetch (no float filtering needed)
const BSPLINE = `
vec3 bspline(sampler2D T, vec2 uv){
  ivec2 sz = textureSize(T, 0);
  vec2 st = uv * vec2(sz) - 0.5; vec2 i = floor(st); vec2 t = st - i;
  vec2 t2 = t * t, t3 = t2 * t, s = 1.0 - t;
  vec2 w0 = s * s * s / 6.0, w1 = (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0, w2 = (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0, w3 = t3 / 6.0;
  vec2 d0 = -s * s * 0.5, d1 = (3.0 * t2 - 4.0 * t) * 0.5, d2 = (-3.0 * t2 + 2.0 * t + 1.0) * 0.5, d3 = t2 * 0.5;
  float W[4] = float[4](w0.x, w1.x, w2.x, w3.x); float D[4] = float[4](d0.x, d1.x, d2.x, d3.x);
  float WY[4] = float[4](w0.y, w1.y, w2.y, w3.y); float DY[4] = float[4](d0.y, d1.y, d2.y, d3.y);
  vec3 r = vec3(0.0);
  for (int y = 0; y < 4; y++) {
    int yy = clamp(int(i.y) - 1 + y, 0, sz.y - 1);
    float rv = 0.0, rd = 0.0;
    for (int x = 0; x < 4; x++) {
      int xx = clamp(int(i.x) - 1 + x, 0, sz.x - 1);
      float f = texelFetch(T, ivec2(xx, yy), 0).r;
      rv += W[x] * f; rd += D[x] * f;
    }
    r.x += WY[y] * rv; r.y += WY[y] * rd; r.z += DY[y] * rv;
  }
  return r; // value, d/dtexel x, d/dtexel y
}`;

// ---- 2. composite: three scales of ground into one elevation (e = sqrt(H / Href))
const FS_COMPOSITE = `#version 300 es
precision highp float; out vec4 o;
uniform sampler2D uK0, uK1, uK2; uniform vec3 uAmp; uniform vec2 uRes; uniform float uHref;
${BSPLINE}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float H = uAmp.x * bspline(uK0, uv).x + uAmp.y * bspline(uK1, uv).x + uAmp.z * texelFetch(uK2, ivec2(gl_FragCoord.xy), 0).r;
  o = vec4(sqrt(max(H, 0.0) / uHref), 0.0, 0.0, 1.0);
}`;

// ---- 3. the land: a mesh over the sheet, stood up by the elevation (flat when the eye is straight above)
const VS_MESH = `#version 300 es
layout(location=0) in vec2 aP;
uniform mat4 uVP; uniform vec4 uSheet, uSub; uniform float uZS, uSea, uLakeK; uniform int uRing;
uniform sampler2D uElev, uLake;
out vec2 vW; out float vZc;
float elevAt(vec2 uv){
  ivec2 sz = textureSize(uElev, 0); vec2 st = clamp(uv, 0.0, 1.0) * vec2(sz) - 0.5; vec2 i = floor(st); vec2 t = st - i;
  ivec2 a = clamp(ivec2(i), ivec2(0), sz - 1), b = clamp(ivec2(i) + 1, ivec2(0), sz - 1);
  float v00 = texelFetch(uElev, a, 0).r, v10 = texelFetch(uElev, ivec2(b.x, a.y), 0).r, v01 = texelFetch(uElev, ivec2(a.x, b.y), 0).r, v11 = texelFetch(uElev, b, 0).r;
  return mix(mix(v00, v10, t.x), mix(v01, v11, t.x), t.y);
}
void main(){
  vec2 wp; float z;
  if (uRing == 1) { wp = aP; z = uSea * uZS; }
  else {
    vec2 uv = uSub.xy + aP * uSub.zw; wp = uSheet.xy + uv * uSheet.zw;
    float e = elevAt(uv); vec2 lk = texture(uLake, uv).rg; float lake = lk.y > 0.0002 ? lk.x - (1.0 - smoothstep(0.0002, 0.004, lk.y)) * 0.06 - (1.0 - uLakeK) * 0.4 : 0.0;
    z = max(e, max(uSea, lake)) * uZS;
  }
  vW = wp; gl_Position = uVP * vec4(wp, z, 1.0); vZc = gl_Position.w;
}`;
const FS_TERRAIN = `#version 300 es
precision highp float; out vec4 o;
in vec2 vW; in float vZc;
uniform sampler2D uElev, uLake, uSt0, uSt1, uSt2, uSt3;
uniform vec3 uStrata[16];
uniform vec2 uRes; uniform float uDpr; uniform vec4 uSheet; uniform float uSea, uExag, uTime, uDecor, uWaterAnim;
uniform vec3 uSun, uSunCol, uSkyCol;
uniform vec4 uLevelW; uniform float uI0, uDim, uHach, uDist, uLift, uStrataOn, uZoom, uLakeK;
${BSPLINE}
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float cline(float v, float fw, float w){ float d = abs(fract(v + 0.5) - 0.5) / max(fw, 1e-6); return 1.0 - smoothstep(w - 0.6, w + 0.6, d); }
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  vec2 res = uRes / uDpr;
  vec2 wp = vW;
  vec2 uv = (wp - uSheet.xy) / uSheet.zw;
  vec2 tsz = vec2(textureSize(uElev, 0));
  vec3 b = bspline(uElev, uv);
  float e = b.x;
  vec2 g = vec2(b.y, b.z) * tsz / uSheet.zw;                    // de per world unit
  float fwE = length(vec2(dFdx(e), dFdy(e))) * uDpr + 1e-7;      // de per css px (true under any lean)
  vec2 lk = texture(uLake, uv).rg;
  float lake = lk.y > 0.0002 ? lk.x - (1.0 - smoothstep(0.0002, 0.004, lk.y)) * 0.06 - (1.0 - uLakeK) * 0.4 : 0.0;
  float level = max(uSea, lake);
  bool outside = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
  if (outside) { e = 0.0; g = vec2(0.0); level = uSea; }
  bool wet = e < level;

  // Imhof's light: warm where the sun falls, violet in the shade, no green anywhere
  vec3 n = normalize(vec3(-g * uExag, 1.0));
  float lam = dot(n, uSun);
  vec2 sun2 = normalize(uSun.xy + 1e-5);
  float lit = smoothstep(-0.15, 0.95, lam);
  vec3 shade = mix(uSkyCol, uSunCol, lit);

  // form lines: equal steps of e, finer as you come closer, never crowding
  float I[4] = float[4](uI0, uI0 * 0.5, uI0 * 0.25, uI0 * 0.125);
  float lines = 0.0, finest = uI0;
  for (int L = 0; L < 4; L++) {
    float wL = uLevelW[L] * smoothstep(3.0, 7.0, I[L] / fwE);
    if (wL <= 0.001) continue;
    float v = e / I[L];
    float wid = L == 0 ? (mod(floor(v + 0.5), 4.0) < 0.5 ? 1.1 : 0.6) : 0.5;
    lines = max(lines, cline(v, fwE / I[L], wid) * wL * (L == 0 ? 1.0 : 0.75));
    if (wL > 0.5) finest = I[L];
  }

  vec3 col;
  if (!wet) {
    // the strata: the year in which this height was first reached by the massif it belongs to
    vec4 t0 = texture(uSt0, uv), t1 = texture(uSt1, uv), t2 = texture(uSt2, uv), t3 = texture(uSt3, uv);
    float T[16] = float[16](t0.x, t0.y, t0.z, t0.w, t1.x, t1.y, t1.z, t1.w, t2.x, t2.y, t2.z, t2.w, t3.x, t3.y, t3.z, t3.w);
    int k = 0; float dmin = 1e9, below = 0.0, above = 1.0;
    for (int i = 0; i < 16; i++) { if (T[i] < e) k = i + 1; dmin = min(dmin, abs(e - T[i])); }
    k = min(k, 15);
    below = k > 0 ? T[k - 1] : uSea; above = max(T[k], below + 1e-4);
    float f = clamp((e - below) / (above - below), 0.0, 1.0);    // where in its layer this ground lies
    vec3 base = uStrata[k];
    base *= 0.92 + 0.12 * f;                                     // each layer a little paler toward its top, like a cut sheet
    // the riser of each layer: a cut edge just above the boundary, lit or shaded by which way it faces
    float up = (e - below) / fwE;                                // css px above the layer's foot
    float facing = dot(-normalize(g + 1e-7), sun2);
    float riser = (1.0 - smoothstep(0.6, 3.0, up)) * step(0.015, length(g)) * uStrataOn;
    col = base * shade;
    col *= 1.0 + riser * 0.5 * facing;
    // the strata lines: the edge of each year, in ink
    float sl = 1.0 - smoothstep(0.35, 1.05, dmin / fwE);
    // form lines, quieter than the years
    vec3 inkC = vec3(0.16, 0.08, 0.07);
    col = mix(col, col * 0.62, lines * 0.5);
    col = mix(col, inkC, sl * 0.55 * uStrataOn);
    // rock drawing: hachures down the fall line on steep ground, as close as the eye can bear (near)
    if (uHach > 0.01) {
      // Lehmann's strokes: a short dash down the fall line in every cell of a grid a few pixels wide, heavier the
      // steeper the ground; each dash is placed by its own cell, so no stripe pattern can swim as the eye moves
      float pxw = max(sqrt(length(dFdx(wp)) * length(dFdy(wp))) * uDpr, 1e-4);         // world units per css px
      float steep = smoothstep(0.0034, 0.0066, length(g));
      vec2 dir = normalize(-g + 1e-7), nor = vec2(-dir.y, dir.x);
      float lv = log2(6.0 * pxw), fl = floor(lv), fr = lv - fl;
      float hs = 0.0;
      for (int lvl = 0; lvl < 2; lvl++) {
        float sp = exp2(fl + float(lvl)), wgt = lvl == 0 ? 1.0 - fr : fr;
        vec2 cp = wp / sp, ci = floor(cp); float best = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
          vec2 c = ci + vec2(float(i), float(j));
          vec2 d = cp - (c + 0.5 + (vec2(hash(c), hash(c + 7.3)) - 0.5) * 0.45);
          float along = max(abs(dot(d, dir)) - 0.42, 0.0), across = dot(d, nor);
          float dpx = length(vec2(along, across)) * sp / pxw;
          float wpx = mix(0.35, 0.9, steep);
          best = max(best, 1.0 - smoothstep(wpx, wpx + 0.9, dpx));
        }
        hs += best * wgt;
      }
      col = mix(col, inkC * 0.9 + col * 0.25, hs * steep * uHach * 0.5 * (0.45 + 0.55 * (1.0 - lit)));
    }
    // the shore: a pale line where land meets water
    float dz = (e - level) / fwE;
    col = mix(col, vec3(0.95, 0.92, 0.84), (1.0 - smoothstep(0.5, 2.0, dz)) * 0.8);
  } else {
    // Tharp's floor: ink-blue water, lined by depth
    float depth = level - e;
    float isLake = step(uSea + 0.0001, lake) * step(e, lake) * (outside ? 0.0 : 1.0);
    vec3 shallow = mix(vec3(0.34, 0.41, 0.54), vec3(0.42, 0.50, 0.62), isLake);
    vec3 deep = mix(vec3(0.16, 0.21, 0.33), vec3(0.24, 0.31, 0.45), isLake);
    col = mix(shallow, deep, smoothstep(0.0, 0.22, depth));
    float wl = 0.0;
    for (int kk = 1; kk < 4; kk++) { float fk = float(kk); float v = depth / (0.012 * fk * fk); wl = max(wl, cline(v, fwE / (0.012 * fk * fk), 0.5) * (1.0 - smoothstep(0.0, 0.03 * fk * fk, depth)) * step(0.004, depth)); }
    col = mix(col, vec3(0.70, 0.77, 0.88), wl * 0.38);
    float shore = 1.0 - smoothstep(0.5, 2.0, depth / fwE);
    col = mix(col, vec3(0.93, 0.90, 0.82), shore * 0.6);
    float gl = vnoise(wp * 0.03 + vec2(uTime * 0.03, uTime * 0.021)) * vnoise(wp * 0.07 - vec2(uTime * 0.025, 0.0));
    col += uDecor * uWaterAnim * smoothstep(0.45, 0.75, gl) * 0.04 * vec3(0.8, 0.85, 0.95);
    float bv = depth / 0.035; float bl = cline(bv, fwE / 0.035, 0.45) * step(0.02, depth) * (1.0 - smoothstep(0.05, 0.25, depth));
    col = mix(col, vec3(0.55, 0.64, 0.80), bl * 0.25);
    col *= 0.9 + 0.12 * lit;
  }
  // decoration: the grain of the cut surface (world-anchored)
  float oc = log2(max(uZoom, 1e-3) / 3.0), fo = fract(oc), f0 = exp2(floor(oc));
  float gr = mix(vnoise(wp * f0), vnoise(wp * f0 * 2.0 + 17.0), fo) * 0.6 + hash(floor(px * uDpr)) * 0.4;
  col *= 1.0 + uDecor * (gr - 0.5) * 0.08;
  // Leonardo's air: distance pales the land toward the sky
  float haze = 1.0 - exp(-max(0.0, vZc - uDist * 1.15) / (uDist * 3.2));
  col = mix(col, vec3(0.80, 0.80, 0.84), haze * uLift * 0.85 * uDecor);
  col = mix(col, col * 0.66 + vec3(0.05, 0.045, 0.06), uDim);
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.55, 0.5, 0.5);
  o = vec4(col, 1.0);
}`;
// the sky over the far land (only seen when the eye leans toward the horizon)
const FS_SKY = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 uRes; uniform float uDpr, uFpx; uniform vec2 uVc; uniform vec3 uF, uU;
void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
  float a = (px.x - uVc.x) / uFpx, b = -(px.y - uVc.y) / uFpx;
  vec3 d = normalize(uF + vec3(a, 0.0, 0.0) + uU * b);
  float h = d.z;
  vec3 hor = vec3(0.86, 0.84, 0.80), zen = vec3(0.60, 0.62, 0.70), sea = vec3(0.62, 0.66, 0.74);
  vec3 c = h > 0.0 ? mix(hor, zen, pow(clamp(h * 2.2, 0.0, 1.0), 0.7)) : mix(hor, sea, clamp(-h * 6.0, 0.0, 1.0));
  o = vec4(c, 1.0);
}`;

// ---- 4. tracks: instanced capsules in screen space (projected on the CPU), depth-tested against the land
const VS_LINE = `#version 300 es
layout(location=0) in vec2 aCorner;   // x: 0..1 along, y: -1..1 across
layout(location=1) in vec4 aAB;       // a.xy, b.xy (css px)
layout(location=2) in vec4 aP;        // d0 (css px along the polyline), width px, style, param
layout(location=3) in vec4 aCol;
layout(location=4) in vec2 aZ;        // ndc depth at a and b
uniform vec2 uRes; uniform float uDpr;
out vec2 vLocal; out float vLen, vHW, vS0, vStyle, vParam; out vec4 vCol;
void main(){
  vec2 res = uRes / uDpr;
  vec2 a = aAB.xy, b = aAB.zw;
  vec2 d = b - a; float L = length(d); vec2 t = L > 1e-4 ? d / L : vec2(1.0, 0.0); vec2 nn = vec2(-t.y, t.x);
  float hw = aP.y * 0.5; float ext = hw + 1.5;
  float s = aCorner.x * (L + 2.0 * ext) - ext;
  float across = aP.z > 7.5 && aP.z < 8.5 ? hw * 2.6 + 1.5 : ext;
  vec2 p = a + t * s + nn * aCorner.y * across;
  vLocal = vec2(s, aCorner.y * across); vLen = L; vHW = hw;
  vS0 = aP.x; vStyle = aP.z; vParam = aP.w; vCol = aCol;
  float z = mix(aZ.x, aZ.y, clamp(s / max(L, 1e-4), 0.0, 1.0));
  gl_Position = vec4(p / res * 2.0 - 1.0, z, 1.0); gl_Position.y = -gl_Position.y;
}`;
const FS_LINE = `#version 300 es
precision highp float;
in vec2 vLocal; in float vLen, vHW, vS0, vStyle, vParam; in vec4 vCol; out vec4 o;
uniform float uTime;
float band(float x, float on, float period){ float m = mod(x, period); return 1.0 - smoothstep(on - 0.6, on + 0.6, m) ; }
void main(){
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
  }
  if (hollow > 0.5) { float rim = smoothstep(hw - 1.6, hw - 0.9, dCap); a *= max(rim, 0.0); }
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

function compile(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); console.error(log, src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n')); throw new Error('shader: ' + log); }
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram(); gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  const U = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); U[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
  return { p, U };
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const cbf = gl.getExtension('EXT_color_buffer_float');
  if (!cbf) return null;
  const floatBlend = !!gl.getExtension('EXT_float_blend');
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const P = {
    splat: program(gl, VS_SPLAT, FS_SPLAT), comp: program(gl, VS_FULL, FS_COMPOSITE), terrain: program(gl, VS_MESH, FS_TERRAIN),
    sky: program(gl, VS_FULL, FS_SKY), line: program(gl, VS_LINE, FS_LINE), mark: program(gl, VS_MARK, FS_MARK),
  };
  const emptyVAO = gl.createVertexArray();
  const R = { gl, P, floatBlend, timerExt, gpuMs: 0, queries: [] };

  function tex(w, h, ifmt, fmt, type, filter, data = null) {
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

  R.upload = function (world) {
    R.world = world;
    const { N, x, y, nw, year, sheet } = world;
    const inst = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) { inst[4 * i] = x[i]; inst[4 * i + 1] = y[i]; inst[4 * i + 2] = nw[i]; inst[4 * i + 3] = year[i]; }
    R.splatQ = quadVAO(SQ, (ib) => { gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW); attr(1, 2, 16, 0); attr(2, 1, 16, 8); attr(3, 1, 16, 12); });
    const TW = 2048, TH = Math.round(TW * sheet.h / sheet.w);
    R.TW = TW; R.TH = TH;
    const sfmt = floatBlend ? [gl.R32F, gl.RED, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
    R.K = SCALES.map((sc) => { const w = Math.ceil(TW / sc.div), h = Math.ceil(TH / sc.div); const t = tex(w, h, sfmt[0], sfmt[1], sfmt[2], gl.NEAREST); return { t, f: fbo(t), w, h }; });
    R.elev = tex(TW, TH, gl.R32F, gl.RED, gl.FLOAT, gl.NEAREST); R.elevF = fbo(R.elev);
    const ag = world.agrid; const lk = new Uint16Array(ag.GW * ag.GH * 2);
    for (let k = 0; k < ag.GW * ag.GH; k++) { lk[2 * k] = toHalf(world.lakeGrid[k]); lk[2 * k + 1] = toHalf(world.lakeDepth[k]); }
    R.lake = tex(ag.GW, ag.GH, gl.RG16F, gl.RG, gl.HALF_FLOAT, gl.LINEAR, lk);
    // the strata: sixteen year-heights per cell, four to a texture
    const st = world.strata; R.st = [];
    for (let q = 0; q < 4; q++) { const a = new Uint16Array(st.GW * st.GH * 4); for (let c = 0; c < st.GW * st.GH; c++) for (let j = 0; j < 4; j++) a[4 * c + j] = toHalf(st.T[c * 16 + q * 4 + j]); R.st.push(tex(st.GW, st.GH, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR, a)); }
    // the mesh over the sheet, and a ring of sea around it out to the horizon
    const MW = 512, MH = Math.round(MW * sheet.h / sheet.w);
    const vtx = new Float32Array(MW * MH * 2); for (let j = 0; j < MH; j++) for (let i = 0; i < MW; i++) { vtx[2 * (i + MW * j)] = i / (MW - 1); vtx[2 * (i + MW * j) + 1] = j / (MH - 1); }
    const idx = new Uint32Array((MW - 1) * (MH - 1) * 6); let o = 0;
    for (let j = 0; j < MH - 1; j++) for (let i = 0; i < MW - 1; i++) { const a = i + MW * j, b = a + 1, c = a + MW, d = c + 1; idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = d; }
    R.mesh = { vao: gl.createVertexArray(), n: idx.length };
    gl.bindVertexArray(R.mesh.vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, vtx, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const eb = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const big = 40 * Math.max(sheet.w, sheet.h), X0 = sheet.minx, X1 = sheet.maxx, Y0 = sheet.miny, Y1 = sheet.maxy;
    const ring = [];
    const quad = (ax, ay, bx, by, cx, cy, dx, dy) => ring.push(ax, ay, bx, by, cx, cy, ax, ay, cx, cy, dx, dy);
    quad(X0 - big, Y0 - big, X1 + big, Y0 - big, X1 + big, Y0, X0 - big, Y0);
    quad(X0 - big, Y1, X1 + big, Y1, X1 + big, Y1 + big, X0 - big, Y1 + big);
    quad(X0 - big, Y0, X0, Y0, X0, Y1, X0 - big, Y1);
    quad(X1, Y0, X1 + big, Y0, X1 + big, Y1, X1, Y1);
    R.ring = { vao: gl.createVertexArray(), n: ring.length / 2 };
    gl.bindVertexArray(R.ring.vao);
    const rb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, rb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ring), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    // dynamic line and mark buffers (screen space)
    R.lines = quadVAO(LQ, () => { gl.bufferData(gl.ARRAY_BUFFER, 56 * 1024, gl.DYNAMIC_DRAW); attr(1, 4, 56, 0); attr(2, 4, 56, 16); attr(3, 4, 56, 32); attr(4, 2, 56, 48); });
    R.lines.cap = 1024; R.lines.n = 0;
    R.marks = quadVAO(SQ, () => { gl.bufferData(gl.ARRAY_BUFFER, 44 * 1024, gl.DYNAMIC_DRAW); attr(1, 4, 44, 0); attr(2, 4, 44, 16); attr(3, 2, 44, 32); attr(4, 1, 44, 40); });
    R.marks.cap = 1024; R.marks.n = 0;
  };

  R.splat = function (year) {
    const w = R.world, sh = w.sheet;
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(P.splat.p); gl.bindVertexArray(R.splatQ.vao);
    gl.uniform4f(P.splat.U.uSheet, sh.minx, sh.miny, sh.w, sh.h); gl.uniform1f(P.splat.U.uYear, year);
    SCALES.forEach((sc, k) => {
      const K = R.K[k]; gl.bindFramebuffer(gl.FRAMEBUFFER, K.f); gl.viewport(0, 0, K.w, K.h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(P.splat.U.uSigma, sc.sigma * w.u);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, w.N);
    });
    gl.disable(gl.BLEND);
    gl.useProgram(P.comp.p); gl.bindVertexArray(emptyVAO);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.elevF); gl.viewport(0, 0, R.TW, R.TH);
    R.K.forEach((K, k) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, K.t); });
    gl.uniform1i(P.comp.U.uK0, 0); gl.uniform1i(P.comp.U.uK1, 1); gl.uniform1i(P.comp.U.uK2, 2);
    gl.uniform3f(P.comp.U.uAmp, SCALES[0].amp, SCALES[1].amp, SCALES[2].amp);
    gl.uniform2f(P.comp.U.uRes, R.TW, R.TH); gl.uniform1f(P.comp.U.uHref, w.Href);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };

  function ensure(buf, n, stride) {
    if (n <= buf.cap) return;
    buf.cap = Math.max(n, buf.cap * 2);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.ib); gl.bufferData(gl.ARRAY_BUFFER, buf.cap * stride, gl.DYNAMIC_DRAW);
  }
  R.setLines = function (arr, n) { R.lines.n = n; if (!n) return; ensure(R.lines, n, 56); gl.bindBuffer(gl.ARRAY_BUFFER, R.lines.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr, 0, n * 14); };
  R.setMarks = function (arr, n) { R.marks.n = n; if (!n) return; ensure(R.marks, n, 44); gl.bindBuffer(gl.ARRAY_BUFFER, R.marks.ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arr, 0, n * 11); };

  // the land and sky, into whatever target is bound (the screen, or the small probe used to choose label ink)
  function drawLand(S, C, w, h, dpr) {
    const W0 = R.world, sh = W0.sheet;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.depthMask(true);
    gl.clearColor(0.8, 0.8, 0.82, 1); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (C.pitch > 0.6) {
      const K = P.sky; gl.useProgram(K.p); gl.bindVertexArray(emptyVAO);
      gl.uniform2f(K.U.uRes, w, h); gl.uniform1f(K.U.uDpr, dpr); gl.uniform1f(K.U.uFpx, C.fpx); gl.uniform2f(K.U.uVc, S.vcx, S.vcy);
      gl.uniform3fv(K.U.uF, C.F); gl.uniform3fv(K.U.uU, C.U);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    const T = P.terrain; gl.useProgram(T.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.elev); gl.uniform1i(T.U.uElev, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, R.lake); gl.uniform1i(T.U.uLake, 1);
    for (let q = 0; q < 4; q++) { gl.activeTexture(gl.TEXTURE2 + q); gl.bindTexture(gl.TEXTURE_2D, R.st[q]); gl.uniform1i(T.U['uSt' + q], 2 + q); }
    gl.uniform3fv(T.U.uStrata, S.strataCols);
    gl.uniformMatrix4fv(T.U.uVP, false, C.VP);
    gl.uniform2f(T.U.uRes, w, h); gl.uniform1f(T.U.uDpr, dpr);
    gl.uniform4f(T.U.uSheet, sh.minx, sh.miny, sh.w, sh.h); gl.uniform1f(T.U.uZS, W0.ZS * C.lift);
    gl.uniform1f(T.U.uSea, W0.seaLevel); gl.uniform1f(T.U.uExag, S.exag); gl.uniform1f(T.U.uTime, S.time); gl.uniform1f(T.U.uDecor, S.decor ? 1 : 0); gl.uniform1f(T.U.uWaterAnim, 1);
    gl.uniform3fv(T.U.uSun, S.sun); gl.uniform3fv(T.U.uSunCol, S.sunCol); gl.uniform3fv(T.U.uSkyCol, S.skyCol);
    gl.uniform4fv(T.U.uLevelW, S.levelW); gl.uniform1f(T.U.uI0, S.I0); gl.uniform1f(T.U.uDim, S.dim);
    gl.uniform1f(T.U.uHach, S.hach); gl.uniform1f(T.U.uDist, C.dist); gl.uniform1f(T.U.uLift, C.lift); gl.uniform1f(T.U.uStrataOn, 1); gl.uniform1f(T.U.uLakeK, S.lakeK ?? 1); gl.uniform1f(T.U.uZoom, S.zoom);
    gl.uniform1i(T.U.uRing, 0); gl.bindVertexArray(R.mesh.vao);
    // when the eye leans, a second, fine mesh over the ground about the target (the whole sheet's mesh is too coarse
    // there: shores and ridges would show its triangles); the sheet's mesh is drawn after it, pushed back in depth
    let sub = false;
    if (C.lift > 0.3 && !S.noSub) {
      const r = C.dist * 3.2, u0 = Math.max(0, (S.cx - r - sh.minx) / sh.w), v0 = Math.max(0, (S.cy - r * 2.5 - sh.miny) / sh.h);   // the eye looks toward -y
      const u1 = Math.min(1, (S.cx + r - sh.minx) / sh.w), v1 = Math.min(1, (S.cy + r - sh.miny) / sh.h);
      if (u1 > u0 && v1 > v0 && (u1 - u0) < 0.7) { gl.uniform4f(T.U.uSub, u0, v0, u1 - u0, v1 - v0); gl.drawElements(gl.TRIANGLES, R.mesh.n, gl.UNSIGNED_INT, 0); sub = true; }
    }
    if (sub) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 16); }
    gl.uniform4f(T.U.uSub, 0, 0, 1, 1); gl.drawElements(gl.TRIANGLES, R.mesh.n, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.uniform1i(T.U.uRing, 1); gl.bindVertexArray(R.ring.vao); gl.drawArrays(gl.TRIANGLES, 0, R.ring.n);
  }

  R.draw = function (S, C) {
    let q = null;
    if (timerExt && S.hud) { q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    drawLand(S, C, canvas.width, canvas.height, S.dpr);
    // tracks and marks: premultiplied alpha, tested against the land (hidden behind hills), never writing depth
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    if (R.lines.n) { const L = P.line; gl.useProgram(L.p); gl.bindVertexArray(R.lines.vao); gl.uniform2f(L.U.uRes, canvas.width, canvas.height); gl.uniform1f(L.U.uDpr, S.dpr); gl.uniform1f(L.U.uTime, S.time); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, R.lines.n); }
    if (R.marks.n) { const M = P.mark; gl.useProgram(M.p); gl.bindVertexArray(R.marks.vao); gl.uniform2f(M.U.uRes, canvas.width, canvas.height); gl.uniform1f(M.U.uDpr, S.dpr); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, R.marks.n); }
    gl.disable(gl.BLEND); gl.depthMask(true); gl.disable(gl.DEPTH_TEST);
    if (q) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); R.queries.push(q); }
    while (R.queries.length) {
      const q0 = R.queries[0];
      if (!gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) R.gpuMs = R.gpuMs * 0.9 + gl.getQueryParameter(q0, gl.QUERY_RESULT) / 1e6 * 0.1;
      gl.deleteQuery(q0); R.queries.shift();
    }
  };

  // the ground under the lettering, read back at a quarter of the css size: labels choose ink or light from it
  R.probe = function (S, C) {
    const k = 0.25, w = Math.max(16, Math.round(S.W * k)), h = Math.max(16, Math.round(S.H * k));
    if (!R.pr || R.pr.w !== w || R.pr.h !== h) {
      if (R.pr) { gl.deleteFramebuffer(R.pr.f); gl.deleteTexture(R.pr.t); gl.deleteRenderbuffer(R.pr.d); }
      const t = tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST); const f = fbo(t);
      const d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      R.pr = { w, h, t, f, d, px: new Uint8Array(w * h * 4), k };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.pr.f);
    drawLand(S, C, w, h, k);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, R.pr.px);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return R.pr;
  };
  return R;
}

function toHalf(v) {
  const f = new Float32Array(1), i = new Uint32Array(f.buffer); f[0] = v; const x = i[0];
  const sign = (x >> 16) & 0x8000; let m = (x >> 12) & 0x07ff; const e = (x >> 23) & 0xff;
  if (e < 103) return sign; if (e > 142) return sign | 0x7c00;
  if (e < 113) { m |= 0x0800; return sign | ((m >> (114 - e)) + ((m >> (113 - e)) & 1)); }
  return sign | ((e - 112) << 10) | (m >> 1);
}
